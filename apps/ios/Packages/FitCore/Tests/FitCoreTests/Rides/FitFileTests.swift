import FitCore
import Foundation
import Testing

struct FitFileTests {
    private let header = Data([14, 0x20, 0x54, 0x08, 0, 0, 0, 0]) + Data(".FIT".utf8) + Data([0, 0])

    @Test func takesBothHeaderLengths() throws {
        try FitFile.check(start: header, size: 5000)
        try FitFile.check(start: Data([12]) + header[1..<12], size: FitFile.maxBytes)
    }

    @Test(arguments: [
        (Data(), 0, FitFile.Problem.empty), (Data("<?xml version='1.0'".utf8), 900, .notFit),
        (Data(".FIT".utf8), 4, .notFit), (Data([0x1F, 0x8B, 8, 0, 0, 0, 0, 0]) + Data(".FIT".utf8), 900, .compressed),
        (Data("PK\u{3}\u{4}aaaaaaaaaa".utf8), 900, .compressed),
    ])
    func refusesWhatCanNeverBeARide(_ start: Data, _ size: Int, _ problem: FitFile.Problem) {
        #expect(throws: problem) { try FitFile.check(start: start, size: size) }
    }

    @Test func refusesWhatTheServerWould() {
        #expect(throws: FitFile.Problem.tooLarge) { try FitFile.check(start: header, size: FitFile.maxBytes + 1) }
    }

    @Test func indexChangesAreOnlyTheDifference() {
        let wanted = [("a", "1"), ("b", "2 new"), ("c", "3")].map { (id: $0.0, fingerprint: $0.1, entry: $0.0) }
        let changes = IndexChanges(from: ["a": "1", "b": "2", "gone": "4"], to: wanted)
        #expect(changes.changed == ["b", "c"])
        #expect(changes.deleted == ["gone"])
        #expect(IndexChanges(from: ["a": "1", "b": "2 new", "c": "3"], to: wanted).isEmpty)
    }
}
