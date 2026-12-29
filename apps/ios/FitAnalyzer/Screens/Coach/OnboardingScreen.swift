import FitAPI
import FitCore
import SwiftUI

/// The one-time setup: four steps that end in the first message to the coach.
struct OnboardingScreen: View {
    let coach: CoachStore
    /// Gets the prompt and the chosen model; throws when no chat could be made.
    let complete: (String, String?) async throws -> Void

    @State private var form = OnboardingForm()
    @State private var hasTargetDate = false
    @State private var targetDate = Calendar.current.date(byAdding: .month, value: 3, to: .now) ?? .now
    @State private var step = 0
    @State private var model: String?
    @State private var isPickingModel = false
    @State private var isSending = false
    @State private var problem: String?

    private static let steps = ["Goals", "Fitness", "Limits", "Review"]

    var body: some View {
        Form {
            Section {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Step \(step + 1) of \(Self.steps.count) · \(Self.steps[step])").font(.subheadline)
                        .foregroundStyle(.secondary)
                    ProgressView(value: Double(step + 1), total: Double(Self.steps.count)).accessibilityHidden(true)
                }
            } footer: {
                Text(introduction)
            }
            switch step {
            case 0: goals
            case 1: fitness
            case 2: limits
            default: review
            }
        }
        .navigationTitle("Coach Setup")
        .safeAreaInset(edge: .bottom) { buttons }
        .scrollDismissesKeyboard(.interactively)
        .sheet(isPresented: $isPickingModel) {
            ModelPicker(coach: coach, activeModel: activeModel) { model = $0 }
        }
        .problemAlert("Could not start the chat", $problem)
    }

    private var introduction: String {
        switch step {
        case 0: "Tell me what you want to achieve."
        case 1: "Describe your current fitness level."
        case 2: "Let me know your constraints."
        default: "Review your coaching request before sending. Choose a model for the first message."
        }
    }

    @ViewBuilder private var goals: some View {
        Section {
            picker("Primary goal", $form.primaryGoal, OnboardingForm.goals).pickerStyle(.navigationLink)
            Toggle("Target date", isOn: $hasTargetDate)
            if hasTargetDate { DatePicker("Date", selection: $targetDate, displayedComponents: .date) }
        }
        Section("Secondary goal (optional)") {
            TextField("e.g. improve 5 min power, lose 2kg...", text: $form.secondaryGoal, axis: .vertical)
        }
    }

    @ViewBuilder private var fitness: some View {
        Section {
            picker("Rides per week", $form.ridesPerWeek, OnboardingForm.ridesOptions)
            picker("Hours per week", $form.hoursPerWeek, OnboardingForm.hoursOptions)
            picker("Strength sessions per week", $form.strengthSessions, OnboardingForm.strengthOptions)
            LabeledContent("Current FTP (W)") {
                TextField("200", text: $form.currentFtp).keyboardType(.numberPad).multilineTextAlignment(.trailing)
            }
        }
        Section("Training mix") {
            TextField(
                "e.g. easy zone 2 rides with a couple of intervals thrown in", text: $form.trainingDescription,
                axis: .vertical
            )
            .lineLimit(3...6)
        }
    }

    @ViewBuilder private var limits: some View {
        Section("Max training hours per week") {
            slider("\(form.maxHours)h", $form.maxHours, in: 4...25, step: 1)
        }
        Section("Outdoor / indoor ratio") {
            slider(
                "\(form.outdoorPercent)% outdoor / \(100 - form.outdoorPercent)% indoor", $form.outdoorPercent,
                in: 0...100, step: 10)
        }
        Section("Equipment") {
            Toggle("Heart rate monitor", isOn: $form.hrMonitor)
            Toggle("Power meter", isOn: $form.powerMeter)
            Toggle("Cadence", isOn: $form.cadence)
        }
    }

    @ViewBuilder private var review: some View {
        Section {
            Button {
                isPickingModel = true
            } label: {
                LabeledContent("Model", value: coach.catalog.name(of: activeModel))
            }
            .foregroundStyle(.primary)
        }
        Section("Your request") {
            Text(prompt).font(.footnote).textSelection(.enabled)
        }
    }

    private var buttons: some View {
        HStack {
            if step > 0 {
                Button("Back") { step -= 1 }.buttonStyle(.bordered)
            }
            Spacer()
            if step < Self.steps.count - 1 {
                Button("Next") { step += 1 }.buttonStyle(.borderedProminent)
            } else {
                Button {
                    send()
                } label: {
                    if isSending { ProgressView() } else { Text("Send to Coach") }
                }
                .buttonStyle(.borderedProminent)
                .disabled(isSending)
            }
        }
        .controlSize(.large)
        .padding(.horizontal)
        .padding(.vertical, 8)
        .background(.bar)
    }

    private var activeModel: String { coach.catalog.activeModel(thread: model, default: coach.defaultModel) }

    private var prompt: String {
        var form = form
        form.targetDate = hasTargetDate ? targetDate.formatted(Date.ISO8601FormatStyle(timeZone: .current).year().month().day()) : ""
        return form.prompt
    }

    private func send() {
        isSending = true
        Task {
            defer { isSending = false }
            do {
                try await complete(prompt, model)
            } catch {
                problem = error.localizedDescription
            }
        }
    }

    private func picker(_ title: LocalizedStringKey, _ value: Binding<String>, _ options: [String]) -> some View {
        Picker(title, selection: value) { ForEach(options, id: \.self) { Text($0) } }
    }

    private func slider(
        _ text: String, _ value: Binding<Int>, in range: ClosedRange<Double>, step: Double
    ) -> some View {
        VStack(alignment: .leading) {
            Text(text).monospacedDigit()
            Slider(
                value: Binding { Double(value.wrappedValue) } set: { value.wrappedValue = Int($0) }, in: range,
                step: step
            )
            .accessibilityValue(text)
        }
    }
}
