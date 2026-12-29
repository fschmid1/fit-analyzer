import FitAPI
import FitCore
import SwiftUI

/// The coach's report about a ride, or its making.
struct AnalysisCard: View {
    @Bindable var model: RideAnalysisModel
    @Environment(AppModel.self) private var app

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            header
            switch model.state {
            case .running: running
            case .failed(let message):
                failure(message)
                report
            case .unknown, .done: report
            }
        }
        .card()
        .problemAlert($model.problem)
    }

    private var header: some View {
        HStack {
            Text("Analysis").font(.headline).accessibilityAddTraits(.isHeader)
            if model.isRunning { ProgressView().controlSize(.small).padding(.leading, 4) }
            Spacer()
            if model.isRunning {
                Button("Stop", systemImage: "stop.fill") { model.stop() }
                    .buttonStyle(.bordered).controlSize(.large).font(.subheadline)
                    .disabled(model.isStopping)
            } else if !model.hasFailed {
                Button("Regenerate analysis", systemImage: "arrow.clockwise") { model.regenerate() }
                    .labelStyle(.iconOnly)
                    .frame(minWidth: 44, minHeight: 44)
                    .disabled(model.state == .unknown)
            }
        }
        .frame(minHeight: 44)
    }

    @ViewBuilder private var running: some View {
        let reply = model.reply
        ToolCallCards(calls: reply.toolCalls + reply.runningTools.map(UIToolCall.init))
        if reply.text.isEmpty {
            Text("Analyzing your ride…").font(.subheadline).foregroundStyle(.secondary)
        } else {
            MarkdownText(markdown: reply.text)
        }
    }

    private func failure(_ message: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(.orange)
            VStack(alignment: .leading, spacing: 2) {
                Text("Analysis not finished").font(.subheadline.weight(.semibold))
                Text(message).font(.footnote).foregroundStyle(.secondary)
            }
            Spacer(minLength: 8)
            Button("Retry") { model.retry() }.buttonStyle(.bordered).controlSize(.large).font(.subheadline)
        }
    }

    @ViewBuilder private var report: some View {
        if let report = model.report, !report.isEmpty {
            ToolCallCards(calls: model.toolCalls)
            MarkdownText(markdown: report)
            Button {
                let router = app.router
                Task {
                    if let thread = await model.sendToCoach() { router.open(.thread(thread)) }
                }
            } label: {
                Label(
                    model.isSending ? "Sending…" : "Send to coach", systemImage: "bubble.left.and.text.bubble.right")
            }
            .buttonStyle(.bordered)
            .controlSize(.large)
            .font(.subheadline)
            .disabled(!model.canSend)
        } else if model.state == .unknown {
            Text("The analysis is loaded with the ride.").font(.subheadline).foregroundStyle(.secondary)
        } else if model.state == .done {
            Text("No analysis yet.").font(.subheadline).foregroundStyle(.secondary)
        }
    }
}

extension UIToolCall {
    /// A tool the coach is waiting for.
    fileprivate init(_ running: CoachReply.RunningTool) {
        self.init(id: running.id, name: running.name, arguments: [:], status: .executing)
    }
}
