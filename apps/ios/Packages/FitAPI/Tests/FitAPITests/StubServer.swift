import Foundation
import Network

@testable import FitAPI

/// A real HTTP server on localhost, for what URLProtocol stubs cannot do:
/// connections that drop in the middle of a body.
final class StubServer: Sendable {
    struct Request: Sendable {
        var method: String
        /// As sent, still percent-encoded, with the query.
        var target: String
        var headers: [String: String]
        var body: Data

        var token: String? { headers["authorization"].map { String($0.dropFirst("Bearer ".count)) } }
    }

    struct Response: Sendable {
        enum End: Sendable {
            case clean
            /// The connection breaks before the body is complete.
            case dropped
            /// The connection stays open without sending more.
            case open
        }

        var status = 200
        var headers: [String: String] = [:]
        var chunks: [Data] = []
        var end = End.clean

        static func json(_ text: String, status: Int = 200, headers: [String: String] = [:]) -> Self {
            Self(
                status: status, headers: headers.merging(["Content-Type": "application/json"]) { a, _ in a },
                chunks: [Data(text.utf8)])
        }

        static func events(_ data: Data, end: End = .clean) -> Self {
            Self(headers: ["Content-Type": "text/event-stream"], chunks: data.isEmpty ? [] : [data], end: end)
        }

        /// The connection breaks before any answer.
        static let noAnswer = Self(status: 0)
    }

    typealias Handler = @Sendable (Request) async -> Response

    let baseURL: URL
    private let listener: NWListener
    private let log: Log

    private actor Log {
        var requests: [Request] = []
        func add(_ request: Request) { requests.append(request) }
    }

    var requests: [Request] { get async { await log.requests } }

    init(_ handler: @escaping Handler) async throws {
        let parameters = NWParameters.tcp
        parameters.requiredInterfaceType = .loopback
        let listener = try NWListener(using: parameters)
        let log = Log()
        listener.newConnectionHandler = { connection in
            connection.start(queue: .global())
            Task { await Self.serve(connection, log: log, handler) }
        }
        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
            listener.stateUpdateHandler = { state in
                if case .ready = state {
                    listener.stateUpdateHandler = nil
                    continuation.resume()
                }
            }
            listener.start(queue: .global())
        }
        self.listener = listener
        self.log = log
        baseURL = URL(string: "http://127.0.0.1:\(listener.port!.rawValue)")!
    }

    deinit { listener.cancel() }

    /// A client whose tokens this server accepts.
    func client(token: String = "token") -> APIClient {
        let tokens = TokenSet(accessToken: token, refreshToken: "refresh", expiresAt: .now + 3600)
        return client(session: Session(issuer: StubIssuer(), storage: InMemoryTokenStorage(tokens)))
    }

    func client(session: Session) -> APIClient { APIClient(baseURL: baseURL, session: session) }

    private static func serve(_ connection: NWConnection, log: Log, _ handler: Handler) async {
        guard let request = await read(connection) else { return connection.cancel() }
        await log.add(request)
        let response = await handler(request)
        guard response.status != 0 else { return connection.forceCancel() }

        var head = "HTTP/1.1 \(response.status) Status\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n"
        for (name, value) in response.headers { head += "\(name): \(value)\r\n" }
        await send(connection, Data((head + "\r\n").utf8))
        for chunk in response.chunks {
            await send(connection, Data("\(String(chunk.count, radix: 16))\r\n".utf8) + chunk + Data("\r\n".utf8))
        }
        switch response.end {
        case .clean:
            await send(connection, Data("0\r\n\r\n".utf8))
            connection.cancel()
        case .dropped: connection.cancel()
        case .open: _ = await receive(connection)
        }
    }

    private static func read(_ connection: NWConnection) async -> Request? {
        var buffer = Data()
        while true {
            if let end = buffer.range(of: Data("\r\n\r\n".utf8)) {
                let lines = String(decoding: buffer[..<end.lowerBound], as: UTF8.self).components(separatedBy: "\r\n")
                let start = lines[0].split(separator: " ").map(String.init)
                var headers: [String: String] = [:]
                for line in lines.dropFirst() {
                    let parts = line.split(separator: ":", maxSplits: 1)
                    headers[parts[0].lowercased()] = parts[1].trimmingCharacters(in: .whitespaces)
                }
                let length = Int(headers["content-length"] ?? "") ?? 0
                if buffer.count - end.upperBound >= length {
                    return Request(
                        method: start[0], target: start[1], headers: headers,
                        body: Data(buffer[end.upperBound...]))
                }
            }
            guard let more = await receive(connection) else { return nil }
            buffer += more
        }
    }

    private static func receive(_ connection: NWConnection) async -> Data? {
        await withCheckedContinuation { continuation in
            connection.receive(minimumIncompleteLength: 1, maximumLength: 1 << 20) { data, _, _, _ in
                continuation.resume(returning: data)
            }
        }
    }

    private static func send(_ connection: NWConnection, _ data: Data) async {
        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
            connection.send(content: data, completion: .contentProcessed { _ in continuation.resume() })
        }
    }
}

/// Counts refreshes and answers them with `result`.
actor StubIssuer: TokenIssuer {
    private(set) var refreshed: [String?] = []
    private let delay: Duration
    private let result: @Sendable (_ count: Int) throws -> TokenSet

    init(
        delay: Duration = .zero,
        _ result: @escaping @Sendable (_ count: Int) throws -> TokenSet = { count in
            TokenSet(accessToken: "fresh-\(count)", refreshToken: "refresh-\(count)", expiresAt: .now + 3600)
        }
    ) {
        self.delay = delay
        self.result = result
    }

    func refresh(_ tokens: TokenSet) async throws -> TokenSet {
        refreshed.append(tokens.refreshToken)
        let count = refreshed.count
        // Like URLSession, this fails when its task is cancelled.
        if delay > .zero { try await Task.sleep(for: delay) }
        return try result(count)
    }
}
