import Foundation

@testable import FitAPI

/// JSON the server's tests write (apps/server/src/iosContract.test.ts).
enum Fixture {
    static func data(_ name: String) throws -> Data {
        guard let url = Bundle.module.url(forResource: name, withExtension: nil, subdirectory: "Fixtures") else {
            throw CocoaError(.fileNoSuchFile)
        }
        return try Data(contentsOf: url)
    }

    static func load<Value: Decodable>(_ name: String, as type: Value.Type = Value.self) throws -> Value {
        try JSONDecoder().decode(type, from: data(name))
    }
}

/// One request the server answered in its test.
struct Recording: Decodable {
    let name: String
    let method: String
    /// With the query.
    let path: String
    let requestBody: JSONValue?
    let requestContentType: String?
    let status: Int
    let responseBody: JSONValue?
    let responseText: String?

    /// The decoded path segments below /api.
    var segments: [String] {
        let path = self.path.split(separator: "?")[0]
        return path.split(separator: "/").dropFirst().map { $0.removingPercentEncoding ?? String($0) }
    }

    func query(_ name: String) -> String? {
        URLComponents(string: path)?.queryItems?.first { $0.name == name }?.value
    }

    /// The recorded request body, read as one of the app's body types.
    func body<Body: Decodable>(_ type: Body.Type = Body.self) throws -> Body {
        try JSONDecoder().decode(type, from: JSONEncoder().encode(requestBody))
    }

    func bodyString(_ key: String) -> String? { requestBody?[key]?.stringValue }
}

/// An endpoint without its response type, so that a test can hold many.
struct AnyEndpoint {
    static let baseURL = URL(string: "https://api.example.com")!

    let request: URLRequest
    let decode: (Data) throws -> Void

    init<Response>(_ endpoint: Endpoint<Response>) throws {
        request = try endpoint.urlRequest(baseURL: Self.baseURL)
        decode = { data in
            if Response.self == RawResponse.self || Response.self == NoContent.self { return }
            _ = try JSONDecoder().decode(Response.self, from: data)
        }
    }

    var method: String { request.httpMethod ?? "" }

    /// Path and query as they go over the wire.
    var path: String {
        request.url?.absoluteString.replacingOccurrences(of: Self.baseURL.absoluteString, with: "") ?? ""
    }

    var contentType: String? { request.value(forHTTPHeaderField: "Content-Type") }

    func jsonBody() throws -> JSONValue? {
        guard contentType?.hasPrefix("application/json") == true else { return nil }
        return try request.httpBody.map { try JSONDecoder().decode(JSONValue.self, from: $0) }
    }
}

extension JSONValue {
    /// Without object members that are null: the server writes null where the
    /// app leaves a field out.
    var withoutNulls: JSONValue {
        switch self {
        case .object(let object): .object(object.filter { $0.value != .null }.mapValues(\.withoutNulls))
        case .array(let array): .array(array.map(\.withoutNulls))
        default: self
        }
    }
}
