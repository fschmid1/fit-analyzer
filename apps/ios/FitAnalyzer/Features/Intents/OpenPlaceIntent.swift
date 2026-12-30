import AppIntents

enum AppPlace: String, AppEnum {
    case activities, plan, coach, inbox, more

    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Place"
    static let caseDisplayRepresentations: [AppPlace: DisplayRepresentation] = [
        .activities: "Activities", .plan: "Plan", .coach: "Coach", .inbox: "Inbox", .more: "More",
    ]

    var link: DeepLink {
        switch self {
        case .activities: .activities
        case .plan: .plan(date: nil)
        case .coach: .coach
        case .inbox: .inbox
        case .more: .more
        }
    }
}

struct OpenPlaceIntent: AppIntent {
    static let title: LocalizedStringResource = "Open a place"
    static let description = IntentDescription("Opens one of the tabs of FIT Analyzer.")
    static let authenticationPolicy = IntentAuthenticationPolicy.requiresAuthentication
    static let openAppWhenRun = true

    @Parameter(title: "Place", default: .plan)
    var place: AppPlace

    static var parameterSummary: some ParameterSummary { Summary("Open \(\.$place)") }

    @MainActor
    func perform() async throws -> some IntentResult {
        let app = AppModel.shared
        // Before the check: it is still the place shown after a sign-in.
        app.router.open(place.link)
        _ = try await app.connectionForIntent()
        return .result()
    }
}
