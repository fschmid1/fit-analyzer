import FitAPI
import SwiftUI

/// A tool the coach used: collapsed to one line, with its result inside.
struct ToolCallCard: View {
    let call: UIToolCall
    @State private var isExpanded = false

    private var isRunning: Bool { call.status == .executing }
    private var isError: Bool { call.status == .error }

    var body: some View {
        let style = ToolStyle(name: call.name)
        VStack(alignment: .leading, spacing: 0) {
            Button {
                withAnimation(.snappy) { isExpanded.toggle() }
            } label: {
                HStack(spacing: 8) {
                    if isRunning {
                        ProgressView().controlSize(.small)
                    } else {
                        Image(systemName: style.icon).foregroundStyle(style.color).frame(width: 20)
                    }
                    Text(style.label).fontWeight(.medium)
                    if isError {
                        Image(systemName: "exclamationmark.circle.fill").foregroundStyle(.red)
                            .accessibilityLabel("Failed")
                    }
                    Text(call.argumentSummary).foregroundStyle(.secondary).lineLimit(1)
                    Spacer(minLength: 0)
                    if !isRunning {
                        Image(systemName: "chevron.right").font(.caption.bold()).foregroundStyle(.tertiary)
                            .rotationEffect(.degrees(isExpanded ? 90 : 0))
                    }
                }
                .font(.footnote)
                .padding(.horizontal, 12)
                .frame(minHeight: 44)
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .disabled(isRunning)
            .accessibilityValue(isRunning ? "Running" : isExpanded ? "Expanded" : "Collapsed")
            if isExpanded, !isRunning {
                Divider()
                result.padding(12).frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .background(.fill.quaternary, in: .rect(cornerRadius: 10))
    }

    @ViewBuilder private var result: some View {
        if isError {
            Text(call.result?.error ?? "Tool call failed.").font(.footnote).foregroundStyle(.red)
        } else if let result = call.result {
            if let display = toolDisplay(of: call) {
                display
            } else {
                Text(result.content.isEmpty ? result.display?.readableText ?? "" : result.content)
                    .font(.footnote.monospaced())
                    .lineLimit(40)
                    .textSelection(.enabled)
            }
        }
    }
}

/// The tool calls of a message, a check-in or a report.
struct ToolCallCards: View {
    let calls: [UIToolCall]

    /// Filing a note is not something the athlete is told about.
    private static let silentTools: Set = ["record_training_note"]

    var body: some View {
        let shown = calls.filter { !Self.silentTools.contains($0.name) }
        if !shown.isEmpty {
            VStack(spacing: 6) { ForEach(shown) { ToolCallCard(call: $0) } }
        }
    }
}

struct ToolStyle {
    let label: String
    let icon: String
    let color: Color

    init(name: String) {
        let blue = Color(uiColor: ChartColor.blue)
        let aqua = Color(uiColor: ChartColor.aqua)
        let magenta = Color(uiColor: ChartColor.magenta)
        let yellow = Color(uiColor: ChartColor.yellow)
        let violet = Color(uiColor: ChartColor.violet)
        (label, icon, color) =
            switch name {
            case "web_fetch": ("Web Fetch", "globe", blue)
            case "activity_lookup": ("Activity Lookup", "magnifyingglass", blue)
            case "training_load": ("Training Load", "chart.line.uptrend.xyaxis", aqua)
            case "weather_history": ("Weather History", "cloud.sun", yellow)
            case "power_curve": ("Power Curve", "bolt", magenta)
            case "event_countdown": ("Event Countdown", "calendar", violet)
            case "workout_generator": ("Workout Generator", "figure.indoor.cycle", violet)
            case "trend_analysis": ("Trend Analysis", "chart.bar", violet)
            case "zone_analysis": ("Zone Analysis", "waveform.path.ecg", aqua)
            case "cardiac_drift": ("Cardiac Drift", "heart", Color(uiColor: ChartColor.red))
            case "ride_recommendation": ("Ride Recommendation", "bicycle", blue)
            case "highlight_chart": ("Highlight Chart", "highlighter", blue)
            case "update_profile": ("Update Profile", "person.crop.circle.badge.checkmark", aqua)
            case "set_zones": ("Set Zones", "slider.horizontal.3", aqua)
            case "reset_zones": ("Reset Zones", "arrow.counterclockwise", aqua)
            case "sync_training_plan": ("Training Plan Sync", "calendar.badge.plus", aqua)
            case "remove_planned_workouts":
                ("Remove Planned Workouts", "calendar.badge.minus", Color(uiColor: ChartColor.red))
            default: (name, "wrench.and.screwdriver", blue)
            }
    }
}

extension UIToolCall {
    /// The one argument that tells most, or how many there are.
    fileprivate var argumentSummary: String {
        guard arguments.count == 1, let (name, value) = arguments.first else {
            return arguments.isEmpty ? "" : "\(arguments.count) arguments"
        }
        return switch value {
        case .string(let text): text
        case .number(let number): "\(name): \(number.formatted())"
        case .bool(let flag): "\(name): \(flag)"
        default: ""
        }
    }
}

extension JSONValue {
    fileprivate var readableText: String {
        if case .string(let text) = self { return text }
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        return (try? encoder.encode(self)).map { String(decoding: $0, as: UTF8.self) } ?? ""
    }
}
