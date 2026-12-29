import FitAPI
import FitCore
import SwiftUI

/// The chats with the coach. Opening the tab for the first time goes straight
/// into an unused chat, and so does a text to discuss.
struct CoachScreen: View {
    let coach: CoachStore

    @Environment(AppModel.self) private var app
    @State private var actions = ThreadActions()
    @State private var draftProblem: String?

    var body: some View {
        CachedScreen(
            source: coach.threadsSource,
            empty: { _ in
                coach.threads?.isEmpty == true && coach.isOnboarded == true
                    ? EmptyNote(
                        title: "No chats", icon: "bubble.left",
                        detail: "Chats with the coach are removed after a day without a message.")
                    : nil
            }
        ) { _ in
            let threads = coach.threads ?? []
            if !threads.isEmpty {
                list(threads)
            } else if coach.isOnboarded == false, app.router.chatDraft == nil {
                OnboardingScreen(coach: coach, complete: finishSetup)
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .navigationTitle("Coach")
        .toolbar {
            if coach.threads != nil, coach.isOnboarded == true || coach.threads?.isEmpty == false {
                Button("New chat", systemImage: "square.and.pencil") {
                    let router = app.router
                    actions.run { open(try await coach.createThread(), in: router) }
                }
            }
        }
        .threadActions(actions, coach: coach)
        .task(id: app.signIns) { await coach.loadSettings() }
        .task(id: Opening(draft: app.router.chatDraft, isReady: isReady)) { await openChat() }
        .alert(
            "Could not start a chat", isPresented: Binding { draftProblem != nil } set: { if !$0 { draftProblem = nil } }
        ) {
            Button("Discard", role: .cancel) { app.router.chatDraft = nil }
            Button("Try again") { Task { await openChat() } }
        } message: {
            Text(draftProblem ?? "")
        }
    }

    private func list(_ threads: [TrainerThread]) -> some View {
        // The latest on top.
        List(threads.reversed()) { thread in
            HStack(spacing: 0) {
                NavigationLink(value: Route.thread(thread.id)) { ThreadRow(thread: thread) }
                    .contextMenu { menu(thread) }
                if coach.compacting.contains(thread.id) {
                    ProgressView().frame(width: 44, height: 44).accessibilityLabel("Compacting \(thread.name)")
                } else {
                    Menu {
                        menu(thread)
                    } label: {
                        Image(systemName: "ellipsis").foregroundStyle(Color.secondary).frame(width: 44, height: 44)
                            .contentShape(.rect)
                    }
                    .buttonStyle(.borderless)
                    .accessibilityLabel("Actions for \(thread.name)")
                }
            }
        }
    }

    private func menu(_ thread: TrainerThread) -> some View {
        ThreadMenu(thread: thread, coach: coach, actions: actions) { [router = app.router] in open($0, in: router) }
    }

    // MARK: - Opening chats

    private struct Opening: Hashable {
        let draft: String?
        let isReady: Bool
    }

    private var isReady: Bool { coach.threads != nil && coach.isOnboarded != nil }

    private func openChat() async {
        let router = app.router
        if let draft = router.chatDraft {
            do {
                let thread = try await coach.freshThread()
                // Another text may have come in the meantime.
                guard router.chatDraft == draft, !Task.isCancelled else { return }
                coach.chat(thread.id).composer.text = draft
                router.chatDraft = nil
                coach.hasOpenedChat = true
                open(thread, in: router)
            } catch {
                if !Task.isCancelled { draftProblem = error.localizedDescription }
            }
        } else if isReady, !coach.hasOpenedChat {
            if coach.isOnboarded == false {
                // The setup comes first for an athlete who never did it. The
                // list may be an old one from the cache.
                guard (try? await coach.threadsSource.refresh()) != nil, coach.threads?.isEmpty == false else { return }
            }
            coach.hasOpenedChat = true
            // Without a connection the list is still worth reading.
            guard let thread = try? await coach.freshThread(), !Task.isCancelled else { return }
            open(thread, in: router)
        }
    }

    /// `router` is the one from before the request: another account that signs
    /// in meanwhile gets its own.
    private func open(_ thread: TrainerThread, in router: Router) {
        guard router[path: .coach].isEmpty else { return }
        router[path: .coach] = [.thread(thread.id)]
    }

    private func finishSetup(prompt: String, model: String?) async throws {
        let router = app.router
        let thread = try await coach.createThread(name: "Cycling Coach Plan", model: model)
        let chat = coach.chat(thread.id)
        chat.composer.text = prompt
        chat.send()
        coach.hasOpenedChat = true
        open(thread, in: router)
    }
}

private struct ThreadRow: View {
    let thread: TrainerThread

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(thread.name).font(.headline).lineLimit(2)
            Text(
                thread.messageCount == 0
                    ? "0 messages" : "^[\(thread.messageCount) message](inflect: true) · \(thread.contextSize) tokens"
            )
            .font(.subheadline)
            .foregroundStyle(.secondary)
        }
        .accessibilityElement(children: .combine)
    }
}
