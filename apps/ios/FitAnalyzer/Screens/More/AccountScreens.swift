import AuthenticationServices
import FitAPI
import SwiftUI

/// Signs in through the system's login sheet and shows what went wrong.
struct SignInButton: View {
    var title = "Sign in"
    @Environment(AppModel.self) private var app
    @Environment(\.webAuthenticationSession) private var webAuthenticationSession
    @State private var isBusy = false
    @State private var problem: String?

    var body: some View {
        Button(title) {
            isBusy = true
            Task {
                do {
                    try await app.signIn(using: webAuthenticationSession)
                } catch ASWebAuthenticationSessionError.canceledLogin {
                    // The user closed the sheet.
                } catch is CancellationError {
                    // Signed out, or in from elsewhere, while the sheet was open.
                } catch {
                    problem = error.localizedDescription
                }
                isBusy = false
            }
        }
        .disabled(isBusy)
        .problemAlert("Could not sign in", $problem)
    }
}

extension AppModel {
    func signIn(using webAuthenticationSession: WebAuthenticationSession) async throws {
        try await signIn { url in
            try await webAuthenticationSession.authenticate(
                using: url, callbackURLScheme: OIDCClient.callbackScheme)
        }
    }
}

/// Where to sign in and which server to talk to. Fixed while signed in,
/// because the tokens and the cache belong to it.
struct ConfigurationSection: View {
    @Environment(AppModel.self) private var app
    @AppStorage(SettingKey.issuer) private var issuer = ""
    @AppStorage(SettingKey.clientID) private var clientID = ""
    @AppStorage(SettingKey.apiURL) private var apiURL = ""

    var body: some View {
        let isFixed = app.state != .signedOut
        Section {
            TextField("Issuer: https://auth.example.com/application/o/app/", text: $issuer, axis: .vertical)
            TextField("Client ID", text: $clientID, axis: .vertical)
            TextField("API URL: https://api.example.com", text: $apiURL, axis: .vertical)
        } header: {
            Text("Configuration")
        } footer: {
            Text(isFixed ? "Sign out to change this." : "The API URL is the hostname that bypasses Authentik.")
        }
        .disabled(isFixed)
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
        .keyboardType(.URL)
    }
}

struct SignInScreen: View {
    var body: some View {
        NavigationStack {
            Form {
                ConfigurationSection()
                Section { SignInButton() }
                WebAddressSection()
                Section { NavigationLink("Diagnostics", value: Route.diagnostics) }
            }
            .scrollDismissesKeyboard(.interactively)
            .navigationTitle("FIT Analyzer")
            .navigationDestination(for: Route.self) { _ in ProbeView() }
        }
        .safeAreaInset(edge: .top) { UploadBanner() }
    }
}

struct SignInAgainBanner: View {
    var body: some View {
        HStack {
            Text("Your sign-in has ended. You see saved data.").font(.footnote)
            Spacer()
            SignInButton(title: "Sign in again").buttonStyle(.borderedProminent).controlSize(.small)
        }
        .padding(.horizontal)
        .padding(.vertical, 8)
        .background(.bar)
    }
}

struct MoreScreen: View {
    @Environment(AppModel.self) private var app
    @State private var isConfirming = false

    var body: some View {
        Form {
            Section("Training") {
                link("Stats", "Volume, power, health trends", "chart.bar", .stats)
                link("Zones", "Power and heart rate", "gauge.with.dots.needle.67percent", .zones)
                link("Heatmap", "Where you have ridden", "map", .heatmap)
                link("Events", "Your goal and club events", "flag.checkered", .events)
            }
            Section {
                link("Settings", "Profile, coach, notifications", "gearshape", .settings)
                link("Integrations", "Strava, intervals.icu and others", "arrow.triangle.2.circlepath", .integrations)
            }
            Section("Account") {
                LabeledContent("Signed in as", value: app.account ?? "–")
                Button("Sign out", role: .destructive) { isConfirming = true }
            }
            ConfigurationSection()
            WebAddressSection()
            Section { NavigationLink("Diagnostics", value: Route.diagnostics) }
        }
        .scrollDismissesKeyboard(.interactively)
        .navigationTitle("More")
        .confirmationDialog("Sign out?", isPresented: $isConfirming, titleVisibility: .visible) {
            Button("Sign out", role: .destructive) {
                Task {
                    // The app is signed out either way; the Keychain may still
                    // hold the tokens, which the next launch would show.
                    try? await app.signOut()
                }
            }
        } message: {
            Text("The data saved on this phone is removed. Nothing changes on the server." + unsentFiles)
        }
    }

    private var unsentFiles: String {
        app.uploads.rides.isEmpty ? "" : " FIT files that are not uploaded yet are removed, too."
    }

    private func link(_ title: String, _ detail: String, _ icon: String, _ route: MoreRoute) -> some View {
        NavigationLink(value: Route.more(route)) { IconRow(title: title, detail: detail, icon: icon) }
    }
}
