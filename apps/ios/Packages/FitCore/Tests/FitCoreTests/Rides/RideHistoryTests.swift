import FitAPI
import Foundation
import Testing

@testable import FitCore

private let english = Locale(identifier: "en_US")

private func ride(
    _ id: String, _ date: String, created: String = "2026-12-01 10:00:00", km: Double? = 40, city: String? = nil,
    state: String? = nil, country: String? = nil, strava: String? = nil
) -> ActivityListItem {
    ActivityListItem(
        id: id, date: date,
        summary: ActivitySummary(
            date: date, totalTimerTime: 3600, totalDistanceKm: km, locationCity: city, locationState: state,
            locationCountry: country),
        createdAt: Timestamp(created), stravaActivityId: strava)
}

private func session(
    _ id: String, _ date: String, created: String = "2026-12-01 10:00:00", sport: String = "WeightTraining",
    name: String = "", start: String? = nil, tags: [String] = []
) -> CrossTrainingSession {
    CrossTrainingSession(
        id: id, date: date, startTime: start, sport: sport, name: name, durationSeconds: 1800, tags: tags,
        source: "GARMIN", createdAt: Timestamp(created))
}

private func history(_ rides: [ActivityListItem], _ sessions: [CrossTrainingSession]) -> RideHistory {
    RideHistory(rides: rides, sessions: sessions, locale: english)
}

struct RideHistoryTests {
    @Test func sortsByDayThenByWhenItWasStored() {
        let history = history(
            [ride("1", "2026-12-02"), ride("2", "2026-12-03", created: "2026-12-03 08:00:00")],
            [session("1", "2026-12-03", created: "2026-12-03 09:00:00"), session("2", "2026-11-30")])
        #expect(history.entries.map(\.id) == ["session-1", "ride-2", "ride-1", "session-2"])
        #expect(HistoryFilter.allCases.map(history.count) == [4, 2, 2])
    }

    @Test func groupsByMonthWithTotals() {
        let months = history(
            [ride("1", "2026-12-02"), ride("2", "2026-12-01", km: nil), ride("3", "2026-11-30")],
            [session("1", "2026-12-03")]
        ).months()
        #expect(months.map(\.id) == ["2026-12", "2026-11"])
        #expect(months[0].title(locale: english) == "December 2026")
        #expect(months[0].countLabel == "2 rides · 1 cross-training session")
        #expect(months[0].durationSeconds == 9000)
        #expect(months[0].distanceKm == 40)
        #expect(months[1].countLabel == "1 ride")
    }

    @Test(arguments: [
        ("dec 2", ["ride-1"]), ("November", ["session-1"]), ("berlin", ["ride-1"]), ("STRAVA", ["ride-1"]),
        ("strength", ["session-1"]), ("heavy", ["session-1"]), ("garmin", ["session-1"]), (" bike ", ["ride-1"]),
        ("swim", []),
    ])
    func searches(query: String, found: [String]) {
        let history = history(
            [ride("1", "2026-12-02", city: "Berlin", strava: "9")], [session("1", "2026-11-03", tags: ["heavy"])])
        #expect(history.months(search: query).flatMap(\.entries).map(\.id) == found)
    }

    @Test func searchesInTheLanguageOfThePhoneToo() {
        let history = RideHistory(
            rides: [ride("1", "2026-12-02")], sessions: [], locale: Locale(identifier: "de_DE"))
        #expect(history.months(search: "Dezember").count == 1)
        #expect(history.months(search: "December").count == 1)
    }

    @Test func combinesFilterAndSearch() {
        let history = history([ride("1", "2026-12-02")], [session("1", "2026-12-02")])
        #expect(history.months(.rides, search: "dec").flatMap(\.entries).map(\.id) == ["ride-1"])
        #expect(history.months(.sessions).flatMap(\.entries).map(\.id) == ["session-1"])
    }

    @Test func names() {
        func text(_ entry: HistoryEntry.Content) -> [String] {
            let entry = HistoryEntry(entry)
            return [entry.title, entry.subtitle]
        }
        #expect(text(.ride(ride("1", "2026-12-02"))) == ["Ride", "Recorded ride"])
        #expect(text(.ride(ride("1", "2026-12-02", city: "Ghent", country: "Belgium")))[1] == "Ghent, Belgium")
        #expect(
            text(.ride(ride("1", "2026-12-02", city: "Berlin", state: "Berlin", country: "Germany")))[1]
                == "Berlin, Berlin")
        #expect(text(.session(session("1", "2026-12-02"))) == ["Strength", "Cross-training"])
        #expect(text(.session(session("1", "2026-12-02", name: "strength", start: "18:30"))) == ["Strength", "18:30"])
        #expect(
            text(.session(session("1", "2026-12-02", name: " Leg day ", start: "18:30")))
                == ["Leg day", "Strength · 18:30"])
    }
}
