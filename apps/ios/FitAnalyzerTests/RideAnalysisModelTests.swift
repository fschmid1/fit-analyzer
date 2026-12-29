import FitAPI
import FitStore
import Foundation
import Testing

@testable import FitAnalyzer

/// Each run of the coach costs money, so these say when one may start.
@MainActor
struct RideAnalysisModelTests {
    @Test func startsOnceForARideWithoutAnalysis() async throws {
        let model = try await model()
        model.load(try ride())
        #expect(model.isRunning)

        // Coming back, or a stop, is no reason to start another.
        model.detach()
        model.load(try ride())
        #expect(model.state == .done)
    }

    @Test func leavesAFailedAnalysisToTheAthlete() async throws {
        let model = try await model()
        model.load(try ride(status: "error", error: "No answer"))
        #expect(model.state == .failed("No answer"))
        #expect(!model.canSend)
    }

    @Test func showsAStoredReport() async throws {
        let model = try await model()
        model.load(try ride(status: "done", analysis: "Good ride"))
        #expect(model.state == .done)
        #expect(model.report == "Good ride")
        #expect(model.canSend)
    }

    @Test(arguments: ["queued", "running"])
    func joinsARunInProgress(status: String) async throws {
        let model = try await model()
        model.load(try ride(status: status))
        #expect(model.isRunning)
        model.detach()
        model.load(try ride(status: status))
        #expect(model.isRunning)
        model.detach()
    }

    private func model() async throws -> RideAnalysisModel {
        struct NoIssuer: TokenIssuer {
            func refresh(_ tokens: TokenSet) async throws -> TokenSet { tokens }
        }
        let tokens = TokenSet(accessToken: "t", refreshToken: nil, expiresAt: .now + 3600)
        // Nobody listens on port 1.
        let client = APIClient(
            baseURL: try #require(URL(string: "http://127.0.0.1:1")),
            session: Session(issuer: NoIssuer(), storage: InMemoryTokenStorage(tokens)))
        return RideAnalysisModel(
            try ride(), library: FitLibrary(client: client, store: try await FitStore.inMemory()),
            runs: CoachRuns(client: client))
    }

    private func ride(status: String? = nil, error: String? = nil, analysis: String? = nil) throws -> StoredActivity {
        StoredActivity(
            id: "ride", date: "2026-12-28",
            summary: try JSONDecoder().decode(ActivitySummary.self, from: Data(summary.utf8)),
            records: [], laps: [], intervals: [], intervalMinutes: "", customRanges: [],
            createdAt: try JSONDecoder().decode(Timestamp.self, from: Data(#""2026-12-28T12:00:00.000Z""#.utf8)),
            analysis: analysis, analysisStatus: status.flatMap(AnalysisStatus.init(rawValue:)), analysisError: error)
    }

    private let summary = """
        {"date":"2026-12-28","totalTimerTime":60,"recordCount":0}
        """
}
