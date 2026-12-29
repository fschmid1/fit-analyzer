import Foundation
import Testing

@testable import FitAnalyzer

@MainActor
struct AppLockTests {
    private final class Owner: Authenticator {
        var answer = AppLock.Answer.confirmed
        var asked = 0
        func authenticate(_ reason: String) async -> AppLock.Answer {
            asked += 1
            return answer
        }
    }
    private final class Clock { var now = ContinuousClock.now }

    private let defaults = UserDefaults(suiteName: UUID().uuidString)!
    private let owner = Owner()
    private let clock = Clock()

    private func launch() -> AppLock { AppLock(defaults: defaults, authenticator: owner, now: { [clock] in clock.now }) }

    private func locked() async -> AppLock {
        _ = await launch().turn(on: true)
        return launch()
    }

    @Test func isOffAtFirst() {
        let lock = launch()
        #expect(!lock.isOn && !lock.isLocked)
        lock.left()
        lock.cameBack()
        #expect(!lock.isLocked)
    }

    @Test func turningItOnOrOffNeedsTheOwner() async {
        let lock = launch()
        owner.answer = .refused
        #expect(await lock.turn(on: true) == .refused)
        #expect(!lock.isOn)
        owner.answer = .noPasscode
        #expect(await lock.turn(on: true) == .noPasscode)
        #expect(!lock.isOn)
        owner.answer = .confirmed
        _ = await lock.turn(on: true)
        #expect(lock.isOn && !lock.isLocked)
        owner.answer = .refused
        _ = await lock.turn(on: false)
        #expect(lock.isOn)
        #expect(launch().isLocked)
    }

    @Test(arguments: [(0, 0, true), (1, 59, false), (1, 60, true), (15, 899, false), (15, 900, true)])
    func locksAfterTheChosenTime(minutes: Int, seconds: Int, isLocked: Bool) async {
        let lock = launch()
        _ = await lock.turn(on: true)
        lock.delay = minutes
        lock.left()
        #expect(lock.isLocked == (minutes == 0))
        clock.now += .seconds(seconds)
        lock.cameBack()
        #expect(lock.isLocked == isLocked)
        #expect(launch().delay == minutes)
    }

    @Test func staysLockedUntilTheOwnerAnswers() async {
        let lock = await locked()
        owner.answer = .refused
        await lock.unlock()
        #expect(lock.isLocked)
        owner.answer = .confirmed
        await lock.unlock()
        #expect(!lock.isLocked && lock.isOn)
        let asked = owner.asked
        await lock.unlock()
        #expect(owner.asked == asked)
    }

    @Test func nobodyIsLockedOutWithoutAPasscode() async {
        let lock = await locked()
        owner.answer = .noPasscode
        await lock.unlock()
        #expect(!lock.isLocked && !lock.isOn)
        #expect(!launch().isLocked)
    }

    @Test func linksWaitBehindTheLockAndThenArrive() async {
        let lock = await locked()
        let router = Router(lock: lock)
        router.open(.activity("ride"))
        router.open(.checkin("1"))
        #expect(router.tab == .activities && router[path: .activities].isEmpty)
        await lock.unlock()
        #expect(router.tab == .inbox && router[path: .inbox] == [.checkin("1")])
        #expect(router.isShowing(checkin: "1") && !router.isShowing(checkin: "2"))
        router.open(.more)
        #expect(router.tab == .more)
    }

    @Test func aLinkThatComesBeforeTheReturnIsNoticedLocks() async {
        let lock = launch()
        _ = await lock.turn(on: true)
        lock.delay = 1
        lock.left()
        clock.now += .seconds(61)
        var arrived = false
        lock.whenUnlocked { arrived = true }
        #expect(lock.isLocked && !arrived)
        await lock.unlock()
        #expect(arrived)
    }

    @Test func locksNothingWhileSignedOut() async {
        let lock = await locked()
        lock.nothingToProtect()
        #expect(!lock.isLocked && lock.isOn)
        lock.hasSecrets = { false }
        lock.left()
        lock.cameBack()
        #expect(!lock.isLocked)
    }
}
