import FitAPI
import Foundation
import Testing

@testable import FitCore

struct SyncMessageTests {
    @Test func sayTheSameAsTheWebApp() throws {
        let web = try MoreParity.load()
        for sync in web.syncs {
            #expect(sync.result.outcome == ActionOutcome(sync.message, isProblem: sync.isProblem))
        }
        for sync in web.igpsport {
            #expect(sync.result.outcome == ActionOutcome(sync.message, isProblem: sync.isProblem))
        }
    }

    @Test func intervalsSyncNamesOnlyWhatHappened() {
        func nothing(skipped: Int, failed: Int) -> ActionOutcome {
            IntervalsIcuSyncResult(
                imported: 0, updated: 0, sessionsImported: 0, sessionsUpdated: 0, skipped: skipped, failed: failed,
                errors: []
            ).outcome
        }
        #expect(nothing(skipped: 7, failed: 0) == ActionOutcome("Nothing new, 7 already known."))
        #expect(nothing(skipped: 0, failed: 0) == ActionOutcome("Nothing new."))
        #expect(nothing(skipped: 0, failed: 2) == ActionOutcome("2 failed.", isProblem: true))
        let some = IntervalsIcuSyncResult(
            imported: 2, updated: 0, sessionsImported: 1, sessionsUpdated: 0, skipped: 7, failed: 1, errors: ["x"])
        #expect(
            some.outcome
                == ActionOutcome("2 rides imported, 1 sessions imported, 7 already known, 1 failed.", isProblem: true))
    }

    @Test func backfillProgress() {
        func text(_ status: IntervalsIcuBackfillStatus, _ days: Int?, error: String? = nil) -> ActionOutcome? {
            IntervalsIcuBackfill(status: status, imported: 4, failed: error == nil ? 0 : 1, days: days, error: error)
                .outcome
        }
        #expect(text(.idle, nil) == nil)
        #expect(text(.running, 730) == ActionOutcome("Importing the last 2 years… 4 imported"))
        #expect(text(.done, 365) == ActionOutcome("Imported the last year. 4 imported"))
        #expect(
            text(.error, 180, error: "Rate limit")
                == ActionOutcome(
                    "Import of the last 180 days stopped. 4 imported, 1 failed — Rate limit", isProblem: true))
    }
}

struct WebAddressTests {
    @Test func takesWhateverIsCopiedFromTheBrowser() throws {
        #expect(try WebAddress(" https://Fit.example.com/settings?x=1 ").origin.absoluteString == "https://fit.example.com")
        #expect(try WebAddress("https://localhost:5142/").origin.absoluteString == "https://localhost:5142")
    }

    @Test(arguments: ["", "fit.example.com", "http://fit.example.com", "https://", "https://a:b@fit.example.com", "javascript:x"])
    func refuses(_ text: String) {
        #expect(throws: WebAddress.Problem.self) { try WebAddress(text) }
    }

    @Test func noticesTheAPIAddress() {
        #expect(throws: WebAddress.Problem.self) {
            try WebAddress("https://api.example.com/", apiURL: "https://API.example.com:443")
        }
        #expect(throws: Never.self) { try WebAddress("https://localhost:1", apiURL: "https://localhost:2") }
    }

    @Test func opensTheWebAppsOwnConnectPages() throws {
        let web = try WebAddress("https://fit.example.com")
        #expect(web.connect(.strava).absoluteString == "https://fit.example.com/api/strava/connect")
        #expect(
            web.connect(.strava, reauthorize: true).absoluteString
                == "https://fit.example.com/api/strava/connect?reauthorize=1")
        #expect(web.connect(.wahoo).absoluteString == "https://fit.example.com/api/wahoo/connect")
        #expect(
            URLComponents(url: web.connect(.google, timezone: "Europe/Berlin"), resolvingAgainstBaseURL: false)?
                .queryItems == [URLQueryItem(name: "tz", value: "Europe/Berlin")])
        #expect(web.healthAutoExport.absoluteString == "https://fit.example.com/api/health-auto-export")
    }
}
