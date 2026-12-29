import Foundation

extension Markdown {
    /// Cuts a text at blank lines into parts that render the same on their own.
    /// While a reply is written only its last part changes, so the finished
    /// ones need not be parsed again for every word.
    public static func sections(_ markdown: String) -> [String] {
        var sections: [String] = []
        var current: [Substring] = []
        var fence: (mark: Character, length: Int)?
        var afterBlank = false

        for line in markdown.split(separator: "\n", omittingEmptySubsequences: false) {
            let isBlank = line.allSatisfy(\.isWhitespace)
            if fence == nil, afterBlank, startsBlock(line) {
                sections.append(current.joined(separator: "\n"))
                current = []
            }
            current.append(line)
            afterBlank = isBlank

            let indented = line.drop { $0 == " " }
            if let mark = indented.first, mark == "`" || mark == "~" {
                let length = indented.prefix { $0 == mark }.count
                if let open = fence {
                    if mark == open.mark, length >= open.length, indented.dropFirst(length).allSatisfy(\.isWhitespace) {
                        fence = nil
                    }
                } else if length >= 3 {
                    fence = (mark, length)
                }
            }
        }
        sections.append(current.joined(separator: "\n"))
        return sections.filter { !$0.allSatisfy(\.isWhitespace) }
    }

    /// Whether a line after a blank one cannot belong to what came before. List
    /// items and indented lines can: they go on with a list.
    private static func startsBlock(_ line: Substring) -> Bool {
        guard let first = line.first, !first.isWhitespace else { return false }
        if "-*+".contains(first), line.dropFirst().first.map({ $0 == " " || $0 == "\t" }) ?? true { return false }
        let digits = line.prefix { $0.isASCII && $0.isNumber }
        if !digits.isEmpty, digits.count <= 9 {
            let next = line.dropFirst(digits.count).first
            if next == nil || next == "." || next == ")" { return false }
        }
        return true
    }
}
