import FitAPI
import FitCore
import FitStore
import SwiftUI

/// The block the app manages in the ride's Strava description. Nothing is
/// written there without a tap; publishing by itself is a setting.
struct StravaDescriptionCard: View {
    let library: FitLibrary
    let activityId: String
    /// Loads again with the ride.
    let loadedAt: Date?

    @Environment(AppModel.self) private var app
    @State private var preview: StravaDescriptionPreview?
    @State private var loadProblem: String?
    @State private var outcome: StravaDescriptionOutcome?
    @State private var isBusy = false
    @State private var isEditing = false
    @State private var draft = ""
    @State private var asksToRemove = false
    @FocusState private var isTyping: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .firstTextBaseline) {
                    title
                    Spacer()
                    status
                }
                VStack(alignment: .leading, spacing: 2) {
                    title
                    status
                }
            }
            if let preview {
                content(preview)
            } else if let loadProblem {
                Text("Could not load the description. \(loadProblem)").font(.subheadline).foregroundStyle(.secondary)
                Button("Try again") { Task { await load() } }.frame(minHeight: 44)
            } else {
                ProgressView().frame(maxWidth: .infinity)
            }
        }
        .card()
        .task(id: loadedAt) { await load() }
        .alert("Remove block?", isPresented: $asksToRemove) {
            Button("Remove", role: .destructive) { run { try await library.removeStravaDescription(activityId) } }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("The block disappears from the ride on Strava. Your own text stays.")
        }
    }

    private var title: some View {
        Text("Strava description").font(.headline).accessibilityAddTraits(.isHeader)
    }

    @ViewBuilder private var status: some View {
        if let preview {
            Text(
                !preview.linked
                    ? "Matches on Strava at publish"
                    : preview.athleteEdited
                        ? "Edited on Strava" : preview.publishedAt != nil ? "Published" : "Not published"
            )
            .font(.footnote)
            .foregroundStyle(.secondary)
        }
    }

    @ViewBuilder private func content(_ preview: StravaDescriptionPreview) -> some View {
        if !preview.canWrite { reconnectHint(preview) }
        if let outcome { banner(outcome) }
        if isEditing {
            TextField("Description", text: $draft, axis: .vertical)
                .lineLimit(4...12)
                .font(.callout.monospaced())
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .focused($isTyping)
                .doneButton($isTyping)
                .padding(10)
                .background(.fill.quaternary, in: .rect(cornerRadius: 8))
            Text("Keep the [fit-analyzer] lines: they are how the block is found and updated later.")
                .font(.footnote).foregroundStyle(.secondary)
        } else {
            let text = preview.renderedText.map(displayedDescriptionBlock) ?? ""
            Text(text.isEmpty ? "Nothing to show yet" : text)
                .font(.callout)
                .foregroundStyle(text.isEmpty ? .secondary : .primary)
                .textSelection(.enabled)
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(.fill.quaternary, in: .rect(cornerRadius: 8))
        }
        VStack(alignment: .leading, spacing: 8) { actions(preview) }
            .buttonStyle(.bordered)
            .controlSize(.large)
            .font(.subheadline)
        Text("Mode: \(preview.mode.label) · your own text is kept").font(.footnote).foregroundStyle(.secondary)
    }

    @ViewBuilder private func actions(_ preview: StravaDescriptionPreview) -> some View {
        Button {
            publish()
        } label: {
            HStack(spacing: 8) {
                if isBusy { ProgressView().controlSize(.small) }
                Text(preview.publishedAt == nil ? "Publish to Strava" : "Update on Strava")
            }
        }
        .buttonStyle(.borderedProminent)
        .disabled(isBusy || !preview.canWrite || (preview.renderedText ?? "").isEmpty)
        ViewThatFits(in: .horizontal) {
            HStack { moreActions(preview) }
            VStack(alignment: .leading) { moreActions(preview) }
        }
    }

    @ViewBuilder private func moreActions(_ preview: StravaDescriptionPreview) -> some View {
        Button(isEditing ? "Cancel edit" : "Edit before publishing") {
            draft = preview.renderedText ?? ""
            outcome = nil
            isEditing.toggle()
        }
        .disabled(isBusy)
        if preview.publishedAt != nil {
            Button("Remove block", role: .destructive) { asksToRemove = true }
                .disabled(isBusy || !preview.canWrite)
        }
    }

    private func reconnectHint(_ preview: StravaDescriptionPreview) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Label(
                preview.connected
                    ? "Strava has not granted write access. Reconnect to publish descriptions."
                    : "Connect Strava before publishing a description.",
                systemImage: "lock.fill"
            )
            .font(.footnote)
            Button("Open More > Integrations") {
                app.router.open(.more)
                app.router.push(.more(.integrations))
            }
            .font(.footnote)
            .frame(minHeight: 44)
        }
    }

    private func banner(_ outcome: StravaDescriptionOutcome) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Label {
                Text(outcome.message)
            } icon: {
                switch outcome.tone {
                case .success: Image(systemName: "checkmark.circle.fill").foregroundStyle(Color.good)
                case .info: Image(systemName: "info.circle.fill").foregroundStyle(.secondary)
                case .error: Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(.orange)
                }
            }
            .font(.footnote)
            if outcome.needsForce {
                Button("Replace anyway") { publish(force: true) }
                    .buttonStyle(.bordered).controlSize(.large).font(.subheadline).disabled(isBusy)
            }
        }
    }

    private func load() async {
        do {
            preview = try await library.stravaDescription(activityId)
            loadProblem = nil
        } catch {
            if !Task.isCancelled { loadProblem = error.localizedDescription }
        }
    }

    private func publish(force: Bool = false) {
        let text = isEditing ? draft.trimmingCharacters(in: .whitespacesAndNewlines) : ""
        run {
            try await library.publishStravaDescription(activityId, text: text.isEmpty ? nil : text, force: force)
        }
    }

    /// Editing only ends when it worked, so that a refusal costs no text.
    private func run(_ action: @escaping () async throws -> StravaDescriptionPublishResponse) {
        guard !isBusy else { return }
        isBusy = true
        outcome = nil
        Task {
            do {
                let result = try await action()
                outcome = StravaDescriptionOutcome(result)
                if [.published, .removed].contains(result.status) { isEditing = false }
                await load()
            } catch {
                outcome = StravaDescriptionOutcome(tone: .error, message: error.localizedDescription)
            }
            isBusy = false
        }
    }
}

extension StravaDescriptionMode {
    fileprivate var label: String {
        switch self {
        case .compact: "Workout label"
        case .detailed: "Label + metrics"
        default: "Off"
        }
    }
}
