import Charts
import FitCore
import SwiftUI

/// A marked part of the ride.
struct ChartBand: Hashable, Identifiable {
    enum Kind: Hashable { case interval, coach }

    let kind: Kind
    let start: Double
    let end: Double
    var label: String?

    var id: Self { self }
    var color: Color { kind == .interval ? .interval : .coach }
}

/// Every metric in a lane of its own, above one time axis.
struct RideChart: View {
    let model: RideChartModel
    let bands: [ChartBand]
    let canEdit: Bool
    let onAddInterval: (Double, Double) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            header
            toggles
            if model.visibleMetrics.isEmpty {
                Text("Choose a metric to show.").font(.subheadline).foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, minHeight: 120)
            } else {
                lanes
            }
            Overview(model: model)
            legend
            SelectionPanel(model: model, canEdit: canEdit, onAddInterval: onAddInterval)
        }
        .card()
        .onChange(of: bands, initial: true) { model.setEdges(bands.flatMap { [$0.start, $0.end] }) }
    }

    private var header: some View {
        HStack {
            Text("Chart").font(.headline).accessibilityAddTraits(.isHeader)
            Spacer()
            ZoomButton(model: model)
            Toggle(
                "Select range", systemImage: "selection.pin.in.out",
                isOn: Binding { model.isSelecting } set: { model.isSelecting = $0 }
            )
            .toggleStyle(.button)
            .labelStyle(.iconOnly)
            .frame(minWidth: 44, minHeight: 44)
        }
    }

    private var toggles: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 8) {
                ForEach(model.series.metrics) { metric in
                    let isShown = !model.hidden.contains(metric)
                    Button {
                        if isShown { model.hidden.insert(metric) } else { model.hidden.remove(metric) }
                    } label: {
                        HStack(spacing: 6) {
                            Circle().fill(isShown ? metric.color : .clear)
                                .strokeBorder(metric.color, lineWidth: 1.5).frame(width: 9, height: 9)
                            Text(metric.label).foregroundStyle(isShown ? .primary : .secondary)
                        }
                        .font(.footnote.weight(.medium))
                        .padding(.horizontal, 12)
                        .padding(.vertical, 7)
                        .background(.fill.tertiary, in: .capsule)
                        .frame(minHeight: 44)
                        .contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(isShown ? .isSelected : [])
                    .accessibilityHint(isShown ? "Hides the lane" : "Shows the lane")
                }
            }
        }
        .scrollIndicators(.hidden)
    }

    private var lanes: some View {
        VStack(alignment: .leading, spacing: 4) {
            CursorTime(model: model)
            VStack(spacing: 8) {
                ForEach(model.visibleMetrics) { metric in
                    VStack(alignment: .leading, spacing: 2) {
                        LaneHeader(model: model, metric: metric)
                        Lane(model: model, metric: metric)
                    }
                }
            }
            .background { BandLayer(model: model, bands: bands).padding(.trailing, Lane.axisWidth) }
            .overlay { PointerLayer(model: model).padding(.trailing, Lane.axisWidth) }
            TimeAxis(model: model).padding(.trailing, Lane.axisWidth)
        }
    }

    @ViewBuilder private var legend: some View {
        let kinds = Set(bands.map(\.kind))
        if !kinds.isEmpty {
            HStack(spacing: 16) {
                if kinds.contains(.interval) { swatch("Intervals", .interval) }
                if kinds.contains(.coach) { swatch("Marked by the coach", .coach) }
            }
            .font(.caption)
            .foregroundStyle(.secondary)
        }
    }

    private func swatch(_ label: String, _ color: Color) -> some View {
        HStack(spacing: 6) {
            RoundedRectangle(cornerRadius: 3).fill(color.opacity(0.3)).strokeBorder(color).frame(width: 16, height: 12)
            Text(label)
        }
    }
}

private struct ZoomButton: View {
    let model: RideChartModel

    var body: some View {
        if model.window.isZoomed {
            Button("Show all") { model.resetZoom() }.font(.subheadline).frame(minHeight: 44)
        }
    }
}

// MARK: - Lanes

private struct Lane: View {
    let model: RideChartModel
    let metric: RideMetric

    static let axisWidth = 38.0

    var body: some View {
        let window = model.window.range
        let points = model.series.points(
            metric, in: window, resolution: model.isMoving ? RideSeries.resolution / 2 : RideSeries.resolution)
        let domain = model.series.axis(metric, points).domain
        HStack(spacing: 4) {
            LineChart(points: points, window: window, domain: domain, metric: metric, showsGrid: true)
            VStack(alignment: .leading) {
                Text(domain.upperBound.formatted())
                Spacer(minLength: 0)
                Text(domain.lowerBound.formatted())
            }
            .font(.system(size: 10))
            .monospacedDigit()
            .foregroundStyle(.secondary)
            .frame(width: Self.axisWidth - 4, alignment: .leading)
            .accessibilityHidden(true)
        }
        .frame(height: metric == .power ? 92 : 56)
    }
}

/// One line without any text around it, so that the plots of all lanes have
/// the same width and a time is at the same place in each.
private struct LineChart: View, Equatable {
    let points: [ChartPoint]
    let window: ClosedRange<Double>
    let domain: ClosedRange<Double>
    let metric: RideMetric
    let showsGrid: Bool

    var body: some View {
        Chart(points, id: \.seconds) { point in
            LineMark(x: .value("Time", point.seconds), y: .value(metric.label, point.value))
                .lineStyle(StrokeStyle(lineWidth: showsGrid ? 2 : 1, lineCap: .round, lineJoin: .round))
                .foregroundStyle(metric.color)
        }
        .chartXScale(domain: window, range: .plotDimension(padding: 0))
        .chartYScale(domain: domain, range: .plotDimension(padding: 0))
        .chartXAxis(.hidden)
        .chartYAxis {
            if showsGrid {
                AxisMarks(values: gridLines) { AxisGridLine().foregroundStyle(Color.primary.opacity(0.08)) }
            }
        }
        .chartPlotStyle { $0.clipped() }
        .chartLegend(.hidden)
        .accessibilityHidden(true)
    }

    private var gridLines: [Double] {
        let middle = metric == .gradient ? 0 : (domain.lowerBound + domain.upperBound) / 2
        return [domain.lowerBound, middle, domain.upperBound]
    }
}

private struct LaneHeader: View {
    let model: RideChartModel
    let metric: RideMetric

    var body: some View {
        HStack(spacing: 6) {
            Circle().fill(metric.color).frame(width: 7, height: 7)
            Text(metric.label).foregroundStyle(.secondary)
            Spacer()
            if let cursor = model.cursor {
                Text(metric.text(model.series.value(metric, at: cursor))).fontWeight(.semibold).monospacedDigit()
            } else {
                Text(metric.unit).foregroundStyle(.secondary)
            }
        }
        .font(.caption)
        .accessibilityHidden(true)
    }
}

private struct CursorTime: View {
    let model: RideChartModel

    var body: some View {
        Group {
            if let cursor = model.cursor {
                Text(elapsedText(model.seconds(at: cursor))).fontWeight(.semibold).monospacedDigit()
            } else if let range = model.selection?.range {
                Text("\(elapsedText(model.seconds(at: range.lowerBound))) – \(elapsedText(model.seconds(at: range.upperBound)))")
                    .fontWeight(.semibold).monospacedDigit()
            } else {
                Text(model.isSelecting ? "Drag to select a range" : "Drag to read values, pinch to zoom")
                    .foregroundStyle(.secondary)
            }
        }
        .font(.caption)
        .accessibilityHidden(true)
    }
}

private struct TimeAxis: View {
    let model: RideChartModel

    var body: some View {
        let window = model.window
        GeometryReader { geometry in
            ForEach(timeTicks(in: window.range, count: 5), id: \.self) { tick in
                let x = window.fraction(of: tick) * geometry.size.width
                Text(elapsedText(tick))
                    .fixedSize()
                    // Labels stay inside at both ends.
                    .position(x: min(max(x, 20), geometry.size.width - 20), y: 7)
            }
        }
        .font(.system(size: 10))
        .monospacedDigit()
        .foregroundStyle(.secondary)
        .frame(height: 14)
        .accessibilityHidden(true)
    }
}

// MARK: - Layers across all lanes

private struct BandLayer: View {
    let model: RideChartModel
    let bands: [ChartBand]

    var body: some View {
        let window = model.window
        Canvas { context, size in
            for band in bands {
                let start = max(0, window.fraction(of: band.start)) * size.width
                let end = min(1, window.fraction(of: band.end)) * size.width
                guard end > 0, start < size.width, end >= start else { continue }
                let rect = CGRect(x: start, y: 0, width: max(2, end - start), height: size.height)
                context.fill(Path(rect), with: .color(band.color.opacity(0.16)))
                var edges = Path()
                for x in [rect.minX, rect.maxX] {
                    edges.move(to: CGPoint(x: x, y: 0))
                    edges.addLine(to: CGPoint(x: x, y: size.height))
                }
                context.stroke(edges, with: .color(band.color.opacity(0.6)), style: StrokeStyle(lineWidth: 1, dash: [4, 3]))
            }
        }
        .accessibilityHidden(true)
    }
}

/// The cursor, the selection and the gestures. Moving a finger redraws this and
/// leaves the lines alone.
private struct PointerLayer: View {
    let model: RideChartModel
    @State private var haptics = ChartHaptics()
    @State private var pinchStart: (span: Double, time: Double)?

    var body: some View {
        let window = model.window
        GeometryReader { geometry in
            let width = geometry.size.width
            if let range = model.selection?.range {
                let start = min(1, max(0, window.fraction(of: model.seconds(at: range.lowerBound)))) * width
                let end = min(1, max(0, window.fraction(of: model.seconds(at: range.upperBound)))) * width
                Rectangle().fill(Color.accentColor.opacity(0.15))
                    .overlay(alignment: .leading) { edge }
                    .overlay(alignment: .trailing) { edge }
                    .frame(width: max(2, end - start))
                    .offset(x: start)
            }
            if let cursor = model.cursor {
                let fraction = window.fraction(of: model.seconds(at: cursor))
                if (0...1).contains(fraction) {
                    Rectangle().fill(.primary).frame(width: 1.5).offset(x: fraction * width - 0.75)
                }
            }
            ChartGestures(onDrag: drag, onTap: tap, onPinch: pinch)
        }
        .accessibilityElement()
        .accessibilityLabel("Ride chart")
        .accessibilityValue(spokenValue)
        .accessibilityHint("Swipe up or down to move through the ride")
        .accessibilityAdjustableAction { direction in
            switch direction {
            case .increment: model.stepCursor(1)
            case .decrement: model.stepCursor(-1)
            @unknown default: break
            }
        }
    }

    private var edge: some View { Rectangle().fill(Color.accentColor).frame(width: 2) }

    private var spokenValue: String {
        guard let cursor = model.cursor else {
            return "\(elapsedText(model.window.range.lowerBound)) to \(elapsedText(model.window.range.upperBound))"
        }
        let values = model.visibleMetrics.map { "\($0.label) \($0.text(model.series.value($0, at: cursor)))" }
        return ([elapsedText(model.seconds(at: cursor))] + values).joined(separator: ", ")
    }

    private func drag(_ phase: ChartGestures.Phase, _ fraction: Double) {
        guard model.isSelecting else {
            if phase == .began { haptics.prepare() }
            if phase != .ended {
                let before = model.cursor
                model.point(at: fraction)
                // Where a drag begins is no movement.
                if phase == .changed { haptics.play(model.tick(from: before, to: model.cursor)) }
            }
            return
        }
        switch phase {
        case .began:
            haptics.prepare()
            model.beginSelection(at: fraction)
            haptics.mark()
        case .changed:
            let before = model.selection?.end
            model.extendSelection(to: fraction)
            haptics.play(model.tick(from: before, to: model.selection?.end))
        case .ended:
            model.endSelection()
            if model.selected != nil { haptics.mark() }
        }
    }

    private func tap(_ fraction: Double) {
        if model.isSelecting { model.clearSelection() } else { model.tap(at: fraction) }
    }

    private func pinch(_ phase: ChartGestures.Phase, _ scale: Double, _ fraction: Double) {
        switch phase {
        case .began: pinchStart = (model.window.span, model.window.time(at: fraction))
        case .changed:
            guard let pinchStart, scale > 0 else { return }
            model.pinch(span: pinchStart.span / scale, time: pinchStart.time, fraction: fraction)
        case .ended:
            pinchStart = nil
            model.endMoving()
        }
    }
}

/// The whole ride, with the part the chart shows. Dragging moves that part.
private struct Overview: View {
    let model: RideChartModel

    var body: some View {
        if let metric = model.series.metrics.first {
            OverviewLine(series: model.series, metric: metric)
                .overlay { OverviewWindow(model: model) }
                .background(.fill.quaternary)
                .clipShape(.rect(cornerRadius: 6))
                .frame(height: 44)
                .padding(.trailing, Lane.axisWidth)
        }
    }
}

private struct OverviewLine: View {
    let series: RideSeries
    let metric: RideMetric

    var body: some View {
        let points = series.points(metric, in: series.bounds, resolution: 150)
        LineChart(
            points: points, window: series.bounds, domain: series.axis(metric, points).domain, metric: metric,
            showsGrid: false
        )
        .opacity(0.7)
    }
}

private struct OverviewWindow: View {
    let model: RideChartModel
    /// Between the finger and the start of the window, in seconds.
    @State private var grip: Double?

    var body: some View {
        let window = model.window
        let whole = ChartWindow(window.bounds)
        GeometryReader { geometry in
            let start = whole.fraction(of: window.range.lowerBound) * geometry.size.width
            let end = window.isZoomed ? whole.fraction(of: window.range.upperBound) * geometry.size.width : geometry.size.width
            HStack(spacing: 0) {
                Rectangle().fill(.background.opacity(0.65)).frame(width: max(0, start))
                RoundedRectangle(cornerRadius: 6)
                    .strokeBorder(window.isZoomed ? Color.accentColor : .clear, lineWidth: 2)
                    .frame(width: max(8, end - start))
                Rectangle().fill(.background.opacity(0.65))
            }
            ChartGestures { phase, fraction in
                let time = whole.time(at: fraction)
                switch phase {
                case .began:
                    // Outside the window, the window comes to the finger.
                    if !window.range.contains(time) { model.centerWindow(on: time) }
                    grip = time - model.window.range.lowerBound
                case .changed: model.moveWindow(startingAt: time - (grip ?? 0))
                case .ended: model.endMoving()
                }
            } onTap: { model.centerWindow(on: whole.time(at: $0)) }
        }
        .accessibilityElement()
        .accessibilityLabel("Shown part of the ride")
        .accessibilityValue("\(elapsedText(window.range.lowerBound)) to \(elapsedText(window.range.upperBound))")
        .accessibilityAdjustableAction { direction in
            let step = window.span / 2 * (direction == .increment ? 1 : -1)
            model.moveWindow(startingAt: window.range.lowerBound + step)
            model.endMoving()
        }
    }
}

// MARK: - Selection

private struct SelectionPanel: View {
    let model: RideChartModel
    let canEdit: Bool
    let onAddInterval: (Double, Double) -> Void

    var body: some View {
        if let selected = model.selected {
            Divider()
            let stats = selected.stats
            VStack(alignment: .leading, spacing: 12) {
                Text("Selected range").font(.subheadline.weight(.semibold))
                StatGrid {
                    StatTile(title: "Duration", value: elapsedText(stats.duration))
                    StatTile(title: "Avg power", value: figure(stats.avgPower, "W"))
                    StatTile(title: "Normalized", value: figure(stats.normalizedPower, "W"))
                    StatTile(title: "Avg HR", value: figure(stats.avgHeartRate, "bpm"))
                    StatTile(title: "Avg cadence", value: figure(stats.avgCadence, "rpm"))
                    StatTile(title: "Norm. cadence", value: figure(stats.normalizedCadence, "rpm"))
                }
                ViewThatFits(in: .horizontal) {
                    HStack { actions(selected) }
                    VStack(alignment: .leading) { actions(selected) }
                }
                .buttonStyle(.bordered)
                .controlSize(.large)
                .font(.subheadline)
            }
        }
    }

    @ViewBuilder private func actions(_ selected: RideChartModel.SelectedRange) -> some View {
        Button("Zoom", systemImage: "plus.magnifyingglass") { model.zoom(to: selected.start...selected.end) }
        Button("Add interval", systemImage: "plus") {
            onAddInterval(selected.start, selected.end)
            model.isSelecting = false
        }
        .disabled(!canEdit)
        Button("Clear") { model.clearSelection() }
    }
}

/// A whole number with its unit, or N/A.
func figure(_ value: Double?, _ unit: String) -> String {
    value.map { "\(formatNumber($0)) \(unit)" } ?? "N/A"
}
