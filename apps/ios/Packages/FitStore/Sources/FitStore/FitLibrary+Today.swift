import FitAPI
import Foundation

extension CacheKey where Value == TodayResponse {
    public static var today: Self { Self(name: "today", isDetail: false) }
}

extension FitLibrary {
    public func refreshToday() async throws -> Cached<TodayResponse> {
        try await refresh(.today, API.Today.get()) { $0 }
    }

    /// Keeps the day's summary in step with a count the server gave elsewhere.
    func keepUnreadCount(_ count: Int, epoch: Int) async {
        await store.update(.today, epoch: epoch) { $0.unreadCheckins = count }
    }
}
