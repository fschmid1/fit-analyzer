import FitAPI
import FitCore
import FitStore
import SwiftUI

extension ScreenSource where Value == ZonesResponse {
    static func zones(_ library: FitLibrary) -> Self {
        Self(cached: { await library.cached(.zones) }, refresh: { try await library.fetch(API.Me.zones(), as: .zones) })
    }
}

extension ZonesResponse {
    var powerReference: String? { ftp.map { "FTP \(NumberText.figure($0)) W" } }
    var hrReference: String? { maxHr.map { "Max HR \(NumberText.figure($0)) bpm" } }
}

/// The zones of one side as rows, darker from easy to hard.
private struct ZoneRows: View {
    let zones: [ZoneRange]
    let unit: String
    let color: Color

    var body: some View {
        ForEach(Array(zones.enumerated()), id: \.offset) { index, zone in
            HStack(spacing: 10) {
                RoundedRectangle(cornerRadius: 3)
                    .fill(color.opacity(0.25 + 0.75 * Double(index) / Double(max(1, zones.count - 1))))
                    .frame(width: 14, height: 14)
                    .accessibilityHidden(true)
                Text(zone.name)
                Spacer()
                Text(zone.rangeText(unit: unit)).monospacedDigit().foregroundStyle(.secondary)
            }
            .accessibilityElement(children: .combine)
        }
    }
}

/// Both sides at a glance, for the stats.
struct ZonesCard: View {
    let library: FitLibrary
    @Environment(AppModel.self) private var app
    @State private var model = ScreenModel<ZonesResponse>()

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("Zones").font(.headline)
                Spacer()
                NavigationLink("Details", value: Route.more(.zones)).font(.subheadline)
            }
            LoadedPart(model: model) {
                await model.refresh(.zones(library))
            } content: { zones in
                if let source = zones.sourceText { Text(source).font(.caption).foregroundStyle(.secondary) }
                if zones.isEmpty {
                    Text("Set FTP and max HR in your athlete profile to see your zones.").foregroundStyle(.secondary)
                }
                side("Power", zones.powerReference, zones.powerZones, "W", .power)
                side("Heart rate", zones.hrReference, zones.hrZones, "bpm", .heartRate)
            }
        }
        .font(.subheadline)
        .card()
        .task(id: app.signIns) { await model.open(.zones(library)) }
        .onChange(of: app.profileChanges) { Task { await model.refresh(.zones(library)) } }
    }

    @ViewBuilder private func side(
        _ title: String, _ reference: String?, _ zones: [ZoneRange], _ unit: String, _ color: Color
    ) -> some View {
        if !zones.isEmpty {
            Text([title, reference].compactMap { $0 }.joined(separator: " · ")).fontWeight(.semibold)
            ZoneRows(zones: zones, unit: unit, color: color)
        }
    }
}

struct ZonesScreen: View {
    let library: FitLibrary
    @Environment(AppModel.self) private var app
    @State private var model = ScreenModel<ZonesResponse>()
    @State private var runner = ActionRunner()
    @State private var isEditing = false
    @State private var isConfirmingReset = false

    var body: some View {
        CachedScreen(source: .zones(library), shared: model) { zones in
            List {
                if zones.isEmpty {
                    Section {
                        Text("Set FTP and max HR in your athlete profile, or upload rides, to get your zones.")
                    }
                }
                side("Power", zones.powerReference, zones.powerZones, "W", .power, zones.powerZonesOverridden)
                side("Heart rate", zones.hrReference, zones.hrZones, "bpm", .heartRate, zones.hrZonesOverridden)
                Section {
                    NavigationLink("Set FTP and max HR", value: Route.more(.setting(.profile)))
                    if zones.powerZonesOverridden || zones.hrZonesOverridden {
                        ActionButton(
                            title: "Reset to derived zones", icon: "arrow.counterclockwise", runner: runner, name: "reset",
                            role: .destructive
                        ) { isConfirmingReset = true }
                    }
                } footer: {
                    if let source = zones.sourceText { Text(source) }
                }
            }
            .toolbar {
                Button("Edit") { isEditing = true }.disabled(zones.isEmpty || runner.isBusy)
            }
            .sheet(isPresented: $isEditing) {
                ZoneEditor(zones: zones) { body in
                    try await model.write { try await library.fetch(API.Me.setZones(body), as: .zones) }
                    app.profileChanged()
                }
            }
        }
        .onChange(of: app.profileChanges) { Task { await model.refresh(.zones(library)) } }
        .outcomes(of: runner)
        .confirmationDialog("Reset your zones?", isPresented: $isConfirmingReset, titleVisibility: .visible) {
            Button("Reset", role: .destructive, action: reset)
        } message: {
            Text("Your own boundaries are removed. The zones then follow FTP and max HR again.")
        }
        .navigationTitle("Zones")
        .navigationBarTitleDisplayMode(.inline)
    }

    @ViewBuilder private func side(
        _ title: String, _ reference: String?, _ zones: [ZoneRange], _ unit: String, _ color: Color, _ isCustom: Bool
    ) -> some View {
        if !zones.isEmpty {
            Section([title, reference, isCustom ? "Custom" : nil].compactMap { $0 }.joined(separator: " · ")) {
                ZoneRows(zones: zones, unit: unit, color: color)
            }
        }
    }

    private func reset() {
        runner.run("reset") {
            try await model.write { try await library.fetch(API.Me.resetZones(), as: .zones) }
            app.profileChanged()
            return ActionOutcome("Zones reset to derived defaults.")
        }
    }
}

/// Edits where each zone starts. The sheet stays open, with the input, until
/// the server has stored it.
private struct ZoneEditor: View {
    let zones: ZonesResponse
    let save: (UpdateZoneOverridesBody) async throws -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var power: ZoneDraft
    @State private var hr: ZoneDraft
    @State private var isSaving = false
    @State private var problem: String?
    @State private var isConfirmingDiscard = false

    init(zones: ZonesResponse, save: @escaping (UpdateZoneOverridesBody) async throws -> Void) {
        self.zones = zones
        self.save = save
        _power = State(initialValue: ZoneDraft(zones.powerZones))
        _hr = State(initialValue: ZoneDraft(zones.hrZones))
    }

    private var isDirty: Bool { power != ZoneDraft(zones.powerZones) || hr != ZoneDraft(zones.hrZones) }

    var body: some View {
        NavigationStack {
            Form {
                side("Power", "W", $power)
                side("Heart rate", "bpm", $hr)
            }
            .disabled(isSaving)
            .scrollDismissesKeyboard(.interactively)
            .navigationTitle("Edit zones")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { if isDirty { isConfirmingDiscard = true } else { dismiss() } }
                        .disabled(isSaving)
                        .confirmationDialog(
                            "Discard your changes?", isPresented: $isConfirmingDiscard, titleVisibility: .visible
                        ) {
                            Button("Discard changes", role: .destructive) { dismiss() }
                        }
                }
                ToolbarItem(placement: .confirmationAction) {
                    if isSaving {
                        ProgressView()
                    } else {
                        Button("Save", action: submit).disabled(!isDirty || power.problem != nil || hr.problem != nil)
                    }
                }
            }
            .problemAlert("Could not save the zones", $problem)
        }
        .interactiveDismissDisabled(isDirty || isSaving)
    }

    @ViewBuilder private func side(_ title: String, _ unit: String, _ draft: Binding<ZoneDraft>) -> some View {
        let names = draft.wrappedValue.names
        let problem = draft.wrappedValue.problem
        if !names.isEmpty {
            Section {
                ForEach(names.indices, id: \.self) { index in
                    LabeledContent {
                        field("Start", draft.lowers[index], label: "\(names[index]), start in \(unit)")
                    } label: {
                        Text(names[index])
                        if problem?.index == index {
                            problemText(problem)
                        } else {
                            let end = draft.wrappedValue.end(of: index)
                            Text(end.isEmpty ? "no end" : "to \(end) \(unit)")
                        }
                    }
                }
                LabeledContent {
                    field("No end", draft.top, label: "\(title), end of the top zone in \(unit)")
                } label: {
                    Text("Top zone ends at")
                    if problem?.index == names.count { problemText(problem) }
                }
            } header: {
                Text("\(title), start of each zone in \(unit)")
            } footer: {
                Text("A zone ends where the next one starts.")
            }
        }
    }

    /// In the row itself: the keyboard covers the end of the form.
    private func problemText(_ problem: ZoneDraft.Problem?) -> some View {
        Text(problem?.text ?? "").foregroundStyle(.red)
    }

    private func field(_ prompt: String, _ text: Binding<String>, label: String) -> some View {
        TextField(prompt, text: text)
            .keyboardType(.numberPad)
            .multilineTextAlignment(.trailing)
            .monospacedDigit()
            .frame(minWidth: 80, minHeight: 32)
            .accessibilityLabel(label)
    }

    private func submit() {
        guard let body = UpdateZoneOverridesBody.changes(power: power, hr: hr, from: zones) else { return }
        isSaving = true
        Task {
            do {
                try await save(body)
                dismiss()
            } catch {
                problem = error.localizedDescription
            }
            isSaving = false
        }
    }
}
