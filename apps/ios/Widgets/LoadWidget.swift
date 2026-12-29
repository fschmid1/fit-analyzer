import FitAPI
import FitCore
import SwiftUI
import WidgetKit

/// Training load and what the body says, as the coach sees them.
struct LoadWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "load", provider: SnapshotProvider()) { entry in
            SnapshotView(entry: entry) { LoadView(day: $0) }.widgetURL(WidgetLink.plan)
        }
        .configurationDisplayName("Load and readiness")
        .description("Form, resting heart rate, HRV and sleep.")
        .supportedFamilies([
            .systemSmall, .systemMedium, .accessoryCircular, .accessoryRectangular, .accessoryInline,
        ])
    }
}

private struct LoadView: View {
    let day: WidgetDay

    @Environment(\.widgetFamily) private var family
    @Environment(\.dynamicTypeSize) private var textSize

    private var form: String? {
        day.load.map { $0.tsb.formatted(.number.precision(.fractionLength(0)).sign(strategy: .always(includingZero: false))) }
    }
    private var facts: [Fact] { day.readiness.map(Fact.all) ?? [] }

    var body: some View {
        if day.load == nil, facts.isEmpty {
            WidgetNote(
                icon: "waveform.path.ecg", title: "No data yet",
                detail: "Rides with power and your health data show up here.", age: day.age)
        } else {
            content.privacySensitive()
        }
    }

    @ViewBuilder private var content: some View {
        switch family {
        case .accessoryInline: inline
        case .accessoryCircular: circular
        case .accessoryRectangular: rectangular
        case .systemMedium: medium
        default: small
        }
    }

    private var inline: some View {
        let parts = (form.map { ["Form \($0)"] } ?? []) + facts.map { "\($0.short) \($0.value)" }
        // The date beside it leaves room for one or two.
        return ViewThatFits {
            Label(parts.prefix(2).joined(separator: " · "), systemImage: "waveform.path.ecg")
            Label(parts[0], systemImage: "waveform.path.ecg")
        }
    }

    private var circular: some View {
        ZStack {
            AccessoryWidgetBackground()
            VStack(spacing: 0) {
                Text(form == nil ? facts[0].short : "Form").font(.caption2)
                Text(form ?? facts[0].value).font(.title2.weight(.semibold)).widgetAccentable()
            }
            .minimumScaleFactor(0.6).lineLimit(1).padding(4)
        }
        .accessibilityElement(children: .combine)
    }

    private var rectangular: some View {
        VStack(alignment: .leading) {
            if let form, let load = day.load {
                ViewThatFits(in: .horizontal) {
                    Text("Form \(form), \(load.form)")
                    Text("Form \(form)")
                }
                .font(.headline).widgetAccentable()
            }
            ForEach(facts.prefix(form == nil ? 3 : 2)) { fact in
                HStack(spacing: 4) {
                    Text(fact.name)
                    Text(fact.value).fontWeight(.semibold)
                    if let icon = fact.icon { Image(systemName: icon).imageScale(.small).accessibilityLabel(fact.status) }
                }
                .font(.subheadline)
            }
        }
        .lineLimit(1).minimumScaleFactor(0.7)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }

    private var small: some View {
        VStack(alignment: .leading, spacing: 3) {
            formView
            Spacer(minLength: 0)
            ForEach(facts) { fact in
                HStack(spacing: 3) {
                    Text(fact.short).foregroundStyle(.secondary)
                    Spacer(minLength: 2)
                    if let icon = fact.icon { Image(systemName: icon).imageScale(.small).accessibilityLabel(fact.status) }
                    Text(fact.value).fontWeight(.medium).monospacedDigit()
                }
                .font(.caption).lineLimit(1).minimumScaleFactor(0.7)
                .accessibilityElement(children: .combine)
            }
            AgeText(age: day.healthAge.map { "Health: \($0.lowercasedFirst)" } ?? day.age)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }

    private var medium: some View {
        VStack(spacing: 4) {
            HStack(alignment: .top, spacing: 16) {
                VStack(alignment: .leading, spacing: 4) {
                    formView
                    Spacer(minLength: 0)
                    if let load = day.load {
                        row("Fitness", load.ctl)
                        row("Fatigue", load.atl)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                if !facts.isEmpty {
                    VStack(alignment: .leading, spacing: 4) {
                        ForEach(facts) { fact in
                            VStack(alignment: .leading, spacing: 0) {
                                HStack(spacing: 4) {
                                    Text(textSize.isAccessibilitySize ? fact.short : fact.name).foregroundStyle(.secondary)
                                    Spacer(minLength: 2)
                                    if textSize.isAccessibilitySize, let icon = fact.icon {
                                        Image(systemName: icon).imageScale(.small).accessibilityLabel(fact.status)
                                    }
                                    Text(fact.value).fontWeight(.semibold).monospacedDigit()
                                }
                                .font(.caption)
                                // Large text needs the room for the values.
                                if !textSize.isAccessibilitySize {
                                    HStack(spacing: 2) {
                                        if let icon = fact.icon { Image(systemName: icon).imageScale(.small) }
                                        Text(fact.comparison)
                                    }
                                    .font(.caption2).foregroundStyle(.secondary)
                                }
                            }
                            .lineLimit(1).minimumScaleFactor(0.8)
                            .accessibilityElement(children: .combine)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            if day.age != nil || day.healthAge != nil {
                HStack {
                    AgeText(age: day.age)
                    Spacer()
                    AgeText(age: day.healthAge)
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    @ViewBuilder private var formView: some View {
        if let load = day.load, let form {
            VStack(alignment: .leading, spacing: 0) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(form).font(.title.weight(.semibold)).monospacedDigit().widgetAccentable()
                    Text("Form").font(.caption).foregroundStyle(.secondary)
                }
                Text(load.form.uppercasedFirst).font(.caption).foregroundStyle(.secondary)
                    .lineLimit(2).minimumScaleFactor(0.7)
            }
            .accessibilityElement(children: .combine)
        }
    }

    private func row(_ name: String, _ value: Double) -> some View {
        HStack {
            Text(name).foregroundStyle(.secondary)
            Spacer(minLength: 2)
            Text(value, format: .number.precision(.fractionLength(0))).fontWeight(.medium).monospacedDigit()
        }
        .font(.caption)
        .accessibilityElement(children: .combine)
    }
}

/// One measured value with its 7-day average.
private struct Fact: Identifiable {
    let name: String
    let short: String
    let value: String
    let average: String?
    /// Nil where the server does not judge the value.
    let metric: HealthMetricStatus?

    var id: String { short }

    var icon: String? {
        switch metric {
        case .elevated?, .higher?: "arrow.up"
        case .lower?: "arrow.down"
        default: nil
        }
    }
    var status: String { metric?.rawValue.uppercasedFirst ?? "" }
    var comparison: String {
        [metric.map { _ in status }, average.map { "7-day avg \($0)" }].compactMap { $0 }.joined(separator: ", ")
    }

    static func all(_ readiness: TodayReadiness) -> [Fact] {
        func fact(_ name: String, _ short: String, _ metric: HealthMetric?, _ unit: String) -> Fact? {
            guard let metric, let current = metric.current else { return nil }
            func text(_ value: Double) -> String {
                "\(value.formatted(.number.precision(.fractionLength(0)))) \(unit)"
            }
            return Fact(
                name: name, short: short, value: text(current), average: metric.trend7d.map(text), metric: metric.status)
        }
        return [
            fact("Resting HR", "Rest HR", readiness.rhr, "bpm"), fact("HRV", "HRV", readiness.hrv, "ms"),
            readiness.sleep.map {
                Fact(
                    name: "Sleep", short: "Sleep", value: formatMinutes($0.durationMinutes),
                    average: $0.avgDurationMinutes7d.map(formatMinutes), metric: nil)
            },
        ].compactMap { $0 }
    }
}

extension String {
    fileprivate var uppercasedFirst: String { prefix(1).uppercased() + dropFirst() }
    fileprivate var lowercasedFirst: String { prefix(1).lowercased() + dropFirst() }
}
