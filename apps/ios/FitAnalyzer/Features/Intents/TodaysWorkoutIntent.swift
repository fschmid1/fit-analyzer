import AppIntents
import FitAPI
import FitCore
import FitStore
import SwiftUI

struct TodaysWorkoutIntent: AppIntent {
    static let title: LocalizedStringResource = "Today's workout"
    static let description = IntentDescription("Says what your training plan has for today.")
    /// Also with the app's own lock in mind: a locked phone shows nothing.
    static let authenticationPolicy = IntentAuthenticationPolicy.requiresAuthentication

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog & ShowsSnippetView {
        let answer = try await TodaysAnswer(library: AppModel.shared.connectionForIntent().library)
        return .result(dialog: "\(answer.text)") { TodaySnippet(answer: answer) }
    }
}

/// The plan for today from the server, or the saved one when it does not
/// answer soon.
struct TodaysAnswer {
    let plan: TodaysWorkouts
    /// When a saved plan was loaded.
    let savedAt: Date?

    init(library: FitLibrary, limit: Duration = .seconds(8)) async throws {
        do {
            plan = TodaysWorkouts(try await within(limit) { try await library.refreshPlan() }.value)
            savedAt = nil
        } catch where error.isSignedOut {
            throw IntentProblem.signedOut
        } catch {
            guard let saved = await library.cached(.plan) else {
                let reason = error is CancellationError ? "The server did not answer." : error.localizedDescription
                throw IntentProblem("Could not load your plan. \(reason)")
            }
            plan = TodaysWorkouts(saved.value, isSaved: true)
            savedAt = saved.updatedAt
        }
    }

    var text: String { [plan.text(), note].compactMap(\.self).joined(separator: " ") }

    var note: String? {
        savedAt.map { "The server did not answer; this plan is from \($0.formatted(.relative(presentation: .named)))." }
    }
}

private struct TodaySnippet: View {
    let answer: TodaysAnswer

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if answer.plan.workouts.isEmpty {
                Text(answer.plan.isConnected ? "Nothing planned today" : "No calendar connected").font(.headline)
                if let next = answer.plan.next {
                    Text("Next: \(formatDay(next.date))").font(.subheadline).foregroundStyle(.secondary)
                    row(next)
                }
            } else {
                ForEach(answer.plan.workouts) { row($0) }
            }
            if let note = answer.note { Text(note).font(.caption).foregroundStyle(.secondary) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding()
    }

    private func row(_ workout: PlanWorkout) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: workout.sport.icon).font(.title2).foregroundStyle(workout.sport.color).frame(minWidth: 32)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(workout.focus).font(.headline)
                Text("\(workout.startTime) · \(formatMinutes(workout.durationMinutes)) · \(workout.sport.label)")
                    .font(.subheadline).foregroundStyle(.secondary)
                if let description = workout.description, !description.isEmpty {
                    Text(description).font(.footnote).lineLimit(4)
                }
            }
        }
        .accessibilityElement(children: .combine)
    }
}
