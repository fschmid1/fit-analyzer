import FitAPI
import FitCore
import FitStore
import SwiftUI

/// One page of settings, with the web app's names.
enum SettingsPage: String, Hashable, CaseIterable, Identifiable {
    case profile, timezone, model, verbosity, instructions, planRefresh, proactive, chain, history

    var id: Self { self }

    static let coach: [Self] = [.profile, .timezone, .model, .verbosity, .instructions, .planRefresh, .proactive]
    static let upkeep: [Self] = [.chain, .history]

    var title: String {
        switch self {
        case .profile: "Athlete profile"
        case .timezone: "Training timezone"
        case .model: "Coach model"
        case .verbosity: "Coach verbosity"
        case .instructions: "Coach instructions"
        case .planRefresh: "Weekly plan refresh"
        case .proactive: "Proactive coach"
        case .chain: "Waxed chain reminders"
        case .history: "Change history"
        }
    }

    var blurb: String {
        switch self {
        case .profile: "FTP, max HR, goals and weekly hours the coach plans around"
        case .timezone: "Where your planned workouts take place"
        case .model: "Which AI model answers in trainer chat"
        case .verbosity: "How much detail the coach writes in every reply"
        case .instructions: "Your own standing instructions for the coach"
        case .planRefresh: "Refresh the training plan every week and notify you"
        case .proactive: "Check-ins, notifications and quiet hours"
        case .chain: "A notification when it is time to wax the chain"
        case .history: "Recent profile and zone updates by you or the trainer"
        }
    }

    var icon: String {
        switch self {
        case .profile: "person"
        case .timezone: "globe"
        case .model: "cpu"
        case .verbosity: "text.alignleft"
        case .instructions: "quote.bubble"
        case .planRefresh: "calendar.badge.clock"
        case .proactive: "bell.badge"
        case .chain: "link"
        case .history: "clock.arrow.circlepath"
        }
    }
}

struct SettingsScreen: View {
    var body: some View {
        List {
            Section("Coach") {
                rows(SettingsPage.coach.prefix(1))
                NavigationLink(value: Route.more(.zones)) {
                    IconRow(title: "Zones", detail: "Power and heart rate zone boundaries", icon: "chart.bar.fill")
                }
                rows(SettingsPage.coach.dropFirst())
            }
            Section("Maintenance") { rows(SettingsPage.upkeep[...]) }
            Section("This iPhone") {
                NavigationLink(value: Route.more(.appLock)) {
                    IconRow(title: "App lock", detail: "Face ID or passcode to open the app", icon: "lock")
                }
            }
        }
        .navigationTitle("Settings")
        .navigationBarTitleDisplayMode(.inline)
    }

    private func rows(_ pages: ArraySlice<SettingsPage>) -> some View {
        ForEach(pages) { page in
            NavigationLink(value: Route.more(.setting(page))) {
                IconRow(title: page.title, detail: page.blurb, icon: page.icon)
            }
        }
    }
}

/// A row that names a screen and says what is there.
struct IconRow: View {
    let title: String
    var detail: String?
    let icon: String

    var body: some View {
        Label {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                if let detail { Text(detail).font(.footnote).foregroundStyle(.secondary) }
            }
        } icon: {
            Image(systemName: icon)
        }
        .accessibilityElement(children: .combine)
    }
}

struct SettingsPageScreen: View {
    let connection: AppModel.Connection
    let page: SettingsPage

    var body: some View {
        content
            .navigationTitle(page.title)
            .navigationBarTitleDisplayMode(.inline)
    }

    @ViewBuilder private var content: some View {
        let library = connection.library
        switch page {
        case .profile:
            SettingsForm(library: library, saved: "Athlete profile updated.") {
                ProfileFields(client: connection.client, form: $0, draft: $1)
            }
        case .timezone: TimezoneScreen(library: library)
        case .model:
            SettingsForm(library: library, saved: "Coach model updated.") {
                ModelFields(library: library, form: $0, draft: $1)
            }
        case .verbosity:
            SettingsForm(library: library, saved: "Coach verbosity updated.") { VerbosityFields(form: $0, draft: $1) }
        case .instructions:
            SettingsForm(library: library, saved: "Coach instructions updated.") { InstructionsFields(draft: $1) }
        case .planRefresh:
            SettingsForm(library: library, saved: "Weekly plan refresh updated.") {
                PlanRefreshFields(form: $0, draft: $1)
            }
        case .proactive:
            SettingsForm(library: library, saved: "Proactive coach updated.") {
                ProactiveFields(client: connection.client, form: $0, draft: $1)
            }
        case .chain:
            SettingsForm(library: library, saved: "Waxed chain reminders updated.") {
                ChainFields(client: connection.client, form: $0, draft: $1)
            }
        case .history: ProfileHistoryScreen(library: library)
        }
    }
}

/// What the fields of a settings form can use besides their draft.
@MainActor
struct SettingsFormContext {
    let settings: UserSettingsResponse
    /// There are changes that are not saved yet.
    let isDirty: Bool
    let runner: ActionRunner
    /// Stores something besides the draft at once.
    let store: (UserSettingsPatch) async throws -> Void
    /// Reads the settings again after an action changed them.
    let refresh: () async -> Void
}

/// A form over some of the settings. Edits are kept until they are saved or
/// discarded on purpose, also when saving fails, and only they are sent.
struct SettingsForm<Draft: SettingsDraft, Fields: View>: View {
    let library: FitLibrary
    /// What to say after saving.
    let saved: String
    @ViewBuilder let fields: (SettingsFormContext, Binding<Draft>) -> Fields

    private struct Edit {
        let base: Draft
        var draft: Draft
    }

    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var model = ScreenModel<UserSettingsResponse>()
    @State private var runner = ActionRunner()
    @State private var edit: Edit?
    @State private var isConfirmingDiscard = false

    private var isDirty: Bool { edit.map { $0.draft != $0.base } ?? false }

    var body: some View {
        CachedScreen(source: .settings(library), shared: model) { settings in
            let current = edit?.draft ?? Draft(settings)
            Form {
                fields(context(settings), draft(settings))
                if isDirty, let problem = current.problem {
                    Section {
                        Label(problem, systemImage: "exclamationmark.triangle.fill").foregroundStyle(.red)
                    }
                }
            }
            .disabled(runner.holdsScreen)
            .scrollDismissesKeyboard(.interactively)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    if runner.isRunning("save") {
                        ProgressView()
                    } else {
                        Button("Save", action: save).disabled(!isDirty || current.problem != nil || runner.isBusy)
                    }
                }
            }
        }
        .toolbar {
            if isDirty, !runner.holdsScreen {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { isConfirmingDiscard = true }
                        .confirmationDialog(
                            "Discard your changes?", isPresented: $isConfirmingDiscard, titleVisibility: .visible
                        ) {
                            Button("Discard changes", role: .destructive) { dismiss() }
                        }
                }
            }
        }
        .outcomes(of: runner)
        // Going back would lose the input without a word.
        .navigationBarBackButtonHidden(isDirty || runner.holdsScreen)
        .onChange(of: app.profileChanges) { Task { await model.refresh(.settings(library)) } }
    }

    private func draft(_ settings: UserSettingsResponse) -> Binding<Draft> {
        Binding {
            edit?.draft ?? Draft(settings)
        } set: { draft in
            let base = edit?.base ?? Draft(settings)
            // Back to where it was: follow the server again.
            edit = draft == base ? nil : Edit(base: base, draft: draft)
        }
    }

    private func context(_ settings: UserSettingsResponse) -> SettingsFormContext {
        SettingsFormContext(
            settings: settings, isDirty: isDirty, runner: runner, store: store,
            refresh: { await model.refresh(.settings(library)) })
    }

    private func store(_ patch: UserSettingsPatch) async throws {
        try await model.write { try await library.fetch(API.Me.updateSettings(patch), as: .settings) }
    }

    private func save() {
        guard let edit else { return }
        runner.run("save") {
            try await store(edit.draft.patch(from: edit.base))
            self.edit = nil
            app.profileChanged()
            return ActionOutcome(saved)
        }
    }
}

private struct TimezoneScreen: View {
    let library: FitLibrary
    @Environment(AppModel.self) private var app
    @State private var model = ScreenModel<TrainingTimezoneResponse>()
    @State private var runner = ActionRunner()
    @State private var search = ""

    private static let zones = TimeZone.knownTimeZoneIdentifiers

    var body: some View {
        CachedScreen(source: .timezone(library), shared: model) { current in
            let phone = TimeZone.current.identifier
            let matches = search.isEmpty ? Self.zones : Self.zones.filter { Self.name($0).localizedStandardContains(search) }
            List {
                if search.isEmpty {
                    Section {
                        if let zone = current.timezone { row(zone, isCurrent: true) } else { Text("Not set yet") }
                        if current.timezone != phone { row(phone, isCurrent: false, note: "This phone's timezone") }
                    } footer: {
                        Text(
                            "One timezone for the whole app. Planned workouts are placed in it, and it decides when "
                                + "a training week ends and when quiet hours begin.")
                    }
                }
                Section("All timezones") {
                    ForEach(matches, id: \.self) { row($0, isCurrent: $0 == current.timezone) }
                }
            }
            .disabled(runner.isBusy)
            .overlay { if matches.isEmpty { ContentUnavailableView.search(text: search) } }
        }
        .searchable(text: $search, placement: .navigationBarDrawer(displayMode: .always), prompt: "City or region")
        .outcomes(of: runner)
    }

    private static func name(_ zone: String) -> String { zone.replacingOccurrences(of: "_", with: " ") }

    private func row(_ zone: String, isCurrent: Bool, note: String? = nil) -> some View {
        Button {
            runner.run("save") {
                try await model.write {
                    try await library.fetch(API.Me.setTrainingTimezone(zone), as: .trainingTimezone)
                }
                app.profileChanged()
                return ActionOutcome("Training timezone set to \(Self.name(zone)).")
            }
        } label: {
            HStack {
                VStack(alignment: .leading) {
                    Text(Self.name(zone)).foregroundStyle(Color.primary)
                    if let note { Text(note).font(.footnote).foregroundStyle(.secondary) }
                }
                Spacer()
                if isCurrent { Image(systemName: "checkmark").accessibilityHidden(true) }
            }
        }
        .disabled(isCurrent)
        .accessibilityAddTraits(isCurrent ? .isSelected : [])
    }
}

extension ScreenSource where Value == TrainingTimezoneResponse {
    static func timezone(_ library: FitLibrary) -> Self {
        Self(
            cached: { await library.cached(.trainingTimezone) },
            refresh: { try await library.fetch(API.Me.trainingTimezone(), as: .trainingTimezone) })
    }
}

private struct ProfileHistoryScreen: View {
    let library: FitLibrary
    @Environment(AppModel.self) private var app
    @State private var model = ScreenModel<ProfileChangesResponse>()

    private var source: ScreenSource<ProfileChangesResponse> {
        ScreenSource(
            cached: { await library.cached(.profileChanges) },
            refresh: { try await library.fetch(API.Me.profileChanges(), as: .profileChanges) })
    }

    var body: some View {
        CachedScreen(
            source: source, shared: model,
            empty: {
                $0.entries.isEmpty
                    ? EmptyNote(
                        title: "No changes yet", icon: "clock.arrow.circlepath",
                        detail: "Updates to your profile and zones appear here.") : nil
            }
        ) { response in
            List(response.entries) { entry in
                VStack(alignment: .leading, spacing: 6) {
                    HStack {
                        Text(ProfileChangeText.source(entry.source)).font(.headline)
                        Spacer()
                        Text(
                            entry.createdAt.date?.formatted(date: .abbreviated, time: .shortened)
                                ?? entry.createdAt.rawValue
                        ).font(.footnote).foregroundStyle(.secondary)
                    }
                    ForEach(entry.changes.keys.sorted(), id: \.self) { field in
                        let change = entry.changes[field]
                        VStack(alignment: .leading, spacing: 0) {
                            Text(ProfileChangeText.field(field)).font(.footnote).foregroundStyle(.secondary)
                            Text("\(ProfileChangeText.value(change?.old)) → \(ProfileChangeText.value(change?.new))")
                                .accessibilityLabel(
                                    "from \(ProfileChangeText.value(change?.old)) to \(ProfileChangeText.value(change?.new))")
                        }
                    }
                }
                .accessibilityElement(children: .combine)
            }
        }
        .onChange(of: app.profileChanges) { Task { await model.refresh(source) } }
    }
}
