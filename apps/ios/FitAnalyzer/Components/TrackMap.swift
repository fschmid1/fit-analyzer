import MapKit
import SwiftUI

struct GeoPoint: Hashable, Sendable {
    var latitude: Double
    var longitude: Double

    var coordinate: CLLocationCoordinate2D { CLLocationCoordinate2D(latitude: latitude, longitude: longitude) }
}

/// Tracks drawn in one colour. The segments of a line do not add up where they
/// cross; two lines with a translucent colour do, which makes a heatmap.
struct MapLine: Equatable {
    var segments: [[GeoPoint]]
    var color: UIColor
    var width: CGFloat = 4
}

struct MapPin: Hashable {
    var point: GeoPoint
    var title: String
    var icon: String
    var color: UIColor
}

/// A map with tracks on it. MapKit's own view, because SwiftUI's `Map` gets
/// slow with the thousands of points of a ride.
struct TrackMap: UIViewRepresentable {
    var lines: [MapLine]
    /// Drawn above `lines` and replaced without touching them.
    var selection: MapLine?
    var pins: [MapPin] = []
    /// Follows the chart's scrubber.
    var cursor: GeoPoint?
    var isInteractive = true
    /// Draws the lines once as a picture instead of again in every frame. Keeps
    /// hundreds of lines smooth to pan; they take a moment to sharpen on zoom.
    var isRasterized = false

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> MKMapView {
        let map = FittingMapView()
        map.delegate = context.coordinator
        map.preferredConfiguration = MKStandardMapConfiguration(emphasisStyle: .muted)
        map.showsCompass = false
        map.isPitchEnabled = false
        map.isRotateEnabled = false
        return map
    }

    func updateUIView(_ map: MKMapView, context: Context) {
        map.isScrollEnabled = isInteractive
        map.isZoomEnabled = isInteractive
        context.coordinator.update(map as! FittingMapView, to: self)
    }

    @MainActor final class Coordinator: NSObject, MKMapViewDelegate {
        private var shown: TrackMap?
        private var lineOverlays: [MKOverlay] = []
        private var selectionOverlay: MKOverlay?
        private var pinAnnotations: [PinAnnotation] = []
        private var cursor: CursorAnnotation?
        private var styles: [ObjectIdentifier: MapLine] = [:]

        func update(_ map: FittingMapView, to next: TrackMap) {
            if shown?.lines != next.lines {
                remove(lineOverlays, from: map)
                if next.isRasterized {
                    let picture = LinePicture(next.lines)
                    lineOverlays = picture.map { [$0] } ?? []
                    map.addOverlays(lineOverlays, level: .aboveRoads)
                } else {
                    lineOverlays = next.lines.map { add($0, to: map, level: .aboveRoads) }
                }
                fit(map, next.lines, next.pins)
            }
            if shown?.selection != next.selection {
                remove(selectionOverlay.map { [$0] } ?? [], from: map)
                selectionOverlay = next.selection.map { add($0, to: map, level: .aboveLabels) }
            }
            if shown?.pins != next.pins {
                map.removeAnnotations(pinAnnotations)
                pinAnnotations = next.pins.map(PinAnnotation.init)
                map.addAnnotations(pinAnnotations)
                if next.lines.isEmpty { fit(map, next.lines, next.pins) }
            }
            if let point = next.cursor {
                if let cursor {
                    cursor.coordinate = point.coordinate
                } else {
                    let added = CursorAnnotation(coordinate: point.coordinate)
                    cursor = added
                    map.addAnnotation(added)
                }
            } else if let old = cursor {
                map.removeAnnotation(old)
                cursor = nil
            }
            shown = next
        }

        private func add(_ line: MapLine, to map: MKMapView, level: MKOverlayLevel) -> MKOverlay {
            let overlay = MKMultiPolyline(
                line.segments.filter { $0.count > 1 }.map {
                    MKPolyline(coordinates: $0.map(\.coordinate), count: $0.count)
                })
            styles[ObjectIdentifier(overlay)] = line
            map.addOverlay(overlay, level: level)
            return overlay
        }

        private func remove(_ overlays: [MKOverlay], from map: MKMapView) {
            for overlay in overlays { styles[ObjectIdentifier(overlay)] = nil }
            map.removeOverlays(overlays)
        }

        private func fit(_ map: FittingMapView, _ lines: [MapLine], _ pins: [MapPin]) {
            let points = lines.lazy.flatMap(\.segments).joined().map(\.coordinate) + pins.map(\.point.coordinate)
            let rect = points.reduce(MKMapRect.null) {
                $0.union(MKMapRect(origin: MKMapPoint($1), size: MKMapSize(width: 0, height: 0)))
            }
            // A single point has no extent to zoom to.
            map.fit(rect.isNull ? nil : rect.width + rect.height > 0 ? rect : rect.insetBy(dx: -5000, dy: -5000))
        }

        func mapView(_ mapView: MKMapView, rendererFor overlay: any MKOverlay) -> MKOverlayRenderer {
            if let picture = overlay as? LinePicture { return LinePictureRenderer(picture) }
            guard let polyline = overlay as? MKMultiPolyline else { return MKOverlayRenderer(overlay: overlay) }
            let renderer = MKMultiPolylineRenderer(multiPolyline: polyline)
            let style = styles[ObjectIdentifier(overlay)]
            renderer.strokeColor = style?.color
            renderer.lineWidth = style?.width ?? 4
            renderer.lineCap = .round
            renderer.lineJoin = .round
            return renderer
        }

        func mapView(_ mapView: MKMapView, viewFor annotation: any MKAnnotation) -> MKAnnotationView? {
            switch annotation {
            case is CursorAnnotation:
                let view = mapView.dequeueReusableAnnotationView(withIdentifier: "cursor")
                    ?? MKAnnotationView(annotation: annotation, reuseIdentifier: "cursor")
                view.annotation = annotation
                view.image = Self.dot
                view.zPriority = .max
                view.displayPriority = .required
                return view
            case let pin as PinAnnotation:
                let view = mapView.dequeueReusableAnnotationView(withIdentifier: "pin") as? MKMarkerAnnotationView
                    ?? MKMarkerAnnotationView(annotation: annotation, reuseIdentifier: "pin")
                view.annotation = annotation
                view.glyphImage = UIImage(systemName: pin.pin.icon)
                view.markerTintColor = pin.pin.color
                view.displayPriority = .required
                return view
            default: return nil
            }
        }

        private static let dot = UIGraphicsImageRenderer(size: CGSize(width: 18, height: 18)).image { context in
            UIColor.white.setFill()
            context.cgContext.fillEllipse(in: CGRect(x: 0, y: 0, width: 18, height: 18))
            UIColor.label.resolvedColor(with: UITraitCollection(userInterfaceStyle: .light)).setFill()
            context.cgContext.fillEllipse(in: CGRect(x: 3, y: 3, width: 12, height: 12))
        }
    }
}

/// Many lines as one overlay.
private final class LinePicture: NSObject, MKOverlay {
    struct Stroke {
        let path: CGPath
        let color: CGColor
        let width: CGFloat
    }

    /// In map points from the origin of `boundingMapRect`.
    let strokes: [Stroke]
    let boundingMapRect: MKMapRect
    let coordinate: CLLocationCoordinate2D

    /// Nil without a line to draw.
    init?(_ lines: [MapLine]) {
        let lines = lines.map { line in
            (line, line.segments.filter { $0.count > 1 }.map { $0.map { MKMapPoint($0.coordinate) } })
        }
        let points = lines.lazy.flatMap(\.1).joined()
        guard let left = points.map(\.x).min(), let right = points.map(\.x).max(),
            let top = points.map(\.y).min(), let bottom = points.map(\.y).max()
        else { return nil }
        // Room for the width of the lines at the edge.
        boundingMapRect = MKMapRect(x: left, y: top, width: right - left, height: bottom - top)
            .insetBy(dx: -(right - left) / 20 - 1000, dy: -(bottom - top) / 20 - 1000)
        coordinate = MKMapPoint(x: boundingMapRect.midX, y: boundingMapRect.midY).coordinate
        let origin = boundingMapRect.origin
        strokes = lines.map { line, segments in
            let path = CGMutablePath()
            for segment in segments {
                path.addLines(between: segment.map { CGPoint(x: $0.x - origin.x, y: $0.y - origin.y) })
            }
            return Stroke(path: path.copy()!, color: line.color.cgColor, width: line.width)
        }
    }
}

private final class LinePictureRenderer: MKOverlayRenderer {
    private let strokes: [LinePicture.Stroke]

    init(_ picture: LinePicture) {
        strokes = picture.strokes
        super.init(overlay: picture)
    }

    /// MapKit calls this per tile, from its own threads.
    override func draw(_ mapRect: MKMapRect, zoomScale: MKZoomScale, in context: CGContext) {
        let tile = rect(for: mapRect)
        context.setLineCap(.round)
        context.setLineJoin(.round)
        for stroke in strokes {
            let width = stroke.width / zoomScale
            guard stroke.path.boundingBox.insetBy(dx: -width, dy: -width).intersects(tile) else { continue }
            context.setStrokeColor(stroke.color)
            context.setLineWidth(width)
            context.addPath(stroke.path)
            context.strokePath()
        }
    }
}

/// Shows the tracks once it has a size; before the first layout MapKit would
/// zoom to a view of zero width.
final class FittingMapView: MKMapView {
    private var pending: MKMapRect?

    func fit(_ rect: MKMapRect?) {
        pending = rect
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard let rect = pending, bounds.width > 0, bounds.height > 0 else { return }
        pending = nil
        setVisibleMapRect(
            rect, edgePadding: UIEdgeInsets(top: 28, left: 28, bottom: 28, right: 28), animated: false)
    }
}

private final class CursorAnnotation: NSObject, MKAnnotation {
    @objc dynamic var coordinate: CLLocationCoordinate2D

    init(coordinate: CLLocationCoordinate2D) { self.coordinate = coordinate }
}

private final class PinAnnotation: NSObject, MKAnnotation {
    let pin: MapPin
    var coordinate: CLLocationCoordinate2D { pin.point.coordinate }
    var title: String? { pin.title }

    init(pin: MapPin) { self.pin = pin }
}
