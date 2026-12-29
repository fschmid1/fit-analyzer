import FitCore
import SwiftUI

/// A coach text with headings, lists, tables and code.
struct MarkdownText: View {
    private let blocks: [MarkdownBlock]

    init(markdown: String) {
        blocks = Markdown.blocks(markdown)
    }

    var body: some View {
        MarkdownBlocks(blocks: blocks)
            .frame(maxWidth: .infinity, alignment: .leading)
            .textSelection(.enabled)
    }
}

private struct MarkdownBlocks: View {
    let blocks: [MarkdownBlock]
    var spacing: CGFloat = 10

    var body: some View {
        VStack(alignment: .leading, spacing: spacing) {
            ForEach(Array(blocks.enumerated()), id: \.offset) { _, block in
                MarkdownBlockView(block: block)
            }
        }
    }
}

private struct MarkdownBlockView: View {
    let block: MarkdownBlock

    var body: some View {
        switch block {
        case .heading(let level, let text):
            Text(text).font(level <= 1 ? .title3.bold() : level == 2 ? .headline : .subheadline.bold())
                .padding(.top, 4)
                .accessibilityAddTraits(.isHeader)
        case .paragraph(let text):
            Text(text).fixedSize(horizontal: false, vertical: true)
        case .code(_, let code):
            ScrollView(.horizontal, showsIndicators: false) {
                Text(code).font(.footnote.monospaced()).padding(10)
            }
            .background(.fill.tertiary, in: .rect(cornerRadius: 8))
        case .quote(let blocks):
            MarkdownBlocks(blocks: blocks)
                .foregroundStyle(.secondary)
                .padding(.leading, 12)
                .overlay(alignment: .leading) { Capsule().fill(.quaternary).frame(width: 3) }
        case .list(let items):
            VStack(alignment: .leading, spacing: 6) {
                ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(item.number.map { "\($0)." } ?? "•").monospacedDigit().foregroundStyle(.secondary)
                        MarkdownBlocks(blocks: item.blocks, spacing: 6)
                    }
                }
            }
        case .table(let table): MarkdownTableView(table: table)
        case .rule: Divider()
        }
    }
}

private struct MarkdownTableView: View {
    let table: MarkdownTable

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            Grid(alignment: .leading, horizontalSpacing: 16, verticalSpacing: 6) {
                row(table.header).fontWeight(.semibold)
                Divider()
                ForEach(Array(table.rows.enumerated()), id: \.offset) { _, cells in row(cells) }
            }
            .font(.footnote)
            .padding(10)
        }
        .background(.fill.quaternary, in: .rect(cornerRadius: 8))
    }

    private func row(_ cells: [AttributedString]) -> some View {
        GridRow(alignment: .top) {
            ForEach(Array(cells.enumerated()), id: \.offset) { index, cell in
                Text(cell)
                    .frame(maxWidth: 240, alignment: .leading)
                    .fixedSize()
                    .gridColumnAlignment(alignment(index))
            }
        }
    }

    private func alignment(_ column: Int) -> HorizontalAlignment {
        guard table.alignments.indices.contains(column) else { return .leading }
        return switch table.alignments[column] {
        case .leading: .leading
        case .center: .center
        case .trailing: .trailing
        }
    }
}
