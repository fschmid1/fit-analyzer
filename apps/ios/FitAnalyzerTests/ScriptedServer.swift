import FitAPI
import Foundation
import Testing

@testable import FitAnalyzer

/// A server whose answers a test can change. A key is the method and the path
/// without `/api/` or `/api/trainer/`, such as "GET me". With the access token
/// in front, "alex GET me", the answer is only for whoever has that token.
final class ScriptedServer: URLProtocol, @unchecked Sendable {
    enum Answer {
        case json(Int, String)
        /// Events of a run; an unfinished one stays connected.
        case run([String], finished: Bool = true)
        /// A run whose connection ends without the server's end marker.
        case cut([String])
        case offline
        /// Waits until the test sets another one.
        case held
    }

    final class Script: @unchecked Sendable {
        private let lock = NSLock()
        private var answers: [String: Answer] = [:]
        private var waiting: [String: [(Answer) -> Void]] = [:]
        private var log: [(token: String, key: String, body: String)] = []

        subscript(key: String) -> Answer? {
            get { lock.withLock { answers[key] } }
            set {
                let released = lock.withLock {
                    answers[key] = newValue
                    if case .held = newValue { return [(Answer) -> Void]() }
                    return waiting.removeValue(forKey: key) ?? []
                }
                released.forEach { $0(newValue ?? .offline) }
            }
        }
        fileprivate func answer(_ token: String, _ key: String, _ body: String, _ respond: @escaping (Answer) -> Void) {
            let answer: Answer? = lock.withLock {
                log.append((token, key, body))
                let own = "\(token) \(key)"
                let name = answers[own] == nil ? key : own
                let answer = answers[name] ?? .offline
                guard case .held = answer else { return answer }
                waiting[name, default: []].append(respond)
                return nil
            }
            if let answer { respond(answer) }
        }
        func bodies(_ key: String) -> [String] { lock.withLock { log.filter { $0.key == key }.map(\.body) } }
        var keys: [String] { lock.withLock { log.map(\.key) } }
        /// What was asked with a token.
        func keys(of token: String) -> [String] { lock.withLock { log.filter { $0.token == token }.map(\.key) } }
    }

    private static let lock = NSLock()
    nonisolated(unsafe) private static var scripts: [String: Script] = [:]

    /// The address of a new server and its script.
    static func open() throws -> (URL, Script) {
        let host = "\(UUID().uuidString.lowercased()).test"
        let script = Script()
        lock.withLock { scripts[host] = script }
        return (try #require(URL(string: "https://\(host)")), script)
    }

    static func makeURLSession() -> URLSession {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [ScriptedServer.self]
        return URLSession(configuration: configuration)
    }

    /// A new server and a client that is signed in to it.
    static func start() throws -> (APIClient, Script) {
        let (url, script) = try open()
        struct NoIssuer: TokenIssuer {
            func refresh(_ tokens: TokenSet) async throws -> TokenSet { tokens }
        }
        let tokens = TokenSet(accessToken: "t", refreshToken: nil, expiresAt: .now + 3600)
        let client = APIClient(
            baseURL: url,
            session: Session(issuer: NoIssuer(), storage: InMemoryTokenStorage(tokens)),
            urlSession: makeURLSession())
        return (client, script)
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        guard let url = request.url, let host = url.host(), let script = Self.lock.withLock({ Self.scripts[host] })
        else { return }
        let path = url.path().replacing(/^\/(api\/(trainer\/)?)?/, with: "")
        let key = "\(request.httpMethod ?? "GET") \(path)"
        let token = request.value(forHTTPHeaderField: "Authorization")?.replacing("Bearer ", with: "") ?? ""
        @Sendable func respond(_ status: Int, _ body: String, _ type: String = "application/json") {
            let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: ["Content-Type": type])!
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: Data(body.utf8))
        }
        script.answer(token, key, request.httpBodyStream.map(Self.read) ?? "") { [self] answer in
            switch answer {
            case .held: break
            case .offline: client?.urlProtocol(self, didFailWithError: URLError(.notConnectedToInternet))
            case .json(let status, let body):
                respond(status, body)
                client?.urlProtocolDidFinishLoading(self)
            case .cut(let events):
                respond(200, events.map { "data: \($0)\n\n" }.joined(), "text/event-stream")
                client?.urlProtocolDidFinishLoading(self)
            case .run(let events, let isFinished):
                respond(200, (events + (isFinished ? ["[DONE]"] : [])).map { "data: \($0)\n\n" }.joined(), "text/event-stream")
                if isFinished { client?.urlProtocolDidFinishLoading(self) }
            }
        }
    }

    private static func read(_ stream: InputStream) -> String {
        stream.open()
        defer { stream.close() }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 4096)
        while case let count = stream.read(&buffer, maxLength: buffer.count), count > 0 { data.append(buffer, count: count) }
        return String(decoding: data, as: UTF8.self)
    }
}

func temporaryFolder() -> URL { .temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory) }

/// Waits for something that happens in another task.
@MainActor
func wait(
    _ what: Comment, until condition: () -> Bool, sourceLocation: SourceLocation = #_sourceLocation
) async throws {
    for _ in 0..<1000 where !condition() { try await Task.sleep(for: .milliseconds(5)) }
    #expect(condition(), what, sourceLocation: sourceLocation)
}
