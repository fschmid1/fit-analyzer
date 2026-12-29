/// Server-sent events from bytes, in whatever pieces they arrive. Lines are
/// split on bytes, so a character cut in half by the network stays intact.
///
/// `URLSession.AsyncBytes.lines` is no help here: it drops the blank lines that
/// end an event.
public struct SSEParser: Sendable {
    private var line: [UInt8] = []
    private var data: String?
    private var lastWasCR = false
    private var isFirstLine = true

    public init() {}

    /// Whether the bytes so far end inside an event.
    public var isMidEvent: Bool { !line.isEmpty || data != nil }

    /// The data of the event this byte completed, if any. An event the stream
    /// ends in the middle of is never returned.
    public mutating func feed(_ byte: UInt8) -> String? {
        switch byte {
        case 0x0A where lastWasCR:
            lastWasCR = false
            return nil
        case 0x0A, 0x0D:
            lastWasCR = byte == 0x0D
            return endLine()
        default:
            lastWasCR = false
            line.append(byte)
            return nil
        }
    }

    private mutating func endLine() -> String? {
        defer { line.removeAll(keepingCapacity: true) }
        if isFirstLine {
            isFirstLine = false
            if line.starts(with: [0xEF, 0xBB, 0xBF]) { line.removeFirst(3) }
        }
        if line.isEmpty {
            defer { data = nil }
            return data
        }

        // Comments have an empty field name. The server names no events.
        let colon = line.firstIndex(of: 0x3A) ?? line.endIndex
        guard line[..<colon].elementsEqual("data".utf8) else { return nil }
        var value = line[colon...].dropFirst()
        if value.first == 0x20 { value.removeFirst() }
        let text = String(decoding: value, as: UTF8.self)
        data = data.map { $0 + "\n" + text } ?? text
        return nil
    }
}
