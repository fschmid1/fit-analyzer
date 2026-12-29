import FitAPI
import Foundation
import Testing

@testable import FitCore

private func checkin(_ id: String, _ createdAt: String, _ status: CheckinStatus = .read) -> CoachCheckin {
    CoachCheckin(
        id: id, kind: .readiness, title: "T", body: "B", toolCalls: [], subject: .date("2026-12-29"), status: status,
        pushStatus: .none, createdAt: Timestamp("2026-12-\(createdAt):00.000Z"),
        localDate: "2026-12-\(createdAt.prefix(2))")
}

@Suite struct CheckinInboxTests {
    @Test func groupsByDayNewestFirst() {
        let days = CheckinDay.group([
            checkin("a", "28T09:00"), checkin("gone", "29T09:00", .dismissed), checkin("b", "29T07:00"),
            checkin("c", "29T08:00"), checkin("d", "29T08:00"),
        ])
        #expect(days.map(\.date) == ["2026-12-29", "2026-12-28"])
        #expect(days[0].checkins.map(\.id) == ["d", "c", "b"])
    }

    @Test func keepsOneSectionPerDay() {
        var moved = checkin("b", "28T09:00")
        moved.localDate = "2026-12-27"
        let days = CheckinDay.group([checkin("a", "28T10:00"), moved, checkin("c", "28T08:00")])
        #expect(days.map(\.id) == ["2026-12-28", "2026-12-27"])
        #expect(days[0].checkins.map(\.id) == ["a", "c"])
    }

    @Test func draftEqualsTheWebApp() throws {
        for expected in try PlanFixture.load().drafts { #expect(expected.checkin.discussionDraft == expected.text) }
    }

    @Test func neverCutsAnEmojiInHalf() {
        var long = checkin("a", "28T10:00")
        long.body = String(repeating: "é🚴", count: 90)
        #expect(long.discussionDraft.contains("é…\""))
    }

    @Test func previewIsPlainText() {
        var checkin = checkin("a", "28T10:00")
        checkin.body = "**Ready.** HRV\nis up.\n\n- Slept *7.5 h*\n- Form +4\n\n---\n\nGo."
        #expect(checkin.preview == "Ready. HRV is up. Slept 7.5 h · Form +4 Go.")
    }
}
