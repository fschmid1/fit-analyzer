import FitAPI
import Foundation
import Testing

@testable import FitCore

/// What apps/web/src/lib/iosRideMath.test.ts exported.
private struct Fixture: Decodable {
    struct Ride: Decodable, CustomTestStringConvertible {
        struct Averages: Decodable {
            let from: Int
            let to: Int
            let stats: RideStats
        }
        struct Search: Decodable {
            let minPower, minSeconds, coastingSeconds: Double
            let found: [Interval]
        }
        struct Intervals: Decodable {
            let minutes: String
            let laps, custom: [Interval]
            let texts: [String]
        }
        struct Segment: Decodable {
            let color: String
            let points: Int
            let first: [Double]
        }
        let name: String
        let laps: [LapMarker]
        let customRanges: [[Double]]
        let averages: [Averages]
        let searches: [Search]
        let intervals: [Intervals]
        let segments: [Segment]
        private let records: [[Double?]]

        var samples: [StoredRecord] {
            records.map {
                StoredRecord(
                    timestamp: Timestamp(""), elapsedSeconds: $0[0]!, power: $0[1], heartRate: $0[2], cadence: $0[3],
                    gradient: $0[4], lat: $0[5], lng: $0[6])
            }
        }
        var testDescription: String { name }
    }
    struct Minutes: Decodable {
        let text: String
        let seconds: Double
    }
    struct Elapsed: Decodable {
        let seconds: Double
        let text: String
    }
    let rides: [Ride]
    let summaries: [ActivitySummary]
    let minutes: [Minutes]
    let elapsed: [Elapsed]

    static let web: Fixture = {
        let url = Bundle.module.url(forResource: "Fixtures/rides", withExtension: "json")!
        return try! JSONDecoder().decode(Fixture.self, from: Data(contentsOf: url))
    }()
}

/// The port must return what the web app returns.
struct RideMathTests {
    @Test(arguments: Fixture.web.rides)
    fileprivate func averages(ride: Fixture.Ride) {
        let records = ride.samples
        for expected in ride.averages {
            let slice = records.dropFirst(expected.from).prefix(expected.to - expected.from)
            #expect(RideStats(slice) == expected.stats)
        }
    }

    @Test(arguments: Fixture.web.rides)
    fileprivate func findsEfforts(ride: Fixture.Ride) {
        for expected in ride.searches {
            let search = IntervalSearch(
                minPower: expected.minPower, minSeconds: expected.minSeconds,
                coastingSeconds: expected.coastingSeconds)
            #expect(search.intervals(in: ride.samples) == expected.found)
        }
    }

    @Test(arguments: Fixture.web.rides)
    fileprivate func buildsIntervalsAndText(ride: Fixture.Ride) {
        for expected in ride.intervals {
            let intervals = RideIntervals(
                records: ride.samples, laps: ride.laps, minutes: expected.minutes, customRanges: ride.customRanges)
            #expect(intervals.laps == expected.laps)
            #expect(intervals.custom == expected.custom)
            #expect(Fixture.web.summaries.map { rideText($0, intervals: intervals.all) } == expected.texts)
        }
    }

    @Test(arguments: Fixture.web.rides)
    fileprivate func coloursTheTrack(ride: Fixture.Ride) {
        let colors: [GradientBand: String] = [
            .easy: "#22c55e", .moderate: "#eab308", .hard: "#f97316", .steep: "#ef4444",
        ]
        let segments = TrackSegment.segments(ride.samples.compactMap(TrackPoint.init))
        #expect(segments.map { colors[$0.band] } == ride.segments.map(\.color))
        #expect(segments.map(\.points.count) == ride.segments.map(\.points))
        #expect(segments.map { [$0.points[0].latitude, $0.points[0].longitude] } == ride.segments.map(\.first))
    }

    @Test func readsMinutesAndPrintsTimes() {
        for expected in Fixture.web.minutes {
            #expect(RideIntervals.seconds(minutes: expected.text) == expected.seconds, "\(expected.text)")
        }
        for expected in Fixture.web.elapsed { #expect(elapsedText(expected.seconds) == expected.text) }
    }

    @Test func theFixtureHasSomethingToCompare() {
        #expect(Fixture.web.rides[0].searches[0].found.count > 2)
        #expect(Fixture.web.rides[0].segments.count > 4)
    }
}
