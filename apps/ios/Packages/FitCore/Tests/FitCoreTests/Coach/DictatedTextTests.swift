import FitCore
import Testing

struct DictatedTextTests {
    @Test func correctionsReplaceOnlyWhatWasDictated() {
        var text = DictatedText(after: "My legs")
        #expect(text.text == "My legs")
        text.hear("our")
        text.hear("are tired")
        #expect(text.text == "My legs are tired")
        text.hear("")
        #expect(text.text == "My legs are tired")
    }

    @Test func aLineBreakNeedsNoSpace() {
        var text = DictatedText(after: "Hello\n")
        text.hear("there")
        #expect(text.text == "Hello\nthere")
    }

    @Test func wordsBeforeAPauseStayWhenTheRecogniserStartsOver() {
        var text = DictatedText(after: "")
        text.hear("how was my ride", endsUtterance: true)
        text.hear("and")
        text.hear("and what next")
        #expect(text.text == "how was my ride and what next")
    }

    @Test func wordsBeforeAPauseAreNotDoubledWhenItRepeatsThem() {
        var text = DictatedText(after: "")
        text.hear("how was my ride", endsUtterance: true)
        text.hear("How was my ride? And what next")
        #expect(text.text == "How was my ride? And what next")
    }
}
