import FitAPI
import Foundation

/// What the screens read: each document comes from the cache at once and from
/// the server when it is refreshed. A failed refresh leaves the cache as it is,
/// so everything seen before stays readable offline.
public struct FitLibrary: Sendable {
    let client: APIClient
    let store: FitStore

    public init(client: APIClient, store: FitStore) {
        self.client = client
        self.store = store
    }

    public func cached<Value>(_ key: CacheKey<Value>) async -> Cached<Value>? {
        await store.value(for: key)
    }

    /// Fetches a document and caches it.
    func refresh<Response, Value>(
        _ key: CacheKey<Value>, _ endpoint: Endpoint<Response>, _ value: (Response) -> Value
    ) async throws -> Cached<Value> {
        let epoch = await store.epoch
        let fresh = value(try await client.send(endpoint))
        await store.save(fresh, for: key, epoch: epoch)
        return Cached(value: fresh, updatedAt: .now)
    }
}
