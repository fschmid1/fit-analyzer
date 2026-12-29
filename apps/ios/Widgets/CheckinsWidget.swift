import FitCore
import SwiftUI
import WidgetKit

/// How many check-ins wait to be read. A larger size would say no more.
struct CheckinsWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "checkins", provider: SnapshotProvider()) { entry in
            SnapshotView(entry: entry) { CheckinsView(day: $0) }.widgetURL(WidgetLink.inbox)
        }
        .configurationDisplayName("Check-ins")
        .description("Unread check-ins from your coach.")
        .supportedFamilies([.systemSmall, .accessoryCircular, .accessoryInline])
    }
}

private struct CheckinsView: View {
    let day: WidgetDay

    @Environment(\.widgetFamily) private var family

    private var count: Int { day.unreadCheckins }
    private var icon: String { count == 0 ? "tray" : "tray.full" }
    private var words: String { "unread check-in\(count == 1 ? "" : "s")" }
    private var label: String { count == 0 ? "No unread check-ins" : "\(count) \(words)" }

    var body: some View {
        switch family {
        case .accessoryInline: Label(label, systemImage: icon)
        case .accessoryCircular:
            ZStack {
                AccessoryWidgetBackground()
                VStack(spacing: 0) {
                    Image(systemName: icon).font(.caption)
                    Text(count, format: .number).font(.title2.weight(.semibold)).widgetAccentable()
                }
            }
            .accessibilityElement()
            .accessibilityLabel(label)
        default:
            VStack(alignment: .leading, spacing: 2) {
                Image(systemName: icon).font(.title3).foregroundStyle(Color.coach).widgetAccentable()
                    .accessibilityHidden(true)
                Spacer(minLength: 0)
                if count == 0 {
                    Text("All read").font(.headline)
                    Text("No unread check-ins").font(.caption).foregroundStyle(.secondary)
                } else {
                    Text(count, format: .number).font(.largeTitle.weight(.semibold)).widgetAccentable()
                    Text(words).font(.subheadline).lineLimit(2).minimumScaleFactor(0.8)
                }
                AgeText(age: day.age)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
        }
    }
}
