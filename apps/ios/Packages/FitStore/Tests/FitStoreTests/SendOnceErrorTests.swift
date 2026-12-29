import FitAPI
import Foundation
import Testing

@testable import FitStore

struct SendOnceErrorTests {
    @Test(arguments: [400, 413, 422])
    func theServerDoesNotWantTheFile(_ status: Int) {
        let error = SendOnceError(APIError.server(status: status, message: "bad"), hasSentData: true)
        #expect(error == .refused("bad"))
    }

    @Test func itCertainlyDidNotArrive() {
        for error: any Error in [
            APIError.signedOut, APIError.redirected(location: nil), APIError.server(status: 401, message: ""),
            AuthError.provider(step: "Refresh", status: 502, detail: ""), URLError(.notConnectedToInternet),
        ] {
            guard case .notSent = SendOnceError(error, hasSentData: false) else {
                Issue.record("\(error) is harmless")
                continue
            }
        }
    }

    @Test func nobodyKnows() {
        for error: any Error in [
            URLError(.timedOut), URLError(.networkConnectionLost), APIError.server(status: 502, message: ""),
            APIError.decoding(""), CancellationError(),
        ] { #expect(SendOnceError(error, hasSentData: false) == .unknown) }
        // The connection was there at first.
        #expect(SendOnceError(URLError(.notConnectedToInternet), hasSentData: true) == .unknown)
    }
}
