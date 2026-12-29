import FitAPI
import FitCore
import FitStore
import SwiftUI

struct InboxScreen: View {
    let library: FitLibrary
    @Environment(AppModel.self) private var app
    @State private var kind: CheckinKind?

    var body: some View {
        CachedScreen(
            source: ScreenSource {
                await library.cachedCheckins(of: kind)
            } refresh: {
                let connection = app.connection?.id
                let checkins = try await library.refreshCheckins(of: kind)
                app.showUnreadCheckins(checkins.value.unreadCount, from: connection)
                return checkins
            }
        ) { page in
            CheckinList(library: library, kind: kind, page: page)
        }
        // Each kind is its own list with its own pages.
        .id(kind)
        .safeAreaInset(edge: .top, spacing: 0) { KindFilter(kind: $kind) }
        .navigationTitle("Inbox")
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct KindFilter: View {
    @Binding var kind: CheckinKind?

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach([nil] + CheckinKind.known.map(Optional.some), id: \.self) { option in
                    let isSelected = option == kind
                    Button {
                        kind = option
                    } label: {
                        Text(option?.pluralLabel ?? "All")
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(isSelected ? AnyShapeStyle(.white) : AnyShapeStyle(.primary))
                            .padding(.horizontal, 14)
                            .padding(.vertical, 7)
                            .background(isSelected ? AnyShapeStyle(.tint) : AnyShapeStyle(.fill.tertiary), in: .capsule)
                            .frame(minHeight: 44)
                            .contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(isSelected ? .isSelected : [])
                }
            }
            .padding(.horizontal)
        }
        .background(.bar)
    }
}

extension CheckinKind {
    fileprivate var pluralLabel: String {
        switch self {
        case .rideDebrief: "Ride debriefs"
        case .missedWorkout: "Missed workouts"
        default: label
        }
    }

    /// When the coach writes this kind, for a list that has none.
    fileprivate var explanation: String {
        switch self {
        case .rideDebrief: "After a planned ride is analysed, the coach compares it with the plan and suggests one next step."
        case .readiness:
            "When fresh sleep or recovery data lands on a training day, the coach suggests to go, adjust or take it easy."
        case .missedWorkout:
            "The day after a planned workout with no matching training, the coach offers a way forward."
        default: ""
        }
    }
}

/// The loaded check-ins. It keeps its own copy of the cached list, which
/// loading more or dismissing one changes without a refresh.
private struct CheckinList: View {
    let library: FitLibrary
    let kind: CheckinKind?
    let page: CoachCheckinsResponse
    @Environment(AppModel.self) private var app
    @State private var changed: CoachCheckinsResponse?
    /// Being dismissed: gone from the list already, back if that fails.
    @State private var leaving: Set<String> = []
    @State private var isLoadingOlder = false
    @State private var problem: String?

    var body: some View {
        let shown = changed ?? page
        let days = CheckinDay.group(shown.checkins.filter { !leaving.contains($0.id) })
        List {
            if days.isEmpty, shown.nextCursor == nil {
                // A row, because a button in an overlay of the list gets no taps.
                empty.listRowBackground(Color.clear).padding(.top, 60)
            }
            ForEach(days) { day in
                Section(formatDay(day.date)) {
                    ForEach(day.checkins) { row($0) }
                }
            }
            if shown.nextCursor != nil {
                Button {
                    loadOlder()
                } label: {
                    HStack {
                        Text("Load older check-ins")
                        Spacer()
                        if isLoadingOlder { ProgressView() }
                    }
                }
                .disabled(isLoadingOlder)
            }
        }
        .toolbar {
            if app.unreadCheckins > 0 {
                Button("Mark all read") { change { try await library.markAllCheckinsRead() } }
            }
        }
        .onChange(of: page) { changed = nil }
        .problemAlert($problem)
    }

    private func row(_ checkin: CoachCheckin) -> some View {
        NavigationLink(value: Route.checkin(checkin.id)) { CheckinRow(checkin: checkin) }
            // No full swipe: a dismissed check-in cannot be brought back.
            .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                Button("Dismiss", systemImage: "xmark", role: .destructive) { dismiss(checkin.id) }
            }
            .swipeActions(edge: .leading) {
                if checkin.status == .unread {
                    Button("Mark read", systemImage: "envelope.open") { markRead(checkin) }.tint(.blue)
                }
            }
            .contextMenu {
                if let action = checkin.action, let link = DeepLink(route: action.to) {
                    Button(action.label, systemImage: "arrow.up.forward") {
                        markRead(checkin)
                        app.router.open(link)
                    }
                }
                Button("Discuss with coach", systemImage: "bubble.left.and.text.bubble.right") {
                    markRead(checkin)
                    app.router.discuss(checkin.discussionDraft)
                }
                if checkin.status == .unread {
                    Button("Mark read", systemImage: "envelope.open") { markRead(checkin) }
                }
                Button("Dismiss", systemImage: "xmark", role: .destructive) { dismiss(checkin.id) }
            }
    }

    @ViewBuilder private var empty: some View {
        if let kind {
            ContentUnavailableView(
                "No \(kind == .readiness ? "readiness check-ins" : kind.pluralLabel.lowercased())",
                systemImage: kind.icon, description: Text(kind.explanation))
        } else {
            ContentUnavailableView {
                Label("No check-ins yet", systemImage: "tray")
            } description: {
                Text(
                    "Turn on the proactive coach in the settings to get short debriefs after planned rides, readiness guidance on training days and a nudge after a missed workout."
                )
            } actions: {
                Button("Open settings") { app.router.openMore(.settings) }
            }
        }
    }

    private func markRead(_ checkin: CoachCheckin) {
        guard checkin.status == .unread else { return }
        change { try await library.markCheckinRead(checkin.id) }
    }

    private func dismiss(_ id: String) {
        withAnimation { _ = leaving.insert(id) }
        Task {
            do {
                try await library.dismissCheckin(id)
                await app.refreshUnreadCheckins()
            } catch let error as APIError where error.status == 404 {
                // Gone already, which is what was asked for.
            } catch {
                problem = "The check-in was not dismissed. \(error.localizedDescription)"
            }
            await reload()
            withAnimation { _ = leaving.remove(id) }
        }
    }

    private func loadOlder() {
        isLoadingOlder = true
        change { try await library.loadOlderCheckins(of: kind) } finally: { isLoadingOlder = false }
    }

    private func change(_ work: @escaping () async throws -> Void, finally: @escaping () -> Void = {}) {
        Task {
            do {
                try await work()
                await app.refreshUnreadCheckins()
            } catch {
                problem = error.localizedDescription
            }
            await reload()
            finally()
        }
    }

    private func reload() async {
        if let cached = await library.cachedCheckins(of: kind) { changed = cached.value }
    }
}

private struct CheckinRow: View {
    let checkin: CoachCheckin

    var body: some View {
        let isUnread = checkin.status == .unread
        HStack(alignment: .top, spacing: 12) {
            CheckinIcon(kind: checkin.kind)
            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .firstTextBaseline) {
                    Text(checkin.title).font(.body.weight(isUnread ? .semibold : .regular))
                    Spacer(minLength: 0)
                    if isUnread {
                        Circle().fill(.tint).frame(width: 9, height: 9).accessibilityLabel("Unread")
                    }
                }
                Text(detail).font(.caption).foregroundStyle(.secondary)
                Text(checkin.preview).font(.subheadline).foregroundStyle(.secondary).lineLimit(2)
            }
        }
        .accessibilityElement(children: .combine)
    }

    private var detail: String {
        let time = checkin.createdAt.date?.formatted(date: .omitted, time: .shortened)
        return [checkin.kind.label, time].compactMap(\.self).joined(separator: " · ")
    }
}

struct CheckinScreen: View {
    let library: FitLibrary
    let id: String
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var isDismissing = false
    @State private var problem: String?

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
                    HStack(alignment: .top, spacing: 12) {
                        CheckinIcon(kind: checkin.kind)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(checkin.title).font(.headline)
                            Text("\(checkin.kind.label) · \(formatDay(checkin.localDate))")
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                        }
                    }
                    .accessibilityElement(children: .combine)
                    .accessibilityAddTraits(.isHeader)
                    CheckinBody(checkin: checkin)
                }
                Section {
                    if let action = checkin.action, let link = DeepLink(route: action.to) {
                        Button(action.label, systemImage: "arrow.up.forward") { app.router.open(link) }
                    }
                    Button("Discuss with coach", systemImage: "bubble.left.and.text.bubble.right") {
                        app.router.discuss(checkin.discussionDraft)
                    }
                }
            }
            .toolbar {
                Button("Dismiss", role: .destructive) { dismissCheckin() }.disabled(isDismissing)
            }
        }
        .navigationTitle("Check-in")
        .navigationBarTitleDisplayMode(.inline)
        .problemAlert($problem)
    }

    private func dismissCheckin() {
        isDismissing = true
        Task {
            do {
                try await library.dismissCheckin(id)
                await app.refreshUnreadCheckins()
                dismiss()
            } catch {
                problem = "The check-in was not dismissed. \(error.localizedDescription)"
            }
            isDismissing = false
        }
    }
}
