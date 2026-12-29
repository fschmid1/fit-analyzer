import FitAPI
import FitCore
import Observation
import SwiftUI

/// What the chart of a ride shows, and where the athlete points. The cursor
/// and the selection change with every movement of a finger; views that draw
/// lines must not read them.
@MainActor @Observable
final class RideChartModel {
    let records: [StoredRecord]
    let series: RideSeries
    let track: RideTrackLines?

    private(set) var window: ChartWindow
    var hidden: Set<RideMetric> = []
    /// Draws coarser while fingers zoom or move the window.
    private(set) var isMoving = false

    /// The record under the finger, or the last one that was.
    private(set) var cursor: Int?

    /// Whether dragging selects a range instead of moving the cursor.
    var isSelecting = false {
        didSet { if isSelecting { cursor = nil } else { clearSelection() } }
    }
    /// The range being drawn, first and last record in any order.
    private(set) var selection: Selection?
    /// The range and its averages, once the finger is lifted.
    private(set) var selected: SelectedRange?

    struct Selection: Equatable {
        /// Stays where it is while the other end follows the finger.
        var anchor: Int
        var end: Int
        var range: ClosedRange<Int> { min(anchor, end)...max(anchor, end) }
    }

    struct SelectedRange: Equatable {
        let start: Double
        let end: Double
        let stats: RideStats
        let mapLine: MapLine?
    }

    init(content: RideContent) {
        records = content.records
        series = content.series
        track = content.track
        window = ChartWindow(content.series.bounds)
    }

    var visibleMetrics: [RideMetric] { series.metrics.filter { !hidden.contains($0) } }

    func seconds(at index: Int) -> Double { series.seconds[index] }

    // MARK: Cursor

    func point(at fraction: Double) {
        let index = series.index(near: window.time(at: fraction))
        if cursor != index { cursor = index }
    }

    /// Moves the cursor by a small part of the window, for VoiceOver.
    func stepCursor(_ direction: Double) {
        let from = cursor.map(seconds) ?? window.range.lowerBound
        let time = from + direction * max(1, window.span / 40)
        cursor = series.index(near: min(max(time, window.range.lowerBound), window.range.upperBound))
    }

    /// A tap shows the values there, and hides them when they are shown already.
    func tap(at fraction: Double) {
        if let cursor, abs(window.fraction(of: seconds(at: cursor)) - fraction) < 0.05 {
            self.cursor = nil
        } else {
            point(at: fraction)
        }
    }

    // MARK: Selection

    func beginSelection(at fraction: Double) {
        let index = series.index(near: window.time(at: fraction))
        // Close to an edge, the drag moves that edge.
        if let range = selection?.range {
            let distances = [range.lowerBound, range.upperBound].map {
                abs(window.fraction(of: seconds(at: $0)) - fraction)
            }
            if let nearest = distances.min(), nearest < 0.07 {
                let movesStart = distances[0] == nearest
                selection = Selection(anchor: movesStart ? range.upperBound : range.lowerBound, end: index)
                return
            }
        }
        selection = Selection(anchor: index, end: index)
        selected = nil
    }

    func extendSelection(to fraction: Double) {
        let index = series.index(near: window.time(at: fraction))
        if selection?.end != index { selection?.end = index }
    }

    func endSelection() {
        guard let range = selection?.range, range.count > 1 else { return clearSelection() }
        let slice = records[range]
        let points = slice.compactMap(TrackPoint.init)
        selected = SelectedRange(
            start: seconds(at: range.lowerBound), end: seconds(at: range.upperBound), stats: RideStats(slice),
            mapLine: points.count > 1
                ? MapLine(segments: [points.map(GeoPoint.init)], color: ChartColor.blue, width: 8) : nil)
    }

    func clearSelection() {
        selection = nil
        selected = nil
    }

    // MARK: Window

    func zoom(to range: ClosedRange<Double>) {
        window.show(range)
        cursor = nil
        isSelecting = false
    }

    func resetZoom() { window.reset() }

    func pinch(span: Double, time: Double, fraction: Double) {
        isMoving = true
        window.show(span: span, with: time, at: fraction)
    }

    func centerWindow(on time: Double) { window.center(on: time) }

    func moveWindow(startingAt start: Double) {
        isMoving = true
        window.move(startingAt: start)
    }

    func endMoving() { isMoving = false }
}

/// What has to be worked out once from the records of a ride.
struct RideContent: Sendable {
    let records: [StoredRecord]
    let series: RideSeries
    let track: RideTrackLines?

    init(_ records: [StoredRecord]) {
        self.records = records
        series = RideSeries(records)
        track = RideTrackLines(records)
    }
}

/// A ride on the map, coloured by gradient.
struct RideTrackLines: Equatable, @unchecked Sendable {
    let lines: [MapLine]
    let pins: [MapPin]
    let pointCount: Int

    init?(_ records: [StoredRecord]) {
        let points = records.compactMap(TrackPoint.init)
        guard let first = points.first, let last = points.last, points.count > 1 else { return nil }
        pointCount = points.count
        let segments = Dictionary(grouping: TrackSegment.segments(points), by: \.band)
        lines = GradientBand.allCases.compactMap { band in
            segments[band].map { MapLine(segments: $0.map { $0.points.map(GeoPoint.init) }, color: band.color) }
        }
        pins = [
            MapPin(point: GeoPoint(first), title: "Start", icon: "play.fill", color: ChartColor.green),
            MapPin(point: GeoPoint(last), title: "Finish", icon: "flag.checkered", color: .darkGray),
        ]
    }
}

extension GeoPoint {
    init(_ point: TrackPoint) { self.init(latitude: point.latitude, longitude: point.longitude) }
}

extension GradientBand {
    var color: UIColor {
        switch self {
        case .easy: ChartColor.green
        case .moderate: ChartColor.yellow
        case .hard: ChartColor.orange
        case .steep: ChartColor.red
        }
    }
}

extension RideMetric {
    var label: String {
        switch self {
        case .power: "Power"
        case .heartRate: "Heart rate"
        case .cadence: "Cadence"
        case .speed: "Speed"
        case .gradient: "Gradient"
        }
    }

    var unit: String {
        switch self {
        case .power: "W"
        case .heartRate: "bpm"
        case .cadence: "rpm"
        case .speed: "km/h"
        case .gradient: "%"
        }
    }

    var color: Color {
        switch self {
        case .power: .power
        case .heartRate: .heartRate
        case .cadence: .cadence
        case .speed: .speed
        case .gradient: .gradient
        }
    }

    func text(_ value: Double?) -> String {
        guard let value else { return "—" }
        let digits = self == .speed || self == .gradient ? 1 : 0
        return "\(value.formatted(.number.precision(.fractionLength(digits)))) \(unit)"
    }
}
