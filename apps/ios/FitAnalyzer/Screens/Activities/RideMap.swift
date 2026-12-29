import FitCore
import SwiftUI

/// The track of a ride. In the page it is a picture, because a map that
/// scrolls would hold on to the finger; a tap opens one to explore.
struct RideMap: View {
    let model: RideChartModel
    let track: RideTrackLines
    @State private var isOpen = false

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Button { isOpen = true } label: {
                LinkedMap(model: model, track: track, isInteractive: false)
                    .allowsHitTesting(false)
                    .frame(height: 240)
                    .clipShape(.rect(cornerRadius: 12))
                    .overlay(alignment: .topTrailing) {
                        Image(systemName: "arrow.up.left.and.arrow.down.right")
                            .font(.footnote.weight(.semibold))
                            .padding(9)
                            .background(.regularMaterial, in: .circle)
                            .padding(8)
                    }
                    .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Route map, \(track.pointCount) track points")
            .accessibilityHint("Opens the map")
            GradientLegend()
        }
        .card()
        .fullScreenCover(isPresented: $isOpen) { fullMap }
    }

    private var fullMap: some View {
        NavigationStack {
            LinkedMap(model: model, track: track, isInteractive: true)
                .ignoresSafeArea(edges: .bottom)
                .safeAreaInset(edge: .bottom) {
                    GradientLegend().padding().frame(maxWidth: .infinity).background(.bar)
                }
                .navigationTitle("Route")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { Button("Done") { isOpen = false } }
        }
    }
}

/// Follows the cursor and the selection of the chart.
private struct LinkedMap: View {
    let model: RideChartModel
    let track: RideTrackLines
    let isInteractive: Bool

    var body: some View {
        TrackMap(
            lines: track.lines, selection: model.selected?.mapLine, pins: track.pins,
            cursor: model.cursor.flatMap { TrackPoint(model.records[$0]) }.map(GeoPoint.init),
            isInteractive: isInteractive)
    }
}

private struct GradientLegend: View {
    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 14) { entries }
            VStack(alignment: .leading, spacing: 4) { entries }
        }
        .font(.caption)
        .foregroundStyle(.secondary)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Colours show the gradient")
    }

    @ViewBuilder private var entries: some View {
        Text("Gradient")
        ForEach(GradientBand.allCases, id: \.self) { band in
            HStack(spacing: 5) {
                Capsule().fill(Color(uiColor: band.color)).frame(width: 14, height: 4)
                Text(band.label)
            }
        }
    }
}
