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
                ? try await client.bytes(API.Trainer.attach(request.streamId))
                : try await client.bytes(API.Trainer.chat(request))
        }
    }

    /// Watches a run that is already going, such as a thread's `activeStreamId`.
    public func attach(streamId: String) -> Events {
        follow(attach: true) { _ in try await client.bytes(API.Trainer.attach(streamId)) }
    }

    /// Watches the analysis of a ride and starts it if none is running. After
    /// `.stopped`, the stored report has to be read again.
    public func analyze(activityId: String, regenerate: Bool = false) -> Events {
        analysis(activityId: activityId, regenerate: regenerate, join: false)
    }

    /// Watches the analysis the server last said was running, without ever
    /// starting one: it may have ended since, and posting would begin a new
    /// run. One that is over ends with `.stopped`, like after a stop.
    public func joinAnalysis(activityId: String) -> Events {
        analysis(activityId: activityId, regenerate: false, join: true)
    }

    private func analysis(activityId: String, regenerate: Bool, join: Bool) -> Events {
        follow(attach: join) { attach in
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
                case "idle": throw RunGone(isIdle: true)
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
            _ = try await client.send(API.Trainer.cancelRun(streamId))
        } catch let error as APIError where error.status == 404 {}
    }

    private func analysisStatus(_ activityId: String) async throws -> String? {
        struct Status: Decodable, Sendable { let analysisStatus: String? }
        return try await client.send(Endpoint<Status>(.get, "activities", activityId)).analysisStatus
    }

    // MARK: - Following a run

    private struct RunGone: Error {
        /// Nothing is left of the run, like after a stop.
        var isIdle = false
    }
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
                } catch let error as RunGone {
                    // Idle is also a ride whose analysis never started.
                    throw error.isIdle && gone == .interrupted ? RunSettled() : gone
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
        } catch let error as RunSettled {
            throw error
        } catch let error as RunGone {
            // Joining a run that is over: idle is a stopped one.
            throw error.isIdle ? RunSettled() : CoachRunError.interrupted
        } catch {
            try Task.checkCancellation()
            // The server may have received the request all the same.
            bytes = try await reattach(gone: attach ? .interrupted : .notReceived, unreachable: .unreachable)
            failures = 0
        }

        while true {
            let deliveredBefore = delivered
            var position = 0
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
            } catch {}
            // The server marks every run that is over. An end without that,
            // however clean, is a lost connection: a proxy closes quiet ones,
            // and URLSession reports a cut body as a normal end. Attaching
            // again finds out whether the run is still there.
            try Task.checkCancellation()
            if terminal { return }

            if delivered > deliveredBefore { failures = 0 }
            bytes = try await reattach(gone: .interrupted, unreachable: .connectionLost)
        }
    }
}
