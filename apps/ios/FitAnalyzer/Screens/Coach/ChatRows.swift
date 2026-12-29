import FitAPI
import FitCore
import SwiftUI

/// What a message row can ask for.
struct ChatRowActions {
    var retry: (String) -> Void
    var delete: (String) -> Void
}

/// A stored message. Equatable, so that a chat being written to does not draw
/// its older messages again.
struct ChatMessageRow: View, Equatable {
    let message: TrainerMessage
    var reasoning: String?
    let canRetry: Bool
    let isTextOnlyModel: Bool
    let images: AttachmentImages
    let actions: ChatRowActions

    nonisolated static func == (a: Self, b: Self) -> Bool {
        a.message == b.message && a.reasoning == b.reasoning && a.canRetry == b.canRetry
            && a.isTextOnlyModel == b.isTextOnlyModel
    }

    var body: some View {
        if message.role == .user { question } else { answer }
    }

    private var question: some View {
        VStack(alignment: .trailing, spacing: 4) {
            if let attachments = message.attachments, !attachments.isEmpty {
                AttachmentGrid(attachments: attachments, images: images)
                if isTextOnlyModel { BlindModelNote() }
            }
            if !message.content.isEmpty {
                Text(message.content)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 10)
                    .background(Color.accentColor.opacity(0.18), in: .rect(cornerRadius: 18))
                    .contentShape(.contextMenuPreview, .rect(cornerRadius: 18))
                    .contextMenu { menu }
            }
            footer
        }
        .padding(.leading, 40)
        .frame(maxWidth: .infinity, alignment: .trailing)
    }

    private var answer: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let reasoning { ThinkingBlock(text: reasoning, isThinking: false) }
            ToolCallCards(calls: message.settledToolCalls)
            CoachText(text: message.content)
            footer
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var footer: some View {
        HStack(spacing: 0) {
            Text(formatTime(message.createdAt)).font(.caption).foregroundStyle(.secondary)
            Menu {
                menu
            } label: {
                Image(systemName: "ellipsis").font(.footnote).foregroundStyle(Color.secondary)
                    .frame(width: 44, height: 44).contentShape(.rect)
            }
            .accessibilityLabel("Message actions")
        }
        .frame(height: 28)
    }

    @ViewBuilder private var menu: some View {
        if !message.content.isEmpty {
            Button("Copy", systemImage: "doc.on.doc") { UIPasteboard.general.string = message.content }
        }
        if canRetry { Button("Retry", systemImage: "arrow.clockwise") { actions.retry(message.id) } }
        Button("Delete", systemImage: "trash", role: .destructive) { actions.delete(message.id) }
    }
}

/// The reply that is being written.
struct ChatReplyRow: View {
    let chat: ChatModel

    var body: some View {
        if let reply = chat.reply {
            let hasText = !reply.text.allSatisfy(\.isWhitespace)
            VStack(alignment: .leading, spacing: 10) {
                if !reply.reasoning.isEmpty {
                    ThinkingBlock(text: reply.reasoning, isThinking: !hasText && reply.toolCalls.isEmpty)
                }
                ToolCallCards(calls: reply.shownToolCalls)
                if hasText {
                    CoachText(text: reply.text)
                } else if reply.reasoning.isEmpty {
                    WaitingDots().accessibilityLabel("Waiting for the coach")
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

/// Markdown in parts, of which only the changed ones are parsed again.
private struct CoachText: View {
    let text: String

    var body: some View {
        let sections = Markdown.sections(text)
        VStack(alignment: .leading, spacing: 10) {
            ForEach(sections.indices, id: \.self) { CoachTextSection(text: sections[$0]).equatable() }
        }
    }
}

private struct CoachTextSection: View, Equatable {
    let text: String

    var body: some View { MarkdownText(markdown: text) }
}

struct ThinkingBlock: View {
    let text: String
    let isThinking: Bool
    @State private var isExpanded = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button {
                withAnimation(.snappy) { isExpanded.toggle() }
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: "brain").frame(minWidth: 20)
                    Text(isThinking ? "Thinking" : "Reasoning")
                    if isThinking { WaitingDots() }
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.right").font(.caption.bold()).foregroundStyle(.tertiary)
                        .rotationEffect(.degrees(isExpanded ? 90 : 0))
                }
                .font(.footnote)
                .foregroundStyle(.secondary)
                .frame(minHeight: 44)
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityValue(isExpanded ? "Expanded" : "Collapsed")
            if isExpanded {
                Text(text.trimmingCharacters(in: .whitespacesAndNewlines))
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .textSelection(.enabled)
                    .padding(.leading, 12)
                    .overlay(alignment: .leading) { Capsule().fill(.quaternary).frame(width: 3) }
            }
        }
    }
}

struct WaitingDots: View {
    var body: some View {
        Image(systemName: "ellipsis").symbolEffect(.variableColor.iterative).foregroundStyle(.secondary)
    }
}

/// The server keeps photos from a model that cannot see.
struct BlindModelNote: View {
    var body: some View {
        Label("Not visible to this model", systemImage: "eye.slash").font(.caption).foregroundStyle(.secondary)
    }
}

/// "14:05" today, "28 Dec · 14:05" before.
@MainActor private func formatTime(_ timestamp: Timestamp) -> String {
    guard let date = timestamp.date else { return "" }
    let time = date.formatted(date: .omitted, time: .shortened)
    return Calendar.current.isDateInToday(date)
        ? time : "\(date.formatted(.dateTime.day().month(.abbreviated))) · \(time)"
}
