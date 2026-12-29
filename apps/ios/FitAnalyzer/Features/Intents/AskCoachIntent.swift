import AppIntents
import CryptoKit
import FitAPI
import Foundation

/// Opens a new chat and sends the question. That is what running this intent
/// means, so it needs no second tap; without a question only the chat opens.
struct AskCoachIntent: AppIntent {
    static let title: LocalizedStringResource = "Ask coach"
    static let description = IntentDescription(
        "Opens a new chat with your coach and sends your question. Without one, the chat opens for you to write.")
    static let authenticationPolicy = IntentAuthenticationPolicy.requiresAuthentication
    /// An answer takes the coach a while.
    static let openAppWhenRun = true

    @Parameter(title: "Question", inputOptions: .init(capitalizationType: .sentences, multiline: true))
    var question: String?

    static var parameterSummary: some ParameterSummary { Summary("Ask coach \(\.$question)") }

    @MainActor
    func perform() async throws -> some IntentResult {
        let app = AppModel.shared
        CoachQuestions(app: app).askWhenUnlocked(question ?? "", in: try await app.connectionForIntent())
        return .result()
    }
}

/// Sends a question to the coach once, however often iOS runs the intent for
/// it, because each time would be a paid run.
@MainActor
final class CoachQuestions: AccountFeature {
    /// Asking the same again within this time means the same question.
    static let repeatedWithin: TimeInterval = 120
    private static let key = "lastCoachQuestion"
    /// Questions for which a chat is being made right now.
    private static var inFlight: Set<String> = []

    private unowned let app: AppModel
    private let defaults: UserDefaults

    init(app: AppModel, defaults: UserDefaults = .standard) {
        self.app = app
        self.defaults = defaults
    }

    func update(_ connection: AppModel.Connection, _ moment: UpdateMoment) async {}
    func forgetAccount() async { last = nil }

    /// Written down before anything is sent, so that it also counts when iOS
    /// ends the app in between and runs the intent again.
    private struct Asked: Codable {
        /// The question itself has no place in the settings.
        let digest: String
        let at: Date
        /// Nil until there is one.
        var threadId: String?
    }

    /// Behind the app lock, the question waits and is sent once it opens.
    func askWhenUnlocked(_ question: String, in connection: AppModel.Connection, lock: AppLock = .shared) {
        lock.whenUnlocked { [self] in
            Task { if app.isCurrent(connection) { await ask(question, in: connection) } }
        }
    }

    func ask(_ question: String, in connection: AppModel.Connection, now: Date = .now) async {
        let question = question.trimmingCharacters(in: .whitespacesAndNewlines)
        // The coach tab otherwise opens a chat of its own.
        connection.coach.hasOpenedChat = true
        guard !question.isEmpty else {
            await open(connection) { _ in }
            return
        }
        let digest = SHA256.hash(data: Data("\(app.account ?? "")\n\(question)".utf8))
            .map { String(format: "%02x", $0) }.joined()
        if let last, last.digest == digest, now.timeIntervalSince(last.at) < Self.repeatedWithin {
            if let threadId = last.threadId {
                app.router.open(.thread(threadId))
            } else if Self.inFlight.contains(digest) {
                app.router.open(.coach)
            } else {
                // The app ended before there was a chat. Whether to send it is
                // up to the athlete now.
                app.router.discuss(question)
            }
            return
        }
        Self.inFlight.insert(digest)
        defer { Self.inFlight.remove(digest) }
        last = Asked(digest: digest, at: now)
        let hasSent = await open(connection) { thread in
            last = Asked(digest: digest, at: now, threadId: thread.id)
            let chat = connection.coach.chat(thread.id)
            chat.composer.text = question
            chat.send()
        }
        guard !hasSent else { return }
        last = nil
        // The coach tab says why there is no chat and keeps the question.
        if app.isCurrent(connection) { app.router.discuss(question) }
    }

    @discardableResult
    private func open(_ connection: AppModel.Connection, _ use: (TrainerThread) -> Void) async -> Bool {
        let router = app.router
        router.open(.coach)
        guard let thread = try? await connection.coach.freshThread(), app.isCurrent(connection) else { return false }
        use(thread)
        // Not when the athlete has gone on to something else.
        if router.tab == .coach, router[path: .coach].isEmpty { router.open(.thread(thread.id)) }
        return true
    }

    private var last: Asked? {
        get { defaults.data(forKey: Self.key).flatMap { try? JSONDecoder().decode(Asked.self, from: $0) } }
        set { defaults.set(newValue.flatMap { try? JSONEncoder().encode($0) }, forKey: Self.key) }
    }
}
