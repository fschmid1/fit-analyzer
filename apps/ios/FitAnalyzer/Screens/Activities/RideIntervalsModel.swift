import FitAPI
import FitCore
import FitStore
import Observation

/// The intervals of a ride while they are edited. Every edit is saved at once.
@MainActor @Observable
final class RideIntervalsModel {
    let lapCount: Int
    let hasPower: Bool
    private(set) var intervals: RideIntervals
    /// Why the last edit is not on the server.
    private(set) var problem: String?
    /// Edits replace what is stored, so they wait until that is known.
    private(set) var canEdit = false

    @ObservationIgnored let records: [StoredRecord]
    @ObservationIgnored private let laps: [LapMarker]
    /// From the first edit on, this screen knows better than a refresh, which
    /// may have been answered before the edit was stored.
    @ObservationIgnored private var hasEdits = false
    @ObservationIgnored private var save: LatestSaver<UpdateIntervalsBody>!

    init(_ activity: StoredActivity, library: FitLibrary) {
        records = activity.records
        laps = activity.laps
        lapCount = activity.laps.count
        hasPower = activity.records.contains { ($0.power ?? 0) > 0 }
        intervals = RideIntervals(activity)
        let id = activity.id
        save = LatestSaver { try await library.saveIntervals(id, $0) } onResult: { [weak self] error in
            self?.problem = error?.localizedDescription
        }
    }

    /// Takes over what the server has.
    func load(_ activity: StoredActivity) {
        canEdit = true
        if !hasEdits { intervals = RideIntervals(activity) }
    }

    func setMinutes(_ minutes: String) {
        // The decimal key of the keyboard follows the region of the phone.
        let minutes = minutes.replacingOccurrences(of: ",", with: ".")
        if minutes != intervals.minutes { edit(minutes: minutes) }
    }

    func add(_ ranges: [[Double]]) { edit(customRanges: intervals.customRanges + ranges) }

    func removeCustom(_ interval: Interval) {
        var ranges = intervals.customRanges
        guard ranges.indices.contains(interval.index),
            ranges[interval.index] == [interval.startSeconds, interval.endSeconds]
        else { return }
        ranges.remove(at: interval.index)
        edit(customRanges: ranges)
    }

    func isAdded(_ interval: Interval) -> Bool {
        intervals.customRanges.contains([interval.startSeconds, interval.endSeconds])
    }

    func retry() { store() }

    private func edit(minutes: String? = nil, customRanges: [[Double]]? = nil) {
        guard canEdit else { return }
        hasEdits = true
        intervals = RideIntervals(
            records: records, laps: laps, minutes: minutes ?? intervals.minutes,
            customRanges: customRanges ?? intervals.customRanges)
        store()
    }

    private func store() {
        save(
            UpdateIntervalsBody(
                intervals: intervals.all, intervalMinutes: intervals.minutes, customRanges: intervals.customRanges))
    }
}

extension RideIntervals {
    fileprivate init(_ activity: StoredActivity) {
        self.init(
            records: activity.records, laps: activity.laps, minutes: activity.intervalMinutes,
            customRanges: activity.customRanges)
    }
}
