import FitAPI
import FitCore
import SwiftUI

/// The inside of a tool card for a payload the app can read.
struct ToolDisplayView: View {
    let display: ToolDisplay

    var body: some View {
        content.font(.footnote).frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder private var content: some View {
        switch display {
        case .trainingLoad(let load): TrainingLoadView(load: load)
        case .powerCurve(let curve): PowerCurveView(curve: curve)
        case .weather(let weather): WeatherView(weather: weather)
        case .zoneAnalysis(let analysis): ZoneAnalysisView(analysis: analysis)
        case .activityLookup(let ride): ActivityLookupView(ride: ride)
        case .eventCountdown(let event): EventCountdownView(event: event)
        case .trend(let trend): TrendView(trend: trend)
        case .workout(let workout): WorkoutView(workout: workout)
        case .cardiacDrift(let drift): CardiacDriftView(drift: drift)
        case .rideRecommendation(let ride): RideRecommendationView(ride: ride)
        case .highlight(let highlight): HighlightView(highlight: highlight)
        case .profile(let profile): ProfileUpdateView(profile: profile)
        case .zones(let zones): ZonesView(zones: zones)
        case .zonesReset: Text("Zones reset to derived defaults")
        case .planSync(let sync): PlanChangesView(title: "Training plan synced", targets: sync.targets, errors: sync.errors)
        case .planRemoval(let removal): PlanChangesView(title: "Planned workouts removed", targets: removal.targets)
        }
    }
}

/// Key numbers side by side, as many as fit.
struct ToolFactGrid: View {
    let facts: [ToolFact]

    var body: some View {
        LazyVGrid(
            columns: [GridItem(.adaptive(minimum: 84), spacing: 12, alignment: .topLeading)], alignment: .leading,
            spacing: 8
        ) {
            ForEach(facts) { fact in
                VStack(alignment: .leading, spacing: 1) {
                    Text(fact.name).font(.caption).foregroundStyle(.secondary)
                    Text(fact.value).fontWeight(.medium).monospacedDigit()
                }
                .accessibilityElement(children: .combine)
            }
        }
    }
}

/// A name on the left and its value on the right.
struct ToolRow: View {
    let name: String
    let value: String

    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            Text(name)
            Spacer(minLength: 12)
            Text(value).foregroundStyle(.secondary).monospacedDigit()
        }
        .accessibilityElement(children: .combine)
    }
}

/// Opens the ride a card is about, unless it is the one on screen.
struct OpenRideButton: View {
    let activityId: String?
    var title: LocalizedStringKey = "Open ride"
    var beforeOpening: () -> Void = {}
    @Environment(AppModel.self) private var app

    var body: some View {
        if let activityId, app.router[path: app.router.tab].last != .activity(activityId) {
            Button {
                beforeOpening()
                app.router.push(.activity(activityId))
            } label: {
                Label(title, systemImage: "arrow.up.right").frame(minHeight: 44).contentShape(.rect)
            }
            .buttonStyle(.borderless)
        }
    }
}
