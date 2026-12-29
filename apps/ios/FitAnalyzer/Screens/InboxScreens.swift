import FitAPI
import FitStore
import SwiftUI

struct InboxScreen: View {
    let library: FitLibrary
    @Environment(AppModel.self) private var app

    var body: some View {
        CachedScreen(
            source: ScreenSource {
                await library.cached(.checkins)
            } refresh: {
                let checkins = try await library.refreshCheckins()
                app.unreadCheckins = checkins.value.unreadCount
                return checkins
            },
            empty: { $0.checkins.isEmpty ? EmptyNote(title: "No check-ins", icon: "tray") : nil }
        ) { page in
            CheckinList(library: library, page: page)
        }
        .navigationTitle("Inbox")
    }
}

/// The loaded check-ins. It keeps its own copy of the cached list, which
/// loading more or dismissing one changes without a refresh.
private struct CheckinList: View {
    let library: FitLibrary
    let page: CoachCheckinsResponse
    @Environment(AppModel.self) private var app
    @State private var changed: CoachCheckinsResponse?
    @State private var isLoading = false
    @State private var problem: String?

    private var shown: CoachCheckinsResponse { changed ?? page }

    var body: some View {
        List {
            ForEach(shown.checkins) { checkin in
                NavigationLink(value: Route.checkin(checkin.id)) { CheckinRow(checkin: checkin) }
                    .swipeActions {
                        Button("Dismiss", role: .destructive) {
                            change { try await library.dismissCheckin(checkin.id) }
                        }
                    }
            }
            if shown.nextCursor != nil {
                Button("Load older") { change { try await library.loadOlderCheckins() } }.disabled(isLoading)
            }
        }
        .onChange(of: page) { changed = nil }
        .alert("That did not work", isPresented: .constant(problem != nil)) {
            Button("OK") { problem = nil }
        } message: {
            Text(problem ?? "")
        }
    }

    private func change(_ work: @escaping () async throws -> Void) {
        guard !isLoading else { return }
        isLoading = true
        Task {
            do {
                try await work()
            } catch {
                problem = error.localizedDescription
            }
            changed = await library.cached(.checkins)?.value
            if let changed { app.unreadCheckins = changed.unreadCount }
            isLoading = false
        }
    }
}

private struct CheckinRow: View {
    let checkin: CoachCheckin

    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            VStack(alignment: .leading, spacing: 2) {
                Text(checkin.title).font(checkin.status == .unread ? .headline : .body)
                Text(formatDay(checkin.localDate)).font(.subheadline).foregroundStyle(.secondary)
            }
            Spacer()
            if checkin.status == .unread {
                Circle().fill(.tint).frame(width: 8, height: 8).accessibilityLabel("Unread")
            }
        }
    }
}

struct CheckinScreen: View {
    let library: FitLibrary
    let id: String
    @Environment(AppModel.self) private var app

    var body: some View {
        CachedScreen(
            source: ScreenSource {
                await library.cachedCheckin(id)
            } refresh: {
                let checkin = try await library.openCheckin(id)
                await app.refreshUnreadCheckins()
                return checkin
            }
        ) { checkin in
            List {
                Section {
                    MarkdownText(markdown: checkin.body)
                } header: {
                    Text(formatDay(checkin.localDate))
                }
                if let action = checkin.action, let link = DeepLink(route: action.to) {
                    Button(action.label) { app.router.open(link) }
                }
            }
            .navigationTitle(checkin.title)
        }
        .navigationBarTitleDisplayMode(.inline)
    }
}
