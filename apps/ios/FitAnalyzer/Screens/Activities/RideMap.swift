import FitCore
import SwiftUI

/// The track of a ride.
struct RideMap: View {
    let model: RideChartModel
    let track: GradientTrack

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            ExpandableMap(label: "Route map, \(track.pointCount) track points") {
                LinkedMap(model: model, track: track, isInteractive: $0)
            } legend: {
                GradientLegend()
            }
            GradientLegend()
        }
        .card()
    }
}

/// Follows the cursor and the selection of the chart.
private struct LinkedMap: View {
    let model: RideChartModel
    let track: GradientTrack
    let isInteractive: Bool

    var body: some View {
        TrackMap(
            lines: track.lines, selection: model.selected?.mapLine, pins: track.pins,
            cursor: model.cursor.flatMap { TrackPoint(model.records[$0]) }.map(GeoPoint.init),
            isInteractive: isInteractive)
    }
}
