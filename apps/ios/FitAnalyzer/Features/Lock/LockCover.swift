import SwiftUI
import UIKit

/// Hides the app while it is locked, and in the app switcher. A window of its
/// own, because a view would be below every sheet, alert and keyboard.
///
/// UIKit's notifications and not the scene phase: iOS takes the picture for the
/// app switcher right after them, and SwiftUI may draw later.
@MainActor
final class LockCover {
    private let lock: AppLock
    private let app: AppModel
    private var window: UIWindow?
    private weak var keyWindow: UIWindow?
    private var isActive = false
    /// Asks once each time the app is opened. Face ID itself also makes the app
    /// inactive and active again.
    private var asksWhenActive = false
    private var observers: [any NSObjectProtocol] = []

    init(_ lock: AppLock, _ app: AppModel) {
        self.lock = lock
        self.app = app
        lock.hasSecrets = { [weak app] in app?.state != .signedOut }
        observe(UIScene.willConnectNotification) { $0.connect($1) }
        observe(UIScene.willDeactivateNotification) { cover, _ in cover.setActive(false) }
        observe(UIScene.didEnterBackgroundNotification) { cover, _ in
            cover.lock.left()
            cover.update()
        }
        observe(UIScene.willEnterForegroundNotification) { cover, _ in
            cover.lock.cameBack()
            cover.asksWhenActive = true
            cover.update()
        }
        observe(UIScene.didActivateNotification) { cover, _ in
            cover.setActive(true)
            if cover.asksWhenActive { cover.unlock() }
            cover.asksWhenActive = false
        }
        follow()
    }

    private func observe(_ name: Notification.Name, _ action: @escaping @MainActor (LockCover, UIWindowScene) -> Void) {
        observers.append(
            NotificationCenter.default.addObserver(forName: name, object: nil, queue: nil) { [weak self] note in
                nonisolated(unsafe) let object = note.object
                // iOS posts them on the main thread.
                MainActor.assumeIsolated {
                    if let self, let scene = object as? UIWindowScene { action(self, scene) }
                }
            })
    }

    private func connect(_ scene: UIWindowScene) {
        let window = UIWindow(windowScene: scene)
        // Above alerts and also the keyboard.
        window.windowLevel = UIWindow.Level(rawValue: .greatestFiniteMagnitude)
        let screen = UIHostingController(rootView: LockScreen(lock: lock) { [weak self] in self?.unlock() })
        window.rootViewController = screen
        window.isHidden = true
        self.window = window
        update()
    }

    private func setActive(_ isActive: Bool) {
        self.isActive = isActive
        update()
    }

    private func unlock() { Task { await lock.unlock() } }

    /// The lock and the sign-in change by themselves, too.
    private func follow() {
        withObservationTracking {
            _ = (lock.isLocked, lock.isOn, app.state)
        } onChange: { [weak self] in
            // Called just before the change.
            Task { @MainActor in
                self?.follow()
                self?.update()
            }
        }
    }

    private func update() {
        if app.state == .signedOut { lock.nothingToProtect() }
        guard let window else { return }
        let isLocked = lock.isLocked
        let isShown = isLocked || (lock.isOn && !isActive && app.state != .signedOut)
        let others = (window.windowScene?.windows ?? []).filter { $0 !== window }
        for other in others { other.accessibilityElementsHidden = isShown }
        if isLocked, !window.isKeyWindow {
            // Neither the keyboard on the screen nor one that is connected may
            // still write into what is hidden.
            keyWindow = others.first(where: \.isKeyWindow)
            for other in others { other.endEditing(true) }
            window.makeKeyAndVisible()
        }
        window.isHidden = !isShown
        if !isLocked, window.isKeyWindow || keyWindow != nil {
            keyWindow?.makeKey()
            keyWindow = nil
        }
    }
}

private struct LockScreen: View {
    let lock: AppLock
    let unlock: () -> Void

    var body: some View {
        VStack(spacing: 20) {
            Image(systemName: "bicycle").font(.system(size: 56)).foregroundStyle(.tint).accessibilityHidden(true)
            if lock.isLocked {
                Text("FIT Analyzer is locked").font(.title3.weight(.semibold)).multilineTextAlignment(.center)
                    .accessibilityAddTraits(.isHeader)
                Button("Unlock", action: unlock)
                    .buttonStyle(.borderedProminent)
                    .controlSize(.large)
                    .disabled(lock.isAsking)
            }
        }
        .padding()
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(.systemBackground))
    }
}
