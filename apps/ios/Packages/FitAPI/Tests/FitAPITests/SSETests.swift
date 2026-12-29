import Foundation
import Testing

@testable import FitAPI

private func parse(_ text: String) -> [String] {
    var parser = SSEParser()
    return Data(text.utf8).compactMap { parser.feed($0) }
}

@Suite struct SSETests {
    @Test(arguments: ["\n", "\r\n", "\r"])
    func splitsEventsAtAnyLineEnding(_ newline: String) {
        let text = ["data: one", "", "data: two", "data:three", "", ""].joined(separator: newline)
        #expect(parse(text) == ["one", "two\nthree"])
    }

    @Test func skipsCommentsAndOtherFields() {
        #expect(parse(": ping\n\nevent: x\nid: 1\ndata: a\nretry: 5\n\ndatabase: no\n\n") == ["a"])
    }

    @Test func followsTheSpecForSpacesAndEmptyData() {
        #expect(parse("data:  two spaces\n\ndata\n\ndata:\n\n") == [" two spaces", "", ""])
    }

    @Test func keepsCharactersTheNetworkCuts() {
        #expect(parse("\u{FEFF}data: Grüße 🚴‍♂️\n\n") == ["Grüße 🚴‍♂️"])
    }

    @Test func dropsAnUnfinishedEvent() {
        #expect(parse("data: a\n\ndata: b\n") == ["a"])
        #expect(parse("data: a\n\ndata: b") == ["a"])
    }

    @Test func decodesTheServersChunks() {
        #expect(
            CoachEvent(data: #"{"type":"TOOL_CALL_END","toolCallId":"t","toolName":"n","input":null}"#)
                == .toolCallEnded(id: "t", name: "n", input: .null))
        #expect(
            CoachEvent(
                data:
                    #"{"type":"TOOL_RESULT","toolCallId":"t","toolName":"n","content":"","display":null,"error":"no"}"#
            )
                == .toolResult(
                    CoachToolResult(toolCallId: "t", toolName: "n", content: "", display: nil, error: "no")))
        #expect(CoachEvent(data: #"{"type":"RUN_ERROR","error":{"message":"bad"}}"#) == .runFailed(message: "bad"))
        #expect(CoachEvent(data: #"{"type":"NEW_THING","delta":5}"#) == .unknown(type: ""))
        #expect(CoachEvent(data: #"{"type":"NEW_THING"}"#) == .unknown(type: "NEW_THING"))
        #expect(CoachEvent(data: "nonsense") == .unknown(type: ""))
    }

    /// They would be thousands, and no card shows them.
    @Test func aLookedUpRideLeavesItsRecordsBehind() throws {
        let display = #"{"id":"r","records":[{"power":1}],"laps":[1]}"#
        let slim = JSONValue.object(["id": .string("r"), "laps": .array([.number(1)])])
        let event = CoachEvent(
            data: #"{"type":"TOOL_RESULT","toolCallId":"t","toolName":"activity_lookup","display":\#(display)}"#)
        #expect(
            event
                == .toolResult(
                    CoachToolResult(
                        toolCallId: "t", toolName: "activity_lookup", content: "", display: slim, error: nil)))
        let stored = #"[{"id":"t","name":"a","display":\#(display)},{"id":"u","name":"b","display":"text"}]"#
        let results = try JSONDecoder().decode([ToolResult].self, from: Data(stored.utf8))
        #expect(results.map(\.display) == [slim, .string("text")])
    }
}
