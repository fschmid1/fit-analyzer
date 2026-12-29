import SwiftUI
import Testing

@testable import FitAnalyzer

private let onePage = Data("# Chat".utf8)

@MainActor @Observable
private final class Shared { var file: ExportedFile? }

private struct Screen: View {
    @Bindable var shared: Shared
    var body: some View { Color.clear.shareSheet($shared.file) }
}

@MainActor
struct ExportedFilesTests {
    private let folder = temporaryFolder()

    @Test func deletingOneLeavesAnotherOfTheSameName() throws {
        let files = ExportedFiles(folder: folder)
        let first = try files.write(onePage, name: "Chat.md")
        let second = try files.write(onePage, name: "Chat.md")
        #expect(first.url.lastPathComponent == "Chat.md")
        first.delete()
        #expect(!FileManager.default.fileExists(atPath: first.url.path()))
        #expect(try Data(contentsOf: second.url) == onePage)
        files.close()
    }

    @Test func closingTheShareSheetDeletesTheFile() async throws {
        let shared = Shared()
        let scene = try #require(UIApplication.shared.connectedScenes.first { $0 is UIWindowScene } as? UIWindowScene)
        let window = UIWindow(windowScene: scene)
        let host = UIHostingController(rootView: Screen(shared: shared))
        window.rootViewController = host
        window.isHidden = false
        defer { window.isHidden = true }

        let file = try ExportedFiles(folder: folder).write(onePage, name: "Chat.md")
        shared.file = file
        try await wait("The sheet opens") { host.presentedViewController?.viewIfLoaded?.window != nil }
        #expect(FileManager.default.fileExists(atPath: file.url.path()))
        shared.file = nil
        try await wait("The file goes") { !FileManager.default.fileExists(atPath: file.url.path()) }
    }

    @Test func aLaunchDeletesWhatTheLastOneLeft() throws {
        let file = try ExportedFiles(folder: folder).write(onePage, name: "Chat.md")
        _ = ExportedFiles(folder: folder)
        #expect(!FileManager.default.fileExists(atPath: file.url.path()))
    }
}
