import FitAPI
import FitCore
import FitStore
import Foundation
import Observation

/// Everything about the coach that outlives a screen: the threads, the models
/// and the open chats. There is one per connection.
@MainActor @Observable
final class CoachStore {
    /// Nil until the list has been read once, from the cache or the server.
    private(set) var threads: [TrainerThread]?
    private(set) var catalog = ModelCatalog()
    private(set) var defaultModel: String?
    private(set) var favorites: [String] = []
    /// Whether the one-time setup is done; nil until the settings are read.
    private(set) var isOnboarded: Bool?
    /// Threads that are being summarised.
    private(set) var compacting: Set<String> = []
    /// Whether the coach tab has opened a chat by itself since the launch.
    @ObservationIgnored var hasOpenedChat = false

    @ObservationIgnored let images: AttachmentImages
    /// Set by the owner: what a tool of the coach changes outside the chat.
    @ObservationIgnored var onToolFinished: (UIToolCall) -> Void = { _ in }

    @ObservationIgnored let library: FitLibrary
    @ObservationIgnored private let client: APIClient
    @ObservationIgnored private let runs: CoachRuns
    @ObservationIgnored private let exports: ExportedFiles
    @ObservationIgnored private var chats: [String: ChatModel] = [:]
    /// Rides whose analysis was going when their screen last knew, and what a
    /// Live Activity says about them.
    @ObservationIgnored private var analyses: [String: CoachRunAttributes] = [:]
    @ObservationIgnored private var favoritesSave: Task<Void, any Error>?
    private static let keptChats = 8

    init(client: APIClient, library: FitLibrary, runs: CoachRuns, exports: ExportedFiles) {
        self.client = client
        self.library = library
        self.runs = runs
        self.exports = exports
        images = AttachmentImages(client: client)
    }

    /// Ends everything here for good, for a sign-out.
    func reset() {
        for chat in chats.values { chat.detach() }
        chats = [:]
        analyses = [:]
        images.reset()
        threads = nil
        defaultModel = nil
        favorites = []
        isOnboarded = nil
        hasOpenedChat = false
    }

    func chat(_ id: String) -> ChatModel {
        if let chat = chats[id] { return chat }
        if chats.count >= Self.keptChats { chats = chats.filter { !$0.value.isDisposable } }
        let chat = ChatModel(id: id, client: client, library: library, runs: runs, images: images) { [weak self] in
            self?.onToolFinished($0)
        }
        chats[id] = chat
        return chat
    }

    // MARK: - Runs

    /// Notes that the analysis of a ride begins or ends. One whose screen went
    /// away is still going.
    func noteAnalysis(of ride: String, title: String, isRunning: Bool) {
        guard isRunning else { return analyses[ride] = nil }
        if analyses[ride] == nil {
            analyses[ride] = CoachRunAttributes(subject: .analysis(ride: ride), title: title, startedAt: .now)
        }
    }

    /// The runs going on, as far as the app knows.
    var runsGoing: [CoachRunAttributes] {
        analyses = analyses.filter { $0.value.startedAt > .now - CoachRunAttributes.longestRun }
        return analyses.values
            + chats.values.compactMap { chat in
                chat.going.map {
                    CoachRunAttributes(
                        subject: .reply(thread: chat.id, question: $0.question), title: chat.thread?.name ?? "Chat",
                        startedAt: $0.startedAt)
                }
            }
    }

    // MARK: - Reading

    var threadsSource: ScreenSource<[TrainerThread]> {
        ScreenSource { [self] in
            let cached = await library.cached(.threads(TrainerThread.generalActivityId))
            if threads == nil { threads = cached?.value }
            return cached
        } refresh: { [self] in
            let fresh = try await library.refreshThreads()
            threads = fresh.value
            return fresh
        }
    }

    func loadSettings() async {
        async let settings = client.send(API.Me.settings())
        async let models = client.send(API.Trainer.models())
        if let models = try? await models.models, !models.isEmpty { catalog.models = models }
        do {
            let settings = try await settings
            defaultModel = settings.coachModel.coachModel
            if favoritesSave == nil { favorites = settings.favoriteModels }
            isOnboarded = settings.coachOnboarded
        } catch {
            guard !Task.isCancelled else { return }
            // Without settings, a fresh chat beats showing the setup again.
            isOnboarded = isOnboarded ?? true
        }
    }

    func activeModel(of thread: TrainerThread?) -> String {
        catalog.activeModel(thread: thread?.coachModel, default: defaultModel)
    }

    // MARK: - Threads

    /// A thread nobody has written in: the last one there is, or a new one.
    func freshThread() async throws -> TrainerThread {
        let list = try await library.refreshThreads().value
        threads = list
        if let unused = list.last(where: { $0.messageCount == 0 && chat($0.id).isDisposable }) { return unused }
        return try await createThread()
    }

    func createThread(name: String? = nil, model: String? = nil) async throws -> TrainerThread {
        let name = name ?? (threads ?? []).nextThreadName
        let thread = try await client.send(
            API.Trainer.createThread(TrainerThread.generalActivityId, name: name, coachModel: model)
        ).thread
        // The server records the setup as done with the first thread.
        isOnboarded = true
        add(thread)
        return thread
    }

    func rename(_ thread: TrainerThread, to name: String) async throws {
        _ = try await client.send(API.Trainer.renameThread(thread.id, name: name))
        change(thread) { $0.name = name }
    }

    func setModel(_ model: String, of thread: TrainerThread) async throws {
        _ = try await client.send(API.Trainer.setThreadModel(thread.id, coachModel: model))
        change(thread) { $0.coachModel = model }
    }

    func delete(_ thread: TrainerThread) async throws {
        try await library.deleteThread(thread.id)
        threads?.removeAll { $0.id == thread.id }
        chats.removeValue(forKey: thread.id)?.detach()
    }

    func fork(_ thread: TrainerThread) async throws -> TrainerThread {
        let copy = try await client.send(API.Trainer.fork(thread.id)).thread
        add(copy)
        return copy
    }

    /// The thread as a Markdown file to share.
    func export(_ thread: TrainerThread) async throws -> ExportedFile {
        let response = try await client.send(API.Trainer.exportThread(thread.id))
        let name = exportFilename(contentDisposition: response.contentDisposition) ?? "thread-\(thread.id).md"
        return try exports.write(response.data, name: name)
    }

    private func add(_ thread: TrainerThread) {
        // A thread about a ride is not in the coach's list.
        guard thread.activityId == TrainerThread.generalActivityId else { return }
        threads = (threads ?? []).filter { $0.id != thread.id } + [thread]
    }

    private func change(_ thread: TrainerThread, _ change: (inout TrainerThread) -> Void) {
        if let index = threads?.firstIndex(where: { $0.id == thread.id }) { change(&threads![index]) }
        if let chat = chats[thread.id], var open = chat.thread {
            change(&open)
            chat.update(open)
        }
    }

    // MARK: - Compaction

    /// Makes a copy with the older messages summarised, which takes the coach a
    /// while. Nil when there is nothing to summarise yet.
    func compact(_ thread: TrainerThread) async throws -> TrainerThread? {
        guard compacting.insert(thread.id).inserted else { return nil }
        defer { compacting.remove(thread.id) }
        do {
            let result = try await client.send(API.Trainer.compact(thread.id))
            guard result.compacted else { return nil }
            add(result.thread)
            return result.thread
        } catch let error as URLError {
            // The connection is gone, not the work.
            await compactionEnd(of: thread.id)
            _ = try? await threadsSource.refresh()
            throw error
        }
    }

    /// Shows a compaction that was started elsewhere for as long as it takes.
    func followCompaction(of threadId: String) async {
        guard !compacting.contains(threadId),
            (try? await client.send(API.Trainer.compactionStatus(threadId)).running) == true,
            compacting.insert(threadId).inserted
        else { return }
        defer { compacting.remove(threadId) }
        await compactionEnd(of: threadId)
        _ = try? await threadsSource.refresh()
    }

    private func compactionEnd(of threadId: String) async {
        var failures = 0
        while failures < 5, !Task.isCancelled {
            do {
                guard try await client.send(API.Trainer.compactionStatus(threadId)).running else { return }
                failures = 0
            } catch {
                failures += 1
            }
            try? await Task.sleep(for: .seconds(1))
        }
    }

    // MARK: - Favourites

    func toggleFavorite(_ model: String) async throws {
        if favorites.contains(model) { favorites.removeAll { $0 == model } } else { favorites.append(model) }
        // One after the other, so that the last state is the one that is kept.
        let previous = favoritesSave
        let save = Task { [self] in
            _ = await previous?.result
            _ = try await client.send(API.Me.updateSettings(UserSettingsPatch(favoriteModels: favorites)))
        }
        favoritesSave = save
        do {
            try await save.value
            if favoritesSave == save { favoritesSave = nil }
        } catch {
            if favoritesSave == save {
                favoritesSave = nil
                if favorites.contains(model) { favorites.removeAll { $0 == model } } else { favorites.append(model) }
            }
            throw error
        }
    }
}
