import SwiftUI
import WidgetKit

struct ProbeEntry: TimelineEntry {
    let date: Date
    let value: String
    let failed: Bool

    static func current() -> ProbeEntry {
        do {
            return ProbeEntry(date: .now, value: try SharedStore.read(), failed: false)
        } catch {
            return ProbeEntry(date: .now, value: error.localizedDescription, failed: true)
        }
    }
}

struct ProbeProvider: TimelineProvider {
    func placeholder(in context: Context) -> ProbeEntry {
        ProbeEntry(date: .now, value: "…", failed: false)
    }

    func getSnapshot(in context: Context, completion: @escaping (ProbeEntry) -> Void) {
        completion(.current())
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<ProbeEntry>) -> Void) {
        completion(Timeline(entries: [.current()], policy: .after(.now + 30 * 60)))
    }
}

struct ProbeWidgetView: View {
    let entry: ProbeEntry

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(entry.failed ? "FAIL" : "PASS")
                .font(.headline)
                .foregroundStyle(entry.failed ? .red : .green)
            Text(entry.value)
                .font(entry.failed ? .caption2 : .title3)
                .minimumScaleFactor(0.5)
            Spacer(minLength: 0)
            Text(entry.date, style: .time)
                .font(.caption2)
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .containerBackground(.background, for: .widget)
    }
}

@main
struct ProbeWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "probe", provider: ProbeProvider()) { entry in
            ProbeWidgetView(entry: entry)
        }
        .configurationDisplayName("FIT Probe")
        .description("Shows the value the app wrote to the App Group.")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}
