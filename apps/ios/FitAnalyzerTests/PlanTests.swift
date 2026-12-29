import FitAPI
import Testing

@testable import FitAnalyzer

@MainActor
struct PlanAppTests {
    @Test func opensAScreenOfTheMoreTab() {
        let router = Router()
        router.push(.trainingState)
        router.openMore(.integrations)
        #expect(router.tab == .more)
        #expect(router[path: .more] == [.more(.integrations)])
        #expect(router[path: .activities] == [.trainingState])
    }

    @Test func aDraftKnowsWhetherItWasChanged() {
        let note = TrainingNote(
            id: "n", type: .constraint, text: "No Fridays", untilDate: "2027-01-10", writtenDate: "2026-12-29",
            author: .athlete, createdAt: Timestamp("2026-12-29 07:00:00"), updatedAt: Timestamp("2026-12-29 07:00:00"))
        let original = NoteDraft(note)
        var draft = original
        #expect(draft == original)
        draft.until = nil
        #expect(draft != original)
        draft.until = "2027-01-10"
        #expect(draft == original)
    }

    @Test func daysKeepTheirDateInAnyTimezone() {
        #expect(formatPlanDay("2026-12-31", .dateTime.day()) == "31")
        #expect(formatPlanDay("soon", .dateTime.day()) == "soon")
    }

    @Test func everyKindOfCheckinHasItsOwnWords() {
        #expect(Set(CheckinKind.known.map(\.label)).count == CheckinKind.known.count)
        #expect(Set(CheckinKind.known.map(\.icon)).count == CheckinKind.known.count)
        #expect(CheckinKind(rawValue: "new").label == "Check-in")
    }

    @Test func checkinActionsLeadSomewhere() {
        #expect(DeepLink(route: "/plan?date=2026-12-28") == .plan(date: "2026-12-28"))
        #expect(DeepLink(route: "/plan") == .plan(date: nil))
    }
}
