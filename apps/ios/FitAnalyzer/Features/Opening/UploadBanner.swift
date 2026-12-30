import SwiftUI

/// What is going on with .fit files, above every screen: first what needs the
/// athlete, then what goes on by itself.
struct UploadBanner: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        let uploads = app.uploads
        if let message = uploads.message(in: app) {
            VStack(alignment: .leading, spacing: 8) {
                row(message, uploads)
                // Something may go on beside a question.
                if message.kind != .sending, uploads.current != nil { ProgressView(value: uploads.progress) }
            }
            .padding(.horizontal)
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(.bar)
            .overlay(alignment: .bottom) { Divider() }
            // Larger, it would leave no room for the screen below.
            .dynamicTypeSize(...DynamicTypeSize.accessibility2)
        }
    }

    @ViewBuilder private func row(_ message: UploadMessage, _ uploads: RideUploads) -> some View {
        Label {
            Text(message.text)
        } icon: {
            Image(systemName: message.icon)
                .foregroundStyle(message.isWarning ? Color(uiColor: ChartColor.orange) : .accentColor)
                .accessibilityHidden(true)
        }
        .font(.footnote)
        if message.kind == .sending {
            ProgressView(value: uploads.progress).accessibilityLabel("Upload")
        } else {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 8) { buttons(message, uploads) }
                VStack(alignment: .leading, spacing: 0) { buttons(message, uploads) }
            }
        }
    }

    @ViewBuilder private func buttons(_ message: UploadMessage, _ uploads: RideUploads) -> some View {
        switch message.kind {
        case .problem: button("OK") { uploads.problem = nil }
        case .question(let ids):
            if app.state != .signedOut { button("Upload", isMain: true) { uploads.claim() } }
            button("Discard") { uploads.discard(ids) }
        case .notSent(let ids):
            button("Upload", isMain: true) { ids.forEach(uploads.sendAgain) }
            button("Discard") { uploads.discard(ids) }
        case .unknown(let id):
            button("Show activities") { app.router.open(.activities) }
            button("Upload again") { uploads.sendAgain(id) }
            button("It is there") { uploads.discard([id]) }
        case .waiting(let ids): button("Discard") { uploads.discard(ids) }
        case .sending: EmptyView()
        case .stored(let ids):
            button(ids.count == 1 ? "Open" : "Show activities", isMain: true) {
                app.router.open(ids.count == 1 ? .activity(ids[0]) : .activities)
                uploads.dismissStored()
            }
            button("Close") { uploads.dismissStored() }
        }
    }

    @ViewBuilder private func button(_ title: String, isMain: Bool = false, action: @escaping () -> Void) -> some View {
        let button = Button(action: action) {
            Text(title).font(.footnote.weight(.semibold)).frame(minWidth: 28, minHeight: 32)
        }
        .frame(minHeight: 44)
        if isMain { button.buttonStyle(.borderedProminent) } else { button.buttonStyle(.bordered) }
    }
}

struct UploadMessage: Equatable {
    enum Kind: Equatable {
        case problem
        /// Whether to upload files nobody has claimed.
        case question([UUID])
        case notSent([UUID])
        case unknown(UUID)
        case waiting([UUID])
        case sending
        case stored([String])
    }

    let kind: Kind
    let text: String

    var icon: String {
        switch kind {
        case .problem, .notSent, .unknown: "exclamationmark.triangle"
        case .question, .sending, .waiting: "arrow.up.doc"
        case .stored: "checkmark.circle"
        }
    }

    var isWarning: Bool {
        switch kind {
        case .problem, .notSent, .unknown: true
        default: false
        }
    }
}

extension RideUploads {
    /// The one thing to say now.
    func message(in app: AppModel) -> UploadMessage? {
        if let problem { return UploadMessage(kind: .problem, text: problem) }
        if !unclaimed.isEmpty {
            let files = Self.name(unclaimed)
            return UploadMessage(
                kind: .question(unclaimed.map(\.id)),
                text: app.state == .signedOut
                    ? "Sign in to upload \(files)."
                    : "Upload \(files) to \(app.account.map { "the account “\($0)”" } ?? "this account")?")
        }
        if let ride = undecided {
            if case .notSent(let reason) = ride.state {
                let unsent = rides.filter { if case .notSent = $0.state { $0.isClaimed } else { false } }
                return UploadMessage(
                    kind: .notSent(unsent.map(\.id)),
                    text: "\(Self.name(unsent)) \(unsent.count == 1 ? "was" : "were") not uploaded. \(reason)")
            }
            return UploadMessage(
                kind: .unknown(ride.id),
                text: "It is not certain whether “\(ride.name)” was stored. "
                    + "Look for it in your activities before you upload it again.")
        }
        if let current {
            let more = queued.count
            return UploadMessage(
                kind: .sending, text: "Uploading “\(current.name)”" + (more > 0 ? ", \(more) more" : ""))
        }
        if app.state == .expired, !queued.isEmpty {
            return UploadMessage(
                kind: .waiting(queued.map(\.id)), text: "Sign in again to upload \(Self.name(queued)).")
        }
        if !stored.isEmpty {
            return UploadMessage(
                kind: .stored(stored),
                text: stored.count == 1 ? "The ride was uploaded." : "\(stored.count) rides were uploaded.")
        }
        return nil
    }

    private static func name(_ rides: [WaitingRide]) -> String {
        rides.count == 1 ? "“\(rides[0].name)”" : "\(rides.count) files"
    }
}

extension View {
    /// Puts banners above a navigation stack. As a safe area inset they would
    /// cover its large title.
    func below(@ViewBuilder _ banners: () -> some View) -> some View {
        VStack(spacing: 0) {
            banners()
            self
        }
    }

    /// Reads out what the banner says, wherever VoiceOver is. Once for the app,
    /// because every tab has a banner.
    func announcesUploads(_ app: AppModel) -> some View {
        onChange(of: app.uploads.message(in: app)?.text) { _, text in
            if let text { AccessibilityNotification.Announcement(text).post() }
        }
    }
}
