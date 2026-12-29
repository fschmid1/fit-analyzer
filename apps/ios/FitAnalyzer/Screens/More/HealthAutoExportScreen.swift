import FitAPI
import FitCore
import FitStore
import SwiftUI

struct HealthAutoExportScreen: View {
    let connection: AppModel.Connection
    @AppStorage(SettingKey.webURL) private var webURL = ""
    @AppStorage(SettingKey.apiURL) private var apiURL = ""
    @State private var model = ScreenModel<HaeStatus>()
    @State private var runner = ActionRunner()
    /// Known only right after it was generated; the server keeps no copy to show.
    @State private var newKey: String?
    @State private var isConfirmingKey = false
    @State private var isConfirmingClear = false
    @State private var isConfirmingLeave = false
    @Environment(\.dismiss) private var dismiss

    private var library: FitLibrary { connection.library }
    private var source: ScreenSource<HaeStatus> {
        .document(library, .healthAutoExport, API.HealthAutoExport.status())
    }

    var body: some View {
        CachedScreen(source: source, shared: model) { status in
            List {
                sourceSection(status.healthSource ?? .openwearables)
                keySection(status)
                Section("Last successful sync") {
                    Text(
                        status.lastSyncAt?.date?.formatted(date: .abbreviated, time: .shortened) ?? "No data received yet")
                }
                if status.configured {
                    setup
                    Section {
                        ActionButton(
                            title: "Clear data and key", icon: "trash", runner: runner, name: "clear", role: .destructive
                        ) { isConfirmingClear = true }
                        .confirmationDialog(
                            "Clear Health Auto Export?", isPresented: $isConfirmingClear, titleVisibility: .visible
                        ) {
                            Button("Clear data and key", role: .destructive, action: clear)
                        } message: {
                            Text("The API key and the health history that came with it are deleted on the server.")
                        }
                    }
                }
            }
        }
        .outcomes(of: runner)
        .navigationBarBackButtonHidden(newKey != nil || runner.holdsScreen)
        .toolbar {
            if newKey != nil {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { isConfirmingLeave = true }
                        .confirmationDialog(
                            "Did you copy the key?", isPresented: $isConfirmingLeave, titleVisibility: .visible
                        ) {
                            Button("I have the key") {
                                newKey = nil
                                dismiss()
                            }
                        } message: {
                            Text("It is not shown again.")
                        }
                }
            }
        }
    }

    private func sourceSection(_ current: HealthSource) -> some View {
        Section {
            Picker(
                "Health data from",
                selection: Binding {
                    current
                } set: {
                    setSource($0)
                }
            ) {
                Text("OpenWearables").tag(HealthSource.openwearables)
                Text("Health Auto Export").tag(HealthSource.healthAutoExport)
                Text("Automatic").tag(HealthSource.auto)
            }
            .disabled(runner.isBusy)
        } footer: {
            switch current {
            case .auto: Text("Uses whichever source has the most recent data.")
            case .healthAutoExport: Text("Uses the data of the Health Auto Export app.")
            default: Text("Uses the data of OpenWearables.")
            }
        }
    }

    private func keySection(_ status: HaeStatus) -> some View {
        Section {
            if let newKey {
                Text(newKey).font(.body.monospaced()).textSelection(.enabled).accessibilityLabel("New API key")
                Button {
                    UIPasteboard.general.setItems(
                        [[UIPasteboard.typeAutomatic: newKey]], options: [.localOnly: true])
                    AccessibilityNotification.Announcement("Key copied").post()
                } label: {
                    Label("Copy key", systemImage: "doc.on.doc")
                }
            } else {
                Text(status.configured ? "A key is set up." : "No key yet. Generate one to get started.")
                    .foregroundStyle(.secondary)
            }
            ActionButton(
                title: status.configured ? "Generate a new key" : "Generate key", icon: "key", runner: runner,
                name: "generate"
            ) { if status.configured { isConfirmingKey = true } else { generate() } }
            .confirmationDialog("Replace the key?", isPresented: $isConfirmingKey, titleVisibility: .visible) {
                Button("Generate a new key", role: .destructive, action: generate)
            } message: {
                Text("The old key stops working. Health Auto Export needs the new one.")
            }
        } header: {
            Text("API key")
        } footer: {
            if newKey != nil { Text("Copy it now. It is not shown again.") }
        }
    }

    private var setup: some View {
        Section {
            Text("1. Open Health Auto Export, Automations, New Automation, REST API")
            Text("2. Name: Fit Analyzer")
            if let address = try? WebAddress(webURL, apiURL: apiURL) {
                Text("3. URL: \(address.healthAutoExport.absoluteString)").textSelection(.enabled)
            } else {
                Text("3. URL: the address of your web app, followed by /api/health-auto-export")
            }
            Text("4. HTTP header: X-API-Key with your key as the value")
            Text("5. Data type: Health Metrics")
            Text("6. Metrics: resting heart rate, HRV, respiratory rate, SpO₂, body temperature, sleep")
            Text("7. Format: JSON, version 2, aggregation on")
            Text("8. Date range: since last sync, or the last 365 days for the first run")
            Text("9. Batch requests: on")
        } header: {
            Text("Set up the app on your iPhone")
        }
        .font(.subheadline)
    }

    private func setSource(_ source: HealthSource) {
        var patch = UserSettingsPatch()
        patch.healthSource = source
        runner.run("source") {
            _ = try await library.fetch(API.Me.updateSettings(patch), as: .settings)
            await model.refresh(self.source)
            return nil
        }
    }

    private func generate() {
        runner.run("generate") {
            newKey = try await connection.client.send(API.HealthAutoExport.generateKey()).apiKey
            await model.refresh(source)
            return nil
        }
    }

    private func clear() {
        runner.run("clear") {
            _ = try await connection.client.send(API.HealthAutoExport.clear())
            newKey = nil
            await model.refresh(source)
            return ActionOutcome("Health Auto Export cleared.")
        }
    }
}
