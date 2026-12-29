import FitAPI
import FitCore
import FitStore
import SwiftUI

/// A row with a name and a number to type.
private struct NumberField: View {
    let title: String
    let unit: String
    let prompt: String
    @Binding var text: String
    var keyboard = UIKeyboardType.numberPad

    var body: some View {
        LabeledContent(title) {
            HStack(spacing: 6) {
                TextField(prompt, text: $text)
                    .keyboardType(keyboard)
                    .multilineTextAlignment(.trailing)
                    .monospacedDigit()
                    .frame(minHeight: 32)
                    .accessibilityLabel("\(title) in \(unit)")
                Text(unit).foregroundStyle(.secondary).accessibilityHidden(true)
            }
        }
    }
}

struct ProfileFields: View {
    let client: APIClient
    let form: SettingsFormContext
    @Binding var draft: ProfileDraft
    /// Offered, never filled in: what is saved is the athlete's own choice.
    @State private var estimates: AthleteEstimatesResponse?

    var body: some View {
        Section("Fitness") {
            NumberField(title: "FTP", unit: "W", prompt: "265", text: $draft.ftp)
            if draft.ftp.isEmpty, let ftp = estimates?.estimatedFtp {
                suggestion("Use \(NumberText.figure(ftp)) W, estimated from your rides") {
                    draft.ftp = NumberText.field(ftp)
                }
            }
            NumberField(title: "Max HR", unit: "bpm", prompt: "188", text: $draft.maxHr)
            if draft.maxHr.isEmpty, let maxHr = estimates?.estimatedMaxHr {
                suggestion("Use \(NumberText.figure(maxHr)) bpm, the highest of your rides") {
                    draft.maxHr = NumberText.field(maxHr)
                }
            }
            NumberField(
                title: "Training per week", unit: "h", prompt: "8", text: $draft.weeklyHours, keyboard: .decimalPad)
        }
        Section("Goal event") {
            TextField("Name, e.g. Gran Fondo", text: $draft.goalEventName).accessibilityLabel("Goal event name")
            Toggle("Date", isOn: hasDate)
            if !draft.goalEventDate.isEmpty {
                DatePicker("Day", selection: date, displayedComponents: .date)
            }
            TextField("Goal, e.g. finish in under 5 hours", text: $draft.goalDescription, axis: .vertical)
                .accessibilityLabel("Goal description")
        }
        Section("Location") {
            TextField("e.g. Boulder, CO", text: $draft.location).accessibilityLabel("Location")
            if draft.location.isEmpty, let location = estimates?.inferredLocation {
                suggestion("Use \(location), from your rides") { draft.location = location }
            }
        }
        Section("Focus areas") {
            ForEach(draft.focusChoices, id: \.self) { area in
                Toggle(
                    ProfileDraft.focusTitle(area),
                    isOn: Binding {
                        draft.focusAreas.contains(area)
                    } set: { isOn in
                        if isOn { draft.focusAreas.insert(area) } else { draft.focusAreas.remove(area) }
                    })
            }
        }
        // The profile works without estimates, so a failure is not shown.
        .task { if estimates == nil { estimates = try? await client.send(API.Me.athleteEstimates()) } }
    }

    private func suggestion(_ text: String, action: @escaping () -> Void) -> some View {
        Button(text, action: action).font(.subheadline)
    }

    private var hasDate: Binding<Bool> {
        Binding {
            !draft.goalEventDate.isEmpty
        } set: {
            draft.goalEventDate = $0 ? CalendarDay.string(.now) : ""
        }
    }

    private var date: Binding<Date> {
        Binding {
            CalendarDay.date(draft.goalEventDate) ?? .now
        } set: {
            draft.goalEventDate = CalendarDay.string($0)
        }
    }
}

struct ModelFields: View {
    let library: FitLibrary
    let form: SettingsFormContext
    @Binding var draft: ModelDraft
    @State private var models = ScreenModel<ModelsResponse>()

    private var source: ScreenSource<ModelsResponse> {
        ScreenSource(
            cached: { await library.cached(.models) },
            refresh: { try await library.fetch(API.Trainer.models(), as: .models) })
    }

    var body: some View {
        let favorites = form.settings.favoriteModels
        let all = models.value?.models ?? []
        let others = ModelCatalog(models: all.filter { !favorites.contains($0.id) })
        Section {
            if let model = all.first(where: { $0.id == draft.model }) {
                LabeledContent("Selected", value: model.name)
            } else {
                LabeledContent("Selected", value: draft.model)
                if models.value != nil {
                    Text("This model is no longer offered. Choose another one.").foregroundStyle(.secondary)
                }
            }
        } footer: {
            Text("New chats, ride analyses and check-ins use this model. A chat can use another one.")
        }
        .task { if models.value == nil { await models.open(source) } }
        if models.value == nil {
            Section {
                LoadedPart(model: models) {
                    await models.refresh(source)
                } content: { _ in EmptyView() }
            }
        }
        section("Favorites", all.filter { favorites.contains($0.id) })
        ForEach(others.sections()) { section($0.provider.label, $0.models) }
    }

    @ViewBuilder private func section(_ title: String, _ models: [ModelEntry]) -> some View {
        if !models.isEmpty {
            Section(title) { ForEach(models, content: row) }
        }
    }

    private func row(_ model: ModelEntry) -> some View {
        let isFavorite = form.settings.favoriteModels.contains(model.id)
        let isSelected = model.id == draft.model
        return HStack {
            Button {
                draft.model = model.id
            } label: {
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(model.name).foregroundStyle(Color.primary)
                        if model.vision == false {
                            Text("Cannot see photos").font(.footnote).foregroundStyle(Color.secondary)
                        }
                    }
                    Spacer()
                    if isSelected { Image(systemName: "checkmark").accessibilityHidden(true) }
                }
                .contentShape(.rect)
            }
            .accessibilityAddTraits(isSelected ? .isSelected : [])
            Button {
                toggleFavorite(model.id)
            } label: {
                Image(systemName: isFavorite ? "star.fill" : "star").frame(width: 44, height: 44)
            }
            .disabled(form.runner.isBusy)
            .accessibilityLabel(isFavorite ? "Remove \(model.name) from favorites" : "Add \(model.name) to favorites")
        }
        // Without a style of its own, a tap anywhere in the row presses both.
        .buttonStyle(.borderless)
    }

    private func toggleFavorite(_ id: String) {
        let favorites = form.settings.favoriteModels
        var patch = UserSettingsPatch()
        patch.favoriteModels = favorites.contains(id) ? favorites.filter { $0 != id } : favorites + [id]
        form.runner.run("favorites") {
            try await form.store(patch)
            return nil
        }
    }
}

struct VerbosityFields: View {
    let form: SettingsFormContext
    @Binding var draft: VerbosityDraft

    private static let choices: [(CoachVerbosity, String, String)] = [
        (.concise, "Concise", "A lead sentence and up to four one-line bullets. Nothing else."),
        (.standard, "Standard", "A lead sentence, up to six bullets with a short rationale, and one next action."),
        (.detailed, "Detailed", "Standard's structure with room for longer bullets and extra sections."),
    ]

    var body: some View {
        Section {
            Picker("Verbosity", selection: $draft.verbosity) {
                ForEach(Self.choices, id: \.0) { value, title, blurb in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(title)
                        Text(blurb).font(.footnote).foregroundStyle(.secondary)
                    }
                    .tag(value)
                }
            }
            .pickerStyle(.inline)
            .labelsHidden()
        }
    }
}

struct InstructionsFields: View {
    @Binding var draft: InstructionsDraft

    var body: some View {
        Section {
            TextField(
                "e.g. Always mention how a session affects my goal event. Assume I train indoors on weekdays.",
                text: $draft.text, axis: .vertical
            )
            .lineLimit(6...)
            .accessibilityLabel("Coach instructions")
        } header: {
            Text("How should the coach fine-tune its answers?")
        } footer: {
            VStack(alignment: .leading, spacing: 4) {
                Text("\(draft.length) of \(InstructionsDraft.maxLength) characters").monospacedDigit()
                Text(
                    "Applies to trainer chat, ride analysis and the weekly plan refresh. Verbosity still sets how "
                        + "long replies are.")
            }
        }
    }
}

/// The one ntfy topic every notification shares.
private struct TopicSection: View {
    @Binding var topic: String

    var body: some View {
        Section {
            TextField("training-plan", text: $topic)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .accessibilityLabel("ntfy topic")
        } header: {
            Text("ntfy topic")
        } footer: {
            Text(
                "One topic for proactive coach check-ins, the weekly plan refresh and waxed chain reminders. The "
                    + "ntfy server is set up on your server.")
        }
    }
}

/// Sends a test message. It goes to the saved topic, so edits come first.
private struct TestButton: View {
    let form: SettingsFormContext
    let topic: String
    let send: () async throws -> Void

    var body: some View {
        ActionButton(title: "Send test notification", icon: "paperplane", runner: form.runner, name: "test") {
            form.runner.run("test") {
                try await send()
                return ActionOutcome("Test notification sent.")
            }
        }
        .disabled(form.isDirty || topic.trimmingCharacters(in: .whitespaces).isEmpty)
    }
}

struct PlanRefreshFields: View {
    let form: SettingsFormContext
    @Binding var draft: PlanRefreshDraft

    var body: some View {
        let refresh = form.settings.planRefresh
        Section {
            Toggle("Enable weekly refresh", isOn: $draft.enabled)
        } footer: {
            Text(
                "Runs each Sunday evening in your training timezone. It needs intervals.icu or a Training calendar "
                    + "connected.")
        }
        Section("Last refresh") {
            LabeledContent("Week", value: refresh.refreshedWeek ?? "None yet")
            switch refresh.lastStatus {
            case .success:
                LabeledContent(
                    "Succeeded", value: refresh.refreshedAt?.date?.formatted(date: .abbreviated, time: .shortened) ?? "Yes")
            case .error:
                Label(
                    refresh.lastError.map { "Last refresh failed: \($0)" } ?? "Last refresh failed",
                    systemImage: "exclamationmark.triangle.fill"
                ).foregroundStyle(.red)
            default: EmptyView()
            }
        }
        TopicSection(topic: $draft.ntfyTopic)
    }
}

struct ProactiveFields: View {
    let client: APIClient
    let form: SettingsFormContext
    @Binding var draft: ProactiveDraft

    var body: some View {
        Section {
            Toggle("Enable proactive coach", isOn: $draft.enabled)
        } footer: {
            Text(
                "Each enabled check-in can cost a model call. Check-ins use your coach model and never edit the plan "
                    + "or your profile.")
        }
        Section("Check-ins") {
            kind(
                "Ride debriefs", "After a planned ride is analysed, compare it with the plan and suggest one next step.",
                $draft.rideDebrief)
            kind(
                "Readiness",
                "When fresh sleep or recovery data lands on a training day, suggest a go, adjust or easy verdict.",
                $draft.readiness)
            kind(
                "Missed workouts",
                "The day after a planned workout with no matching training, offer a way forward.", $draft.missedWorkout)
        }
        .disabled(!draft.enabled)
        Section {
            Toggle("Push via ntfy", isOn: $draft.push).disabled(!draft.enabled)
            Picker("Most pushes per day", selection: $draft.maxPushesPerDay) {
                ForEach(0...5, id: \.self) { Text(String($0)).tag($0) }
            }
            time("Quiet from", $draft.quietStart)
            time("Quiet until", $draft.quietEnd)
        } header: {
            Text("Notifications")
        } footer: {
            Text(
                "Quiet hours are in your training timezone; the same start and end turns them off. Readiness pushes "
                    + "carry no health numbers. Without a topic, check-ins stay in the app.")
        }
        TopicSection(topic: $draft.ntfyTopic)
        if draft.pushOpens != nil {
            Section {
                Picker("Open check-ins from ntfy in", selection: $draft.pushOpens) {
                    Text("Web app").tag(CheckinPushTarget?.some(.web))
                    Text("iOS app").tag(CheckinPushTarget?.some(.app))
                }
            } footer: {
                Text("Save, send a test notification and tap it to see whether ntfy opens this app.")
            }
        }
        Section {
            TestButton(form: form, topic: draft.ntfyTopic) { _ = try await client.send(API.Me.sendProactiveTest()) }
        } footer: {
            Text("Ignores quiet hours and the daily limit and creates no check-in.")
        }
        NotificationsSection()
    }

    private func kind(_ title: String, _ blurb: String, _ isOn: Binding<Bool>) -> some View {
        Toggle(isOn: isOn) {
            Text(title)
            Text(blurb)
        }
    }

    private func time(_ title: String, _ time: Binding<String>) -> some View {
        DatePicker(
            title,
            selection: Binding {
                ClockTime.date(time.wrappedValue) ?? .now
            } set: {
                time.wrappedValue = ClockTime.string($0)
            }, displayedComponents: .hourAndMinute)
    }
}

struct ChainFields: View {
    let client: APIClient
    let form: SettingsFormContext
    @Binding var draft: ChainReminderDraft
    @State private var isConfirmingReset = false

    var body: some View {
        let chain = form.settings.waxedChainReminder
        Section {
            Toggle("Enable reminders", isOn: $draft.enabled)
            NumberField(title: "Remind after", unit: "km", prompt: "300", text: $draft.thresholdKm)
        } footer: {
            Text(
                "Counts rides finished after you turn this on or reset the counter. Older rides you import do not "
                    + "count.")
        }
        Section("Since the last wax") {
            ProgressView(value: min(chain.accumulatedKm, chain.thresholdKm), total: max(chain.thresholdKm, 1)) {
                Text("\(NumberText.figure(chain.accumulatedKm)) km ridden")
            } currentValueLabel: {
                Text("\(NumberText.figure(chain.remainingKm)) km remaining")
            }
            LabeledContent(
                "Last reminder",
                value: chain.lastNotifiedAt?.date?.formatted(date: .abbreviated, time: .shortened) ?? "None yet")
            ActionButton(
                title: "Reset counter", icon: "arrow.counterclockwise", runner: form.runner, name: "reset"
            ) { isConfirmingReset = true }
        }
        .confirmationDialog("Reset the counter?", isPresented: $isConfirmingReset, titleVisibility: .visible) {
            Button("Reset to 0 km", role: .destructive) {
                form.runner.run("reset") {
                    _ = try await client.send(API.Me.resetWaxedChain())
                    await form.refresh()
                    return ActionOutcome("Waxed chain counter reset.")
                }
            }
        }
        TopicSection(topic: $draft.ntfyTopic)
        Section {
            TestButton(form: form, topic: draft.ntfyTopic) { _ = try await client.send(API.Me.sendWaxedChainTest()) }
        }
    }
}

struct OpenWearablesFields: View {
    @Binding var draft: OpenWearablesDraft

    var body: some View {
        Section {
            TextField("Your OpenWearables user ID", text: $draft.userId)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .accessibilityLabel("User ID")
        } header: {
            Text("User ID")
        } footer: {
            Text(
                "Gives the coach resting heart rate, sleep and HRV from your wearable. Empty the field to turn it "
                    + "off. The API key and address are set up on the server.")
        }
    }
}
