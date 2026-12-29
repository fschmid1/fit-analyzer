import Foundation

/// A block of a coach text. The inline formatting stays in the attributed
/// strings, which SwiftUI's `Text` renders.
public enum MarkdownBlock: Equatable, Sendable {
    case heading(level: Int, AttributedString)
    case paragraph(AttributedString)
    case code(language: String?, String)
    case quote([MarkdownBlock])
    case list([MarkdownListItem])
    case table(MarkdownTable)
    case rule
}

public struct MarkdownListItem: Equatable, Sendable {
    /// Nil in a bullet list.
    public var number: Int?
    public var blocks: [MarkdownBlock]

    public init(number: Int? = nil, blocks: [MarkdownBlock]) {
        self.number = number
        self.blocks = blocks
    }
}

public struct MarkdownTable: Equatable, Sendable {
    public enum Alignment: Equatable, Sendable { case leading, center, trailing }

    public var alignments: [Alignment]
    public var header: [AttributedString]
    /// Every row has as many cells as the header.
    public var rows: [[AttributedString]]
}

public enum Markdown {
    /// Splits GitHub-flavoured markdown into blocks. Half-written text, as it
    /// arrives from the coach, gives what can be read so far.
    public static func blocks(_ markdown: String) -> [MarkdownBlock] {
        let options = AttributedString.MarkdownParsingOptions(
            interpretedSyntax: .full, failurePolicy: .returnPartiallyParsedIfPossible)
        guard let parsed = try? AttributedString(markdown: markdown, options: options) else {
            return [.paragraph(AttributedString(markdown))]
        }
        let pieces = parsed.runs[\.presentationIntent].map { intent, range in
            var text = AttributedString(parsed[range])
            text.presentationIntent = nil
            // Foundation lists the innermost block first.
            return Piece(path: intent?.components.reversed() ?? [], text: text)
        }
        return blocks(pieces[...], depth: 0)
    }

    /// Text and the blocks it sits in, outermost first.
    private struct Piece {
        var path: [PresentationIntent.IntentType]
        var text: AttributedString
    }

    private typealias Group = (intent: PresentationIntent.IntentType, pieces: ArraySlice<Piece>)

    /// Neighbours inside the same block at `depth`.
    private static func groups(_ pieces: ArraySlice<Piece>, depth: Int) -> [Group] {
        var groups: [Group] = []
        var start = pieces.startIndex
        while start < pieces.endIndex {
            guard depth < pieces[start].path.count else {
                start += 1
                continue
            }
            let intent = pieces[start].path[depth]
            var end = start + 1
            while end < pieces.endIndex, depth < pieces[end].path.count,
                pieces[end].path[depth].identity == intent.identity
            {
                end += 1
            }
            groups.append((intent, pieces[start..<end]))
            start = end
        }
        return groups
    }

    private static func blocks(_ pieces: ArraySlice<Piece>, depth: Int) -> [MarkdownBlock] {
        groups(pieces, depth: depth).flatMap { intent, pieces -> [MarkdownBlock] in
            switch intent.kind {
            case .header(let level): return [.heading(level: level, text(pieces))]
            case .codeBlock(let language):
                var code = String(text(pieces).characters)
                if code.hasSuffix("\n") { code.removeLast() }
                return [.code(language: language.flatMap { $0.isEmpty ? nil : $0 }, code)]
            case .thematicBreak: return [.rule]
            case .blockQuote: return [.quote(blocks(pieces, depth: depth + 1))]
            case .orderedList, .unorderedList:
                let items = groups(pieces, depth: depth + 1).map { item, pieces in
                    var number: Int?
                    if intent.kind == .orderedList, case .listItem(let ordinal) = item.kind { number = ordinal }
                    return MarkdownListItem(number: number, blocks: blocks(pieces, depth: depth + 2))
                }
                return [.list(items)]
            case .table(let columns): return [.table(table(columns, pieces, depth: depth + 1))]
            case .paragraph: return [.paragraph(text(pieces))]
            default: return depth + 1 < (pieces.first?.path.count ?? 0)
                ? blocks(pieces, depth: depth + 1) : [.paragraph(text(pieces))]
            }
        }
    }

    private static func table(
        _ columns: [PresentationIntent.TableColumn], _ pieces: ArraySlice<Piece>, depth: Int
    ) -> MarkdownTable {
        var table = MarkdownTable(
            alignments: columns.map {
                switch $0.alignment {
                case .center: .center
                case .right: .trailing
                default: .leading
                }
            },
            header: Array(repeating: AttributedString(), count: columns.count), rows: [])
        for (row, pieces) in groups(pieces, depth: depth) {
            // An empty cell leaves no trace, so cells are placed by column.
            var cells = Array(repeating: AttributedString(), count: columns.count)
            for (cell, pieces) in groups(pieces, depth: depth + 1) {
                if case .tableCell(let column) = cell.kind, cells.indices.contains(column) {
                    cells[column] = text(pieces)
                }
            }
            if row.kind == .tableHeaderRow { table.header = cells } else { table.rows.append(cells) }
        }
        return table
    }

    private static func text(_ pieces: ArraySlice<Piece>) -> AttributedString {
        pieces.reduce(into: AttributedString()) { $0 += $1.text }
    }
}
