import FitStore
import SwiftUI

struct RootView: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        content
            .announcesUploads(app)
            .opensSearchResults(app)
    }

    @ViewBuilder private var content: some View {
        switch app.state {
        case .starting:
            if let problem = app.startProblem {
                ContentUnavailableView {
                    Label("Could not open your data", systemImage: "exclamationmark.triangle")
                } description: {
                    Text(problem.localizedDescription)
                } actions: {
                    Button("Try again") { Task { await app.activate() } }
                }
            } else {
                Color(.systemBackground).ignoresSafeArea()
            }
        case .signedOut:
            SignInScreen()
        case .signedIn, .expired:
            if let connection = app.connection {
                // Another account gets new screens, without anything loaded
                // or typed before.
                MainTabs(connection: connection).id(connection.id)
            }
        }
    }
}

private struct MainTabs: View {
    let connection: AppModel.Connection
    @Environment(AppModel.self) private var app

    var body: some View {
        @Bindable var router = app.router
        TabView(selection: $router.tab) {
            tab(.activities, "Activities", "bicycle") { ActivitiesScreen(library: connection.library) }
            tab(.plan, "Plan", "calendar") { PlanScreen(library: connection.library, date: $router.planDate) }
            tab(.coach, "Coach", "bubble.left.and.text.bubble.right") { CoachScreen(coach: connection.coach) }
            tab(.inbox, "Inbox", "tray") { InboxScreen(library: connection.library) }
                .badge(app.unreadCheckins)
            tab(.more, "More", "ellipsis") { MoreScreen() }
        }
    }

    private func tab(
        _ tab: AppTab, _ title: String, _ icon: String, @ViewBuilder root: () -> some View
    ) -> some View {
        @Bindable var router = app.router
        return NavigationStack(path: $router[path: tab]) {
            root().navigationDestination(for: Route.self, destination: destination)
        }
        .below {
            if app.state == .expired { SignInAgainBanner() }
            UploadBanner()
        }
        .tabItem { Label(title, systemImage: icon) }
        .tag(tab)
    }

    @ViewBuilder private func destination(_ route: Route) -> some View {
        switch route {
        case .activity(let id): ActivityScreen(library: connection.library, runs: connection.coachRuns, id: id).id(route)
        case .thread(let id): ThreadScreen(coach: connection.coach, id: id).id(route)
        case .checkin(let id): CheckinScreen(library: connection.library, id: id).id(route)
        case .workout(let workout): WorkoutScreen(library: connection.library, workout: workout).id(route)
        case .trainingState: TrainingStateScreen(library: connection.library)
        case .more(let route): MoreDestination(connection: connection, route: route)
        case .diagnostics: ProbeView()
        }
    }
}
