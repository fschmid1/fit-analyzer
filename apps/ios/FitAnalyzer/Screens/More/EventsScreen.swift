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
    let connection: AppModel.Connection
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
            if let route = event.route { EventRouteSection(connection: connection, route: route) }
        }
        .navigationTitle("Event")
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct LoadedRoute: Sendable {
    let profile: RouteProfile?
    let track: GradientTrack?
    let gpx: Data?
}

private struct EventRouteSection: View {
    let connection: AppModel.Connection
    let route: StravaEventRoute
    @State private var model = ScreenModel<LoadedRoute>()
    @State private var exported: ExportedFile?
    @State private var problem: String?

    private var source: ScreenSource<LoadedRoute> {
        ScreenSource(cached: { nil }) {
            let answer = try await connection.client.send(API.Strava.routeGpx(route.id))
            return Cached(value: await Self.prepare(answer), updatedAt: .now)
        }
    }

    var body: some View {
        Section("Route: \(route.name)") {
            LoadedPart(model: model) {
                await model.refresh(source)
            } content: { loaded in
                if let profile = loaded.profile, let track = loaded.track {
                    RouteView(route: profile, track: track)
                } else {
                    Text("No route map available").foregroundStyle(.secondary)
                }
                if let gpx = loaded.gpx {
                    Button("Share GPX file", systemImage: "square.and.arrow.up") { share(gpx) }
                        .shareSheet($exported)
                        .problemAlert($problem)
                }
            }
        }
        // A list builds its rows again when they scroll back in.
        .task { if model.value == nil { await model.open(source) } }
    }

    private func share(_ gpx: Data) {
        let safe = route.name.map { $0.isLetter || $0.isNumber || $0 == "-" ? $0 : "_" }.prefix(60)
        do {
            exported = try connection.exports.write(gpx, name: "\(safe.isEmpty ? "route" : String(safe)).gpx")
        } catch {
            problem = error.localizedDescription
        }
    }

    /// Off the main actor: a long route has many thousand points.
    private nonisolated static func prepare(_ answer: RouteGpxResponse) async -> LoadedRoute {
        let profile = RouteProfile(answer.coordinates)
        return LoadedRoute(
            profile: profile, track: profile.flatMap { GradientTrack($0.track) },
            gpx: answer.gpx.map { Data($0.utf8) })
    }
}

private struct RouteView: View {
    let route: RouteProfile
    let track: GradientTrack
    @State private var scrubbed: Double?

    var body: some View {
        ExpandableMap(label: "Map of the route", height: 280) {
            TrackMap(lines: track.lines, pins: track.pins, isInteractive: $0)
        } legend: {
            GradientLegend(bands: track.bands)
        }
        .listRowInsets(EdgeInsets())
        if let elevation = route.elevation {
            if track.bands.count > 1 { GradientLegend(bands: track.bands) }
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
