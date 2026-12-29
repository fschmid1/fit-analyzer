import FitAPI
import FitStore
import SwiftUI

struct CoachScreen: View {
    let library: FitLibrary

    var body: some View {
        CachedScreen(
            source: ScreenSource {
                await library.cached(.threads(TrainerThread.generalActivityId))
            } refresh: {
                try await library.refreshThreads()
            },
            empty: {
                $0.isEmpty
                    ? EmptyNote(
                        title: "No chats", icon: "bubble.left",
                        detail: "Chats with the coach are removed after a day without a message.")
                    : nil
            }
        ) { threads in
            List(threads) { thread in
                NavigationLink(value: Route.thread(thread.id)) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(thread.name).font(.headline)
                        Text("^[\(thread.messageCount) message](inflect: true)").font(.subheadline).foregroundStyle(.secondary)
                    }
                }
            }
        }
        .navigationTitle("Coach")
    }
}

/// Stored messages, plus the reply the coach is writing right now. Sending is
/// Phase 2.
struct ThreadScreen: View {
    let library: FitLibrary
    let runs: CoachRuns
    let id: String

    var body: some View {
        CachedScreen(
            source: ScreenSource {
                guard var cached = await library.cached(.history(id)) else { return nil }
                // The run may be long over; only the server knows.
                cached.value.activeStreamId = nil
                return cached
            } refresh: {
                try await library.refreshHistory(id)
            }
        ) { history in
            ThreadMessages(library: library, runs: runs, loaded: history)
        }
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct ThreadMessages: View {
    let library: FitLibrary
    let runs: CoachRuns
    let loaded: TrainerChatHistory
    /// The history after a run that was watched here.
    @State private var reloaded: TrainerChatHistory?
    @State private var reply: CoachReply?
    @State private var problem: String?

    private var history: TrainerChatHistory { reloaded ?? loaded }

    var body: some View {
        List {
            ForEach(history.messages) { message in
                section(message.role == .user ? "You" : "Coach", message.content)
            }
            if let reply {
                Section("Coach") {
                    if !reply.text.isEmpty { MarkdownText(markdown: reply.text) }
                    if reply.outcome == nil { ProgressView() }
                    if case .failed(let message) = reply.outcome { Text(message).foregroundStyle(.red) }
                }
            }
            if let problem { Text(problem).foregroundStyle(.secondary) }
        }
        .defaultScrollAnchor(.bottom)
        .navigationTitle(history.thread.name)
        .onChange(of: loaded) { reloaded = nil }
        .task(id: loaded.activeStreamId) { await watch() }
    }

    private func section(_ title: String, _ text: String) -> some View {
        Section(title) { MarkdownText(markdown: text) }
    }

    private func watch() async {
        problem = nil
        guard let streamId = loaded.activeStreamId else {
            reply = nil
            return
        }
        var latest = CoachReply()
        reply = latest
        do {
            for try await event in runs.attach(streamId: streamId) {
                latest.apply(event)
                reply = latest
            }
        } catch {
            problem = error.localizedDescription
        }
        guard !Task.isCancelled else { return }
        if case .failed = latest.outcome { return }
        // The server has stored the reply by the time the run is over.
        if let fresh = try? await library.refreshHistory(loaded.threadId) {
            reloaded = fresh.value
            if fresh.value.activeStreamId == nil {
                reply = nil
                problem = nil
            }
        }
    }
}
