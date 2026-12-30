import Foundation
import Security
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

    @Test func usesTheTeamGroupOnlyWhenTheSignatureLacksOurs() {
        let own = "TEAM123456.app.fitanalyzer.shared"
        #expect(SharedStore.group(prefix: "TEAM123456.") { _ in errSecItemNotFound } == own)
        // Before the first unlock the group is right, only out of reach.
        #expect(SharedStore.group(prefix: "TEAM123456.") { _ in errSecInteractionNotAllowed } == own)
        #expect(SharedStore.group(prefix: "TEAM123456.") { _ in errSecMissingEntitlement } == "TEAM123456.*")
    }
}
