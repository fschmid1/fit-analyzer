import Charts
import FitAPI
import FitCore
import FitStore
import SwiftUI

/// Chooses the period. The days of a custom one count at once.
struct RangePicker: View {
    @Binding var range: StatsRange

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ViewThatFits(in: .horizontal) {
                picker.pickerStyle(.segmented).fixedSize(horizontal: false, vertical: true)
                // A menu button is inset by itself.
                picker.pickerStyle(.menu).padding(.leading, -12)
            }
            if case .custom(let start, let end) = range {
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 16) { days(start, end) }
                    VStack(alignment: .leading) { days(start, end) }
                }
            } else {
                Text(range.label()).font(.footnote).foregroundStyle(.secondary)
            }
        }
        .padding(.horizontal)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.bar)
    }

    private var picker: some View {
        Picker("Period", selection: $range) {
            ForEach(StatsRange.presets, id: \.self) { Text($0.title).tag($0) }
            Text("Custom").tag(custom)
        }
    }

    /// Starts with the days shown before.
    private var custom: StatsRange {
        if case .custom = range { return range }
        let (start, end) = range.days()
        return .custom(start: start, end: end)
    }

    @ViewBuilder private func days(_ start: String, _ end: String) -> some View {
        let first = CalendarDay.date(start) ?? .now
        let last = CalendarDay.date(end) ?? .now
        DatePicker(
            "From",
            selection: Binding {
                first
            } set: {
                range = .custom(start: CalendarDay.string($0), end: end)
            }, in: ...last, displayedComponents: .date)
        DatePicker(
            "To",
            selection: Binding {
                last
            } set: {
                range = .custom(start: start, end: CalendarDay.string($0))
            }, in: first...max(first, .now), displayedComponents: .date)
    }
}

struct StatsScreen: View {
    let library: FitLibrary
    @State private var range = StatsRange.last(30)

    var body: some View {
        CachedScreen(
            source: ScreenSource(
                cached: { await library.cached(.stats(range)) }, refresh: { try await library.refreshStats(range) }),
            empty: { stats in
                stats.activityStats.count == 0 && stats.health == nil && stats.history.isEmpty
                    ? EmptyNote(
                        title: "No data for this period", icon: "chart.bar",
                        detail: "Choose a longer period, or upload a ride.") : nil
            }
        ) { StatsContent(library: library, stats: $0) }
        .id(range)
        .safeAreaInset(edge: .top, spacing: 0) { RangePicker(range: $range) }
        .navigationTitle("Stats")
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct StatsContent: View {
    let library: FitLibrary
    let stats: StatsResponse

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                if let health = stats.health { HealthCard(health: health, source: source) }
                if !stats.history.isEmpty { HealthTrendCard(history: stats.history) }
                if stats.activityStats.count > 0 {
                    RideFigures(stats: stats)
                    ZonesCard(library: library)
                    NavigationLink(value: Route.more(.heatmap)) {
                        HStack {
                            Label("Heatmap", systemImage: "map")
                            Spacer()
                            Image(systemName: "chevron.right").foregroundStyle(.tertiary).accessibilityHidden(true)
                        }
                        .contentShape(.rect)
                        .card()
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding()
        }
        .background(Color(.systemGroupedBackground))
    }

    private var source: String? {
        guard let used = stats.sourceUsed else { return nil }
        let name = used == .healthAutoExport ? "Health Auto Export" : used == .openwearables ? "OpenWearables" : used.rawValue
        guard let sync = stats.lastSyncAt?.date else { return name }
        return "\(name) · \(sync.formatted(date: .abbreviated, time: .shortened))"
    }
}

private struct HealthCard: View {
    let health: HealthData
    let source: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Health now").font(.headline)
                if let source { Text(source).font(.caption).foregroundStyle(.secondary) }
            }
            StatGrid {
                ForEach(HealthTile.tiles(health)) { tile in
                    VStack(alignment: .leading, spacing: 4) {
                        StatTile(title: tile.title, value: tile.value ?? "–", detail: tile.statusText)
                        if let gauge = tile.gauge {
                            Gauge(value: gauge) {}
                                .gaugeStyle(.accessoryLinearCapacity)
                                .tint(tile.status == .elevated ? Color.heartRate : Color.power)
                                .accessibilityHidden(true)
                        }
                    }
                }
            }
        }
        .card()
    }
}

private struct HealthTrendCard: View {
    let history: [HealthHistoryEntry]
    @State private var chosen: HealthTrend?
    @State private var scrubbed: Date?

    /// Not every watch reports every value: starts with the first that has data.
    private var trend: HealthTrend {
        chosen ?? HealthTrend.allCases.first { !$0.points(history).isEmpty } ?? .rhr
    }

    var body: some View {
        let trend = trend
        let points = trend.points(history)
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("Health trend").font(.headline)
                Spacer()
                Picker("Value", selection: Binding { trend } set: { chosen = $0 }) {
                    ForEach(HealthTrend.allCases) { Text($0.title).tag($0) }
                }
            }
            if points.isEmpty {
                Text("No \(trend.title) in this period.").foregroundStyle(.secondary).frame(minHeight: 120)
            } else {
                Text(caption(points)).font(.subheadline).foregroundStyle(.secondary).monospacedDigit()
                chart(points)
            }
        }
        .card()
        .onChange(of: trend) { scrubbed = nil }
    }

    private func nearest(_ points: [HealthTrend.Point]) -> HealthTrend.Point? {
        guard let scrubbed else { return nil }
        return points.min { abs($0.date.distance(to: scrubbed)) < abs($1.date.distance(to: scrubbed)) }
    }

    private func text(_ value: Double) -> String { "\(NumberText.figure(value)) \(trend.unit)" }

    private func caption(_ points: [HealthTrend.Point]) -> String {
        if let point = nearest(points) {
            return "\(point.date.formatted(date: .abbreviated, time: .omitted)): \(text(point.value))"
        }
        let values = points.map(\.value)
        return "Latest \(text(points[points.count - 1].value)), "
            + "from \(NumberText.figure(values.min()!)) to \(text(values.max()!))"
    }

    private func chart(_ points: [HealthTrend.Point]) -> some View {
        let color = trend == .rhr ? Color.heartRate : Color.power
        return Chart {
            ForEach(points) { point in
                LineMark(x: .value("Day", point.date), y: .value(trend.title, point.value))
                    .interpolationMethod(.monotone)
                    .lineStyle(StrokeStyle(lineWidth: 2))
                    .foregroundStyle(color)
                // A few single days would hardly show as a line.
                if points.count <= 31 {
                    PointMark(x: .value("Day", point.date), y: .value(trend.title, point.value))
                        .symbolSize(24)
                        .foregroundStyle(color)
                        .accessibilityHidden(true)
                }
            }
            if let point = nearest(points) {
                RuleMark(x: .value("Day", point.date)).foregroundStyle(.secondary).lineStyle(StrokeStyle(lineWidth: 1))
                PointMark(x: .value("Day", point.date), y: .value(trend.title, point.value))
                    .symbolSize(70)
                    .foregroundStyle(color)
            }
        }
        .chartYScale(domain: .automatic(includesZero: false))
        .chartXSelection(value: $scrubbed)
        .chartYAxisLabel(trend.unit)
        .frame(height: 200)
        .accessibilityLabel("\(trend.title) over time")
    }
}

private struct RideFigures: View {
    let stats: StatsResponse

    var body: some View {
        let rides = stats.activityStats
        group("Rides") {
            StatTile(title: "Rides", value: String(rides.count))
            StatTile(title: "Duration", value: rides.totalDurationFormatted)
            tile("Distance", rides.totalDistanceKm, "km")
            tile("Work", rides.totalWork.map { ($0 / 1000).jsRounded }, "kJ")
        }
        group("Power") {
            tile("Average", rides.avgPower, "W", detail: rides.maxPower.map { "Max \(NumberText.figure($0)) W" })
            tile("Normalized", rides.normalizedPower, "W")
            tile("Peak 1 min", rides.peak1minPower, "W")
            tile("Peak 5 min", rides.peak5minPower, "W")
            tile("Peak 20 min", rides.peak20minPower, "W")
        }
        group("Heart rate and cadence") {
            tile(
                "Average HR", rides.avgHeartRate, "bpm",
                detail: rides.maxHeartRate.map { "Max \(NumberText.figure($0)) bpm" })
            tile("Cadence", rides.avgCadence, "rpm")
            tile("Norm. cadence", rides.normalizedCadence, "rpm")
        }
        group("Fitness estimates", note: "From all your rides, not only this period.") {
            tile("FTP", stats.estimatedFtp, "W")
            tile("VO₂max", stats.estimatedVo2max, "", detail: stats.estimatedVo2max.map { _ in "ml/kg/min" })
        }
    }

    private func tile(_ title: String, _ value: Double?, _ unit: String, detail: String? = nil) -> StatTile {
        StatTile(title: title, value: value.map { "\(NumberText.figure($0)) \(unit)" } ?? "–", detail: detail)
    }

    private func group(_ title: String, note: String? = nil, @ViewBuilder tiles: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(title).font(.headline)
            StatGrid(content: tiles)
            if let note { Text(note).font(.caption).foregroundStyle(.secondary) }
        }
        .card()
    }
}
