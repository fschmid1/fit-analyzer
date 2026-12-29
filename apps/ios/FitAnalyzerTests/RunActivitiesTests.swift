import FitAPI
import FitStore
import Foundation
import Testing
import UIKit

@testable import FitAnalyzer

/// Live Activities that only exist on paper.
@MainActor
private final class PaperActivities: RunActivityCenter {
    var isEnabled = true
    private(set) var shown: [ShownRun] = []
    private(set) var started = 0
    private(set) var steps: [String] = []
    private(set) var announced: [CoachRunAttributes.ContentState.Phase] = []

    func start(_ attributes: CoachRunAttributes, _ state: CoachRunAttributes.ContentState, staleAt: Date) -> String? {
        started += 1
        shown.append(ShownRun(id: "\(started)", attributes: attributes, state: state))
        return "\(started)"
    }
    func update(_ id: String, _ state: CoachRunAttributes.ContentState, staleAt: Date) async {
        steps.append(state.step)
        change(id, state)
    }
    func announce(_ id: String, _ state: CoachRunAttributes.ContentState, title: String, text: String) async {
        announced.append(state.phase)
        change(id, state)
    }
    func end(_ id: String, _ state: CoachRunAttributes.ContentState?) async {
        if let state { change(id, state, isOver: true) } else { shown.removeAll { $0.id == id } }
    }
    private func change(_ id: String, _ state: CoachRunAttributes.ContentState, isOver: Bool = false) {
        shown = shown.map {
            $0.id == id ? ShownRun(id: id, attributes: $0.attributes, state: state, isOver: isOver) : $0
        }
    }
}

@MainActor
struct RunActivitiesTests {
    @MainActor private final class Phone { var isActive = true }

    private let signedIn: SignedInApp
    private let center = PaperActivities()
    private let phone = Phone()
    private let notifications = NotificationCenter()
    private var app: AppModel { signedIn.app }
    private var server: ScriptedServer.Script { signedIn.server }

    init() async throws {
        signedIn = try await SignedInApp()
        app.features = [makeFeature()]
        server["GET history/t"] = history([])
    }

    private func makeFeature() -> RunActivities {
        RunActivities(app, center: center, notifications: notifications) { [phone] in phone.isActive }
    }

    private func leave() {
        notifications.post(name: UIApplication.willResignActiveNotification, object: nil)
        phone.isActive = false
    }

    private func comeBack() async {
        phone.isActive = true
        await app.updateFeatures(.active)
    }

    private func history(_ messages: [(String, String)], active: String? = nil) -> ScriptedServer.Answer {
        let now = "2026-12-29T07:00:00.000Z"
        let list = messages.map { #"{"id":"\#($0.0)","role":"\#($0.1)","content":"x","createdAt":"\#(now)"}"# }
        return .json(
            200,
            """
            {"threadId":"t","thread":{"id":"t","name":"Base plan","activityId":"general","createdAt":"\(now)",
             "updatedAt":"\(now)","messageCount":0,"contextTokens":0},"messages":[\(list.joined(separator: ","))],
             "updatedAt":"\(now)","nextCursor":null,"hasMore":false,"total":\(messages.count),
             "activeStreamId":\(active.map { "\"\($0)\"" } ?? "null")}
            """)
    }

    private func ride(_ status: String?) -> ScriptedServer.Answer {
        .json(
            200,
            """
            {"id":"r","date":"2026-12-28","summary":{"date":"2026-12-28","totalTimerTime":60},"records":[],"laps":[],
             "intervals":[],"intervalMinutes":"","customRanges":[],"createdAt":"2026-12-28T12:00:00.000Z",
             "analysisStatus":\(status.map { "\"\($0)\"" } ?? "null")}
            """)
    }

    private let word = #"{"type":"TEXT_MESSAGE_CONTENT","messageId":"m","delta":"Ride"}"#
    private let start = #"{"type":"TEXT_MESSAGE_START","messageId":"m"}"#
    private let finished = #"{"type":"RUN_FINISHED","finishReason":"stop"}"#

    private func ask() async throws -> ChatModel {
        let chat = try signedIn.connection().coach.chat("t")
        await chat.open()
        server["POST chat"] = .run([start, word], finished: false)
        chat.composer.text = "How?"
        chat.send()
        try await wait("The reply starts") { chat.reply?.text == "Ride" }
        return chat
    }

    @Test func startsOneActivityForARunThatIsLeft() async throws {
        leave()
        #expect(center.started == 0)
        phone.isActive = true
        let chat = try await ask()
        #expect(center.started == 0)
        leave()
        leave()
        #expect(center.started == 1)
        let run = try #require(center.shown.first)
        #expect(run.attributes.title == "Base plan")
        #expect(DeepLink(url: run.attributes.url) == .thread("t"))
        try await wait("It says what the coach does") { center.steps.contains("Writing") }
        #expect(chat.isRunning)
        try await app.signOut()
        #expect(center.shown.isEmpty)
    }

    @Test func showsNothingWhenTheAthleteTurnedItOff() async throws {
        center.isEnabled = false
        _ = try await ask()
        leave()
        #expect(center.started == 0)
        try await app.signOut()
    }

    @Test func aStoppedReplyThatIsLookedAtEndsTheActivity() async throws {
        let chat = try await ask()
        leave()
        app.router.open(.thread("t"))
        await comeBack()
        #expect(center.shown.count == 1)
        let stream = try #require(server.keys.first { $0.hasPrefix("POST chat") })
        #expect(stream == "POST chat")
        // The run is stopped in the app.
        let question = try #require(chat.going?.question)
        server["GET history/t"] = history([(question, "user"), ("m", "assistant")])
        await chat.stop()
        if chat.isRunning {
            let key = try #require(server.keys.last { $0.hasPrefix("DELETE chat/") })
            server[key] = .json(200, #"{"cancelled":true}"#)
            await chat.stop()
        }
        try await wait("It is gone") { center.shown.isEmpty }
        #expect(center.announced.isEmpty)
    }

    /// The app was launched anew, and the thread tells what became of the run.
    @Test(arguments: ["assistant", "user"])
    func anEarlierActivityLearnsHowItEnded(last: String) async throws {
        _ = center.start(
            CoachRunAttributes(subject: .reply(thread: "t", question: "q"), title: "T", startedAt: .now),
            .init(step: "Thinking"), staleAt: .now)
        server["GET history/t"] = history([("q", "user")] + (last == "user" ? [] : [("m", last)]))
        await comeBack()
        try await wait("It has ended") { center.shown.first?.state.phase == (last == "user" ? .failed : .done) }
        #expect(center.announced.isEmpty)

        app.router.open(.thread("t"))
        try await wait("Seen, it goes") { center.shown.isEmpty }
        #expect(server.keys.allSatisfy { $0.hasPrefix("GET") })
    }

    @Test func aResultLeftBehindLeavesTheDynamicIsland() async throws {
        let run = CoachRunAttributes(subject: .reply(thread: "t", question: "q"), title: "Base plan", startedAt: .now)
        let id = try #require(center.start(run, .init(step: "Writing"), staleAt: .now))
        await center.announce(id, .init(phase: .done), title: "", text: "")
        await comeBack()
        #expect(center.shown.map(\.isOver) == [true])
        #expect(center.shown.map(\.state.phase) == [.done])
        try await app.signOut()
    }

    @Test func offlineTheActivityWaits() async throws {
        _ = center.start(
            CoachRunAttributes(subject: .analysis(ride: "r"), title: "T", startedAt: .now), .init(), staleAt: .now)
        await comeBack()
        try await wait("It asks") { server.keys.contains("GET activities/r") || server.keys.contains("GET analyze/r") }
        #expect(center.shown.first?.state.phase == .running)
    }

    /// The screen of the ride no longer watches, and nothing may start a run.
    @Test func followsAnAnalysisWithoutStartingOne() async throws {
        let coach = try signedIn.connection().coach
        coach.noteAnalysis(of: "r", title: "Ride", isRunning: true)
        server["GET analyze/r"] = .run([start, word, finished])
        leave()
        #expect(center.started == 1)
        try await wait("The result shows") { center.announced == [.done] }
        #expect(server.keys.allSatisfy { $0.hasPrefix("GET") })
        await app.features[0].forgetAccount()
    }

    @Test func anAnalysisThatWasOverBeforeShowsNothing() async throws {
        try signedIn.connection().coach.noteAnalysis(of: "r", title: "Ride", isRunning: true)
        server["GET analyze/r"] = .json(404, #"{"error":"No analysis is running"}"#)
        server["GET activities/r"] = ride("done")
        leave()
        try await wait("It goes again") { center.started == 1 && center.shown.isEmpty }
        #expect(center.announced.isEmpty)
    }
}
