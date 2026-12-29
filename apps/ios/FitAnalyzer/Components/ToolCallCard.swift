import FitAPI
import FitCore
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
                        Image(systemName: style.icon).foregroundStyle(style.color).frame(minWidth: 20)
                    }
                    Text(style.label).fontWeight(.medium)
                    if isError {
                        Image(systemName: "exclamationmark.circle.fill").foregroundStyle(.red)
                            .accessibilityLabel("Failed")
                    }
                    if isRunning {
                        Text("Running").foregroundStyle(.secondary)
                    } else {
                        Text(call.argumentSummary).foregroundStyle(.secondary).lineLimit(1)
                            // A long argument gives way to the name of the tool.
                            .layoutPriority(-1)
                    }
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
            if let display = ToolDisplay(call) {
                ToolDisplayView(display: display)
            } else {
                let text = result.content.isEmpty ? result.display?.readableText ?? "" : result.content
                Text(text.isEmpty ? "No details" : text)
                    .font(.footnote.monospaced())
                    .lineLimit(40)
                    .textSelection(.enabled)
            }
        } else {
            Text("No details").font(.footnote).foregroundStyle(.secondary)
        }
    }
}

/// The tool calls of a message, a check-in or a report.
struct ToolCallCards: View {
    let calls: [UIToolCall]

    var body: some View {
        let shown = calls.filter { !$0.isSilent }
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
            case "analyze_intervals": ("Analyze Intervals", "stopwatch", blue)
            case "compare_activities": ("Compare Activities", "arrow.left.arrow.right", blue)
            case "segment_finder": ("Segment Finder", "mountain.2", blue)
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

extension AppModel {
    /// Carries a tool that just finished over to the rest of the app. A run
    /// replays its tools to whoever attaches, so this may come twice.
    func toolFinished(_ call: UIToolCall) {
        guard call.status == .done, call.result?.error == nil else { return }
        switch call.name {
        case "update_profile", "set_zones", "reset_zones": profileChanged()
        case "sync_training_plan", "remove_planned_workouts": planChanged()
        case "highlight_chart":
            if case .highlight(let highlight) = ToolDisplay(call) { highlights.add(highlight) }
        default: break
        }
    }
}
