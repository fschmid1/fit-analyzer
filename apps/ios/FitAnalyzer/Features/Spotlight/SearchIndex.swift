import CoreSpotlight
import FitCore
import FitStore
import UniformTypeIdentifiers

/// A ride as the search of iOS shows it. Nothing about where it was.
struct SearchEntry: Sendable {
    let id: String
    let title: String
    let detail: String
    let day: String

    /// Changes with whatever is shown.
    var fingerprint: String { "\(title)\n\(detail)" }
}

extension [SearchEntry] {
    /// Only rides: a cross-training session has no screen of its own to open.
    init(_ log: TrainingLog) {
        self = log.activities.map { ride in
            let day = ride.summary.date.isEmpty ? ride.date : ride.summary.date
            let figures = [
                ride.summary.totalDistanceKm.map(formatDistance), formatDuration(seconds: ride.summary.totalTimerTime),
            ]
            return SearchEntry(
                id: ride.id, title: "Ride on \(formatDay(day))",
                detail: figures.compactMap(\.self).joined(separator: " · "), day: day)
        }
    }
}

/// Where the entries go. A test has one of its own.
protocol SearchIndex: Sendable {
    func add(_ entries: [SearchEntry]) async throws
    /// The only way to delete: the calls for a whole domain or index were seen
    /// to never answer, as was the one for the state of an index.
    func delete(_ ids: [String]) async throws
}

struct SystemSearchIndex: SearchIndex {
    /// Documented as safe to use from any thread, but not marked as such.
    private nonisolated(unsafe) let index = CSSearchableIndex(
        name: "rides", protectionClass: .completeUntilFirstUserAuthentication)

    func add(_ entries: [SearchEntry]) async throws {
        try await index.indexSearchableItems(
            entries.map { entry in
                let attributes = CSSearchableItemAttributeSet(contentType: .content)
                attributes.title = entry.title
                attributes.contentDescription = entry.detail
                attributes.keywords = ["ride", "cycling", "bike", entry.day]
                attributes.contentCreationDate = PlanDay.date(entry.day)
                let item = CSSearchableItem(
                    uniqueIdentifier: entry.id, domainIdentifier: "rides", attributeSet: attributes)
                // The log keeps rides for good, and so does the index.
                item.expirationDate = .distantFuture
                return item
            })
    }

    func delete(_ ids: [String]) async throws { try await index.deleteSearchableItems(withIdentifiers: ids) }
}

/// An index that did not answer in time.
struct SearchIndexIsSilent: Error {}

/// Gives up waiting for `work`, which itself goes on: iOS now and then never
/// answers a call to its index, and a sign-out must not wait for that.
func answering<Value: Sendable>(
    within limit: Duration, _ work: @escaping @Sendable () async throws -> Value
) async throws -> Value {
    let (answers, answer) = AsyncThrowingStream<Value, any Error>.makeStream()
    let job = Task {
        do {
            answer.yield(try await work())
        } catch {
            answer.finish(throwing: error)
        }
    }
    let timer = Task {
        try await Task.sleep(for: limit)
        answer.finish(throwing: SearchIndexIsSilent())
    }
    defer {
        job.cancel()
        timer.cancel()
    }
    // A cancelled caller goes on at once, too.
    for try await value in answers { return value }
    throw CancellationError()
}
