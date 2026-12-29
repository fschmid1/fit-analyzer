import FitAPI
import Testing

@testable import FitCore

private func records(_ count: Int, every step: Double = 1, power: (Int) -> Double? = { Double($0) }) -> [StoredRecord] {
    (0..<count).map { StoredRecord(timestamp: Timestamp(""), elapsedSeconds: Double($0) * step, power: power($0)) }
}

struct RideSeriesTests {
    @Test func knowsWhatTheRideHas() {
        let series = RideSeries(records(10))
        #expect(series.metrics == [.power])
        #expect(series.bounds == 0...9)
        #expect(series.value(.power, at: 3) == 3)
        #expect(series.value(.speed, at: 3) == nil)
        #expect(series.value(.power, at: 10) == nil)
        #expect(RideSeries([]).bounds == 0...0)
    }

    @Test func findsTheClosestRecord() {
        let series = RideSeries(records(5, every: 10))
        #expect([-5, 0, 4, 6, 14.9, 39, 99].map(series.index) == [0, 0, 0, 1, 1, 4, 4])
    }

    @Test func aLongRideKeepsToTheResolution() {
        let series = RideSeries(records(7200) { _ in 200 })
        let points = series.points(.power, in: series.bounds)
        #expect((290...302).contains(points.count))
        #expect(points.allSatisfy { $0.value == 200 })
    }

    @Test func aShortWindowShowsEveryRecordAndRunsToItsEdges() {
        let points = RideSeries(records(7200) { $0 == 105 ? nil : 1 }).points(.power, in: 100...110)
        #expect(points.map(\.seconds) == [99, 100, 101, 102, 103, 104, 106, 107, 108, 109, 110, 111])
    }

    @Test func movingTheWindowKeepsTheMarks() {
        let series = RideSeries(records(7200) { Double($0 % 13) })
        let before = Set(series.points(.power, in: 1000...2200).dropFirst(2).dropLast(2))
        let after = Set(series.points(.power, in: 1010...2210))
        #expect(before.subtracting(after).count <= 4)
    }

    @Test func axesAreRound() {
        func axis(_ metric: RideMetric, _ values: [Double]) -> ClosedRange<Double> {
            ValueAxis(metric, values.map { ChartPoint(seconds: 0, value: $0) }).domain
        }
        #expect(axis(.power, [90, 310]) == 0...350)
        #expect(axis(.power, []) == 0...50)
        #expect(axis(.heartRate, [112, 171]) == 100...190)
        #expect(axis(.cadence, [0, 0]) == 0...10)
        #expect(axis(.gradient, [-9, 2]) == -15...5)
    }

    @Test func ticksAreRoundAndFew() {
        #expect(timeTicks(in: 0...7199, count: 5) == [0, 1800, 3600, 5400])
        #expect(timeTicks(in: 61...100, count: 5) == [70, 80, 90, 100])
        #expect(timeTicks(in: 0...0, count: 5) == [0])
    }
}

struct ChartWindowTests {
    private var window = ChartWindow(0...1000)

    @Test mutating func zoomsAroundTheFingers() {
        window.show(span: 100, with: 400, at: 0.25)
        #expect(window.range == 375...475)
        #expect(window.time(at: 0.25) == 400)
        #expect(window.fraction(of: 400) == 0.25)
        #expect(window.isZoomed)
        window.show(span: 1, with: 400, at: 0)
        #expect(window.range == 400...405)
        window.show(span: 999.5, with: 400, at: 0)
        #expect(!window.isZoomed)
    }

    @Test mutating func staysInTheRide() {
        window.show(-50...50)
        #expect(window.range == 0...100)
        window.move(startingAt: 2000)
        #expect(window.range == 900...1000)
        window.center(on: 500)
        #expect(window.range == 450...550)
        window.reset()
        #expect(window.range == 0...1000)
    }

    @Test mutating func aSinglePointGetsSomeRoom() {
        window.show(300...300)
        #expect(window.range == 297.5...302.5)
        var tiny = ChartWindow(0...2)
        tiny.show(1...1)
        #expect(tiny.range == 0...2)
        var empty = ChartWindow(0...0)
        empty.show(0...0)
        #expect(empty.fraction(of: 0) == 0)
    }
}

@MainActor struct LatestSaverTests {
    @Test func sendsOnlyTheNewestEditOnceTheRunningSaveIsDone() async throws {
        var saved: [String] = []
        var results: [String?] = []
        var release: CheckedContinuation<Void, Never>?
        let save = LatestSaver<String> { value in
            saved.append(value)
            if value == "a" { await withCheckedContinuation { release = $0 } }
            if value == "bad" { throw APIError.signedOut }
        } onResult: {
            results.append($0.map { _ in "failed" })
        }
        save("a")
        while release == nil { await Task.yield() }
        save("b")
        save("bad")
        #expect(saved == ["a"])
        release?.resume()
        while results.count < 2 { await Task.yield() }
        save("c")
        while results.count < 3 { await Task.yield() }
        #expect(saved == ["a", "bad", "c"])
        #expect(results == [nil, "failed", nil])
    }
}

struct StravaDescriptionTests {
    @Test(arguments: [
        ("[fit-analyzer]\r\nTempo · steady @ 195 W\r\n[/fit-analyzer]", "Tempo · steady @ 195 W"),
        ("[fit-analyzer]\r\nTempo\r\n1h15 · 27.7 km\r\n[/fit-analyzer]", "Tempo\n1h15 · 27.7 km"),
        ("Tempo · steady", "Tempo · steady"),
        ("[fit-analyzer]\nSaw [fit-analyzer] on the sign\n[/fit-analyzer]", "Saw [fit-analyzer] on the sign"),
        ("[fit-analyzer]\r\n\r\nTempo\r\n\r\n[/fit-analyzer]", "Tempo"),
        ("[fit-analyzer]\n[/fit-analyzer]", ""),
    ])
    func hidesTheMarkers(text: String, shown: String) {
        #expect(displayedDescriptionBlock(text) == shown)
    }

    @Test func offersToReplaceOnlyWhatTheAthleteEdited() {
        for status in StravaDescriptionActionResult.known {
            let outcome = StravaDescriptionOutcome(StravaDescriptionPublishResponse(status: status, error: "Down"))
            #expect(outcome.needsForce == (status == .athleteEdited))
            #expect((outcome.message == "Down") == (status == .error))
        }
    }
}
