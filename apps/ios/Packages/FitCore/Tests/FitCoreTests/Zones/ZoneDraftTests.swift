import FitAPI
import Foundation
import Testing

@testable import FitCore

struct ZoneDraftTests {
    let power = [
        ZoneRange(name: "Z1", lower: 0, upper: 143), ZoneRange(name: "Z2", lower: 143, upper: 195),
        ZoneRange(name: "Z3", lower: 195),
    ]
    var saved: ZonesResponse {
        ZonesResponse(
            ftp: 260, source: .profile, powerZones: power, hrZones: [ZoneRange(name: "Z1", lower: 0, upper: 120)],
            powerZonesOverridden: false, hrZonesOverridden: false)
    }

    @Test func movingABoundaryMovesBothZones() throws {
        var draft = ZoneDraft(power)
        #expect(draft.zones == power)
        draft.lowers[1] = "150"
        let zones = try #require(draft.zones)
        #expect(zones.map(\.upper) == [150, 195, nil])
        #expect(draft.end(of: 0) == "150")
    }

    @Test func namesTheZoneThatIsWrong() {
        var draft = ZoneDraft(power)
        draft.lowers[2] = "143"
        #expect(draft.problem == .init(index: 2, text: "Must start above 143, where Z2 starts."))
        #expect(draft.zones == nil)
        draft.lowers[2] = "abc"
        #expect(draft.problem == .init(index: 2, text: "Needs a whole number to start at."))
        draft.lowers[2] = "195.5"
        #expect(draft.problem != nil)
        draft = ZoneDraft(power)
        draft.top = "100"
        #expect(draft.problem == .init(index: 3, text: "Z3 must end above 195, or have no end."))
    }

    @Test func sendsOnlyTheEditedSide() throws {
        var draft = ZoneDraft(saved.powerZones)
        let hr = ZoneDraft(saved.hrZones)
        #expect(UpdateZoneOverridesBody.changes(power: draft, hr: hr, from: saved) == nil)
        draft.lowers[1] = "150"
        let body = try #require(UpdateZoneOverridesBody.changes(power: draft, hr: hr, from: saved))
        #expect(body.hrZones == nil)
        let json = String(decoding: try JSONEncoder().encode(body), as: UTF8.self)
        #expect(json.contains(#""upper":null"#))
        draft.lowers[1] = ""
        #expect(UpdateZoneOverridesBody.changes(power: draft, hr: hr, from: saved) == nil)
    }

    @Test func printsRanges() {
        #expect(power.map { $0.rangeText(unit: "W") } == ["0–143 W", "143–195 W", "195+ W"])
    }
}
