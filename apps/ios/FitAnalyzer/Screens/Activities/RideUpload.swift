import FitAPI
import FitStore
import SwiftUI
import UniformTypeIdentifiers

/// The upload of a .fit file. It goes on when the athlete leaves the screen.
@MainActor @Observable
final class RideUpload {
    private(set) var isRunning = false
    /// How many rides were stored, so that lists know to load again.
    private(set) var finished = 0
    var problem: String?

    /// The server takes no more.
    private nonisolated static let maxBytes = 32 * 1024 * 1024

    func start(_ picked: Result<URL, any Error>, library: FitLibrary, onStored: @escaping (String) -> Void) {
        guard !isRunning else { return }
        isRunning = true
        Task {
            defer { isRunning = false }
            do {
                let data = try await Self.read(picked.get())
                let id = try await library.uploadFit(data)
                finished += 1
                onStored(id)
            } catch {
                problem = Self.describe(error)
            }
        }
    }

    private struct TooLarge: LocalizedError {
        var errorDescription: String? { "The file is too large. A ride can have at most 32 MB." }
    }

    private nonisolated static func read(_ url: URL) async throws -> Data {
        // Files outside the app are only readable in between.
        let isScoped = url.startAccessingSecurityScopedResource()
        defer { if isScoped { url.stopAccessingSecurityScopedResource() } }
        if let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize, size > maxBytes { throw TooLarge() }
        return try Data(contentsOf: url)
    }

    /// Without an answer nobody knows whether the ride was stored, and sending
    /// it again would store it twice.
    private static func describe(_ error: any Error) -> String {
        guard let error = error as? URLError else { return error.localizedDescription }
        let neverSent: Set<URLError.Code> = [
            .notConnectedToInternet, .cannotConnectToHost, .cannotFindHost, .dnsLookupFailed, .secureConnectionFailed,
        ]
        if neverSent.contains(error.code) { return "The ride was not uploaded. \(error.localizedDescription)" }
        return "The server did not answer, so the ride may or may not be stored. "
            + "Refresh the list and look for it before you upload it again."
    }
}

struct UploadButton: View {
    let library: FitLibrary
    let upload: RideUpload
    @Environment(AppModel.self) private var app
    @State private var isPicking = false

    var body: some View {
        @Bindable var upload = upload
        Button { isPicking = true } label: {
            if upload.isRunning {
                ProgressView()
            } else {
                Label("Upload FIT file", systemImage: "square.and.arrow.up")
            }
        }
        .disabled(upload.isRunning)
        .accessibilityLabel(upload.isRunning ? "Uploading" : "Upload FIT file")
        // iOS knows no type for .fit, so it only counts as data.
        .fileImporter(isPresented: $isPicking, allowedContentTypes: [.data]) { picked in
            let router = app.router
            upload.start(picked, library: library) { id in
                // Not when the athlete has gone on to something else.
                if router.tab == .activities, router[path: .activities].isEmpty { router.push(.activity(id)) }
            }
        }
        .problemAlert("Upload failed", $upload.problem)
    }
}
