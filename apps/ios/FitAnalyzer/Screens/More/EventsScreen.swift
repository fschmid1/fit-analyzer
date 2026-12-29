import Charts
import FitAPI
import FitCore
import FitStore
import SwiftUI

extension ScreenSource where Value == UserSettingsResponse {
    static func settings(_ library: FitLibrary) -> Self {
        Self(
            cached: { await library.cached(.settings) },
            refresh: { try await library.fetch(API.Me.settings(), as: .settings) })
    }
}

/// The goal event and the events of the athlete's Strava clubs.
struct EventsScreen: View {
    let connection: AppModel.Connection
    @Environment(AppModel.self) private var app
    @State private var settings = ScreenModel<UserSettingsResponse>()
    @State private var firstPage = ScreenModel<StravaEventsPage>()
    /// The pages after the first.
    @State private var older: [StravaClubEvent] = []
    @State private var pagesLoaded = 1
    @State private var hasMore = false
    @State private var olderProblem: String?
    /// The sign-in the first page was loaded with.
    @State private var openedFor: Int?

    private var library: FitLibrary { connection.library }

    private var pageSource: ScreenSource<StravaEventsPage> {
        ScreenSource(
            cached: { await library.cached(.events) },
            refresh: { try await library.fetch(API.Strava.events(), as: .events) })
    }

    var body: some View {
        List {
            Section("Goal event") {
                LoadedPart(model: settings) {
                    await settings.refresh(.settings(library))
                } content: { GoalRow(profile: $0.athleteProfile) }
            }
            clubEvents
        }
        .refreshable { await Task { await reload() }.value }
        .task(id: app.signIns) {
            async let goal: Void = settings.open(.settings(library))
            // Coming back from an event keeps the pages and the place in the list.
            if openedFor != app.signIns || firstPage.value == nil || firstPage.problem != nil {
                openedFor = app.signIns
                await firstPage.open(pageSource)
            }
            await goal
        }
        .onChange(of: app.profileChanges) { Task { await settings.refresh(.settings(library)) } }
        // A new first page starts the list over.
        .onChange(of: firstPage.updatedAt) {
            older = []
            pagesLoaded = 1
            hasMore = firstPage.value?.hasMore ?? false
            olderProblem = nil
        }
        .navigationTitle("Events")
        .navigationBarTitleDisplayMode(.inline)
    }

    @ViewBuilder private var clubEvents: some View {
        if let first = firstPage.value, !first.events.isEmpty {
            let known = Set(first.events.map(\.id))
            let all = first.events + older.filter { !known.contains($0.id) }
            section("Upcoming club events", all.filter { !$0.isPast })
            section("Past club events", all.filter(\.isPast))
            if hasMore || firstPage.problem != nil {
                Section {
                    if let problem = firstPage.problem {
                        Text("Not up to date. \(problem)").font(.footnote).foregroundStyle(.secondary)
                    }
                    if let olderProblem {
                        Text("Could not load more events: \(olderProblem)").foregroundStyle(.secondary)
                        Button("Try again") { self.olderProblem = nil }
                    } else if hasMore {
                        ProgressView().frame(maxWidth: .infinity).task(id: pagesLoaded) { await loadMore() }
                    }
                }
            }
        } else {
            Section("Club events") {
                LoadedPart(model: firstPage) {
                    await firstPage.refresh(pageSource)
                } content: { _ in
                    Text("No club events found. Join some clubs on Strava to see their events here.")
                        .foregroundStyle(.secondary)
                }
                if firstPage.value == nil, firstPage.problem != nil {
                    NavigationLink("Strava connection", value: Route.more(.integration(.strava)))
                }
            }
        }
    }

    @ViewBuilder private func section(_ title: String, _ events: [StravaClubEvent]) -> some View {
        if !events.isEmpty {
            Section(title) {
                ForEach(events) { event in
                    NavigationLink(value: Route.more(.event(event))) { EventRow(event: event) }
                }
            }
        }
    }

    private func reload() async {
        async let goal: Void = settings.refresh(.settings(library))
        async let events: Void = firstPage.refresh(pageSource)
        _ = await (goal, events)
    }

    private func loadMore() async {
        let start = firstPage.updatedAt
        do {
            let page = try await connection.client.send(API.Strava.events(page: pagesLoaded + 1))
            // The list started over in the meantime.
            guard start == firstPage.updatedAt, !Task.isCancelled else { return }
            let known = Set(older.map(\.id))
            older += page.events.filter { !known.contains($0.id) }
            hasMore = page.hasMore
            pagesLoaded += 1
        } catch {
            if !Task.isCancelled { olderProblem = error.localizedDescription }
        }
    }
}

private struct GoalRow: View {
    let profile: AthleteProfile

    var body: some View {
        NavigationLink(value: Route.more(.setting(.profile))) {
            if profile.goalEventName == nil, profile.goalEventDate == nil {
                Text("Set a goal event").foregroundStyle(.tint)
            } else {
                VStack(alignment: .leading, spacing: 4) {
                    Text(profile.goalEventName ?? "Goal event").font(.headline)
                    if let day = profile.goalEventDate {
                        if let days = CalendarDay.daysUntil(day) {
                            Text(CalendarDay.countdown(days: days)).font(.title3.weight(.semibold))
                        }
                        Text(formatDay(day)).foregroundStyle(.secondary)
                    }
                    if let goal = profile.goalDescription { Text(goal).foregroundStyle(.secondary) }
                }
                .accessibilityElement(children: .combine)
            }
        }
        .accessibilityHint("Edits the goal in your profile")
    }
}

extension StravaClubEvent {
    fileprivate var icon: String {
        let sport = sportType.lowercased()
        func isOne(of words: String...) -> Bool { words.contains { sport.contains($0) } }
        if isOne(of: "ride", "cycling", "gravel", "mountain", "bike") { return "bicycle" }
        if isOne(of: "run") { return "figure.run" }
        if isOne(of: "workout", "gym", "strength") { return "dumbbell" }
        return "calendar"
    }

    fileprivate var place: String? {
        let parts = [city, state].compactMap { $0 }.filter { !$0.isEmpty }
        return parts.isEmpty ? nil : parts.joined(separator: ", ")
    }
}

private func formatEventDate(_ date: Timestamp) -> String {
    date.date?.formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated).year().hour().minute())
        ?? date.rawValue
}

private struct EventRow: View {
    let event: StravaClubEvent
    @ScaledMetric private var iconWidth = 28.0

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: event.icon).foregroundStyle(.tint).frame(width: iconWidth).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(event.title).font(.headline)
                Text(event.clubName).font(.subheadline).foregroundStyle(.secondary)
                if let date = event.upcomingOccurrences.first { Text(formatEventDate(date)).font(.subheadline) }
                if let place = event.place { Text(place).font(.subheadline).foregroundStyle(.secondary) }
            }
        }
        .accessibilityElement(children: .combine)
    }
}

struct EventScreen: View {
    let client: APIClient
    let event: StravaClubEvent

    var body: some View {
        List {
            Section {
                VStack(alignment: .leading, spacing: 4) {
                    Text(event.title).font(.title3.weight(.semibold))
                    Text("\(event.clubName) · \(event.sportType)").foregroundStyle(.secondary)
                }
                .accessibilityElement(children: .combine)
                if let text = event.description, !text.isEmpty { Text(text) }
            }
            if !event.upcomingOccurrences.isEmpty {
                Section("Dates") {
                    ForEach(event.upcomingOccurrences.prefix(5), id: \.self) { Text(formatEventDate($0)) }
                    if event.upcomingOccurrences.count > 5 {
                        Text("+\(event.upcomingOccurrences.count - 5) more").foregroundStyle(.secondary)
                    }
                }
            }
            if event.address != nil || event.place != nil || event.organizer != nil || event.participantCount != nil {
                Section("Details") {
                    if let address = event.address, !address.isEmpty { LabeledContent("Address", value: address) }
                    if let place = event.place { LabeledContent("Place", value: place) }
                    if let organizer = event.organizer { LabeledContent("Organizer", value: organizer.name) }
                    if let count = event.participantCount { LabeledContent("Participants", value: String(count)) }
                }
            }
            if let route = event.route { EventRouteSection(client: client, route: route) }
        }
        .navigationTitle("Event")
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct LoadedRoute: Sendable {
    let profile: RouteProfile?
    let gpx: URL?
}

private struct EventRouteSection: View {
    let client: APIClient
    let route: StravaEventRoute
    @State private var model = ScreenModel<LoadedRoute>()

    private var source: ScreenSource<LoadedRoute> {
        ScreenSource(cached: { nil }) {
            let answer = try await client.send(API.Strava.routeGpx(route.id))
            return Cached(value: await Self.prepare(answer, name: route.name), updatedAt: .now)
        }
    }

    var body: some View {
        Section("Route: \(route.name)") {
            LoadedPart(model: model) {
                await model.refresh(source)
            } content: { loaded in
                if let profile = loaded.profile {
                    RouteView(route: profile)
                } else {
                    Text("No route map available").foregroundStyle(.secondary)
                }
                if let gpx = loaded.gpx {
                    ShareLink(item: gpx) { Label("Share GPX file", systemImage: "square.and.arrow.up") }
                }
            }
        }
        // A list builds its rows again when they scroll back in.
        .task { if model.value == nil { await model.open(source) } }
    }

    /// Off the main actor: a long route has many thousand points.
    private nonisolated static func prepare(_ answer: RouteGpxResponse, name: String) async -> LoadedRoute {
        var file: URL?
        if let gpx = answer.gpx {
            let safe = name.map { $0.isLetter || $0.isNumber || $0 == "-" ? $0 : "_" }.prefix(60)
            let url = URL.temporaryDirectory.appending(path: "\(safe.isEmpty ? "route" : String(safe)).gpx")
            if (try? Data(gpx.utf8).write(to: url)) != nil { file = url }
        }
        return LoadedRoute(profile: RouteProfile(answer.coordinates), gpx: file)
    }
}

extension RouteProfile.Grade {
    fileprivate var color: UIColor {
        switch self {
        case .easy: ChartColor.green
        case .moderate: ChartColor.yellow
        case .steep: ChartColor.orange
        case .severe: ChartColor.red
        }
    }
}

private struct RouteView: View {
    let route: RouteProfile
    @State private var scrubbed: Double?

    private func points(_ track: [HeatmapPoint]) -> [GeoPoint] {
        track.map { GeoPoint(latitude: $0.lat, longitude: $0.lng) }
    }

    var body: some View {
        let grades = route.segments.keys.sorted()
        TrackMap(
            lines: grades.map { MapLine(segments: route.segments[$0]!.map(points), color: $0.color) },
            pins: [
                MapPin(point: points(route.track)[0], title: "Start", icon: "flag", color: ChartColor.green),
                MapPin(
                    point: points(route.track)[route.track.count - 1], title: "Finish", icon: "flag.checkered",
                    color: .label),
            ]
        )
        .frame(height: 280)
        .listRowInsets(EdgeInsets())
        .accessibilityLabel("Map of the route")
        if let elevation = route.elevation {
            if grades.count > 1 { legend(grades) }
            StatGrid {
                StatTile(title: "Distance", value: RouteProfile.distanceText(elevation.distanceMeters))
                StatTile(title: "Climbing", value: "\(Int(elevation.gainMeters.jsRounded)) m")
                StatTile(
                    title: "Elevation",
                    value: "\(Int(elevation.lowest.jsRounded))–\(Int(elevation.highest.jsRounded)) m")
            }
            chart(elevation)
        }
    }

    private func legend(_ grades: [RouteProfile.Grade]) -> some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 14) { legendItems(grades) }
            VStack(alignment: .leading) { legendItems(grades) }
        }
        .font(.caption)
        .foregroundStyle(.secondary)
    }

    private func legendItems(_ grades: [RouteProfile.Grade]) -> some View {
        ForEach(grades, id: \.self) { grade in
            HStack(spacing: 5) {
                Capsule().fill(Color(uiColor: grade.color)).frame(width: 14, height: 4).accessibilityHidden(true)
                Text(grade.title)
            }
        }
    }

    private func chart(_ elevation: RouteProfile.Elevation) -> some View {
        let point = scrubbed.flatMap { x in
            elevation.samples.min { abs($0.kilometers - x) < abs($1.kilometers - x) }
        }
        return VStack(alignment: .leading, spacing: 4) {
            Text(
                point.map { "\($0.kilometers.formatted(.number.precision(.fractionLength(1)))) km: \(Int($0.elevation.jsRounded)) m" }
                    ?? "Elevation in m, by km"
            )
            .font(.caption).foregroundStyle(.secondary).monospacedDigit()
            Chart {
                ForEach(elevation.samples) { sample in
                    LineMark(x: .value("Kilometre", sample.kilometers), y: .value("Elevation", sample.elevation))
                        .lineStyle(StrokeStyle(lineWidth: 2))
                        .foregroundStyle(Color.power)
                }
                if let point {
                    RuleMark(x: .value("Kilometre", point.kilometers)).foregroundStyle(.secondary)
                        .lineStyle(StrokeStyle(lineWidth: 1))
                }
            }
            .chartYScale(domain: .automatic(includesZero: false))
            .chartXScale(domain: 0...max(elevation.distanceMeters / 1000, 0.1))
            .chartXSelection(value: $scrubbed)
            .frame(height: 140)
            .accessibilityLabel("Elevation profile")
        }
    }
}
