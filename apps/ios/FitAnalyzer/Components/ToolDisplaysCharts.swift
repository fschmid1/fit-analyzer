import Charts
import FitCore
import SwiftUI

struct TrainingLoadView: View {
    let load: TrainingLoadDisplay
    @State private var selected: Date?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            StatGrid {
                StatTile(title: "CTL", value: load.ctl, detail: "Fitness")
                StatTile(title: "ATL", value: load.atl, detail: "Fatigue")
                StatTile(title: "TSB", value: load.tsb, detail: load.form ?? "Form")
            }
            if load.days.count > 1 {
                ChartCaption(title: "Fitness and fatigue", value: day.map { "\($0.date.chartDay): CTL \($0.fitness.formatted()), ATL \($0.fatigue.formatted())" })
                Chart {
                    ForEach(load.days, id: \.date) { day in
                        LineMark(x: .value("Day", day.date), y: .value("Load", day.fitness), series: .value("", "CTL"))
                            .foregroundStyle(by: .value("Series", "Fitness (CTL)"))
                        LineMark(x: .value("Day", day.date), y: .value("Load", day.fatigue), series: .value("", "ATL"))
                            .foregroundStyle(by: .value("Series", "Fatigue (ATL)"))
                    }
                    ChartCursor(date: day?.date)
                }
                .chartForegroundStyleScale([
                    "Fitness (CTL)": Color(uiColor: ChartColor.blue), "Fatigue (ATL)": Color(uiColor: ChartColor.orange),
                ])
                .toolChart(selection: $selected, height: 130)
                .accessibilityLabel("Fitness and fatigue over \(load.days.count) days")
                .accessibilityValue("Fitness \(load.ctl), fatigue \(load.atl)")

                ChartCaption(title: "Form", value: day.map { "\($0.date.chartDay): TSB \($0.form.formatted())" })
                Chart {
                    RuleMark(y: .value("Balance", 0)).foregroundStyle(Color.secondary).lineStyle(StrokeStyle(lineWidth: 1))
                    ForEach(load.days, id: \.date) { day in
                        LineMark(x: .value("Day", day.date), y: .value("Form", day.form))
                            .foregroundStyle(Color(uiColor: ChartColor.aqua))
                    }
                    ChartCursor(date: day?.date)
                }
                .toolChart(selection: $selected, height: 90)
                .accessibilityLabel("Form over \(load.days.count) days")
                .accessibilityValue("Form \(load.tsb)")
            }
            Text(load.summary).font(.caption).foregroundStyle(.secondary)
        }
    }

    private var day: TrainingLoadDisplay.Day? {
        selected.flatMap { date in load.days.nearest(to: date, by: \.date) }
    }
}

struct TrendView: View {
    let trend: TrendDisplay
    @State private var selected: Date?

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                Text(trend.metric).fontWeight(.medium)
                Label(trend.direction, systemImage: arrow).foregroundStyle(.secondary)
            }
            .accessibilityElement(children: .combine)
            if trend.points.count > 1 {
                ChartCaption(
                    title: nil,
                    value: point.map { point in
                        "\(point.date.chartDay): \(point.value.formatted(.number.precision(.fractionLength(0...1))))"
                            + (point.average.map {
                                ", average \($0.formatted(.number.precision(.fractionLength(0...1))))"
                            } ?? "")
                    } ?? "Touch the chart to read values")
                Chart {
                    ForEach(trend.points.indices, id: \.self) { index in
                        let point = trend.points[index]
                        LineMark(
                            x: .value("Day", point.date), y: .value(trend.metric, point.value),
                            series: .value("", "value")
                        )
                        .foregroundStyle(by: .value("Series", "Per ride"))
                        if let average = point.average {
                            LineMark(
                                x: .value("Day", point.date), y: .value(trend.metric, average),
                                series: .value("", "average")
                            )
                            .foregroundStyle(by: .value("Series", "Average"))
                            .lineStyle(StrokeStyle(lineWidth: 2, dash: [4, 3]))
                        }
                    }
                    ChartCursor(date: point?.date)
                }
                .chartForegroundStyleScale([
                    "Per ride": Color(uiColor: ChartColor.blue), "Average": Color(uiColor: ChartColor.orange),
                ])
                .chartYScale(domain: .automatic(includesZero: false))
                .toolChart(selection: $selected, height: 130)
                .accessibilityLabel("\(trend.metric), \(trend.points.count) rides")
                .accessibilityValue("\(trend.direction), \(trend.summary)")
            }
            Text(trend.summary).font(.caption).foregroundStyle(.secondary)
        }
    }

    private var point: TrendDisplay.Point? {
        selected.flatMap { date in trend.points.nearest(to: date, by: \.date) }
    }

    private var arrow: String {
        switch trend.direction {
        case "improving": "arrow.up"
        case "declining": "arrow.down"
        default: "arrow.right"
        }
    }
}

struct PowerCurveView: View {
    let curve: PowerCurveDisplay
    @ScaledMetric(relativeTo: .footnote) private var barHeight = 12.0

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Power curve · \(curve.date)").foregroundStyle(.secondary)
            Grid(alignment: .leading, horizontalSpacing: 8, verticalSpacing: 6) {
                ForEach(curve.points) { point in
                    GridRow {
                        Text(point.label).foregroundStyle(.secondary)
                        bars(point)
                        Text(point.watts).fontWeight(.medium).gridColumnAlignment(.trailing)
                        Text(point.percent ?? "").foregroundStyle(.secondary).gridColumnAlignment(.trailing)
                    }
                    .monospacedDigit()
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(point.label)
                    .accessibilityValue("\(point.watts)" + (point.percent.map { ", \($0) of the best" } ?? ""))
                }
            }
            HStack(spacing: 14) {
                key("This ride", Color.power)
                key("All-time best", Color.power.opacity(0.25))
            }
            .font(.caption)
            .foregroundStyle(.secondary)
            .accessibilityHidden(true)
        }
    }

    private func bars(_ point: PowerCurveDisplay.Point) -> some View {
        GeometryReader { geometry in
            ZStack(alignment: .leading) {
                bar(point.best, geometry.size.width).fill(Color.power.opacity(0.25))
                bar(point.current, geometry.size.width).fill(Color.power)
            }
        }
        .frame(height: barHeight)
    }

    private func bar(_ watts: Double?, _ width: CGFloat) -> some Shape {
        UnevenRoundedRectangle(bottomTrailingRadius: 3, topTrailingRadius: 3)
            .size(width: width * (watts ?? 0) / curve.maximum, height: barHeight)
    }

    private func key(_ name: String, _ color: Color) -> some View {
        HStack(spacing: 5) {
            RoundedRectangle(cornerRadius: 2).fill(color).frame(width: 10, height: 10)
            Text(name)
        }
    }
}

struct ZoneAnalysisView: View {
    let analysis: ZoneAnalysisDisplay

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            if !analysis.powerZones.isEmpty { zones(analysis.powerTitle, analysis.powerZones, .power) }
            if !analysis.hrZones.isEmpty { zones(analysis.hrTitle, analysis.hrZones, .heartRate) }
        }
    }

    private func zones(_ title: String, _ zones: [ZoneAnalysisDisplay.Zone], _ color: Color) -> some View {
        // Harder zones are stronger in colour.
        func shade(_ zone: ZoneAnalysisDisplay.Zone) -> Color {
            color.opacity(0.2 + 0.8 * Double(zone.index) / Double(max(zones.count - 1, 1)))
        }
        return VStack(alignment: .leading, spacing: 6) {
            Text(title).foregroundStyle(.secondary)
            GeometryReader { geometry in
                let shown = zones.filter { $0.percent > 0 }
                let total = shown.reduce(0) { $0 + $1.percent }
                let width = geometry.size.width - CGFloat(max(shown.count - 1, 0)) * 2
                HStack(spacing: 2) {
                    ForEach(shown) { zone in
                        Rectangle().fill(shade(zone)).frame(width: max(0, width * zone.percent / total))
                    }
                }
            }
            .frame(height: 14)
            .clipShape(.rect(cornerRadius: 3))
            .accessibilityHidden(true)
            ForEach(zones) { zone in
                HStack(spacing: 8) {
                    RoundedRectangle(cornerRadius: 2).fill(shade(zone)).frame(width: 10, height: 10)
                    ToolRow(name: zone.name, value: zone.time)
                }
            }
        }
    }
}

// MARK: - Shared by the line charts

/// What a chart shows, or the values under the finger.
private struct ChartCaption: View {
    let title: String?
    let value: String?

    var body: some View {
        Text(value ?? title ?? "").font(.caption).foregroundStyle(.secondary).monospacedDigit().lineLimit(1)
            .minimumScaleFactor(0.8)
            .accessibilityHidden(true)
    }
}

private struct ChartCursor: ChartContent {
    let date: Date?

    var body: some ChartContent {
        if let date {
            RuleMark(x: .value("Day", date)).foregroundStyle(Color.secondary).lineStyle(StrokeStyle(lineWidth: 1))
        }
    }
}

extension View {
    fileprivate func toolChart(selection: Binding<Date?>, height: CGFloat) -> some View {
        chartXSelection(value: selection)
            .chartXAxis {
                AxisMarks(values: .automatic(desiredCount: 4)) {
                    AxisGridLine().foregroundStyle(Color.secondary.opacity(0.25))
                    AxisValueLabel(format: Date.chartDayStyle)
                }
            }
            .chartYAxis {
                AxisMarks(values: .automatic(desiredCount: 3)) {
                    AxisGridLine().foregroundStyle(Color.secondary.opacity(0.25))
                    AxisValueLabel()
                }
            }
            .chartLegend(position: .bottom, alignment: .leading)
            .frame(height: height)
    }
}

extension Date {
    /// The days are midnights in UTC.
    fileprivate static var chartDayStyle: Date.FormatStyle {
        var style = Date.FormatStyle().day().month(.abbreviated)
        style.timeZone = .gmt
        return style
    }
    fileprivate var chartDay: String { formatted(Self.chartDayStyle) }
}

extension Collection {
    fileprivate func nearest(to date: Date, by day: KeyPath<Element, Date>) -> Element? {
        self.min { abs($0[keyPath: day].timeIntervalSince(date)) < abs($1[keyPath: day].timeIntervalSince(date)) }
    }
}
