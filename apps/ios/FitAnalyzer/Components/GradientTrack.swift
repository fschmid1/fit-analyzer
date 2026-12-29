import FitCore
import SwiftUI

/// A track on the map, coloured by gradient.
struct GradientTrack: Equatable, @unchecked Sendable {
    let lines: [MapLine]
    let pins: [MapPin]
    let pointCount: Int
    /// The gradients that occur.
    let bands: [GradientBand]

    init?(_ points: [TrackPoint]) {
        guard let first = points.first, let last = points.last, points.count > 1 else { return nil }
        pointCount = points.count
        let segments = Dictionary(grouping: TrackSegment.segments(points), by: \.band)
        bands = GradientBand.allCases.filter { segments[$0] != nil }
        lines = bands.map { band in
            MapLine(segments: segments[band]!.map { $0.points.map(GeoPoint.init) }, color: band.color)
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

struct GradientLegend: View {
    var bands = GradientBand.allCases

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
        ForEach(bands, id: \.self) { band in
            HStack(spacing: 5) {
                Capsule().fill(Color(uiColor: band.color)).frame(width: 14, height: 4)
                Text(band.label).fixedSize()
            }
        }
    }
}
