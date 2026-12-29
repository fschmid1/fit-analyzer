import Foundation
import LocalAuthentication
import Observation

/// Asks for Face ID, or the passcode of the phone. Tests have their own.
@MainActor
protocol Authenticator {
    func authenticate(_ reason: String) async -> AppLock.Answer
}

/// Keeps the app closed for whoever else holds the phone. The setting belongs
/// to the phone: it outlives a sign-out, or signing out would be a way around
/// it. While signed out there is nothing to protect, so nothing is locked.
@MainActor @Observable
final class AppLock {
    enum Answer { case confirmed, refused, noPasscode }

    static let shared = AppLock()

    /// Minutes in the background after which the app locks.
    static let delays = [0, 1, 5, 15]

    private static let isOnKey = "appLock"
    private static let delayKey = "appLockMinutes"

    private(set) var isOn: Bool
    private(set) var isLocked: Bool
    private(set) var isAsking = false
    var delay: Int { didSet { defaults.set(delay, forKey: Self.delayKey) } }

    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private let authenticator: any Authenticator
    @ObservationIgnored private let now: () -> ContinuousClock.Instant
    /// A clock nobody can set back.
    @ObservationIgnored private var leftAt: ContinuousClock.Instant?
    @ObservationIgnored private var waiting: [() -> Void] = []
    /// Set by whoever knows the sign-in.
    @ObservationIgnored var hasSecrets: () -> Bool = { true }

    /// The parameters are for tests.
    init(
        defaults: UserDefaults = .standard, authenticator: any Authenticator = DeviceOwner(),
        now: @escaping () -> ContinuousClock.Instant = { .now }
    ) {
        self.defaults = defaults
        self.authenticator = authenticator
        self.now = now
        isOn = defaults.bool(forKey: Self.isOnKey)
        delay = defaults.integer(forKey: Self.delayKey)
        // A cold start says nothing about who held the phone before.
        isLocked = defaults.bool(forKey: Self.isOnKey)
    }

    // MARK: Setting

    /// Both ways need the owner of the phone.
    func turn(on: Bool) async -> Answer {
        guard on != isOn, !isAsking else { return .refused }
        let answer = await ask(on ? "Turn on the app lock" : "Turn off the app lock")
        if answer == .confirmed { set(on) }
        return answer
    }

    private func set(_ on: Bool) {
        isOn = on
        defaults.set(on, forKey: Self.isOnKey)
    }

    // MARK: Coming and going

    func left() {
        guard isOn, !isLocked else { return }
        leftAt = now()
        // At once, so that the app is closed before it is seen again.
        if delay == 0 { lockIfDue() }
    }

    func cameBack() {
        lockIfDue()
        leftAt = nil
    }

    private func lockIfDue() {
        guard isOn, let leftAt, now() - leftAt >= .seconds(delay * 60), hasSecrets() else { return }
        self.leftAt = nil
        isLocked = true
    }

    /// Asks once. Refused, the lock stays and the athlete can try again.
    func unlock() async {
        guard isLocked, !isAsking else { return }
        switch await ask("Unlock FIT Analyzer") {
        case .confirmed: open()
        case .refused: break
        case .noPasscode:
            // Only the owner can remove the passcode, and with it goes every
            // way to answer. Staying locked would be for good.
            set(false)
            open()
        }
    }

    /// Runs at once, or as soon as the app is unlocked. For whatever comes
    /// from outside: links, notifications, files.
    func whenUnlocked(_ action: @escaping () -> Void) {
        lockIfDue()
        if isLocked { waiting.append(action) } else { action() }
    }

    /// The account is gone, and what waited was for it or for nobody.
    func nothingToProtect() {
        if isLocked { open() }
    }

    private func open() {
        isLocked = false
        leftAt = nil
        let actions = waiting
        waiting = []
        for action in actions { action() }
    }

    private func ask(_ reason: String) async -> Answer {
        isAsking = true
        defer { isAsking = false }
        return await authenticator.authenticate(reason)
    }
}

struct DeviceOwner: Authenticator {
    func authenticate(_ reason: String) async -> AppLock.Answer {
        // With the passcode as the way out when Face ID fails, is locked, or was removed.
        let context = LAContext()
        do {
            return try await context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason)
                ? .confirmed : .refused
        } catch LAError.passcodeNotSet {
            return .noPasscode
        } catch {
            return .refused
        }
    }

    /// "Face ID", or what else this phone has.
    static var name: String {
        let context = LAContext()
        guard context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil) else { return "Passcode" }
        return switch context.biometryType {
        case .faceID: "Face ID"
        case .touchID: "Touch ID"
        default: "Passcode"
        }
    }
}
