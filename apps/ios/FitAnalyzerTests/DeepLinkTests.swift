import Foundation
import Testing

@testable import FitAnalyzer

struct DeepLinkTests {
    @Test(arguments: [
        ("fitanalyzer://activities", DeepLink.activities),
        (
            "fitanalyzer://activity/3b241101-e2bb-4255-8caf-4136c566a962",
            .activity("3b241101-e2bb-4255-8caf-4136c566a962")
        ),
        ("fitanalyzer://plan", .plan(date: nil)),
        ("fitanalyzer://plan?date=2026-12-29", .plan(date: "2026-12-29")),
        ("fitanalyzer://coach", .coach),
        ("fitanalyzer://coach/thread-1", .thread("thread-1")),
        ("fitanalyzer://inbox/", .inbox),
        ("FitAnalyzer://checkin/test-1", .checkin("test-1")),
        ("fitanalyzer://more", .more),
    ])
    func opens(url: String, link: DeepLink) throws {
        #expect(DeepLink(url: try #require(URL(string: url))) == link)
    }

    @Test(arguments: [
        "fitanalyzer://oauth/callback?code=secret&state=x",
        "https://activity/1",
        "fitanalyzer://",
        "fitanalyzer://unknown",
        "fitanalyzer://activity",
        "fitanalyzer://activity/1/2",
        "fitanalyzer://activity/..",
        "fitanalyzer://activity/a%2Fb",
        "fitanalyzer://checkin/a%20b",
        "fitanalyzer://plan?date=tomorrow",
        "fitanalyzer://plan?date=2026-02-30",
        "fitanalyzer://inbox/1",
    ])
    func ignores(url: String) throws {
        #expect(DeepLink(url: try #require(URL(string: url))) == nil)
    }

    @Test(
        arguments: [
            ("/activity/42", DeepLink.activity("42")),
            ("/plan?date=2026-12-29", .plan(date: "2026-12-29")),
            ("/inbox", .inbox),
            ("/settings", nil),
            ("//activity/42", nil),
            ("activity/42", nil),
            ("https://example.com/activity/42", nil),
            ("", nil),
        ] as [(String, DeepLink?)])
    func readsServerRoutes(route: String, link: DeepLink?) {
        #expect(DeepLink(route: route) == link)
    }
}
