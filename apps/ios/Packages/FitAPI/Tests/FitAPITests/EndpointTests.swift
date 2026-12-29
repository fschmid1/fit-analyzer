import Foundation
import Testing

@testable import FitAPI

/// Checks every endpoint against the server's route table, and against requests
/// the server really answered.
@Suite struct EndpointTests {
    /// Routes the app has no endpoint for, and why.
    static let excludedRoutes: [String: String] = [
        "POST /api/activities": "takes rides parsed by the web app; the app sends the FIT file",
        "POST /api/health-auto-export": "called by the Health Auto Export app with its own key",
        "GET /api/strava/webhook": "called by Strava",
        "POST /api/strava/webhook": "called by Strava",
        "POST /api/wahoo/webhook": "called by Wahoo",
        "GET /api/strava/connect": "browser flow",
        "GET /api/strava/callback": "browser flow",
        "GET /api/wahoo/connect": "browser flow",
        "GET /api/wahoo/callback": "browser flow",
        "GET /api/google/connect": "browser flow",
        "GET /api/google/callback": "browser flow",
        "PATCH /api/google/timezone": "same as PATCH /api/me/training-timezone",
    ]

    static func allEndpoints() throws -> [AnyEndpoint] {
        let intervals = UpdateIntervalsBody(intervals: [], intervalMinutes: "", customRanges: [])
        let attachment = API.Trainer.uploadAttachment(
            Data(), name: "a", mediaType: "image/png", width: 1, height: 1)
        return [
            try AnyEndpoint(API.Activities.list()),
            try AnyEndpoint(API.Activities.get("a")),
            try AnyEndpoint(API.Activities.uploadFit(Data())),
            try AnyEndpoint(API.Activities.updateIntervals("a", intervals)),
            try AnyEndpoint(API.Activities.delete("a")),
            try AnyEndpoint(API.Activities.stravaDescription("a")),
            try AnyEndpoint(API.Activities.publishStravaDescription("a")),
            try AnyEndpoint(API.Activities.removeStravaDescription("a", force: true)),
            try AnyEndpoint(API.Sessions.list()),
            try AnyEndpoint(API.Heatmap.get(start: "2026-01-01", end: "2026-01-02")),
            try AnyEndpoint(API.Health.stats(start: "2026-01-01", end: "2026-01-02")),
            try AnyEndpoint(API.Coach.checkins()),
            try AnyEndpoint(API.Coach.checkin("a")),
            try AnyEndpoint(API.Coach.unreadCount()),
            try AnyEndpoint(API.Coach.markRead("a")),
            try AnyEndpoint(API.Coach.dismiss("a")),
            try AnyEndpoint(API.Coach.markAllRead()),
            try AnyEndpoint(API.TrainingState.notes()),
            try AnyEndpoint(API.TrainingState.createNote(.init(type: .feedback, text: "a"))),
            try AnyEndpoint(API.TrainingState.updateNote("a", .init(text: "a"))),
            try AnyEndpoint(API.TrainingState.deleteNote("a")),
            try AnyEndpoint(API.TrainingState.refreshLog()),
            try AnyEndpoint(API.Plan.get()),
            try AnyEndpoint(API.Plan.getAround("2026-01-01")),
            try AnyEndpoint(API.Plan.refresh()),
            try AnyEndpoint(API.Today.get()),
            try AnyEndpoint(API.Trainer.chat(ChatRequest(threadId: "a", message: ChatUserMessage(text: "a")))),
            try AnyEndpoint(API.Trainer.attach("a")),
            try AnyEndpoint(API.Trainer.cancelRun("a")),
            try AnyEndpoint(API.Trainer.analyze("a", regenerate: true)),
            try AnyEndpoint(API.Trainer.attachAnalysis("a")),
            try AnyEndpoint(API.Trainer.stopAnalysis("a")),
            try AnyEndpoint(API.Trainer.models()),
            try AnyEndpoint(API.Trainer.threads("a")),
            try AnyEndpoint(API.Trainer.createThread("a", name: "a")),
            try AnyEndpoint(API.Trainer.renameThread("a", name: "a")),
            try AnyEndpoint(API.Trainer.setThreadModel("a", coachModel: "a")),
            try AnyEndpoint(API.Trainer.deleteThread("a")),
            try AnyEndpoint(API.Trainer.fork("a")),
            try AnyEndpoint(API.Trainer.compact("a")),
            try AnyEndpoint(API.Trainer.compactionStatus("a")),
            try AnyEndpoint(API.Trainer.exportThread("a")),
            try AnyEndpoint(API.Trainer.history("a")),
            try AnyEndpoint(API.Trainer.appendMessages("a", .init(messages: []))),
            try AnyEndpoint(API.Trainer.truncateAfter("a", messageId: "b")),
            try AnyEndpoint(API.Trainer.deleteMessage("a", messageId: "b")),
            try AnyEndpoint(attachment),
            try AnyEndpoint(API.Trainer.attachment("a")),
            try AnyEndpoint(API.Me.get()),
            try AnyEndpoint(API.Me.settings()),
            try AnyEndpoint(API.Me.updateSettings(UserSettingsPatch())),
            try AnyEndpoint(API.Me.zones()),
            try AnyEndpoint(API.Me.setZones(UpdateZoneOverridesBody())),
            try AnyEndpoint(API.Me.resetZones()),
            try AnyEndpoint(API.Me.profileChanges()),
            try AnyEndpoint(API.Me.athleteEstimates()),
            try AnyEndpoint(API.Me.trainingTimezone()),
            try AnyEndpoint(API.Me.setTrainingTimezone("UTC")),
            try AnyEndpoint(API.Me.resetWaxedChain()),
            try AnyEndpoint(API.Me.sendWaxedChainTest()),
            try AnyEndpoint(API.Me.sendProactiveTest()),
            try AnyEndpoint(API.Strava.status()),
            try AnyEndpoint(API.Strava.sync(.all)),
            try AnyEndpoint(API.Strava.disconnect()),
            try AnyEndpoint(API.Strava.events()),
            try AnyEndpoint(API.Strava.routeGpx("a")),
            try AnyEndpoint(API.Strava.registerWebhook()),
            try AnyEndpoint(API.Strava.unregisterWebhook()),
            try AnyEndpoint(API.Wahoo.status()),
            try AnyEndpoint(API.Wahoo.sync(.days(30))),
            try AnyEndpoint(API.Wahoo.disconnect()),
            try AnyEndpoint(API.Wahoo.registerWebhook()),
            try AnyEndpoint(API.Wahoo.unregisterWebhook()),
            try AnyEndpoint(API.Google.status()),
            try AnyEndpoint(API.Google.disconnect()),
            try AnyEndpoint(API.IntervalsIcu.status()),
            try AnyEndpoint(API.IntervalsIcu.connect(.init(apiKey: "a", timezone: "UTC"))),
            try AnyEndpoint(API.IntervalsIcu.backfill(days: 90)),
            try AnyEndpoint(API.IntervalsIcu.sync()),
            try AnyEndpoint(API.IntervalsIcu.disconnect()),
            try AnyEndpoint(API.Igpsport.status()),
            try AnyEndpoint(API.Igpsport.connect(.init(username: "a", password: "b"))),
            try AnyEndpoint(API.Igpsport.sync()),
            try AnyEndpoint(API.Igpsport.disconnect()),
            try AnyEndpoint(API.HealthAutoExport.status()),
            try AnyEndpoint(API.HealthAutoExport.generateKey()),
            try AnyEndpoint(API.HealthAutoExport.clear()),
        ]
    }

    @Test func endpointsAndRoutesMatch() throws {
        let routes: [String] = try Fixture.load("routes.json")
        var uncovered = Set(routes)
        for endpoint in try Self.allEndpoints() {
            let route = Self.route(of: endpoint, in: routes)
            #expect(route != nil, "No route for \(endpoint.method) \(endpoint.path)")
            if let route { uncovered.remove(route) }
        }
        #expect(uncovered == Set(Self.excludedRoutes.keys))
    }

    /// The route that serves an endpoint. A route without parameters wins, as
    /// `/checkins/unread-count` does over `/checkins/:id`.
    private static func route(of endpoint: AnyEndpoint, in routes: [String]) -> String? {
        func segments(_ path: some StringProtocol) -> [Substring] {
            Substring(path).split(separator: "?")[0].split(separator: "/")
        }
        let path = segments(endpoint.path)
        let matches = routes.filter { route in
            let parts = route.split(separator: " ")
            let pattern = segments(parts[1])
            return parts[0] == endpoint.method && pattern.count == path.count
                && zip(pattern, path).allSatisfy { $0.hasPrefix(":") || $0 == $1 }
        }
        return matches.first { !$0.contains(":") } ?? matches.first
    }

    // MARK: Recorded requests

    /// Builds the endpoint a recording is named after from the recorded values.
    static let recorded: [String: @Sendable (Recording) throws -> AnyEndpoint] = [
        "Me.get": { _ in try AnyEndpoint(API.Me.get()) },
        "Me.updateSettings": { _ in
            try AnyEndpoint(
                API.Me.updateSettings(
                    UserSettingsPatch(
                        ftp: .set(256), goalEventName: .clear, coachVerbosity: .standard,
                        proactive: .init(kinds: .init(readiness: false), maxPushesPerDay: 3))))
        },
        "Me.settings": { _ in try AnyEndpoint(API.Me.settings()) },
        "Me.profileChanges": { _ in try AnyEndpoint(API.Me.profileChanges()) },
        "Me.athleteEstimates": { _ in try AnyEndpoint(API.Me.athleteEstimates()) },
        "Me.zones": { _ in try AnyEndpoint(API.Me.zones()) },
        "Me.setZones": { try AnyEndpoint(API.Me.setZones($0.body())) },
        "Me.resetZones": { _ in try AnyEndpoint(API.Me.resetZones()) },
        "Me.setTrainingTimezone": {
            try AnyEndpoint(API.Me.setTrainingTimezone($0.bodyString("timezone") ?? ""))
        },
        "Me.trainingTimezone": { _ in try AnyEndpoint(API.Me.trainingTimezone()) },
        "Me.resetWaxedChain": { _ in try AnyEndpoint(API.Me.resetWaxedChain()) },
        "Trainer.models": { _ in try AnyEndpoint(API.Trainer.models()) },
        "Trainer.history": {
            try AnyEndpoint(
                API.Trainer.history(
                    $0.segments[2], cursor: $0.query("cursor"), limit: $0.query("limit").flatMap { Int($0) }))
        },
        "Trainer.threads": { try AnyEndpoint(API.Trainer.threads($0.segments[2])) },
        "Trainer.exportThread": { try AnyEndpoint(API.Trainer.exportThread($0.segments[2])) },
        "Trainer.fork": { try AnyEndpoint(API.Trainer.fork($0.segments[2])) },
        "Trainer.compact": { try AnyEndpoint(API.Trainer.compact($0.segments[2])) },
        "Trainer.compactionStatus": { try AnyEndpoint(API.Trainer.compactionStatus($0.segments[2])) },
        "Trainer.createThread": {
            try AnyEndpoint(
                API.Trainer.createThread(
                    $0.segments[2], name: $0.bodyString("name") ?? "", coachModel: $0.bodyString("coachModel")))
        },
        "Trainer.renameThread": {
            try AnyEndpoint(API.Trainer.renameThread($0.segments[2], name: $0.bodyString("name") ?? ""))
        },
        "Trainer.setThreadModel": {
            try AnyEndpoint(
                API.Trainer.setThreadModel($0.segments[2], coachModel: $0.bodyString("coachModel") ?? ""))
        },
        "Trainer.appendMessages": { try AnyEndpoint(API.Trainer.appendMessages($0.segments[2], $0.body())) },
        "Trainer.deleteMessage": {
            try AnyEndpoint(API.Trainer.deleteMessage($0.segments[2], messageId: $0.segments[4]))
        },
        "Trainer.truncateAfter": {
            try AnyEndpoint(API.Trainer.truncateAfter($0.segments[2], messageId: $0.segments[4]))
        },
        "Trainer.cancelRun": { try AnyEndpoint(API.Trainer.cancelRun($0.segments[2])) },
        "Trainer.deleteThread": { try AnyEndpoint(API.Trainer.deleteThread($0.segments[2])) },
        "Trainer.uploadAttachment": { _ in
            try AnyEndpoint(
                API.Trainer.uploadAttachment(
                    Data([1]), name: "a.png", mediaType: "image/png", width: 1, height: 1))
        },
        "Activities.list": { _ in try AnyEndpoint(API.Activities.list()) },
        "Activities.get": { try AnyEndpoint(API.Activities.get($0.segments[1])) },
        "Activities.updateIntervals": {
            try AnyEndpoint(API.Activities.updateIntervals($0.segments[1], $0.body()))
        },
        "Activities.uploadFit": { _ in try AnyEndpoint(API.Activities.uploadFit(Data([1]))) },
        "Activities.delete": { try AnyEndpoint(API.Activities.delete($0.segments[1])) },
        "Heatmap.get": {
            try AnyEndpoint(API.Heatmap.get(start: $0.query("startDate") ?? "", end: $0.query("endDate") ?? ""))
        },
        "Health.stats": {
            try AnyEndpoint(API.Health.stats(start: $0.query("startDate") ?? "", end: $0.query("endDate") ?? ""))
        },
        "Coach.checkins": {
            try AnyEndpoint(
                API.Coach.checkins(
                    CheckinQuery(
                        limit: $0.query("limit").flatMap { Int($0) }, before: $0.query("before"),
                        kind: $0.query("kind").map(CheckinKind.init(rawValue:)))))
        },
        "Coach.checkin": { try AnyEndpoint(API.Coach.checkin($0.segments[2])) },
        "Coach.unreadCount": { _ in try AnyEndpoint(API.Coach.unreadCount()) },
        "Coach.markRead": { try AnyEndpoint(API.Coach.markRead($0.segments[2])) },
        "Coach.dismiss": { try AnyEndpoint(API.Coach.dismiss($0.segments[2])) },
        "Coach.markAllRead": { _ in try AnyEndpoint(API.Coach.markAllRead()) },
        "Plan.get": { _ in try AnyEndpoint(API.Plan.get()) },
        "Plan.getAround": { try AnyEndpoint(API.Plan.getAround($0.query("date") ?? "")) },
        "Today.get": { _ in try AnyEndpoint(API.Today.get()) },
        "Sessions.list": { _ in try AnyEndpoint(API.Sessions.list()) },
        "TrainingState.notes": { _ in try AnyEndpoint(API.TrainingState.notes()) },
        "TrainingState.createNote": { try AnyEndpoint(API.TrainingState.createNote($0.body())) },
        "TrainingState.updateNote": {
            try AnyEndpoint(
                API.TrainingState.updateNote(
                    $0.segments[2], UpdateTrainingNoteBody(text: $0.bodyString("text"), untilDate: .clear)))
        },
        "TrainingState.deleteNote": { try AnyEndpoint(API.TrainingState.deleteNote($0.segments[2])) },
        "TrainingState.refreshLog": { _ in try AnyEndpoint(API.TrainingState.refreshLog()) },
        "Strava.status": { _ in try AnyEndpoint(API.Strava.status()) },
        "Wahoo.status": { _ in try AnyEndpoint(API.Wahoo.status()) },
        "Google.status": { _ in try AnyEndpoint(API.Google.status()) },
        "IntervalsIcu.status": { _ in try AnyEndpoint(API.IntervalsIcu.status()) },
        "Igpsport.status": { _ in try AnyEndpoint(API.Igpsport.status()) },
        "HealthAutoExport.status": { _ in try AnyEndpoint(API.HealthAutoExport.status()) },
        "HealthAutoExport.generateKey": { _ in try AnyEndpoint(API.HealthAutoExport.generateKey()) },
        "HealthAutoExport.clear": { _ in try AnyEndpoint(API.HealthAutoExport.clear()) },
    ]

    @Test func endpointsReproduceWhatTheServerAnswered() throws {
        let recordings = try Fixture.load("recordings.json", as: [Recording].self).filter { $0.status < 400 }
        #expect(Set(recordings.map(\.name)) == Set(Self.recorded.keys))
        for recording in recordings {
            let name = Comment(rawValue: recording.name)
            #expect(throws: Never.self, name) {
                let makeEndpoint = try #require(Self.recorded[recording.name])
                let endpoint = try makeEndpoint(recording)
                #expect(endpoint.method == recording.method, name)
                #expect(endpoint.path == recording.path, name)
                // Exact, nulls included: null clears a field, absence keeps it.
                #expect(try endpoint.jsonBody() == recording.requestBody, name)
                let contentType = endpoint.contentType?.split(separator: ";").first.map(String.init)
                #expect(contentType == recording.requestContentType, name)
                try endpoint.decode(JSONEncoder().encode(recording.responseBody))
            }
        }
    }

    @Test func chatRequestHasTheShapeTheServerReads() throws {
        struct Wire: Decodable {
            struct Message: Decodable {
                let id: String
                let createdAt: Timestamp
            }
            let threadId: String
            let streamId: String
            let messages: [Message]
        }
        let wire: Wire = try Fixture.load("chatRequest.json")
        let message = try #require(wire.messages.first)
        let attachment = TrainerAttachment(
            id: "attachment-1", kind: .image, name: "power.png", bytes: 4, width: 1600, height: 900,
            mediaType: "image/png")
        let endpoint = try AnyEndpoint(
            API.Trainer.chat(
                ChatRequest(
                    threadId: wire.threadId, streamId: wire.streamId,
                    message: ChatUserMessage(
                        id: message.id, text: "How fresh am I?", attachments: [attachment],
                        createdAt: try #require(message.createdAt.date)))))
        #expect(try endpoint.jsonBody() == Fixture.load("chatRequest.json", as: JSONValue.self))
    }

    // MARK: Request building

    @Test func idsCannotChangeThePath() throws {
        let endpoint = try AnyEndpoint(API.Trainer.deleteMessage("a/../b", messageId: "ü?x=1"))
        #expect(endpoint.path == "/api/trainer/history/a%2F..%2Fb/messages/%C3%BC%3Fx%3D1")
    }

    @Test func absentQueryValuesAreLeftOut() throws {
        #expect(try AnyEndpoint(API.Coach.checkins()).path == "/api/coach/checkins")
        #expect(
            try AnyEndpoint(API.Coach.checkins(CheckinQuery(limit: 5, date: "2026-01-02"))).path
                == "/api/coach/checkins?limit=5&date=2026-01-02")
    }

    @Test func attachmentUploadIsMultipart() throws {
        let endpoint = try AnyEndpoint(
            API.Trainer.uploadAttachment(
                Data("bytes".utf8), name: "a\"b.png", mediaType: "image/png", width: 3, height: 2))
        let contentType = try #require(endpoint.contentType)
        let boundary = try #require(contentType.split(separator: "boundary=").last)
        let body = String(decoding: try #require(endpoint.request.httpBody), as: UTF8.self)
        #expect(
            body == """
                --\(boundary)\r
                Content-Disposition: form-data; name="file"; filename="a%22b.png"\r
                Content-Type: image/png\r
                \r
                bytes\r
                --\(boundary)\r
                Content-Disposition: form-data; name="width"\r
                \r
                3\r
                --\(boundary)\r
                Content-Disposition: form-data; name="height"\r
                \r
                2\r
                --\(boundary)--\r\n
                """)
    }
}
