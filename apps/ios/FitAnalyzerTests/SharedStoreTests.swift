import Foundation
import Testing

@testable import FitAnalyzer

struct SharedStoreTests {
    @Test func keepsChangesAndRemovesAValue() throws {
        let key = UUID().uuidString
        #expect(try SharedStore.read(key) == nil)
        try SharedStore.write(Data("1".utf8), for: key)
        try SharedStore.write(Data("2".utf8), for: key)
        #expect(try SharedStore.read(key) == Data("2".utf8))
        try SharedStore.write(nil, for: key)
        #expect(try SharedStore.read(key) == nil)
    }
}
