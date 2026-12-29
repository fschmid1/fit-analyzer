import FitAPI
import FitCore
import FitStore
import SwiftUI

/// Rides and cross-training sessions, newest first.
struct ActivitiesScreen: View {
    let library: FitLibrary
    @State private var upload = RideUpload()

    var body: some View {
        CachedScreen(
            source: ScreenSource {
                await library.cachedLog().map(Self.history)
            } refresh: {
                Self.history(try await library.refreshLog())
            },
            empty: {
                $0.entries.isEmpty
                    ? EmptyNote(
                        title: "No activities yet", icon: "bicycle",
                        detail: "Upload a .fit file or connect intervals.icu to start building your history.")
                    : nil
            }
        ) { history in
            HistoryList(library: library, loaded: history, uploads: upload.finished)
        }
        .navigationTitle("Activities")
        .toolbar { UploadButton(library: library, upload: upload) }
    }

    fileprivate static func history(_ log: Cached<TrainingLog>) -> Cached<RideHistory> {
        Cached(
            value: RideHistory(rides: log.value.activities, sessions: log.value.sessions), updatedAt: log.updatedAt)
    }
}

/// The loaded history. It keeps its own copy, which deleting and uploading
/// change without the screen loading again.
private struct HistoryList: View {
    let library: FitLibrary
    let loaded: RideHistory
    /// Goes up with every ride uploaded from this screen.
    let uploads: Int

    @State private var changed: RideHistory?
    @State private var filter = HistoryFilter.all
    @State private var search = ""
    @State private var toDelete: ActivityListItem?
    @State private var deleting: Set<String> = []
    @State private var session: CrossTrainingSession?
    @State private var problem: String?

    private var history: RideHistory { changed ?? loaded }

    var body: some View {
        let months = history.months(filter, search: search)
        List {
            Section { filterPicker }
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets())
            ForEach(months) { month in
                Section {
                    ForEach(month.entries) { row($0) }
                } header: {
                    MonthHeader(month: month)
                }
            }
        }
        .listSectionSpacing(.compact)
        .overlay { if months.isEmpty { noMatches } }
        .searchable(text: $search, prompt: "Date, sport, place…")
        .autocorrectionDisabled()
        .onChange(of: loaded) { changed = nil }
        .onChange(of: uploads) { Task { await reload { try await library.refreshLog() } } }
        .sheet(item: $session) { SessionSheet(session: $0) }
        .problemAlert($problem)
        .alert(
            "Delete ride?",
            isPresented: Binding { toDelete != nil } set: { if !$0 { toDelete = nil } }, presenting: toDelete
        ) { ride in
            Button("Delete", role: .destructive) { delete(ride) }
            Button("Cancel", role: .cancel) {}
        } message: { ride in
            Text("Delete the ride from \(formatDay(ride.summary.date)) and its analysis? This cannot be undone.")
        }
    }

    private var filterPicker: some View {
        ViewThatFits(in: .horizontal) {
            picker.pickerStyle(.segmented)
            picker.pickerStyle(.menu)
        }
    }

    private var picker: some View {
        Picker("Show", selection: $filter) {
            Text("All \(history.count(.all))").tag(HistoryFilter.all)
            Text("Rides \(history.count(.rides))").tag(HistoryFilter.rides)
            Text("Cross-training \(history.count(.sessions))").tag(HistoryFilter.sessions)
        }
    }

    private var noMatches: some View {
        ContentUnavailableView {
            Label("No entries match your filters", systemImage: "magnifyingglass")
        } description: {
            Text("Try a different search or show all training types.")
        } actions: {
            Button("Clear filters") {
                filter = .all
                search = ""
            }
        }
    }

    @ViewBuilder private func row(_ entry: HistoryEntry) -> some View {
        switch entry.content {
        case .ride(let ride):
            NavigationLink(value: Route.activity(ride.id)) { HistoryRow(entry: entry) }
                .opacity(deleting.contains(ride.id) ? 0.4 : 1)
                .disabled(deleting.contains(ride.id))
                .swipeActions(edge: .trailing) {
                    // No destructive role: the row must stay until the athlete confirmed.
                    Button("Delete", systemImage: "trash") { toDelete = ride }.tint(.red)
                }
                .contextMenu {
                    Button("Delete ride", systemImage: "trash", role: .destructive) { toDelete = ride }
                }
        case .session(let session):
            Button { self.session = session } label: { HistoryRow(entry: entry).contentShape(.rect) }
                .buttonStyle(.plain)
                .accessibilityHint("Shows details")
        }
    }

    private func delete(_ ride: ActivityListItem) {
        deleting.insert(ride.id)
        Task {
            do {
                try await library.deleteActivity(ride.id)
                await reload { await library.cachedLog() }
            } catch {
                problem = error.localizedDescription
            }
            deleting.remove(ride.id)
        }
    }

    private func reload(_ load: () async throws -> Cached<TrainingLog>?) async {
        guard let log = try? await load() else { return }
        changed = ActivitiesScreen.history(log).value
    }
}

private struct MonthHeader: View {
    let month: HistoryMonth

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(alignment: .firstTextBaseline) {
                title
                Spacer(minLength: 12)
                totals
            }
            VStack(alignment: .leading, spacing: 2) {
                title
                totals
            }
        }
        .textCase(nil)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }

    private var title: some View {
        Text(month.title()).font(.headline).foregroundStyle(Color.primary)
    }

    private var totals: some View {
        Text(
            [
                month.countLabel, formatDuration(seconds: month.durationSeconds),
                month.distanceKm > 0 ? formatDistance(month.distanceKm) : nil,
            ].compactMap { $0 }.joined(separator: " · ")
        )
        .font(.footnote)
        .foregroundStyle(Color.secondary)
    }
}

private struct HistoryRow: View {
    let entry: HistoryEntry
    @ScaledMetric(relativeTo: .headline) private var iconSize = 36.0

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: entry.icon)
                .font(.body)
                .foregroundStyle(entry.color)
                .frame(width: iconSize, height: iconSize)
                .background(entry.color.opacity(0.14), in: .rect(cornerRadius: 9))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                ViewThatFits(in: .horizontal) {
                    HStack(alignment: .firstTextBaseline) {
                        title
                        Spacer(minLength: 8)
                        day
                    }
                    VStack(alignment: .leading) {
                        title.lineLimit(2)
                        day
                    }
                }
                Text(entry.origin).font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
                Text(entry.figures).font(.subheadline).monospacedDigit()
            }
        }
        .accessibilityElement(children: .combine)
    }

    private var title: some View { Text(entry.title).font(.headline) }

    private var day: some View {
        Text(formatDay(entry.date)).font(.footnote).foregroundStyle(.secondary)
    }
}

extension HistoryEntry {
    fileprivate var icon: String {
        switch content {
        case .ride: "bicycle"
        case .session(let session): session.icon
        }
    }

    fileprivate var color: Color {
        switch content {
        case .ride: Color(uiColor: ChartColor.blue)
        case .session(let session): session.color
        }
    }

    /// The subtitle and which service a ride came from.
    fileprivate var origin: String {
        guard case .ride(let ride) = content else { return subtitle }
        let sources = [
            ride.stravaActivityId == nil ? nil : "Strava", ride.wahooActivityId == nil ? nil : "Wahoo",
        ].compactMap { $0 }
        return ([subtitle] + sources).joined(separator: " · ")
    }

    fileprivate var figures: String {
        let effort: [String?] =
            switch content {
            case .ride(let ride):
                [
                    ride.summary.avgPower.map { "\(formatNumber($0)) W" },
                    ride.summary.avgHeartRate.map { "\(formatNumber($0)) bpm" },
                ]
            case .session(let session):
                [
                    session.avgHeartRate.map { "\(formatNumber($0)) bpm" },
                    session.trainingLoad.map { "\(formatNumber($0)) load" }
                        ?? session.kgLifted.map { "\(formatNumber($0)) kg" },
                ]
            }
        return ([formatDuration(seconds: durationSeconds), distanceKm.map(formatDistance)] + effort)
            .compactMap { $0 }.joined(separator: " · ")
    }
}
