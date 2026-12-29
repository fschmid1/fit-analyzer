import FitAPI
import Testing

@testable import FitCore

@Suite struct ScrubTicksTests {
    private let series = RideSeries((0...400).map { StoredRecord(timestamp: .init(""), elapsedSeconds: Double($0)) })

    @Test func findsTheEdgeNearby() {
        let edges = ChartEdges([200.4, 100, 100.2], in: series)
        #expect(edges.times == [100, 200])
        #expect(edges.nearest(to: 96, within: 5) == 100)
        #expect(edges.nearest(to: 104, within: 5) == 100)
        #expect(edges.nearest(to: 106, within: 5) == nil)
        #expect(edges.nearest(to: 160, within: 100) == 200)
        #expect(ChartEdges([5], in: RideSeries([])).nearest(to: 5, within: 5) == nil)
    }

    @Test func ticksPerStepAndAtEdges() {
        let window = ChartWindow(series.bounds)
        let edges = ChartEdges([105], in: series)
        func tick(_ start: Double, _ end: Double) -> ScrubTick? { .between(start, end, in: window, edges: edges) }
        // A step is ten seconds here.
        #expect(tick(21, 28) == nil)
        #expect(tick(28, 31) == .step)
        #expect(tick(31, 28) == .step)
        #expect(tick(101, 105) == .edge)
        #expect(tick(109, 105) == .edge)
        #expect(tick(90, 130) == .edge)
        #expect(tick(130, 90) == .edge)
        // Holding still or leaving it is not felt again.
        #expect(tick(105, 105) == nil)
        #expect(tick(105, 107) == nil)
        #expect(tick(105, 103) == nil)
    }
}
