import SwiftUI
import UIKit

/// A file written only to be shared, in a folder of its own so that its name is
/// free to be what the recipient sees.
struct ExportedFile: Identifiable, Equatable {
    let id = UUID()
    let url: URL

    @MainActor func delete() { try? FileManager.default.removeItem(at: url.deletingLastPathComponent()) }
}

/// The files one sign-in has written to share. The share sheet deletes each of
/// them; whatever is left goes with the sign-in, or at the next launch.
@MainActor
final class ExportedFiles {
    static let defaultFolder = URL.temporaryDirectory.appending(path: "Export", directoryHint: .isDirectory)

    private let folder: URL
    private var isClosed = false

    /// Deletes what an earlier launch may have left in `folder`.
    init(folder: URL = ExportedFiles.defaultFolder) {
        self.folder = folder
        deleteAll()
    }

    func write(_ data: Data, name: String) throws -> ExportedFile {
        // The answer to a request of an account that is no longer signed in.
        guard !isClosed else { throw CancellationError() }
        let own = folder.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: own, withIntermediateDirectories: true)
        let file = ExportedFile(url: own.appending(path: name))
        do {
            try data.write(to: file.url, options: .completeFileProtection)
        } catch {
            file.delete()
            throw error
        }
        return file
    }

    /// Deletes everything and takes no more, for the end of the sign-in.
    func close() {
        isClosed = true
        deleteAll()
    }

    private func deleteAll() { try? FileManager.default.removeItem(at: folder) }
}

extension View {
    /// Shares a file and deletes it when the sheet has closed, which `ShareLink`
    /// would not tell.
    func shareSheet(_ file: Binding<ExportedFile?>) -> some View {
        sheet(item: file) { ShareSheet(file: $0).presentationDetents([.medium, .large]) }
    }
}

/// Deletes the file when it is taken down, and not in the completion handler:
/// iOS does not call that when the sheet is swiped away. The sheet stays while
/// an activity or a share extension works, and goes after it has reported back.
private struct ShareSheet: UIViewControllerRepresentable {
    let file: ExportedFile

    func makeCoordinator() -> ExportedFile { file }

    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: [file.url], applicationActivities: nil)
    }

    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}

    static func dismantleUIViewController(_ controller: UIActivityViewController, coordinator: ExportedFile) {
        coordinator.delete()
    }
}
