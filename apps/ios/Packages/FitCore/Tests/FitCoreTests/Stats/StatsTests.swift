import FitAPI
import Foundation
import Testing

@testable import FitCore

private let berlin = TimeZone(identifier: "Europe/Berlin")!
private let english = Locale(identifier: "en_US")

private func instant(_ text: String) -> Date { try! Date(text, strategy: .iso8601) }

struct StatsRangeTests {
    /// Already the 29th in Berlin.
    let now = instant("2026-12-28T23:30:00Z")

    @Test func countsBackFromTheLocalDay() {
        #expect(StatsRange.last(30).days(now: now, in: berlin) == ("2026-11-29", "2026-12-29"))
        #expect(StatsRange.thisYear.days(now: now, in: berlin) == ("2026-01-01", "2026-12-29"))
    }

    @Test func survivesTheClockChange() {
        #expect(StatsRange.last(1).days(now: instant("2026-03-28T23:30:00Z"), in: berlin).start == "2026-03-28")
    }

    @Test func namesTheYearOfTheStartOnlyWhenItDiffers() {
        let same = StatsRange.custom(start: "2026-03-01", end: "2026-04-02")
        let other = StatsRange.custom(start: "2025-12-30", end: "2026-01-02")
        #expect(same.label(in: berlin, locale: english) == "Mar 1 – Apr 2, 2026")
        #expect(other.label(in: berlin, locale: english) == "Dec 30, 2025 – Jan 2, 2026")
    }
}

struct HealthMetricsTests {
    @Test func showsWhatIsMissing() {
        let tiles = HealthTile.tiles(
            HealthData(rhr: HealthMetric(current: 48, status: .elevated), spo2: HealthMetric(current: 85, status: .normal)))
        #expect(tiles.map(\.value) == ["48 bpm", nil, nil, "85 %", nil, nil])
        #expect(tiles[0].statusText == "Elevated")
        #expect(tiles[3].gauge == 0)
        #expect(tiles[1].statusText == nil)
    }

    @Test func skipsDaysWithoutAValue() {
        let history = [
            HealthHistoryEntry(date: "2026-01-01", rhr: 50), HealthHistoryEntry(date: "2026-01-02"),
            HealthHistoryEntry(date: "2026-01-03", rhr: 52),
        ]
        #expect(HealthTrend.rhr.points(history).map(\.value) == [50, 52])
        #expect(HealthTrend.hrv.points(history).isEmpty)
    }

    @Test func thinningKeepsTheExtremes() {
        let first = CalendarDay.date("2020-01-01", in: berlin)!
        let history = (0..<2000).map { day in
            HealthHistoryEntry(
                date: CalendarDay.string(CalendarDay.adding(day, to: first, in: berlin), in: berlin),
                rhr: day == 777 ? 99 : day == 1500 ? 30 : 50 + Double(day % 5))
        }
        let points = HealthTrend.rhr.points(history, limit: 300, in: berlin)
        #expect(points.count <= 300)
        #expect(points.map(\.value).max() == 99)
        #expect(points.map(\.value).min() == 30)
        #expect(points.map(\.date) == points.map(\.date).sorted())
    }
}

struct RideTracksTests {
    private func line(_ count: Int, lat: Double, wiggle: Double = 0) -> [HeatmapPoint] {
        (0..<count).map { HeatmapPoint(lat: lat + wiggle * sin(Double($0)), lng: 8 + Double($0) * 0.0004) }
    }

    @Test func keepsRidesApartThatStartWhereTheLastOneEnded() {
        let points = line(50, lat: 50) + line(50, lat: 50).reversed()
        #expect(RideTracks(HeatmapResponse(points: points, rideStarts: [0, 50])).rides.count == 2)
        // A server that does not name the starts still gives a drawable map.
        #expect(RideTracks(HeatmapResponse(points: points)).rides.count == 1)
    }

    @Test func dropsPointsOnALineAndKeepsCorners() {
        let corner = line(20, lat: 50) + (1..<20).map { HeatmapPoint(lat: 50 + Double($0) * 0.0004, lng: 8 + 19 * 0.0004) }
        let simplified = RideTracks.simplify(corner, tolerance: 8)
        #expect(simplified == [corner[0], corner[19], corner[38]])
    }

    @Test func staysWithinTheTolerance() {
        let track = line(400, lat: 50, wiggle: 0.0003)
        let simplified = RideTracks.simplify(track, tolerance: 8)
        #expect(simplified.count < track.count)
        // No kept neighbours may skip a point by more than the tolerance; the
        // wiggle is 33 m, so most turning points have to survive.
        #expect(simplified.count > 100)
    }

    @Test func breaksTheLineAtAGap() {
        let points = line(5, lat: 50) + line(5, lat: 51)
        let tracks = RideTracks(HeatmapResponse(points: points, rideStarts: [0]))
        #expect(tracks.rides.map(\.count) == [2])
        #expect(tracks.pointCount == 10)
    }

    @Test func ignoresBrokenStartsAndEmptyAnswers() {
        #expect(RideTracks(HeatmapResponse(points: [], rideStarts: [])).rides.isEmpty)
        #expect(RideTracks(HeatmapResponse(points: line(9, lat: 50), rideStarts: [0, 99, -4])).rides.count == 1)
    }

    @Test func getsCoarserRatherThanTooBig() {
        let points = (0..<20).flatMap { line(200, lat: 50 + Double($0) * 0.01, wiggle: 0.0003) }
        let tracks = RideTracks(
            HeatmapResponse(points: points, rideStarts: (0..<20).map { $0 * 200 }), maxPoints: 500)
        #expect(tracks.rides.count == 20)
        #expect(tracks.rides.joined().reduce(0) { $0 + $1.count } <= 500)
    }
}

struct RouteProfileTests {
    @Test func equalsTheWebApp() throws {
        let web = try MoreParity.load().route
        let route = try #require(RouteProfile(web.coordinates))
        let elevation = try #require(route.elevation)
        #expect(abs(elevation.distanceMeters - web.distanceM) < 1e-6)
        #expect(abs(elevation.gainMeters - web.gainM) < 1e-6)
        #expect(elevation.lowest == web.minEle)
        #expect(elevation.highest == web.maxEle)
        for grade in RouteProfile.Grade.allCases {
            #expect(
                (route.segments[grade] ?? []).map(\.count)
                    == web.segments.filter { $0.grade == "\(grade)" }.map(\.points))
        }
    }

    @Test func aRouteWithoutElevationIsOnlyATrack() throws {
        let route = try #require(RouteProfile([[50, 8], [50.1, 8.1], [50.2, 8.1]]))
        #expect(route.elevation == nil)
        #expect(route.segments == [.easy: [route.track]])
        #expect(RouteProfile([[50, 8]]) == nil)
        #expect(RouteProfile([]) == nil)
    }

    @Test func thinsTheChartButKeepsItsEnd() throws {
        let long = (0..<5000).map { [50 + Double($0) * 0.0001, 8, Double($0 % 90)] }
        let samples = try #require(RouteProfile(long)?.elevation).samples
        #expect(samples.count <= 201)
        #expect(samples.last?.elevation == 4999.0.truncatingRemainder(dividingBy: 90))
    }
}

/// What the web app's own functions answer; written by `scripts/more-parity.ts`.
struct MoreParity: Decodable {
    struct Route: Decodable {
        struct Segment: Decodable {
            let grade: String
            let points: Int
        }
        let coordinates: [[Double]]
        let distanceM, minEle, maxEle, gainM: Double
        let segments: [Segment]
    }
    struct Case<Result: Decodable>: Decodable {
        let result: Result
        let message: String
        let isProblem: Bool
    }
    let route: Route
    let syncs: [Case<SyncResult>]
    let igpsport: [Case<IgpsportSyncResult>]

    static func load() throws -> MoreParity {
        let url = try #require(Bundle.module.url(forResource: "Fixtures/moreParity", withExtension: "json"))
        return try JSONDecoder().decode(MoreParity.self, from: Data(contentsOf: url))
    }
}
