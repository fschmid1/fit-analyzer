import FitAPI
import FitStore
import Foundation
import Testing

@testable import FitAnalyzer

private let now = "2026-12-29T07:00:00.000Z"

@MainActor
struct IntentTests {
    private let test: TestApp
    private let defaults: UserDefaults
    private var questions: CoachQuestions { CoachQuestions(app: test.app, defaults: defaults) }
    private var runs: Int { test.server.bodies("POST chat").count }

    init() async throws {
        test = try TestApp()
        defaults = try #require(UserDefaults(suiteName: UUID().uuidString))
        let thread = """
            {"id":"t","name":"Thread 1","activityId":"general","createdAt":"\(now)","updatedAt":"\(now)",
             "messageCount":0,"contextTokens":10}
            """
        test.server["GET threads/general"] = .json(200, #"{"threads":[\#(thread)]}"#)
        test.server["POST chat"] = .run([#"{"type":"RUN_FINISHED","finishReason":"stop"}"#])
        await test.app.start()
        try await test.signIn("alex")
    }

    @Test func withoutASignInEveryIntentSaysSo() async throws {
        try await test.expire()
        await #expect(throws: IntentProblem.self) { try await test.app.connectionForIntent() }
        try await test.app.signOut()
        await #expect(throws: IntentProblem.self) { try await test.app.connectionForIntent() }
    }

    @Test func aRepeatedIntentAsksOnce() async throws {
        let connection = try test.connection()
        async let first: Void = questions.ask("How was my week?", in: connection)
        async let second: Void = questions.ask("How was my week? ", in: connection)
        _ = await (first, second)
        try await wait("It is sent") { runs == 1 }
        #expect(test.app.router[path: .coach] == [.thread("t")])
        // As in another launch, where nothing but the settings is left.
        test.app.router.open(.plan(date: nil))
        await questions.ask("How was my week?", in: connection)
        #expect(test.app.router.tab == .coach)
        #expect(test.app.router[path: .coach] == [.thread("t")])
        #expect(test.app.router.chatDraft == nil)
        #expect(runs == 1)
        // Later it is a new question.
        try await wait("The run ends") { !connection.coach.chat("t").isRunning }
        await questions.ask("How was my week?", in: connection, now: .now + 600)
        try await wait("It is sent again") { runs == 2 }
    }

    @Test func behindTheAppLockAQuestionWaitsAndIsSentOnce() async throws {
        let lock = await TestApp.closedLock()
        let connection = try test.connection()
        for _ in 0..<2 { questions.askWhenUnlocked("How?", in: connection, lock: lock) }
        try await Task.sleep(for: .milliseconds(50))
        #expect(runs == 0)
        #expect(!test.server.keys.contains("GET threads/general"))
        await lock.unlock()
        try await wait("It is sent") { runs == 1 }
        try await wait("The run ends") { !connection.coach.chat("t").isRunning }
        #expect(runs == 1)
    }

    @Test func aQuestionOfAnAccountThatIsGoneIsNotSent() async throws {
        let lock = await TestApp.closedLock()
        questions.askWhenUnlocked("How?", in: try test.connection(), lock: lock)
        try await test.app.signOut()
        lock.nothingToProtect()
        try await Task.sleep(for: .milliseconds(50))
        #expect(runs == 0)
        #expect(test.app.router.chatDraft == nil)
    }

    @Test func anEmptyQuestionOnlyOpensTheChat() async throws {
        await questions.ask("  ", in: try test.connection())
        #expect(test.app.router[path: .coach] == [.thread("t")])
        #expect(runs == 0)
    }

    @Test func aQuestionThatCannotBeSentIsKept() async throws {
        test.server["GET threads/general"] = .offline
        await questions.ask("How?", in: try test.connection())
        #expect(test.app.router.tab == .coach)
        #expect(test.app.router.chatDraft == "How?")
        #expect(runs == 0)
    }

    @Test func todayComesFromTheSavedPlanWhenTheServerIsSilent() async throws {
        let library = try test.connection().library
        await #expect(throws: IntentProblem.self) { try await TodaysAnswer(library: library) }
        test.server["GET plan"] = .json(
            200, #"{"connected":true,"timezone":"Europe/Berlin","workouts":[],"today":"2026-12-29","targets":[]}"#)
        #expect(try await TodaysAnswer(library: library).text == "Nothing is planned for today.")
        test.server["GET plan"] = .held
        let answer = try await TodaysAnswer(library: library, limit: .milliseconds(50))
        #expect(answer.savedAt != nil)
        #expect(answer.text.contains("did not answer"))
    }

    @Test func aNoteSaysWhetherItWasSaved() async throws {
        let library = try test.connection().library
        func problem(until: Date? = nil) async -> String? {
            do {
                try await LogNoteIntent.save(" Tired ", .constraint, until: until, in: library)
                return nil
            } catch { return (error as? IntentProblem)?.text }
        }
        #expect(await problem()?.hasPrefix("The note was not saved.") == true)
        test.server["POST training-state/notes"] = .json(502, "bad gateway")
        #expect(await problem()?.contains("may or may not") == true)
        #expect(await problem(until: .now - 3 * 86_400)?.contains("already over") == true)
        test.server["POST training-state/notes"] = .json(
            201,
            """
            {"note":{"id":"n","type":"constraint","text":"Tired","untilDate":null,"writtenDate":"2026-12-29",
             "author":"athlete","weekKey":null,"createdAt":"\(now)","updatedAt":"\(now)"}}
            """)
        #expect(await problem() == nil)
        #expect(test.server.bodies("POST training-state/notes").last?.contains(#""text":"Tired""#) == true)
    }
}
