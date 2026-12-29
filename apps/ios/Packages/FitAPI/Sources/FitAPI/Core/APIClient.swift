import Foundation

/// Calls the server's token API for the signed-in user.
public struct APIClient: Sendable {
    public let baseURL: URL
    public let session: Session
    private let urlSession: URLSession

    /// `baseURL` is the server root, without `/api`; see `parseBaseURL`.
    public init(baseURL: URL, session: Session, urlSession: URLSession = APIClient.makeURLSession()) {
        self.baseURL = baseURL
        self.session = session
        self.urlSession = urlSession
    }

    /// Nothing is cached or remembered outside the app's own store.
    public static func makeURLSession() -> URLSession {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.urlCache = nil
        configuration.httpCookieStorage = nil
        return URLSession(configuration: configuration)
    }

    /// The server root from what the user typed.
    public static func parseBaseURL(_ text: String) throws -> URL {
        let trimmed = text.trimmingCharacters(in: CharacterSet(charactersIn: "/").union(.whitespacesAndNewlines))
        guard let url = URL(string: trimmed), url.scheme?.lowercased() == "https", url.host()?.isEmpty == false else {
            throw APIError.invalidConfiguration("The API address must start with https://")
        }
        return url
    }

    /// - Parameter onUpload: How much of the body has been sent, from 0 to 1.
    public func send<Response>(
        _ endpoint: Endpoint<Response>, onUpload: (@Sendable (Double) -> Void)? = nil
    ) async throws -> Response {
        let (data, response) = try await authorized(endpoint) { request in
            try await urlSession.data(for: request, delegate: NoRedirects(onUpload: onUpload))
        }
        if endpoint.answeringErrors.contains(response.statusCode),
            let answer = try? Self.decode(Response.self, data, response)
        {
            return answer
        }
        try Self.check(response, body: data)
        return try Self.decode(Response.self, data, response)
    }

    /// The raw body of a streaming endpoint, once the server accepted the call.
    public func bytes<Response>(_ endpoint: Endpoint<Response>) async throws -> URLSession.AsyncBytes {
        let (bytes, response) = try await authorized(endpoint) { request in
            try await urlSession.bytes(for: request, delegate: NoRedirects())
        }
        if (200..<300).contains(response.statusCode) { return bytes }
        defer { bytes.task.cancel() }
        var body = Data()
        for try await byte in bytes.prefix(64 * 1024) { body.append(byte) }
        try Self.check(response, body: body)
        return bytes
    }

    /// Sends with a valid token, and once more after a refresh when the server
    /// refuses the token. Nothing else is ever sent twice: a repeated upload
    /// would be stored as a second ride.
    private func authorized<Response, Body>(
        _ endpoint: Endpoint<Response>, perform: (URLRequest) async throws -> (Body, URLResponse)
    ) async throws -> (Body, HTTPURLResponse) {
        var request = try endpoint.urlRequest(baseURL: baseURL)
        func attempt(_ token: String) async throws -> (Body, HTTPURLResponse) {
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
            let (body, response) = try await perform(request)
            guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
            return (body, http)
        }

        let token = try await session.accessToken()
        let first = try await attempt(token)
        guard Self.refusesToken(first.1) else { return first }
        return try await attempt(session.refresh(replacing: token))
    }

    /// Only the token listener adds this header. Routes also answer 401 for
    /// other reasons, such as a provider that is not connected.
    private static func refusesToken(_ response: HTTPURLResponse) -> Bool {
        response.statusCode == 401
            && response.value(forHTTPHeaderField: "WWW-Authenticate")?.lowercased().hasPrefix("bearer") == true
    }

    private static func check(_ response: HTTPURLResponse, body: Data) throws {
        struct Failure: Decodable { let error: String }

        let status = response.statusCode
        switch status {
        case 200..<300: return
        case 300..<400: throw APIError.redirected(location: response.value(forHTTPHeaderField: "Location"))
        default:
            let message = try? JSONDecoder().decode(Failure.self, from: body).error
            throw APIError.server(status: status, message: message ?? "The server answered with status \(status).")
        }
    }

    private static func decode<Response: Decodable>(
        _ type: Response.Type, _ data: Data, _ response: HTTPURLResponse
    ) throws -> Response {
        if let empty = NoContent() as? Response { return empty }
        let raw = RawResponse(
            data: data,
            contentType: response.value(forHTTPHeaderField: "Content-Type"),
            contentDisposition: response.value(forHTTPHeaderField: "Content-Disposition"))
        if let raw = raw as? Response { return raw }
        do {
            return try JSONDecoder().decode(type, from: data)
        } catch let error as DecodingError {
            throw APIError.decoding(describe(error))
        }
    }

    /// Where decoding failed, without any of the user's data.
    private static func describe(_ error: DecodingError) -> String {
        let (context, problem): (DecodingError.Context, String) =
            switch error {
            case .keyNotFound(let key, let context): (context, "\(key.stringValue) is missing")
            case .valueNotFound(_, let context): (context, "a value is missing")
            case .typeMismatch(let type, let context): (context, "expected \(type)")
            case .dataCorrupted(let context): (context, "unreadable data")
            @unknown default: (.init(codingPath: [], debugDescription: ""), "unreadable data")
            }
        let path = context.codingPath.map { $0.intValue.map(String.init) ?? $0.stringValue }
        return path.isEmpty ? problem : "\(problem) at \(path.joined(separator: "."))"
    }
}

extension Endpoint {
    /// The request without authorization. `baseURL` is the server root.
    public func urlRequest(baseURL: URL) throws -> URLRequest {
        let segments = ["api"] + path.map { $0.addingPercentEncoding(withAllowedCharacters: .unreserved) ?? "" }
        guard var components = URLComponents(url: baseURL, resolvingAgainstBaseURL: false) else {
            throw APIError.invalidConfiguration("The API address is not valid")
        }
        let root = components.percentEncodedPath
        components.percentEncodedPath =
            (root.hasSuffix("/") ? String(root.dropLast()) : root) + "/" + segments.joined(separator: "/")
        if !query.isEmpty {
            // URLQueryItem leaves "+" alone, which servers read as a space.
            components.percentEncodedQuery =
                query.map { item in
                    [item.name, item.value ?? ""]
                        .map { $0.addingPercentEncoding(withAllowedCharacters: .unreserved) ?? "" }
                        .joined(separator: "=")
                }.joined(separator: "&")
        }
        guard let url = components.url else {
            throw APIError.invalidConfiguration("The API address is not valid")
        }

        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
        request.httpMethod = method.rawValue
        switch body {
        case .none: break
        case .json(let value):
            request.httpBody = try JSONEncoder().encode(value)
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        case .data(let data, let contentType):
            request.httpBody = data
            request.setValue(contentType, forHTTPHeaderField: "Content-Type")
        }
        return request
    }
}

extension CharacterSet {
    /// What never needs percent-encoding in any part of a URL (RFC 3986).
    static let unreserved = CharacterSet(
        charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")
}

/// A redirect means a proxy wants a browser login. Following it would turn that
/// into a confusing success with an HTML body.
private final class NoRedirects: NSObject, URLSessionTaskDelegate {
    private let onUpload: (@Sendable (Double) -> Void)?

    init(onUpload: (@Sendable (Double) -> Void)? = nil) { self.onUpload = onUpload }

    func urlSession(
        _ session: URLSession, task: URLSessionTask, didSendBodyData bytesSent: Int64, totalBytesSent: Int64,
        totalBytesExpectedToSend: Int64
    ) {
        guard totalBytesExpectedToSend > 0 else { return }
        onUpload?(Double(totalBytesSent) / Double(totalBytesExpectedToSend))
    }

    func urlSession(
        _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest
    ) async -> URLRequest? { nil }
}
