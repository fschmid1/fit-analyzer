import FitAPI
import FitCore
import SwiftUI

/// A chat with the coach, about everything or about one ride.
struct ThreadScreen: View {
    let coach: CoachStore
    let id: String

    @Environment(AppModel.self) private var app
    @Environment(\.scenePhase) private var scenePhase
    @State private var actions = ThreadActions()
    @State private var isPickingModel = false

    private var chat: ChatModel { coach.chat(id) }

    var body: some View {
        content
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { toolbar }
            .threadActions(actions, coach: coach) { _ in app.router.leave(.thread(id)) }
            .sheet(isPresented: $isPickingModel) {
                ModelPicker(coach: coach, activeModel: activeModel) { model in
                    guard let thread = chat.thread, model != activeModel else { return }
                    actions.run { try await coach.setModel(model, of: thread) }
                }
            }
            .task(id: app.signIns) {
                async let settings: Void = coach.loadSettings()
                async let compaction: Void = coach.followCompaction(of: id)
                await chat.open()
                _ = await (settings, compaction)
            }
            .onChange(of: scenePhase) { _, phase in
                if phase == .active { Task { await chat.refresh() } }
            }
    }

    @ViewBuilder private var content: some View {
        if chat.isGone {
            ContentUnavailableView {
                Label("This chat is gone", systemImage: "bubble.left.and.exclamationmark.bubble.right")
            } description: {
                Text("Chats with the coach are removed after a day without a message.")
            } actions: {
                Button("New chat") { startOver() }
            }
        } else if chat.isLoaded {
            ChatView(coach: coach, chat: chat, isTextOnlyModel: coach.catalog.isTextOnly(activeModel)) {
                ComposerBar(
                    composer: chat.composer, isRunning: chat.isRunning,
                    modelName: coach.catalog.name(of: activeModel),
                    isTextOnlyModel: coach.catalog.isTextOnly(activeModel), send: chat.send,
                    stop: { Task { await chat.stop() } }, pickModel: { isPickingModel = true })
            }
        } else if let problem = chat.loadProblem {
            ContentUnavailableView {
                Label("Could not load this", systemImage: "exclamationmark.triangle")
            } description: {
                Text(problem)
            } actions: {
                Button("Try again") { Task { await chat.open() } }
            }
        } else {
            ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private var activeModel: String { coach.activeModel(of: chat.thread) }

    @ToolbarContentBuilder private var toolbar: some ToolbarContent {
        if let thread = chat.thread, !chat.isGone {
            ToolbarItem(placement: .principal) {
                VStack(spacing: 0) {
                    Text(thread.name).font(.headline).lineLimit(1)
                    Text(status).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(.isHeader)
            }
            ToolbarItem(placement: .primaryAction) {
                if coach.compacting.contains(id) {
                    ProgressView().accessibilityLabel("Compacting")
                } else {
                    Menu("Thread actions", systemImage: "ellipsis.circle") {
                        Section("\(thread.contextSize) tokens · \(messageCount)") {
                            ThreadMenu(thread: thread, coach: coach, actions: actions, open: replace)
                        }
                    }
                }
            }
        }
    }

    private var status: String {
        switch chat.activity {
        case .sending: return "Sending…"
        case .responding: return "Responding…"
        case .idle:
            let provider = coach.catalog.provider(of: activeModel).map { " via \($0.label)" } ?? ""
            return "\(coach.catalog.name(of: activeModel))\(provider) · \(messageCount)"
        }
    }

    private var messageCount: String {
        let count = chat.transcript.total
        return "\(count) message\(count == 1 ? "" : "s")"
    }

    /// Shows a copy of this thread in its place.
    private func replace(with thread: TrainerThread) {
        // The athlete may have moved on while the copy was made.
        app.router.replace(.thread(id), with: .thread(thread.id))
    }

    /// Takes along what was written.
    private func startOver() {
        actions.run {
            let thread = try await coach.freshThread()
            coach.chat(thread.id).composer.take(from: chat.composer)
            replace(with: thread)
        }
    }
}

/// The messages with the composer below.
private struct ChatView<Bar: View>: View {
    let coach: CoachStore
    let chat: ChatModel
    let isTextOnlyModel: Bool
    @ViewBuilder let composer: Bar

    @State private var scroll = ChatScroll()
    @State private var deletingId: String?

    var body: some View {
        ScrollView {
            // Not lazy: only with the true height of every message can the
            // reader's place be kept, and they come in pages of 20.
            VStack(spacing: 16) {
                olderMessages
                if chat.transcript.messages.isEmpty, !chat.isRunning { emptyNote }
                ForEach(chat.transcript.messages.filter { $0.id != chat.liveMessageId }) { message in
                    ChatMessageRow(
                        message: message, reasoning: chat.reasoning[message.id],
                        canRetry: chat.transcript.question(for: message.id) != nil,
                        isTextOnlyModel: isTextOnlyModel, images: coach.images,
                        actions: ChatRowActions { id in
                            Task { await chat.retry(id) }
                        } delete: {
                            deletingId = $0
                        }
                    )
                    .equatable()
                }
                ChatReplyRow(chat: chat)
                outcome
            }
            .padding(.horizontal)
            .padding(.vertical, 12)
            .background { ChatScrollProbe(scroll: scroll) }
        }
        .scrollDismissesKeyboard(.interactively)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            VStack(spacing: 0) {
                if let problem = chat.loadProblem, let updatedAt = chat.updatedAt {
                    OfflineNote(problem: problem, updatedAt: updatedAt)
                }
                composer
            }
            .onGeometryChange(for: CGFloat.self) {
                $0.size.height
            } action: { _ in
                scroll.roomChanged()
            }
            .overlay(alignment: .topTrailing) { endButton }
        }
        .onGeometryChange(for: CGFloat.self) {
            $0.size.height - $0.safeAreaInsets.bottom
        } action: { _ in
            scroll.roomChanged()
        }
        .onAppear {
            scroll.onNearStart = { loadOlder() }
        }
        .onChange(of: chat.isRunning, initial: true) { _, isRunning in scroll.follow(isRunning) }
        .onChange(of: chat.sends) { scroll.scrollToEnd() }
        .alert("Delete message?", isPresented: Binding { deletingId != nil } set: { if !$0 { deletingId = nil } }) {
            Button("Cancel", role: .cancel) {}
            Button("Delete", role: .destructive) { [deletingId] in
                if let deletingId { Task { await chat.delete(deletingId) } }
            }
        } message: {
            Text("Are you sure you want to delete this message?")
        }
    }

    private func loadOlder(again: Bool = false) {
        guard chat.transcript.olderCursor != nil, !chat.isLoadingOlder, again || chat.olderProblem == nil else {
            return
        }
        Task { await chat.loadOlder { scroll.willGrowAtStart() } }
    }

    @ViewBuilder private var olderMessages: some View {
        if chat.transcript.olderCursor != nil {
            Group {
                if let problem = chat.olderProblem {
                    Button("\(problem) · Tap to retry") { loadOlder(again: true) }
                } else if chat.isLoadingOlder {
                    ProgressView().accessibilityLabel("Loading earlier messages")
                } else {
                    Button("Show older messages") { loadOlder() }
                }
            }
            .font(.footnote)
            .foregroundStyle(.secondary)
            .frame(minHeight: 44)
        }
    }

    private var emptyNote: some View {
        ContentUnavailableView(
            "Ask your trainer anything", systemImage: "bubble.left.and.text.bubble.right",
            description: Text("The coach knows your rides, your plan and your health data.")
        )
        .padding(.top, 60)
    }

    @ViewBuilder private var outcome: some View {
        if let problem = chat.problem {
            Label(problem, systemImage: "exclamationmark.triangle")
                .font(.footnote)
                .foregroundStyle(.red)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        if chat.hasNoReply {
            Text("The coach did not reply. Retry your message to ask again.")
                .font(.footnote)
                .foregroundStyle(.secondary)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        if chat.canAskAgain, let last = chat.transcript.messages.last {
            Button("Retry", systemImage: "arrow.clockwise") { Task { await chat.retry(last.id) } }
                .buttonStyle(.bordered)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        }
    }

    @ViewBuilder private var endButton: some View {
        if !scroll.isAtEnd {
            Button {
                scroll.scrollToEnd(animated: true)
            } label: {
                Image(systemName: "arrow.down").font(.body.weight(.semibold)).frame(width: 44, height: 44)
                    .background(.regularMaterial, in: .circle)
                    .overlay { Circle().strokeBorder(.quaternary) }
            }
            .accessibilityLabel("Scroll to the end")
            .padding(.trailing, 16)
            .offset(y: -52)
        }
    }
}

extension Router {
    /// Puts another screen in the place of the last one, if that is still `route`.
    func replace(_ route: Route, with other: Route) {
        guard self[path: tab].last == route else { return }
        self[path: tab][self[path: tab].count - 1] = other
    }

    /// Goes back from a screen, if it is still the last one.
    func leave(_ route: Route) {
        if self[path: tab].last == route { self[path: tab].removeLast() }
    }
}
