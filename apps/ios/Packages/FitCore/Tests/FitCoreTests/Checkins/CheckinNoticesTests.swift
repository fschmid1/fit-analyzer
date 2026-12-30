import FitAPI
import Foundation
import Testing

@testable import FitCore

private func instant(_ text: String) -> Date { try! Date(text, strategy: .iso8601) }

private func checkin(
    _ id: String, _ push: CheckinPushStatus = .none, status: CheckinStatus = .unread, at time: String = "10:00",
    kind: CheckinKind = .rideDebrief
) -> CoachCheckin {
    CoachCheckin(
        id: id, kind: kind, title: "Title \(id)", body: "**HRV** is 41 ms.", toolCalls: [], subject: .date("2026-12-29"),
        status: status, pushStatus: push, createdAt: Timestamp("2026-12-29T\(time):00.000Z"), localDate: "2026-12-29")
}

@Suite struct CheckinNoticesTests {
    private let fresh = CheckinAnnouncements(since: instant("2026-12-29T08:00:00Z"))

    @Test func onlyAnnouncesWhatNtfyDidNotDeliver() {
        let list = CheckinPushStatus.known.map { checkin($0.rawValue, $0) } + [checkin("new", .init(rawValue: "queued"))]
        #expect(Set(fresh.due(in: list).map(\.checkinId)) == ["none", "error"])
    }

    @Test func looksAgainAtWhatNtfyWasBusyWith() {
        #expect(fresh.due(in: [checkin("a", .sending)]).isEmpty)
        #expect(fresh.due(in: [checkin("a", .sent)]).isEmpty)
        #expect(fresh.due(in: [checkin("a", .error)]).map(\.checkinId) == ["a"])
    }

    @Test func leavesReadAndOlderOnesAlone() {
        let list = [
            checkin("read", status: .read), checkin("dismissed", status: .dismissed), checkin("old", at: "07:59"),
            checkin("second", at: "11:00"), checkin("first", at: "09:00"),
        ]
        #expect(fresh.due(in: list).map(\.checkinId) == ["first", "second"])
    }

    @Test func announcesOnceAcrossLaunches() throws {
        var memory = fresh
        for notice in memory.due(in: [checkin("a")]) { memory.remember(notice) }
        memory = try JSONDecoder().decode(CheckinAnnouncements.self, from: JSONEncoder().encode(memory))
        let due = memory.due(in: [checkin("a"), checkin("b")])
        #expect(due.map(\.checkinId) == ["b"])
        // One that iOS refused comes again.
        memory.remember(due[0])
        memory.forget(due[0])
        #expect(memory.due(in: [checkin("a"), checkin("b")]).map(\.checkinId) == ["b"])
    }

    @Test func forgetsTheOldestFirst() {
        var memory = fresh
        let many = (0...CheckinAnnouncements.limit).map { checkin("\($0)") }
        for one in many { memory.remember(CheckinNotice(one)) }
        #expect(memory.due(in: many).map(\.checkinId) == ["0"])
    }

    @Test func keepsHealthNumbersOffTheLockScreen() {
        #expect(CheckinNotice(checkin("a")).body == "HRV is 41 ms.")
        #expect(!CheckinNotice(checkin("a", kind: .readiness)).body.contains("41"))
        #expect(!CheckinNotice(checkin("a", kind: .init(rawValue: "sleep"))).body.contains("41"))
    }

    @Test(arguments: [
        ("22:00", "07:00", "2026-12-29T21:30:00Z", "2026-12-30T06:00:00Z"),
        ("22:00", "07:00", "2026-12-30T05:59:00Z", "2026-12-30T06:00:00Z"),
        ("22:00", "07:00", "2026-12-30T06:00:00Z", nil),
        ("22:00", "07:00", "2026-12-29T20:59:00Z", nil),
        ("12:00", "14:00", "2026-12-29T11:00:00Z", "2026-12-29T13:00:00Z"),
        ("08:00", "08:00", "2026-12-29T07:00:00Z", nil),
        // The clock jumps over the end.
        ("22:00", "02:30", "2026-03-29T00:30:00Z", "2026-03-29T01:00:00Z"),
    ] as [(String, String, String, String?)])
    func waitsForTheEndOfQuietHours(start: String, end: String, now: String, over: String?) {
        var settings = UserSettingsResponse.sample.proactive
        (settings.quietStart, settings.quietEnd) = (start, end)
        let quiet = QuietHours(settings, timezone: "Europe/Berlin")
        #expect(quiet.end(at: instant(now)) == over.map(instant))
    }
}
