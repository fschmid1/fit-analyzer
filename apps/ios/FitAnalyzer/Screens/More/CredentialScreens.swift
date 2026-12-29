import FitAPI
import FitCore
import FitStore
import SwiftUI

struct IntervalsIcuScreen: View {
    let connection: AppModel.Connection
    @State private var model = ScreenModel<IntervalsIcuStatus>()
    @State private var runner = ActionRunner()
    @State private var apiKey = ""
    /// 0 imports no history.
    @State private var connectDays = 0
    @State private var importDays = 90

    private var library: FitLibrary { connection.library }

    private var source: ScreenSource<IntervalsIcuStatus> {
        .document(library, .intervalsIcu, API.IntervalsIcu.status())
    }

    var body: some View {
        CachedScreen(source: source, shared: model) { status in
            Form {
                if status.connected { connected(status) } else { connectForm }
            }
            .scrollDismissesKeyboard(.interactively)
            .task(id: status.backfill.status) { await follow(status.backfill) }
        }
        .outcomes(of: runner)
    }

    /// Moves the progress of an import along while the screen is open.
    private func follow(_ backfill: IntervalsIcuBackfill) async {
        guard backfill.status == .running else { return }
        while !Task.isCancelled, model.value?.backfill.status == .running {
            try? await Task.sleep(for: .seconds(4))
            guard !Task.isCancelled else { return }
            await model.refresh(source)
        }
        if !Task.isCancelled { _ = try? await library.refreshActivities() }
    }

    @ViewBuilder private var connectForm: some View {
        Section {
            SecureField("Paste your API key", text: $apiKey)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.go)
                .onSubmit { if !hasNoKey { connect() } }
                .accessibilityLabel("Personal API key")
        } header: {
            Text("Personal API key")
        } footer: {
            Text(
                "The coach then plans workouts on your intervals.icu calendar, and completed activities are imported "
                    + "every few minutes. Create a key on intervals.icu under Settings, API.")
        }
        Section {
            Picker("Import history", selection: $connectDays) {
                Text("None").tag(0)
                ForEach(BackfillRange.options, id: \.days) { Text($0.label).tag($0.days) }
            }
            TimezoneLink(library: library)
        } footer: {
            Text("The import runs in the background; activities already imported are skipped.")
        }
        Section {
            ActionButton(title: "Connect intervals.icu", icon: "key", runner: runner, name: "connect", action: connect)
                .disabled(hasNoKey)
        }
    }

    private var hasNoKey: Bool { apiKey.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    private func connect() {
        let days = connectDays
        runner.run("connect") {
            let zone = try await library.fetch(API.Me.trainingTimezone(), as: .trainingTimezone).value.timezone
            let body = ConnectIntervalsIcuBody(
                apiKey: apiKey.trimmingCharacters(in: .whitespacesAndNewlines),
                timezone: zone ?? TimeZone.current.identifier, backfillDays: days > 0 ? days : nil)
            try await model.write { try await library.fetch(API.IntervalsIcu.connect(body), as: .intervalsIcu) }
            apiKey = ""
            return ActionOutcome(
                days > 0
                    ? "Connected. Importing \(BackfillRange.label(days)) in the background."
                    : "Connected to intervals.icu.")
        }
    }

    @ViewBuilder private func connected(_ status: IntervalsIcuStatus) -> some View {
        let isImporting = status.backfill.status == .running
        Section {
            if let name = status.athleteName ?? status.athleteId { LabeledContent("Athlete", value: name) }
            TimezoneLink(library: library)
            if status.keyValid == false {
                Label(
                    "intervals.icu rejected the stored key, so the import is paused. Disconnect and connect again "
                        + "with a new key.", systemImage: "exclamationmark.triangle.fill"
                ).foregroundStyle(.red)
            }
        }
        Section {
            ActionButton(
                title: runner.isRunning("sync") ? "Syncing…" : "Sync now", icon: "arrow.triangle.2.circlepath",
                runner: runner, name: "sync"
            ) {
                runner.run("sync", mayLeave: true) {
                    let result = try await connection.client.send(API.IntervalsIcu.sync())
                    _ = try? await library.refreshActivities()
                    await model.refresh(source)
                    return result.outcome
                }
            }
        } footer: {
            VStack(alignment: .leading, spacing: 4) {
                if let date = status.lastSyncAt?.date {
                    Text("Last activity sync: \(date.formatted(date: .abbreviated, time: .shortened))")
                }
                Text("Imports the last 90 days now.")
            }
        }
        Section {
            Picker("Period", selection: $importDays) {
                ForEach(BackfillRange.options, id: \.days) { Text($0.label).tag($0.days) }
            }
            .disabled(isImporting)
            ActionButton(
                title: isImporting ? "Importing…" : "Import", icon: "clock.arrow.circlepath", runner: runner,
                name: "backfill"
            ) {
                let days = importDays
                runner.run("backfill") {
                    try await model.write {
                        try await library.fetch(API.IntervalsIcu.backfill(days: days), as: .intervalsIcu)
                    }
                    return ActionOutcome("Importing \(BackfillRange.label(days)) in the background.")
                }
            }
            .disabled(isImporting)
            if let progress = status.backfill.outcome {
                HStack {
                    Text(progress.message).foregroundStyle(progress.isProblem ? Color.red : .secondary)
                    if isImporting {
                        Spacer()
                        ProgressView()
                    }
                }
            }
        } header: {
            Text("Import older history")
        } footer: {
            Text("Runs in the background; activities already imported are skipped.")
        }
        DisconnectSection(
            title: "intervals.icu",
            consequence: "The key is forgotten. Planned workouts already on intervals.icu stay there.", runner: runner
        ) {
            _ = try await connection.client.send(API.IntervalsIcu.disconnect())
            await model.refresh(source)
            return ActionOutcome("Disconnected. Planned workouts already on intervals.icu were left in place.")
        }
    }
}

struct IgpsportScreen: View {
    let connection: AppModel.Connection
    @State private var model = ScreenModel<IgpsportStatus>()
    @State private var intervals = ScreenModel<IntervalsIcuStatus>()
    @State private var runner = ActionRunner()
    @State private var username = ""
    @State private var password = ""

    private var library: FitLibrary { connection.library }
    private var source: ScreenSource<IgpsportStatus> { .document(library, .igpsport, API.Igpsport.status()) }
    private var needsIntervals: Bool { intervals.value?.connected == false }

    var body: some View {
        CachedScreen(source: source, shared: model) { status in
            let needsSignIn = !status.connected || status.credentialsValid == false
            Form {
                Section {
                    if needsIntervals {
                        NavigationLink(value: Route.more(.integration(.intervalsIcu))) {
                            Label(
                                "Connect intervals.icu first: that is where the plan is read from.",
                                systemImage: "exclamationmark.triangle.fill")
                        }
                    }
                    if let error = status.lastError {
                        Label("Last sync failed: \(error)", systemImage: "exclamationmark.triangle.fill")
                            .foregroundStyle(.red)
                    }
                    if status.connected {
                        if let name = status.username { LabeledContent("Account", value: name) }
                        LabeledContent(
                            "Last sync",
                            value: status.lastSyncAt?.date?.formatted(date: .abbreviated, time: .shortened) ?? "None yet")
                    }
                } footer: {
                    Text(
                        "Rides planned on intervals.icu for the next 7 days are kept in your iGPSPORT workout library. "
                            + "Changes arrive every few minutes, and past or cancelled workouts are removed. Your own "
                            + "iGPSPORT workouts are never touched.")
                }
                if needsSignIn { signInForm }
                if status.connected {
                    if !needsSignIn {
                        Section {
                            ActionButton(
                                title: runner.isRunning("sync") ? "Syncing…" : "Sync now",
                                icon: "arrow.triangle.2.circlepath", runner: runner, name: "sync"
                            ) { runner.run("sync", mayLeave: true, sync) }
                        }
                    }
                    DisconnectSection(
                        title: "iGPSPORT",
                        consequence: "The password is forgotten. Workouts already on iGPSPORT stay there.",
                        runner: runner
                    ) {
                        _ = try await connection.client.send(API.Igpsport.disconnect())
                        await model.refresh(source)
                        return ActionOutcome("Disconnected. Workouts already on iGPSPORT were left in place.")
                    }
                }
            }
            .scrollDismissesKeyboard(.interactively)
        }
        .task { await intervals.open(.document(library, .intervalsIcu, API.IntervalsIcu.status())) }
        .outcomes(of: runner)
    }

    private var signInForm: some View {
        Section {
            TextField("Email", text: $username)
                .textContentType(.username)
                .keyboardType(.emailAddress)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
            SecureField("Password", text: $password)
                .textContentType(.password)
                .submitLabel(.go)
                .onSubmit { if canConnect { connect() } }
            ActionButton(title: "Connect iGPSPORT", icon: "key", runner: runner, name: "connect", action: connect)
                .disabled(!canConnect)
        } header: {
            Text("iGPSPORT account")
        } footer: {
            Text("iGPSPORT has no API keys, so your server stores the password to sign in for you.")
        }
    }

    private var canConnect: Bool {
        !needsIntervals && !username.trimmingCharacters(in: .whitespaces).isEmpty && !password.isEmpty
    }

    private func connect() {
        runner.run("connect") {
            let body = ConnectIgpsportBody(
                username: username.trimmingCharacters(in: .whitespacesAndNewlines), password: password)
            try await model.write { try await library.fetch(API.Igpsport.connect(body), as: .igpsport) }
            password = ""
            return try await sync()
        }
    }

    private func sync() async throws -> ActionOutcome? {
        do {
            let outcome = try await connection.client.send(API.Igpsport.sync()).outcome
            await model.refresh(source)
            return outcome
        } catch {
            // The status says what went wrong, also after the alert.
            await model.refresh(source)
            throw error
        }
    }
}
