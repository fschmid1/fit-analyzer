import FitAPI
import Foundation
import Testing

struct HealthSyncTests {
    @Test func clearedIsOnlyWrittenWhenThereIsSomething() throws {
        func json(_ day: HealthSyncDay) throws -> [String: JSONValue] {
            try JSONDecoder().decode([String: JSONValue].self, from: JSONEncoder().encode(day))
        }
        var day = HealthSyncDay(date: "2026-12-29", cleared: [.weightKg, .hrvMs])
        #expect(try json(day)["cleared"] == .array([.string("hrvMs"), .string("weightKg")]))
        #expect(try json(day)["weightKg"] == .null)
        day.clear([])
        #expect(try json(day).keys.contains("cleared") == false)
    }

    @Test func aDayWithoutClearedDecodes() throws {
        let json = Data(#"{"date":"2026-12-29","weightKg":70}"#.utf8)
        #expect(try JSONDecoder().decode(HealthSyncDay.self, from: json) == HealthSyncDay(date: "2026-12-29", weightKg: 70))
    }
}
