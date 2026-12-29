import FitAPI
import FitCore
import FitStore
import SwiftUI

struct PlanScreen: View {
    let library: FitLibrary
    /// The day a link points to, or nil for the coming plan.
    @Binding var date: String?
    /// The chosen Plan week.
    @State private var week: String?
    @State private var replanning = Replanning.idle
    @State private var problem: String?

    /// The coach planning anew. It outlives a visit to another tab.
    enum Replanning: Hashable {
        case idle, running
        /// Done for a Plan week.
        case done(String)
    }

    /// Another day, or a plan made anew, is another document.
    private struct Version: Hashable {
        let date: String?
        let replanned: Int
    }
    @State private var replanned = 0

    var body: some View {
        CachedScreen(
            source: ScreenSource {
                await library.cached(.plan)
            } refresh: {
                if let date { try await library.plan(around: date) } else { try await library.refreshPlan() }
            }
        ) { plan in
            PlanContent(
                library: library, plan: plan, focus: date, week: $week, replanning: replanning, replan: replan)
        }
        .id(Version(date: date, replanned: replanned))
        .navigationTitle("Plan")
        .toolbar {
            if date != nil {
                ToolbarItem(placement: .topBarLeading) { Button("Coming days") { date = nil } }
            }
        }
        .onChange(of: date, initial: true) { week = date.map { PlanWeek(containing: $0).key } }
        .problemAlert("The plan was not refreshed", $problem)
    }

    private func replan() {
        guard replanning != .running else { return }
        replanning = .running
        Task {
            do {
                replanning = .done(try await library.replan())
                replanned += 1
            } catch let error as URLError where [.networkConnectionLost, .timedOut].contains(error.code) {
                replanning = .idle
                problem = "The connection was lost. The coach may still finish the plan; pull to refresh in a few minutes."
            } catch {
                replanning = .idle
                problem = error.localizedDescription
            }
        }
    }
}

private struct PlanContent: View {
    let library: FitLibrary
    let plan: TrainingPlanResponse
    let focus: String?
    @Binding var week: String?
    let replanning: PlanScreen.Replanning
    let replan: () -> Void
    @Environment(AppModel.self) private var app
    @Environment(\.scenePhase) private var scenePhase
    @State private var refreshes: [PlanRefreshLogEntry] = []
    @State private var rides: [ActivityListItem] = []
    @State private var readiness: Readiness?
    @State private var hasShownFocus = false

    /// What the coach said about a day, which is over once the plan has another
    /// today.
    private struct Readiness {
        let day: String
        let checkin: CoachCheckin?
    }

    private struct ReadinessWatch: Hashable {
        let isActive: Bool
        let day: String?
    }

    var body: some View {
        let weeks = PlanWeek.group(plan.workouts)
        ScrollViewReader { proxy in
            List {
                status
                if !plan.connected {
                    Section { setup }
                } else if let shown = weeks.shown(selected: week, today: plan.today) {
                    WeekSection(
                        weeks: weeks, week: shown, today: plan.today, focus: focus, rides: rides, selection: $week)
                    if let readiness, readiness.day == plan.today, let checkin = readiness.checkin {
                        Section { InlineCheckin(checkin: checkin) }
                    }
                    if let summary = refreshes.first(where: { $0.weekKey == shown.key }) {
                        Section { RefreshLogEntry(entry: summary, title: "Coach's summary of the week") }
                    }
                    PlanStatsSection(stats: PlanStats(plan.workouts), weeks: weeks.count)
                } else {
                    Section {
                        ContentUnavailableView(
                            "No planned workouts yet", systemImage: "calendar",
                            description: Text("Ask the coach for a plan, or tap Refresh now to plan the week."))
                    }
                }
                Section {
                    NavigationLink(value: Route.trainingState) {
                        Label {
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Training state")
                                Text("Constraints, feedback and the coach's weekly record")
                                    .font(.footnote)
                                    .foregroundStyle(.secondary)
                            }
                        } icon: {
                            Image(systemName: "note.text")
                        }
                    }
                } footer: {
                    if plan.connected { Text(origin) }
                }
            }
            // The cached plan may not reach back to the day; the answer does.
            .task(id: plan) {
                guard let focus, !hasShownFocus, weeks.contains(where: { $0.contains(focus) }) else { return }
                hasShownFocus = true
                proxy.scrollTo(focus, anchor: .center)
            }
        }
        .toolbar {
            Button("Refresh now", action: replan).disabled(!plan.connected || replanning == .running)
        }
        .task { await loadCompanions() }
        .task(id: ReadinessWatch(isActive: scenePhase == .active, day: plan.today)) { await watchReadiness() }
    }

    @ViewBuilder private var status: some View {
        switch replanning {
        case .idle: EmptyView()
        case .running:
            Section {
                HStack(spacing: 12) {
                    ProgressView()
                    Text("The coach is planning. This can take a few minutes; keep the app open.")
                }
                .font(.subheadline)
                .accessibilityElement(children: .combine)
            }
        case .done(let week):
            Section {
                Label("Plan refreshed for \(week).", systemImage: "checkmark.circle.fill")
                    .font(.subheadline)
                    .labelStyle(StatusLabelStyle(color: .good))
            }
        }
    }

    /// Without a training timezone the server has no plan either, although a
    /// calendar is connected.
    @ViewBuilder private var setup: some View {
        let lacksTimezone = plan.targets.contains(where: \.connected) && plan.timezone == nil
        ContentUnavailableView {
            Label(
                lacksTimezone ? "No training timezone" : "No calendar for the plan",
                systemImage: "calendar.badge.exclamationmark")
        } description: {
            Text(
                lacksTimezone
                    ? "Set your training timezone in More > Settings, and the coach's planned workouts will show up here."
                    : "Connect intervals.icu or Google Calendar in More > Integrations, and the coach's planned workouts will show up here."
            )
        } actions: {
            Button(lacksTimezone ? "Open settings" : "Open integrations") {
                app.router.openMore(lacksTimezone ? .settings : .integrations)
            }
        }
    }

    private var origin: String {
        var text = "The coach's planned workouts, read from \(plan.primary?.label ?? "your calendar")"
        if let timezone = plan.timezone { text += " (\(timezone))" }
        text += "."
        if plan.targets.count(where: \.connected) > 1 { text += " Every connected calendar receives the same plan." }
        return text
    }

    /// Today's readiness check-in, which the coach may still write while the
    /// plan is open.
    private func watchReadiness() async {
        guard scenePhase == .active, let today = plan.today else { return }
        while !Task.isCancelled {
            do {
                // Nil, too: it may have been dismissed.
                let checkin = try await library.newestCheckin(CheckinQuery(kind: .readiness, date: today))
                guard !Task.isCancelled else { return }
                readiness = Readiness(day: today, checkin: checkin)
            } catch {
                // What is shown stays, and the next round tries again.
            }
            try? await Task.sleep(for: .seconds(60))
        }
    }

    /// What is shown next to the plan. It may be missing or old without the
    /// plan being any less useful, so a failure stays silent.
    private func loadCompanions() async {
        let activities = await library.cached(.activities)
        rides = activities?.value ?? []
        refreshes = await library.cached(.trainingState)?.value.refreshes ?? []
        async let state = try? library.refreshTrainingState()
        if (activities?.updatedAt ?? .distantPast) < .now - 300 {
            if let fresh = try? await library.refreshActivities() { rides = fresh.value }
        }
        if let state = await state { refreshes = state.value.refreshes }
    }
}

struct StatusLabelStyle: LabelStyle {
    let color: Color

    func makeBody(configuration: Configuration) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            configuration.icon.foregroundStyle(color)
            configuration.title
        }
    }
}

private struct PlanStatsSection: View {
    let stats: PlanStats
    let weeks: Int

    var body: some View {
        Section("Whole plan") {
            StatGrid {
                StatTile(
                    title: "Sessions", value: stats.sessions.formatted(), detail: "in \(weeks) \(weeks == 1 ? "week" : "weeks")")
                StatTile(
                    title: "Time", value: formatMinutes(stats.minutes), detail: "\(stats.averageMinutes) min on average")
                StatTile(
                    title: "Structured", value: "\(stats.structured)/\(stats.sessions)",
                    detail: "\(stats.structuredPercent)% with steps")
                StatTile(title: "Training days", value: stats.activeDays.formatted())
            }
            .padding(.vertical, 4)
        }
    }
}
