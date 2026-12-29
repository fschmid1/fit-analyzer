import FitCore
import FitStore
import SwiftUI

/// Where the rides of a period went. Every ride is one translucent line, so
/// roads ridden often get darker.
struct HeatmapScreen: View {
    let library: FitLibrary
    @State private var range = StatsRange.last(30)

    var body: some View {
        CachedScreen(
            source: ScreenSource(
                cached: { await library.cached(.heatmap(range)) }, refresh: { try await library.refreshHeatmap(range) }),
            empty: { tracks in
                tracks.rides.isEmpty
                    ? EmptyNote(
                        title: "No rides with GPS", icon: "map", detail: "Choose a longer period to see more rides.")
                    : nil
            }
        ) { HeatmapView(tracks: $0) }
        .id(range)
        .safeAreaInset(edge: .top, spacing: 0) { RangePicker(range: $range) }
        .navigationTitle("Heatmap")
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct HeatmapView: View {
    let tracks: RideTracks
    /// Built once per answer: comparing the lines is what makes the map cheap
    /// to update, building them is not.
    @State private var lines: [MapLine] = []

    var body: some View {
        TrackMap(lines: lines, isRasterized: true)
            .ignoresSafeArea(edges: [.horizontal, .bottom])
            // At the top: Apple's attribution at the bottom must stay readable.
            .overlay(alignment: .topLeading) {
                Text(summary)
                    .font(.footnote)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 6)
                    .background(.regularMaterial, in: .capsule)
                    .padding()
            }
            .accessibilityLabel("Map of your rides, \(summary)")
            .onChange(of: tracks, initial: true) {
                let color = ChartColor.red.withAlphaComponent(0.4)
                lines = tracks.rides.map { ride in
                    MapLine(
                        segments: ride.map { $0.map { GeoPoint(latitude: $0.lat, longitude: $0.lng) } }, color: color,
                        width: 3)
                }
            }
    }

    private var summary: String {
        let count = tracks.rides.count
        return "\(count) \(count == 1 ? "ride" : "rides"), \(tracks.pointCount.formatted()) GPS points"
    }
}
