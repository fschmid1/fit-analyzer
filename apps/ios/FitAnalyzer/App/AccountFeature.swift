import FitAPI

/// Something beside the screens that works with the account or keeps a part of
/// it on the phone: health sync, widgets, notifications, the Spotlight index.
/// `AppModel` runs them all, so none can miss a sign-out.
@MainActor
protocol AccountFeature: AnyObject, Sendable {
    /// Brings itself up to date. Runs beside the other features, and only while
    /// signed in. It is cancelled when iOS ends the background time.
    ///
    /// The account may change during any wait: what is written after one has to
    /// be checked against `AppModel.isCurrent` first.
    func update(_ connection: AppModel.Connection, _ moment: UpdateMoment) async

    /// Removes everything of the account from the phone. After this, nothing
    /// that still runs may write any of it again.
    func forgetAccount() async
}

enum UpdateMoment {
    /// Signed in, or the app came to the front.
    case active
    /// The app goes to the background: a few seconds, for what is already here.
    case leaving
    /// iOS woke the app: at most half a minute, and nobody is looking.
    case background
}

extension AppModel {
    /// Every feature there is. Tests leave them out.
    static func makeFeatures(_ app: AppModel) -> [any AccountFeature] {
        [
            CheckinNotifications(app),
            WidgetFeature(app),
            RunActivities(app),
            HealthFeature(app: app),
            app.uploads,
            SpotlightIndex(),
            CoachQuestions(app: app),
        ]
    }

    func feature<Feature: AccountFeature>(_ type: Feature.Type) -> Feature? {
        features.lazy.compactMap { $0 as? Feature }.first
    }
}
