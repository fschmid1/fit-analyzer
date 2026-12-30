import Foundation
import Testing

@testable import FitAnalyzer

@MainActor
struct RideUploadsTests {
    private static let upload = "POST activities/fit"
    private let test: TestApp
    private let folder = temporaryFolder()
    private let source = temporaryFolder()
    private let uploads: RideUploads
    private var app: AppModel { test.app }
    private var sent: Int { test.server.bodies(Self.upload).count }

    init() async throws {
        test = try TestApp()
        uploads = RideUploads(app: test.app, folder: folder)
        test.app.uploads = uploads
        test.app.features = [uploads]
        test.server[Self.upload] = .json(201, #"{"id":"new"}"#)
        try FileManager.default.createDirectory(at: source, withIntermediateDirectories: true)
    }

    private func file(_ name: String = "ride.fit", _ content: String = "\u{E}2345678.FIT..data") throws -> URL {
        let url = source.appending(path: name)
        try Data(content.utf8).write(to: url)
        return url
    }

    private func filesLeft() -> Int {
        ((try? FileManager.default.contentsOfDirectory(atPath: folder.path())) ?? []).count
    }

    @Test func anOpenedFileIsUploadedAndShown() async throws {
        await app.start()
        try await test.signIn("alex")
        let url = try file()
        #expect(uploads.open(url))
        try await wait("The ride opens") { app.router[path: .activities] == [.activity("new")] }
        #expect(sent == 1)
        #expect(uploads.changes == 1)
        #expect(filesLeft() == 0)
        #expect(uploads.message(in: app) == nil)
        // Only copies in the inbox are the app's to delete.
        #expect(FileManager.default.fileExists(atPath: url.path()))
        #expect(!uploads.open(try #require(URL(string: "fitanalyzer://plan"))))
    }

    @Test func theInboxCopyIsDeleted() async throws {
        let inbox = URL.documentsDirectory.appending(path: "Inbox", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: inbox, withIntermediateDirectories: true)
        let url = inbox.appending(path: "\(UUID().uuidString).fit")
        try FileManager.default.copyItem(at: file(), to: url)
        _ = uploads.open(url)
        try await wait("It is taken") { uploads.unclaimed.count == 1 }
        #expect(!FileManager.default.fileExists(atPath: url.path()))
    }

    @Test func aFileThatIsNoRideIsNotSent() async throws {
        await app.start()
        try await test.signIn("alex")
        uploads.add([try file("notes.fit", "just some text here"), try file()])
        try await wait("The other one is stored") { uploads.changes == 1 }
        #expect(sent == 1)
        #expect(uploads.problem?.contains("notes.fit") == true)
        #expect(uploads.problem?.contains("not a FIT file") == true)
    }

    @Test func severalGoOneAfterTheOther() async throws {
        await app.start()
        try await test.signIn("alex")
        test.server[Self.upload] = .held
        uploads.add([try file("a.fit"), try file("b.fit")])
        try await wait("The first is on its way") { sent == 1 && uploads.rides.count == 2 }
        #expect(uploads.message(in: app)?.text == "Uploading “a.fit”, 1 more")
        test.server[Self.upload] = .json(201, #"{"id":"new"}"#)
        try await wait("Both are stored") { uploads.stored.count == 2 }
        #expect(sent == 2)
        // Two rides cannot both be shown.
        #expect(app.router[path: .activities].isEmpty)
    }

    @Test func theAthleteIsNotTakenAwayFromSomethingElse() async throws {
        await app.start()
        try await test.signIn("alex")
        test.server[Self.upload] = .held
        uploads.add([try file()])
        try await wait("It is on its way") { sent == 1 }
        app.router.open(.plan(date: nil))
        test.server[Self.upload] = .json(201, #"{"id":"new"}"#)
        try await wait("It is stored") { uploads.stored == ["new"] }
        #expect(app.router.tab == .plan)
    }

    @Test func anUnknownEndIsNeverSentAgainByItself() async throws {
        await app.start()
        try await test.signIn("alex")
        test.server[Self.upload] = .json(502, "bad gateway")
        uploads.add([try file()])
        try await wait("It fails") { uploads.undecided?.state == .unknown }
        await app.updateFeatures(.active)
        #expect(sent == 1)
        // Nor by the next launch.
        let next = RideUploads(app: app, folder: folder)
        #expect(next.undecided?.state == .unknown)

        test.server[Self.upload] = .json(201, #"{"id":"new"}"#)
        uploads.sendAgain(try #require(uploads.undecided).id)
        try await wait("The athlete wants it again") { sent == 2 && uploads.rides.isEmpty }
    }

    @Test func aLaunchDoesNotKnowHowTheLastUploadEnded() async throws {
        await app.start()
        try await test.signIn("alex")
        test.server[Self.upload] = .held
        uploads.add([try file()])
        try await wait("It is on its way") { sent == 1 }
        // As after a crash.
        #expect(RideUploads(app: app, folder: folder).undecided?.state == .unknown)
        test.server[Self.upload] = .json(201, #"{"id":"new"}"#)
        try await wait("It is stored") { uploads.rides.isEmpty }
    }

    /// Leaves a file as an earlier launch did.
    private func leave(_ state: WaitingRide.State, isClaimed: Bool = true) async throws -> UUID {
        let files = WaitingRides(folder: folder)
        var ride = try await files.add(UUID(), copyOf: file(), isClaimed: isClaimed)
        ride.state = state
        try files.save(ride)
        return ride.id
    }

    private func setReadable(_ isReadable: Bool, _ url: URL) throws {
        try FileManager.default.setAttributes(
            [.posixPermissions: isReadable ? 0o700 : 0], ofItemAtPath: url.path(percentEncoded: false))
    }

    private func note(_ id: UUID) -> URL { folder.appending(path: "\(id.uuidString)/ride.json") }

    @Test func whatCannotBeReadIsKeptAndFoundLater() async throws {
        let ids = [try await leave(.waiting), try await leave(.sending)]
        for id in ids { try setReadable(false, note(id)) }
        let next = RideUploads(app: app, folder: folder)
        app.uploads = next
        app.features = [next]
        #expect(next.rides.isEmpty)
        #expect(filesLeft() == 2)
        await app.activate()
        #expect(next.rides.isEmpty)
        #expect(filesLeft() == 2)

        for id in ids { try setReadable(true, note(id)) }
        await app.activate()
        await app.activate()
        #expect(next.rides.map(\.id) == ids)
        #expect(next.rides.map(\.state) == [.waiting, .unknown])
        #expect(sent == 0)
    }

    @Test func aFolderThatCannotBeReadIsReadLater() async throws {
        let id = try await leave(.unknown)
        try setReadable(false, folder)
        let next = RideUploads(app: app, folder: folder)
        #expect(next.rides.isEmpty)
        try setReadable(true, folder)
        // It must not come twice.
        next.add([try file("new.fit")])
        try await wait("It is taken") { next.rides.count == 1 }
        next.loadLeftOver()
        #expect(next.rides.map(\.name) == ["ride.fit", "new.fit"])
        #expect(next.rides.first?.id == id)
    }

    @Test func aFormatNobodyKnowsIsKept() async throws {
        let id = try await leave(.waiting)
        try Data("{}".utf8).write(to: note(id))
        #expect(RideUploads(app: app, folder: folder).rides.isEmpty)
        #expect(filesLeft() == 1)
    }

    @Test func anUnfinishedCopyIsRemoved() async throws {
        let id = try await leave(.waiting)
        try FileManager.default.removeItem(at: note(id))
        #expect(RideUploads(app: app, folder: folder).rides.isEmpty)
        #expect(filesLeft() == 0)
    }

    @Test func lookingAgainLeavesARunningUploadAlone() async throws {
        await app.start()
        try await test.signIn("alex")
        test.server[Self.upload] = .held
        uploads.add([try file()])
        try await wait("It is on its way") { sent == 1 }
        await app.activate()
        #expect(uploads.rides.map(\.state) == [.sending])
        test.server[Self.upload] = .json(201, #"{"id":"new"}"#)
        try await wait("It is stored") { uploads.changes == 1 }
        await app.activate()
        #expect(sent == 1)
        #expect(uploads.rides.isEmpty)
    }

    @Test func aSignOutAlsoDeletesWhatCannotBeRead() async throws {
        await app.start()
        try await test.signIn("alex")
        let id = try await leave(.waiting)
        try setReadable(false, note(id))
        let next = RideUploads(app: app, folder: folder)
        app.uploads = next
        app.features = [next]
        #expect(filesLeft() == 1)
        try await app.signOut()
        #expect(filesLeft() == 0)
        await app.activate()
        #expect(next.rides.isEmpty)
    }

    @Test func offlineTheFileIsOfferedAgain() async throws {
        await app.start()
        try await test.signIn("alex")
        test.server[Self.upload] = .offline
        uploads.add([try file()])
        try await wait("It fails") { uploads.undecided != nil }
        guard case .notSent = uploads.message(in: app)?.kind else {
            Issue.record("The banner offers it")
            return
        }
        #expect(filesLeft() == 1)
    }

    @Test func whatTheServerRefusesIsNotKept() async throws {
        await app.start()
        try await test.signIn("alex")
        test.server[Self.upload] = .json(422, #"{"error":"FIT file contains no record data"}"#)
        uploads.add([try file()])
        try await wait("It is refused") { uploads.problem != nil }
        #expect(uploads.problem?.contains("no record data") == true)
        #expect(uploads.rides.isEmpty)
    }

    @Test func aFileOpenedSignedOutWaitsForAYes() async throws {
        // Even before the start, as in a cold launch.
        _ = uploads.open(try file())
        try await wait("It is taken") { uploads.unclaimed.count == 1 }
        #expect(app.state == .signedOut)
        #expect(uploads.message(in: app)?.text == "Sign in to upload “ride.fit”.")
        try await test.signIn("sam")
        await app.updateFeatures(.active)
        #expect(sent == 0)
        #expect(uploads.message(in: app)?.text == "Upload “ride.fit” to the account “sam”?")
        uploads.claim()
        try await wait("It is stored") { uploads.changes == 1 }
    }

    @Test func aColdLaunchUploadsForTheAccountThatIsSignedIn() async throws {
        await app.start()
        try await test.signIn("alex")
        try await test.expire()
        uploads.add([try file()])
        try await wait("It waits") { uploads.queued.count == 1 }
        #expect(sent == 0)
        #expect(uploads.message(in: app)?.text == "Sign in again to upload “ride.fit”.")
        try await test.signIn("alex")
        try await wait("The same account goes on") { uploads.changes == 1 }
        #expect(test.server.keys(of: "alex").contains(Self.upload))
    }

    @Test func behindTheAppLockAFileIsKeptButNotSent() async throws {
        await app.start()
        try await test.signIn("alex")
        let lock = await TestApp.closedLock()
        let uploads = RideUploads(app: app, folder: folder, lock: lock)
        let url = try file()
        _ = uploads.open(url)
        try await wait("It is copied") { filesLeft() == 1 }
        try await Task.sleep(for: .milliseconds(50))
        #expect(sent == 0)
        #expect(uploads.rides.isEmpty)
        await lock.unlock()
        try await wait("It is stored") { uploads.changes == 1 }
        #expect(sent == 1)
    }

    @Test func anotherAccountGetsNothingOfTheLast() async throws {
        await app.start()
        try await test.signIn("alex")
        test.server["alex \(Self.upload)"] = .held
        uploads.add([try file("a.fit"), try file("b.fit")])
        try await wait("The first is on its way") { sent == 1 && uploads.rides.count == 2 }
        try await test.expire()
        try await test.signIn("sam")
        #expect(uploads.rides.isEmpty)
        #expect(filesLeft() == 0)
        test.server["alex \(Self.upload)"] = .json(201, #"{"id":"late"}"#)

        uploads.add([try file("c.fit")])
        try await wait("The new one is stored") { app.router[path: .activities] == [.activity("new")] }
        #expect(test.server.keys(of: "sam").filter { $0 == Self.upload }.count == 1)
        #expect(uploads.stored.isEmpty)
    }
}
