import FitAPI
import FitCore
import SwiftUI
import WidgetKit

struct SnapshotEntry: TimelineEntry {
    let date: Date
    let content: WidgetContent
}

/// Reads what the app left. The app has the widgets drawn again when it leaves
/// something new, so there is no reason to ask for a refresh.
struct SnapshotProvider: TimelineProvider {
    func placeholder(in context: Context) -> SnapshotEntry { .example }

    func getSnapshot(in context: Context, completion: @escaping (SnapshotEntry) -> Void) {
        let entry = read().entries.first.map { SnapshotEntry(date: $0.date, content: $0.content) }
        // The gallery shows what the widget is for, also before the first use.
        if context.isPreview, entry?.content.day == nil { return completion(.example) }
        completion(entry ?? .example)
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<SnapshotEntry>) -> Void) {
        let timeline = read()
        completion(
            Timeline(
                entries: timeline.entries.map { SnapshotEntry(date: $0.date, content: $0.content) },
                policy: timeline.retry.map { .after($0) } ?? .never))
    }

    private func read() -> WidgetTimeline { WidgetTimeline { try SharedStore.read(widgetSnapshotKey) } }
}

extension SnapshotEntry {
    /// For the gallery and while the widget loads.
    static let example = SnapshotEntry(
        date: .now,
        content: WidgetContent(
            WidgetSnapshot(
                today: TodayResponse(
                    date: Date.now.formatted(Date.ISO8601FormatStyle(timeZone: .current).year().month().day()),
                    timezone: TimeZone.current.identifier,
                    plan: TodayPlan(
                        status: .ready,
                        workouts: [
                            TodayWorkout(
                                id: "1", title: "Threshold", sport: .ride, startTime: "17:00", durationMinutes: 90,
                                target: "4 × 8 min @ 250 W")
                        ]),
                    load: TodayLoad(ctl: 52, atl: 48, tsb: 4, form: "rested/ready"),
                    readiness: TodayReadiness(
                        rhr: HealthMetric(current: 48, trend7d: 47, status: .normal),
                        hrv: HealthMetric(current: 66, trend7d: 63, status: .normal),
                        sleep: TodaySleep(date: "", durationMinutes: 452, avgDurationMinutes7d: 440)),
                    unreadCheckins: 2),
                updatedAt: .now), at: .now))
}

extension WidgetContent {
    var day: WidgetDay? { if case .day(let day) = self { day } else { nil } }
}

/// Shows a day, or why there is none.
struct SnapshotView<Content: View>: View {
    let entry: SnapshotEntry
    @ViewBuilder let content: (WidgetDay) -> Content

    var body: some View {
        Group {
            switch entry.content {
            case .day(let day): content(day)
            case .neverOpened:
                WidgetNote(icon: "hand.tap", title: "Open the app", detail: "FIT Analyzer fills this widget once you open it.")
            case .signedOut:
                WidgetNote(icon: "person.crop.circle", title: "Signed out", detail: "Sign in to FIT Analyzer to see your training.")
            case .unreadable(let reason):
                WidgetNote(
                    icon: "lock.iphone", title: "Not available",
                    detail: "Unlock your iPhone and open FIT Analyzer to bring this back.", age: reason)
            }
        }
        .containerBackground(.background, for: .widget)
    }
}

/// A state without data, in as many words as there is room for.
struct WidgetNote: View {
    let icon: String
    let title: String
    let detail: String
    var age: String?

    @Environment(\.widgetFamily) private var family

    var body: some View {
        switch family {
        case .accessoryInline: Label(title, systemImage: icon)
        case .accessoryCircular:
            ZStack {
                AccessoryWidgetBackground()
                Image(systemName: icon).font(.title3)
            }
            .accessibilityElement()
            .accessibilityLabel(title)
        case .accessoryRectangular:
            VStack(alignment: .leading) {
                Label(title, systemImage: icon).font(.headline).widgetAccentable()
                Text(detail).font(.caption).foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        default:
            VStack(alignment: .leading, spacing: 4) {
                Image(systemName: icon).font(.title2).foregroundStyle(.secondary).widgetAccentable()
                    .accessibilityHidden(true)
                Spacer(minLength: 0)
                Text(title).font(.headline)
                Text(detail).font(.caption).foregroundStyle(.secondary).minimumScaleFactor(0.8)
                AgeText(age: age)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        }
    }
}

/// "As of 14:20", when that needs to be said.
struct AgeText: View {
    let age: String?

    var body: some View {
        if let age { Text(age).font(.caption2).foregroundStyle(.secondary).lineLimit(1).minimumScaleFactor(0.8) }
    }
}
