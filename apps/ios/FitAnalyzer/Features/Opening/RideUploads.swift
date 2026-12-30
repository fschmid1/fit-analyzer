import FitCore
import FitStore
import Foundation
import Observation

/// Uploads .fit files, whether another app opened them here or the athlete
/// picked them. One after the other, and it goes on wherever the athlete is.
///
/// Every upload becomes a ride of its own, so none is ever repeated without the
/// athlete asking for it.
@MainActor @Observable
final class RideUploads: AccountFeature {
    /// The files that are not stored yet, oldest first.
    private(set) var rides: [WaitingRide] = []
    /// How much of the current one has been sent, from 0 to 1.
    private(set) var progress = 0.0
    /// The rides stored since the athlete last looked, newest last.
    private(set) var stored: [String] = []
    /// Goes up when a ride was or may have been stored, so that lists load again.
    private(set) var changes = 0
    /// Files that were not taken at all.
    var problem: String?

    @ObservationIgnored private weak var app: AppModel?
    @ObservationIgnored private let files: WaitingRides
    @ObservationIgnored private let lock: AppLock
    /// Files are taken in the order they came.
    @ObservationIgnored private var adding: Task<Void, Never>?
    @ObservationIgnored private var sending: Task<Void, Never>?
    /// What earlier launches left and nobody could read yet, as before the first
    /// unlock. Nil while not even the folder could be read.
    @ObservationIgnored private var unread: Set<UUID>?
    /// The files that came since the launch.
    @ObservationIgnored private var taken: Set<UUID> = []
    /// Where the athlete was when the last file came.
    @ObservationIgnored private var place: Place?

    init(app: AppModel, folder: URL = WaitingRides.defaultFolder, lock: AppLock = .shared) {
        self.app = app
        self.lock = lock
        files = WaitingRides(folder: folder)
        loadLeftOver()
    }

    /// Finds what earlier launches left. Later calls only look at what could not
    /// be read before, so nothing comes twice or back.
    func loadLeftOver() {
        guard let ids = unread ?? (try? files.ids())?.subtracting(taken) else { return }
        let found = files.load(ids)
        unread = found.unreadable
        if !found.rides.isEmpty { rides = found.rides + rides }
    }

    /// The one that is being sent.
    var current: WaitingRide? { rides.first { $0.state == .sending } }
    /// Opened while nobody was signed in.
    var unclaimed: [WaitingRide] { rides.filter { !$0.isClaimed } }
    /// The next one the athlete has to decide about.
    var undecided: WaitingRide? {
        rides.first {
            switch $0.state {
            case .notSent, .unknown: $0.isClaimed
            case .waiting, .sending: false
            }
        }
    }
    /// Claimed files whose turn comes by itself.
    var queued: [WaitingRide] { rides.filter { $0.isClaimed && $0.state == .waiting } }

    // MARK: - Taking files

    /// Takes a file another app opened here. False when `url` is no file.
    func open(_ url: URL) -> Bool {
        guard url.isFileURL else { return false }
        add([url])
        return true
    }

    /// Copies the files at once, because they may be gone or unreadable later.
    /// Behind the app lock, everything else waits: whoever holds the phone may
    /// not add rides to the account.
    func add(_ urls: [URL]) {
        guard let app else { return }
        // Nil until the app has started, before which nobody can sign in.
        let owner = app.state == .starting ? nil : Owner(app)
        let assertion = BackgroundAssertion(name: "Opening files")
        let previous = adding
        adding = Task {
            await previous?.value
            for url in urls { await add(url, owner) }
            assertion.end()
        }
    }

    private struct Owner {
        /// Nil when nobody is signed in.
        let connection: AppModel.Connection?

        @MainActor init(_ app: AppModel) {
            connection = app.state == .signedIn || app.state == .expired ? app.connection : nil
        }
    }

    private func add(_ url: URL, _ known: Owner?) async {
        let id = UUID()
        taken.insert(id)
        do {
            let ride = try await files.add(id, copyOf: url, isClaimed: false)
            guard let app else { return }
            if known == nil { await app.start() }
            let owner = known ?? Owner(app)
            lock.whenUnlocked { [self] in take(ride, for: owner, in: app) }
        } catch {
            let text = "“\(url.lastPathComponent)” was not uploaded. \(error.localizedDescription)"
            problem = [problem, text].compactMap(\.self).joined(separator: "\n\n")
        }
    }

    private func take(_ ride: WaitingRide, for owner: Owner, in app: AppModel) {
        var ride = ride
        if let connection = owner.connection {
            // It came for an account that has signed out since.
            guard app.isCurrent(connection) else { return files.delete(ride.id) }
            ride.isClaimed = true
            // At worst the next launch asks whose it is.
            try? files.save(ride)
        }
        place = Place(app.router)
        rides.append(ride)
        sendNext()
    }

    // MARK: - Decisions of the athlete

    /// Uploads what was opened while nobody was signed in.
    func claim() {
        guard let app, app.state != .signedOut else { return }
        for ride in unclaimed { change(ride.id) { $0.isClaimed = true } }
        place = Place(app.router)
        sendNext()
    }

    /// Sends one again that failed. After an unknown end only the athlete can
    /// tell that the ride is not there.
    func sendAgain(_ id: UUID) {
        guard let app else { return }
        change(id) { $0.state = .waiting }
        place = Place(app.router)
        sendNext()
    }

    func discard(_ ids: [UUID]) {
        for id in ids where current?.id != id { remove(id) }
    }

    func dismissStored() { stored = [] }

    // MARK: - Account

    func update(_ connection: AppModel.Connection, _ moment: UpdateMoment) async {
        // Only while the athlete is there to see how it goes.
        if moment == .active { sendNext() }
    }

    func forgetAccount() async {
        sending?.cancel()
        sending = nil
        loadLeftOver()
        for ride in rides where ride.isClaimed { remove(ride.id) }
        // Nobody can tell whose the others are, so they go as well.
        if let unread {
            for id in unread { files.delete(id) }
        } else {
            files.deleteAll()
            rides = []
        }
        unread = []
        stored = []
        problem = nil
        place = nil
    }

    // MARK: - Sending

    private func sendNext() {
        guard let app, app.state == .signedIn, let connection = app.connection, sending == nil, let next = queued.first
        else { return }
        sending = Task {
            let assertion = BackgroundAssertion(name: "Upload")
            await send(next, connection)
            assertion.end()
            // A sign-out has ended this one, and maybe the next has begun.
            guard !Task.isCancelled else { return }
            sending = nil
            sendNext()
        }
    }

    private func send(_ ride: WaitingRide, _ connection: AppModel.Connection) async {
        progress = 0
        do {
            let data = try await files.data(ride.id)
            guard !Task.isCancelled else { return }
            var started = ride
            started.state = .sending
            // Without this note, a launch after a crash would send it again.
            try files.save(started)
            change(ride.id) { $0.state = .sending }
            let id = try await connection.library.uploadFit(data) { [weak self] progress in
                Task { @MainActor in if self?.current?.id == ride.id { self?.progress = progress } }
            }
            guard !Task.isCancelled else { return }
            remove(ride.id)
            changes += 1
            show(id)
        } catch {
            guard !Task.isCancelled else { return }
            switch error as? SendOnceError {
            case .refused(let reason):
                // It would be refused again, and the athlete has the original.
                remove(ride.id)
                problem = [problem, "“\(ride.name)” was not uploaded. \(reason)"].compactMap(\.self)
                    .joined(separator: "\n\n")
            case .unknown:
                change(ride.id) { $0.state = .unknown }
                changes += 1
            case .notSent, nil:
                change(ride.id) { $0.state = .notSent(error.localizedDescription) }
            }
        }
    }

    /// Opens the ride, unless there are more or the athlete has gone on to
    /// something else.
    private func show(_ id: String) {
        guard let app else { return }
        if stored.isEmpty, rides.isEmpty, place == Place(app.router) {
            app.router.open(.activity(id))
        } else {
            stored.append(id)
        }
    }

    private struct Place: Equatable {
        let tab: AppTab
        let path: [Route]

        @MainActor init(_ router: Router) {
            tab = router.tab
            path = router[path: router.tab]
        }
    }

    private func change(_ id: UUID, _ change: (inout WaitingRide) -> Void) {
        guard let index = rides.firstIndex(where: { $0.id == id }) else { return }
        change(&rides[index])
        // At worst the next launch asks about a file that is dealt with.
        try? files.save(rides[index])
    }

    private func remove(_ id: UUID) {
        files.delete(id)
        rides.removeAll { $0.id == id }
    }
}
