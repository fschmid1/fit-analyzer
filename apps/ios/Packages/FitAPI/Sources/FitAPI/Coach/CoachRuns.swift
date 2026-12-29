import Foundation

/// Why the app lost a coach run. The run itself belongs to the server.
public enum CoachRunError: LocalizedError, Equatable, Sendable {
    /// The run no longer exists on the server.
    case interrupted
    /// The message was never received.
    case notReceived
    /// The first request got no answer, and neither did asking again.
    case unreachable
    /// The connection dropped and could not be restored.
    case connectionLost

    public var errorDescription: String? {
        switch self {
        case .interrupted:
            "The coach's reply was interrupted. Retry the message to get a new one."
        case .notReceived:
            "The message did not reach the coach. Retry it to send it again."
        case .unreachable:
            "Could not reach the coach. Check your connection and retry the message."
        case .connectionLost:
            "Lost the connection to the coach. The reply continues on the server; reopen the thread to see it."
        }
    }
}

/// Starts and watches coach runs. A run lives on the server and replays all its
/// events to whoever attaches, so a dropped connection is restored and every
/// event is still delivered exactly once. Ending the iteration only detaches;
/// `stop` ends the run.
public struct CoachRuns: Sendable {
    public static let defaultDelays: [Duration] = [
        .milliseconds(500), .seconds(1), .seconds(2), .seconds(4), .seconds(8),
    ]
    /// The model can think for a while without sending anything.
    private static let idleTimeout: TimeInterval = 120

    private let client: APIClient
    private let delays: [Duration]

    public init(client: APIClient, delays: [Duration] = CoachRuns.defaultDelays) {
        self.client = client
        self.delays = delays
    }

    public typealias Events = AsyncThrowingStream<CoachEvent, any Error>

    /// Sends a message and watches the reply.
    public func send(_ request: ChatRequest) -> Events {
        follow(attach: false) { attach in
            attach
                ? try await openChat(request.streamId)
                : try await client.bytes(
                    Endpoint<NoContent>(
                        .post, "trainer", "chat", body: .json(request), timeout: Self.idleTimeout))
        }
    }

    /// Watches a run that is already going, such as a thread's `activeStreamId`.
    public func attach(streamId: String) -> Events {
        follow(attach: true) { _ in try await openChat(streamId) }
    }

    /// Watches the analysis of a ride and starts it if none is running. After
    /// `.stopped`, the stored report has to be read again.
    public func analyze(activityId: String, regenerate: Bool = false) -> Events {
        follow(attach: false) { attach in
            guard attach else {
                return try await client.bytes(API.Trainer.analyze(activityId, regenerate: regenerate))
            }
            do {
                return try await client.bytes(API.Trainer.attachAnalysis(activityId))
            } catch let error as APIError where error.status == 404 {
                // Not running: it ended meanwhile, or the server never started
                // it or restarted since.
                switch try await analysisStatus(activityId) {
                case "done", "error": throw RunSettled()
                default: throw RunGone()
                }
            }
        }
    }

    /// Ends the analysis of a ride. One that is already over is fine.
    public func stopAnalysis(activityId: String) async throws {
        do {
            _ = try await client.send(API.Trainer.stopAnalysis(activityId))
        } catch let error as APIError where error.status == 404 {}
    }

    /// Ends a run on the server. One that is already over is fine.
    public func stop(streamId: String) async throws {
        do {
            _ = try await client.send(Endpoint<NoContent>(.delete, "trainer", "chat", streamId))
        } catch let error as APIError where error.status == 404 {}
    }

    private func openChat(_ streamId: String) async throws -> URLSession.AsyncBytes {
        try await client.bytes(Endpoint<NoContent>(.get, "trainer", "chat", streamId, timeout: Self.idleTimeout))
    }

    private func analysisStatus(_ activityId: String) async throws -> String? {
        struct Status: Decodable, Sendable { let analysisStatus: String? }
        return try await client.send(Endpoint<Status>(.get, "activities", activityId)).analysisStatus
    }

    // MARK: - Following a run

    private struct RunGone: Error {}
    /// The run ended while nobody was attached.
    private struct RunSettled: Error {}

    private typealias Open = @Sendable (_ attach: Bool) async throws -> URLSession.AsyncBytes

    private func follow(attach: Bool, open: @escaping Open) -> Events {
        Events { continuation in
            let task = Task {
                do {
                    try await follow(attach: attach, open: open) { continuation.yield($0) }
                    continuation.finish()
                } catch is RunSettled {
                    continuation.yield(.stopped)
                    continuation.finish()
                } catch {
                    continuation.finish(throwing: error)
                }
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }

    private func follow(attach: Bool, open: Open, onEvent: (CoachEvent) -> Void) async throws {
        var delivered = 0
        var terminal = false
        var failures = 0
        /// How far the previous connection got, if it ended cleanly.
        var lastCleanEnd: Int?

        /// Attaches with growing delays.
        func reattach(gone: CoachRunError, unreachable: CoachRunError) async throws -> URLSession.AsyncBytes {
            while failures < delays.count {
                try await Task.sleep(for: delays[failures])
                failures += 1
                do {
                    return try await open(true)
                } catch let error as APIError {
                    if error.status == 404 { throw gone }
                    if error == .signedOut { throw error }
                } catch is RunGone {
                    throw gone
                } catch let error as RunSettled {
                    throw error
                } catch {
                    try Task.checkCancellation()
                }
            }
            throw unreachable
        }

        var bytes: URLSession.AsyncBytes
        do {
            bytes = try await open(attach)
        } catch let error as APIError {
            // The server answered, so there is nothing to find out.
            throw attach && error.status == 404 ? CoachRunError.interrupted : error
        } catch let error as AuthError {
            throw error
        } catch {
            try Task.checkCancellation()
            // The server may have received the request all the same.
            bytes = try await reattach(gone: attach ? .interrupted : .notReceived, unreachable: .unreachable)
            failures = 0
        }

        while true {
            let deliveredBefore = delivered
            var position = 0
            var endedCleanly = false
            do {
                defer { bytes.task.cancel() }
                var parser = SSEParser()
                for try await byte in bytes {
                    guard let data = parser.feed(byte) else { continue }
                    if data == "[DONE]" {
                        if !terminal { onEvent(.stopped) }
                        return
                    }
                    position += 1
                    if position <= delivered { continue }
                    delivered = position
                    let event = CoachEvent(data: data)
                    if event.isTerminal { terminal = true }
                    onEvent(event)
                }
                // URLSession also reports a cut chunked body as a normal end.
                endedCleanly = !parser.isMidEvent
            } catch {
                // Attaching again finds out whether the run is still there.
            }
            try Task.checkCancellation()
            if terminal { return }

            if delivered > deliveredBefore { failures = 0 }
            if endedCleanly, lastCleanEnd == delivered {
                // Ending cleanly twice at the same event: the run was stopped,
                // from another device or by its deadline.
                onEvent(.stopped)
                return
            }
            lastCleanEnd = endedCleanly ? delivered : nil
            bytes = try await reattach(gone: .interrupted, unreachable: .connectionLost)
        }
    }
}
