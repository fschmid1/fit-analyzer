/// Saves edits in order, one request at a time. Edits made while a request is
/// on its way collapse into the newest one, so that a slow early save can
/// never overwrite a later edit.
@MainActor
public final class LatestSaver<Value: Sendable> {
    private let save: (Value) async throws -> Void
    private let onResult: ((any Error)?) -> Void
    private var pending: Value?
    private var isRunning = false

    /// `onResult` gets nil after each save that worked.
    public init(save: @escaping (Value) async throws -> Void, onResult: @escaping ((any Error)?) -> Void) {
        self.save = save
        self.onResult = onResult
    }

    public func callAsFunction(_ value: Value) {
        pending = value
        guard !isRunning else { return }
        isRunning = true
        // Holds on to this object, so that leaving the screen loses no edit.
        Task {
            while let value = pending {
                pending = nil
                do {
                    try await save(value)
                    onResult(nil)
                } catch {
                    onResult(error)
                }
            }
            isRunning = false
        }
    }
}
