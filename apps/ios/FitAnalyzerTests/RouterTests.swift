import Testing

@testable import FitAnalyzer

@MainActor
struct RouterTests {
    let router = Router()

    @Test func opensADetailOnItsTab() {
        router.open(.checkin("1"))
        #expect(router.tab == .inbox)
        #expect(router[path: .inbox] == [.checkin("1")])
    }

    @Test func replacesWhatTheTabShowedAndLeavesTheOthers() {
        router[path: .activities] = [.activity("old"), .activity("older")]
        router[path: .coach] = [.thread("t")]
        router.open(.activity("new"))
        #expect(router[path: .activities] == [.activity("new")])
        #expect(router[path: .coach] == [.thread("t")])
    }

    @Test func aPlanLinkWithoutADayShowsTheComingPlan() {
        router.open(.plan(date: "2026-12-29"))
        #expect(router.planDate == "2026-12-29")
        router.open(.plan(date: nil))
        #expect(router.planDate == nil)
        #expect(router.tab == .plan)
    }

    @Test func resets() {
        router.open(.thread("1"))
        router.reset()
        #expect(router.tab == .activities)
        #expect(router[path: .coach].isEmpty)
    }
}
