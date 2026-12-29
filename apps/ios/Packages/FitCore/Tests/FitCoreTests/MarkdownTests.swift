import FitCore
import Foundation
import Testing

@Suite struct MarkdownTests {
    /// The blocks as plain text, to compare structure without attributes.
    private func outline(_ blocks: [MarkdownBlock]) -> [String] {
        blocks.map { block in
            switch block {
            case .heading(let level, let text): "h\(level):\(plain(text))"
            case .paragraph(let text): "p:\(plain(text))"
            case .code(let language, let code): "code(\(language ?? "-")):\(code)"
            case .quote(let inner): "quote[\(outline(inner).joined(separator: "|"))]"
            case .list(let items):
                "list["
                    + items.map { "\($0.number.map(String.init) ?? "-") \(outline($0.blocks).joined(separator: "|"))" }
                    .joined(separator: "; ") + "]"
            case .table(let table):
                "table[" + ([table.header] + table.rows).map { $0.map(plain).joined(separator: ",") }
                    .joined(separator: "/") + "]"
            case .rule: "rule"
            }
        }
    }

    private func plain(_ text: AttributedString) -> String { String(text.characters) }

    @Test(arguments: [
        ("## Overview\n\nEasy **ride**.\n\nNext.", ["h2:Overview", "p:Easy ride.", "p:Next."]),
        ("- one\n- two\n  - deep\n- three", ["list[- p:one; - p:two|list[- p:deep]; - p:three]"]),
        ("3. a\n4. b", ["list[3 p:a; 4 p:b]"]),
        ("- one\n\n1. two", ["list[- p:one]", "list[1 p:two]"]),
        ("> quoted\n>\n> - x", ["quote[p:quoted|list[- p:x]]"]),
        ("```swift\nlet a = 1\n\nlet b\n```", ["code(swift):let a = 1\n\nlet b"]),
        ("a\n\n---\n\nb", ["p:a", "rule", "p:b"]),
        ("| A | B |\n|---|--:|\n| 1 | |\n| | **4** |", ["table[A,B/1,/,4]"]),
        // Half-written, as it streams in.
        ("```\nlet a", ["code(-):let a"]),
        ("Text **bo", ["p:Text **bo"]),
        ("", []),
    ])
    func splitsIntoBlocks(_ markdown: String, _ expected: [String]) {
        #expect(outline(Markdown.blocks(markdown)) == expected)
    }

    @Test func keepsInlineFormattingAndAlignment() throws {
        guard case .paragraph(let text) = Markdown.blocks("Go **hard** [here](https://example.com)").first else {
            Issue.record("No paragraph")
            return
        }
        #expect(text.runs.contains { $0.inlinePresentationIntent == .stronglyEmphasized })
        #expect(text.runs.contains { $0.link?.host() == "example.com" })
        guard case .table(let table) = Markdown.blocks("| A | B | C |\n|---|--:|:-:|\n| 1 | 2 | 3 |").first else {
            Issue.record("No table")
            return
        }
        #expect(table.alignments == [.leading, .trailing, .center])
    }

    @Test(arguments: [(0.5, 1.0), (-0.5, 0.0), (-1.5, -1.0), (2.4, 2.0)])
    func roundsLikeJavaScript(_ value: Double, _ expected: Double) {
        #expect(value.jsRounded == expected)
    }
}
