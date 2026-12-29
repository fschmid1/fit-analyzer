import FitAPI
import FitCore
import FitStore
import SwiftUI

/// A ride with what its records were worked out to.
private struct RideDocument: Sendable {
    let activity: StoredActivity
    let content: RideContent
    /// When the server sent it; nil for the cached copy, which may be behind.
    let loadedAt: Date?

    @concurrent static func prepare(
        _ activity: Cached<StoredActivity>, isFresh: Bool
    ) async -> Cached<RideDocument> {
        Cached(
            value: RideDocument(
                activity: activity.value, content: RideContent(activity.value.records),
                loadedAt: isFresh ? activity.updatedAt : nil),
            updatedAt: activity.updatedAt)
    }
}

struct ActivityScreen: View {
    let library: FitLibrary
    let runs: CoachRuns
    let id: String

    var body: some View {
        CachedScreen(
            source: ScreenSource {
                guard let cached = await library.cached(.activity(id)) else { return nil }
                return await RideDocument.prepare(cached, isFresh: false)
            } refresh: {
                await RideDocument.prepare(try await library.refreshActivity(id), isFresh: true)
            }
        ) { document in
            // The records of a ride do not change, so neither do the models
            // below, unless the ride was imported anew.
            RideDetail(library: library, runs: runs, document: document)
                .id(document.activity.records.count)
        }
        .navigationTitle("Activity")
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct RideDetail: View {
    let library: FitLibrary
    let document: RideDocument

    @Environment(AppModel.self) private var app
    @Environment(\.scenePhase) private var scenePhase
    @State private var chart: RideChartModel
    @State private var intervals: RideIntervalsModel
    @State private var analysis: RideAnalysisModel
    @State private var debrief: CoachCheckin?

    private static let chartAnchor = "chart"

    init(library: FitLibrary, runs: CoachRuns, document: RideDocument) {
        self.library = library
        self.document = document
        _chart = State(wrappedValue: RideChartModel(content: document.content))
        _intervals = State(wrappedValue: RideIntervalsModel(document.activity, library: library))
        _analysis = State(wrappedValue: RideAnalysisModel(document.activity, library: library, runs: runs))
    }

    private var activity: StoredActivity { document.activity }

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(spacing: 16) {
                    title
                    if let debrief { DebriefCard(checkin: debrief) }
                    if let track = chart.track { RideMap(model: chart, track: track) }
                    if !chart.series.metrics.isEmpty {
                        RideChart(model: chart, bands: bands, canEdit: intervals.canEdit) {
                            intervals.add([[$0, $1]])
                        }
                        .id(Self.chartAnchor)
                    }
                    SummaryCard(summary: activity.summary)
                    AnalysisCard(model: analysis)
                    StravaDescriptionCard(library: library, activityId: activity.id, loadedAt: document.loadedAt)
                    IntervalsCard(model: intervals) { interval in
                        chart.zoom(to: interval.startSeconds...max(interval.startSeconds, interval.endSeconds))
                        withAnimation { proxy.scrollTo(Self.chartAnchor, anchor: .top) }
                    }
                    DetectionCard(model: intervals)
                    RideTextCard(summary: activity.summary, intervals: intervals.intervals.all)
                }
                .padding(16)
            }
            .scrollDismissesKeyboard(.interactively)
        }
        .background(Color(.systemGroupedBackground))
        .onChange(of: document.loadedAt, initial: true) {
            guard document.loadedAt != nil else { return }
            intervals.load(activity)
            analysis.load(activity)
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { analysis.reconnect() }
        }
        .onAppear {
            analysis.onHighlight = { [highlights = app.highlights] in highlights.add($0) }
            analysis.onProfileChange = { [app] in app.profileChanged() }
        }
        .onDisappear { analysis.detach() }
        .task(id: scenePhase) { await watchForDebrief() }
    }

    private var title: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(formatDay(activity.summary.date)).font(.title2.bold()).accessibilityAddTraits(.isHeader)
            Text(
                [activity.summary.place, "\(activity.records.count.formatted()) data points"]
                    .compactMap { $0 }.joined(separator: " · ")
            )
            .font(.subheadline)
            .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var bands: [ChartBand] {
        intervals.intervals.all.map { ChartBand(kind: .interval, start: $0.startSeconds, end: $0.endSeconds) }
            + app.highlights.highlights(of: activity.id).map {
                ChartBand(kind: .coach, start: $0.startSeconds, end: $0.endSeconds, label: $0.label)
            }
    }

    /// The coach writes its debrief some time after the analysis.
    private func watchForDebrief() async {
        guard scenePhase == .active else { return }
        while !Task.isCancelled {
            // What is shown stays when the server cannot be reached.
            if let latest = try? await library.rideDebrief(activity.id) {
                if debrief != latest { debrief = latest }
            }
            try? await Task.sleep(for: .seconds(15))
        }
    }
}

/// What the coach wrote about this ride on its own.
private struct DebriefCard: View {
    let checkin: CoachCheckin
    @Environment(AppModel.self) private var app

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Label("Coach check-in", systemImage: checkin.kind.icon)
                .font(.caption.weight(.semibold)).foregroundStyle(.secondary)
            Text(checkin.title).font(.headline)
            CheckinBody(checkin: checkin)
            ViewThatFits(in: .horizontal) {
                HStack { actions }
                VStack(alignment: .leading) { actions }
            }
            .buttonStyle(.bordered)
            .controlSize(.large)
            .font(.subheadline)
        }
        .card()
    }

    @ViewBuilder private var actions: some View {
        Button("Discuss with coach") { app.router.discuss(checkin.discussionDraft) }
        Button("Open in inbox") { app.router.open(.checkin(checkin.id)) }
    }
}

private struct SummaryCard: View {
    let summary: ActivitySummary

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Summary").font(.headline).accessibilityAddTraits(.isHeader)
            StatGrid {
                StatTile(title: "Duration", value: elapsedText(summary.totalTimerTime))
                StatTile(title: "Distance", value: summary.totalDistanceKm.map(distance) ?? "N/A")
                StatTile(
                    title: "Avg power", value: figure(summary.avgPower, "W"),
                    detail: summary.maxPower.map { "Max \(formatNumber($0)) W" })
                StatTile(title: "Normalized", value: figure(summary.normalizedPower, "W"))
                StatTile(
                    title: "Avg HR", value: figure(summary.avgHeartRate, "bpm"),
                    detail: summary.maxHeartRate.map { "Max \(formatNumber($0)) bpm" })
                StatTile(title: "Avg cadence", value: figure(summary.avgCadence, "rpm"))
                StatTile(title: "Norm. cadence", value: figure(summary.normalizedCadence, "rpm"))
                StatTile(title: "Peak 1 min", value: figure(summary.peak1minPower, "W"))
                StatTile(title: "Peak 5 min", value: figure(summary.peak5minPower, "W"))
                StatTile(title: "Total work", value: figure(summary.totalWork.map { $0 / 1000 }, "kJ"))
            }
        }
        .card()
    }

    /// With the decimals the server has, like the web app.
    private func distance(_ kilometers: Double) -> String {
        "\(kilometers.formatted(.number.precision(.fractionLength(0...2)))) km"
    }
}

/// The figures as text, for a message or a training diary.
private struct RideTextCard: View {
    let summary: ActivitySummary
    let intervals: [Interval]
    @State private var copies = 0
    @State private var isCopied = false

    var body: some View {
        let text = rideText(summary, intervals: intervals)
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("As text").font(.headline).accessibilityAddTraits(.isHeader)
                Spacer()
                Button(isCopied ? "Copied" : "Copy", systemImage: isCopied ? "checkmark" : "doc.on.doc") {
                    UIPasteboard.general.string = text
                    isCopied = true
                    copies += 1
                }
                .buttonStyle(.bordered)
                .controlSize(.large)
                .font(.subheadline)
            }
            DisclosureGroup("Show the text") {
                Text(text).font(.caption.monospaced()).textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.top, 8)
            }
            .font(.subheadline)
            .frame(minHeight: 44)
        }
        .card()
        .sensoryFeedback(.success, trigger: copies)
        .task(id: copies) {
            guard isCopied, (try? await Task.sleep(for: .seconds(2))) != nil else { return }
            isCopied = false
        }
    }
}

// Stands in for the same property of FitCore/Checkins, which is written at the
// same time as this. Remove it when both are there.
extension CoachCheckin {
    fileprivate var discussionDraft: String {
        let flat = body.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        let excerpt = flat.count > 240 ? flat.prefix(239).trimmingCharacters(in: .whitespaces) + "…" : flat
        return """
            Let's talk about this coach check-in from \(localDate):
            "\(title)"
            "\(excerpt)"

            What should I focus on next?
            """
    }
}
