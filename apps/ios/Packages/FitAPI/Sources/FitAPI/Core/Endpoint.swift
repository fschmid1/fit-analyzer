import Foundation

public enum HTTPMethod: String, Sendable {
    case get = "GET"
    case post = "POST"
    case put = "PUT"
    case patch = "PATCH"
    case delete = "DELETE"
}

/// One typed API call: where it goes, what it sends and what it answers with.
/// The factories live in `API`.
public struct Endpoint<Response: Decodable & Sendable>: Sendable {
    public enum Body: Sendable {
        case none
        case json(any Encodable & Sendable)
        case data(Data, contentType: String)
    }

    public var method: HTTPMethod
    /// Path segments below `/api`, not yet percent-encoded.
    public var path: [String]
    public var query: [URLQueryItem]
    public var body: Body
    /// Seconds without any data before the request fails.
    public var timeout: TimeInterval
    /// Error statuses that come with a normal response all the same.
    public var answeringErrors: Set<Int> = []

    public init(
        _ method: HTTPMethod, _ path: String..., query: [URLQueryItem] = [], body: Body = .none,
        timeout: TimeInterval = 30
    ) {
        self.method = method
        self.path = path
        self.query = query
        self.body = body
        self.timeout = timeout
    }
}

/// Every call the app can make, grouped like the server's routers. The groups
/// are extensions in `Endpoints/`, e.g. `API.Activities.list()`.
public enum API {}

/// The response of a call whose body carries nothing, including a 204.
public struct NoContent: Decodable, Sendable {
    public init() {}
    public init(from decoder: any Decoder) throws {}
}

/// The body of a call that answers with a file.
public struct RawResponse: Decodable, Sendable {
    public let data: Data
    public let contentType: String?
    public let contentDisposition: String?

    public init(data: Data, contentType: String?, contentDisposition: String?) {
        self.data = data
        self.contentType = contentType
        self.contentDisposition = contentDisposition
    }

    public init(from decoder: any Decoder) throws {
        throw DecodingError.dataCorrupted(
            .init(codingPath: decoder.codingPath, debugDescription: "A raw response is not decoded"))
    }
}
