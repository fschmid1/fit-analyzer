import FitCore
import SafariServices
import SwiftUI

/// A page of the web app in the system's in-app browser, which keeps its own
/// sign-in and is accepted by providers that refuse embedded web views.
struct WebSheet: Identifiable {
    let url: URL
    var id: URL { url }
}

private struct SafariView: UIViewControllerRepresentable {
    let url: URL
    @Environment(\.dismiss) private var dismiss

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIViewController(context: Context) -> SFSafariViewController {
        let configuration = SFSafariViewController.Configuration()
        configuration.barCollapsingEnabled = false
        let controller = SFSafariViewController(url: url, configuration: configuration)
        controller.dismissButtonStyle = .done
        controller.delegate = context.coordinator
        return controller
    }

    func updateUIViewController(_ controller: SFSafariViewController, context: Context) {
        context.coordinator.finish = { dismiss() }
    }

    @MainActor final class Coordinator: NSObject, @preconcurrency SFSafariViewControllerDelegate {
        var finish: () -> Void = {}

        func safariViewControllerDidFinish(_ controller: SFSafariViewController) { finish() }
    }
}

extension View {
    /// Full screen, because a swipe down would end a half-finished login.
    func webSheet(_ sheet: Binding<WebSheet?>, onClose: @escaping () -> Void) -> some View {
        fullScreenCover(item: sheet, onDismiss: onClose) { SafariView(url: $0.url).ignoresSafeArea() }
    }
}

/// The address of the web app, needed only to connect some integrations. Unlike
/// the API address it does not belong to the sign-in, so it can always change.
struct WebAddressSection: View {
    @AppStorage(SettingKey.webURL) private var webURL = ""
    @AppStorage(SettingKey.apiURL) private var apiURL = ""

    var body: some View {
        Section {
            TextField("https://fit.example.com", text: $webURL)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .keyboardType(.URL)
                .submitLabel(.done)
                .accessibilityLabel("Web address")
            if !webURL.isEmpty, let problem {
                Label(problem, systemImage: "exclamationmark.triangle.fill").foregroundStyle(.red)
            }
        } header: {
            Text("Web address")
        } footer: {
            Text(
                "The address you open the web app with in a browser. Strava, Wahoo and Google are connected there. "
                    + "It is not the API URL.")
        }
    }

    private var problem: String? {
        do {
            _ = try WebAddress(webURL, apiURL: apiURL)
            return nil
        } catch { return error.localizedDescription }
    }
}
