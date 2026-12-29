import Foundation
import Testing

@testable import FitAPI

private struct Me: Codable, Equatable, Sendable { var username: String }

private let me = Endpoint<Me>(.get, "me")
private let refusal = StubServer.Response.json(
    #"{"error":"Token expired"}"#, status: 401, headers: ["WWW-Authenticate": "Bearer"])

@Suite struct APIClientTests {
    @Test func buildsTheRequest() throws {
        let endpoint = Endpoint<Me>(
            .patch, "threads", "a/b c?ü", query: [.init(name: "q", value: "1+1 & 2")],
            body: .json(Me(username: "x")), timeout: 7)
        let request = try endpoint.urlRequest(baseURL: URL(string: "https://api.test")!)
        #expect(
            request.url?.absoluteString == "https://api.test/api/threads/a%2Fb%20c%3F%C3%BC?q=1%2B1%20%26%202")
        #expect(request.httpMethod == "PATCH")
        #expect(request.timeoutInterval == 7)
        #expect(request.cachePolicy == .reloadIgnoringLocalCacheData)
        #expect(request.value(forHTTPHeaderField: "Content-Type") == "application/json")
        #expect(request.httpBody == Data(#"{"username":"x"}"#.utf8))
        let nested = try me.urlRequest(baseURL: URL(string: "https://host.test/fit/")!)
        #expect(nested.url?.absoluteString == "https://host.test/fit/api/me")
    }

    @Test func parsesTheBaseURL() throws {
        #expect(try APIClient.parseBaseURL(" https://api.test/ \n").absoluteString == "https://api.test")
        for text in ["", "api.test", "http://api.test", "https://"] {
            #expect(throws: APIError.self) { try APIClient.parseBaseURL(text) }
        }
    }

    @Test func sendsTheTokenAndDecodes() async throws {
        let server = try await StubServer { _ in .json(#"{"username":"felix"}"#) }
        #expect(try await server.client().send(me) == Me(username: "felix"))
        #expect(await server.requests.first?.token == "token")
    }

    @Test func refreshesOnceForManyRefusedRequests() async throws {
        let server = try await StubServer { request in
            request.token == "fresh-1" ? .json(#"{"username":"felix"}"#) : refusal
        }
        let issuer = StubIssuer(delay: .milliseconds(20))
        let stored = TokenSet(accessToken: "old", refreshToken: "refresh", expiresAt: .now + 3600)
        let client = server.client(session: Session(issuer: issuer, storage: InMemoryTokenStorage(stored)))
        try await withThrowingTaskGroup(of: Me.self) { group in
            for _ in 0..<50 { group.addTask { try await client.send(me) } }
            for try await answer in group { #expect(answer.username == "felix") }
        }
        #expect(await issuer.refreshed.count == 1)
    }

    @Test func aSecondRefusalIsAServerErrorAndKeepsTheSession() async throws {
        let server = try await StubServer { _ in refusal }
        let client = server.client()
        await #expect(throws: APIError.server(status: 401, message: "Token expired")) { try await client.send(me) }
        #expect(await server.requests.count == 2)
        #expect(try await client.session.isSignedIn)
    }

    @Test func a401FromARouteDoesNotRefresh() async throws {
        let server = try await StubServer { _ in .json(#"{"error":"Strava not connected"}"#, status: 401) }
        let client = server.client()
        await #expect(throws: APIError.server(status: 401, message: "Strava not connected")) {
            try await client.send(me)
        }
        #expect(await server.requests.count == 1)
    }

    @Test func anUnavailableProviderKeepsTheSession() async throws {
        let server = try await StubServer { _ in .json("<html>", status: 503) }
        let client = server.client()
        let error = await #expect(throws: APIError.self) { try await client.send(me) }
        #expect(error?.status == 503)
        #expect(try await client.session.isSignedIn)
        #expect(await server.requests.count == 1)
    }

    @Test func doesNotFollowRedirects() async throws {
        let server = try await StubServer { _ in
            .json("", status: 302, headers: ["Location": "https://auth.test/login"])
        }
        let client = server.client()
        await #expect(throws: APIError.redirected(location: "https://auth.test/login")) { try await client.send(me) }
        await #expect(throws: APIError.redirected(location: "https://auth.test/login")) { try await client.bytes(me) }
    }

    @Test func anUploadIsNotRepeatedWhenTheAnswerIsLost() async throws {
        let server = try await StubServer { _ in .noAnswer }
        let client = server.client()
        let upload = Endpoint<NoContent>(
            .post, "activities", "fit", body: .data(Data([1, 2]), contentType: "application/octet-stream"))
        await #expect(throws: URLError.self) { try await client.send(upload) }
        #expect(await server.requests.map(\.body) == [Data([1, 2])])
        #expect(await server.requests.first?.headers["content-type"] == "application/octet-stream")
    }

    @Test func handlesEmptyRawAndUnexpectedBodies() async throws {
        let server = try await StubServer { request in
            request.target.hasSuffix("empty")
                ? .init(status: 200)
                : .init(headers: ["Content-Type": "text/markdown"], chunks: [Data("# Hi".utf8)])
        }
        let client = server.client()
        _ = try await client.send(Endpoint<NoContent>(.delete, "empty"))
        let raw = try await client.send(Endpoint<RawResponse>(.get, "file"))
        #expect(raw.data == Data("# Hi".utf8))
        #expect(raw.contentType == "text/markdown")
        let error = await #expect(throws: APIError.self) { try await client.send(me) }
        #expect(error == .decoding("unreadable data"))
    }

    @Test func aStreamingCallReportsServerErrorsAndRefreshes() async throws {
        let server = try await StubServer { request in
            request.token == "fresh-1" ? .json(#"{"error":"Thread not found"}"#, status: 404) : refusal
        }
        let client = server.client()
        await #expect(throws: APIError.server(status: 404, message: "Thread not found")) {
            try await client.bytes(me)
        }
    }

    @Test func aRefusedDescriptionSaysWhy() async throws {
        let answers = [
            StubServer.Response.json(#"{"status":"scope_missing"}"#, status: 409),
            .json(#"{"error":"Bad gateway"}"#, status: 502),
        ]
        for (answer, expected) in zip(answers, [StravaDescriptionActionResult.scopeMissing, nil]) {
            let server = try await StubServer { _ in answer }
            let result = try? await server.client().send(API.Activities.publishStravaDescription("a")).status
            #expect(result == expected)
        }
    }

    @Test func intervalsKeepTheirEmptyFields() throws {
        let interval = Interval(index: 0, startSeconds: 0, endSeconds: 9, duration: 9)
        let json = String(decoding: try JSONEncoder().encode(interval), as: UTF8.self)
        #expect(json.components(separatedBy: "null").count == 6)
    }

    @Test func reportsHowMuchIsUploaded() async throws {
        let server = try await StubServer { _ in .json("{}") }
        let (steps, continuation) = AsyncStream.makeStream(of: Double.self)
        let body = Data(repeating: 1, count: 200_000)
        _ = try await server.client().send(
            Endpoint<NoContent>(.post, "x", body: .data(body, contentType: "image/jpeg"))
        ) { continuation.yield($0) }
        continuation.finish()
        #expect(await steps.reduce(into: [Double]()) { $0.append($1) }.last == 1)
    }
}
