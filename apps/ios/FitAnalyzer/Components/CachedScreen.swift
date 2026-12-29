import FitAPI
import FitStore
import SwiftUI

/// Where a screen's content comes from: the cache at once, then the server.
struct ScreenSource<Value: Sendable> {
    var cached: @MainActor () async -> Cached<Value>?
    var refresh: @MainActor () async throws -> Cached<Value>
}

/// What a screen shows and how fresh it is. A failed refresh keeps the content.
@MainActor @Observable
final class ScreenModel<Value: Sendable> {
    private(set) var value: Value?
    private(set) var updatedAt: Date?
    /// Why the last refresh failed.
    private(set) var problem: String?
    private(set) var lastRefresh: Date?
    /// Goes up when a write starts and when it ends.
    @ObservationIgnored private var writes = 0

    func open(_ source: ScreenSource<Value>) async {
        if let cached = await source.cached() { show(cached) }
        await refresh(source)
    }

    func refresh(_ source: ScreenSource<Value>) async {
        lastRefresh = .now
        do {
            var startedAt = writes
            var fresh = try await source.refresh()
            // An answer that overlapped a write may be from before it.
            while startedAt != writes {
                startedAt = writes
                fresh = try await source.refresh()
            }
            show(fresh)
            problem = nil
        } catch is CancellationError {
            lastRefresh = nil
        } catch let error as URLError where error.code == .cancelled {
            lastRefresh = nil
        } catch APIError.signedOut {
            // The root view asks for a new sign-in; the content stays.
            problem = value == nil ? APIError.signedOut.localizedDescription : nil
        } catch let error as APIError where error.status == 404 {
            value = nil
            problem = error.localizedDescription
        } catch {
            problem = error.localizedDescription
        }
    }

    /// Sends a change and shows what the server made of it. A failed one is the
    /// caller's to report; the content stays.
    func write(_ send: () async throws -> Cached<Value>) async throws {
        writes += 1
        defer { writes += 1 }
        show(try await send())
        problem = nil
    }

    private func show(_ cached: Cached<Value>) {
        value = cached.value
        updatedAt = cached.updatedAt
    }
}

struct EmptyNote {
    var title: String
    var icon: String
    var detail: String?
}

/// Shows cached content at once and refreshes it: when it appears, after a new
/// sign-in, when the app comes back to the front, and on pull to refresh.
struct CachedScreen<Value: Sendable, Content: View>: View {
    let source: ScreenSource<Value>
    /// For a screen that also writes, or refreshes at its own times.
    var shared: ScreenModel<Value>?
    /// What to say instead of the content, or nil to show it.
    var empty: (Value) -> EmptyNote? = { _ in nil }
    @ViewBuilder let content: (Value) -> Content

    @Environment(AppModel.self) private var app
    @Environment(\.scenePhase) private var scenePhase
    @State private var own = ScreenModel<Value>()

    private var model: ScreenModel<Value> { shared ?? own }

    private static var staleAfter: TimeInterval { 60 }

    var body: some View {
        screen
            .safeAreaInset(edge: .bottom) { offlineNote }
            .refreshable { await reload() }
            .task(id: app.signIns) { await model.open(source) }
            .onChange(of: scenePhase) { _, phase in
                guard phase == .active, (model.lastRefresh ?? .distantPast) < .now - Self.staleAfter else { return }
                Task { await model.refresh(source) }
            }
    }

    @ViewBuilder private var screen: some View {
        if let value = model.value {
            if let note = empty(value) {
                List {}
                    .overlay {
                        ContentUnavailableView(
                            note.title, systemImage: note.icon, description: note.detail.map { Text($0) })
                    }
            } else {
                content(value)
            }
        } else if let problem = model.problem {
            ContentUnavailableView {
                Label("Could not load this", systemImage: "exclamationmark.triangle")
            } description: {
                Text(problem)
            } actions: {
                Button("Try again") { Task { await reload() } }
            }
        } else {
            ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    @ViewBuilder private var offlineNote: some View {
        if model.value != nil, let problem = model.problem, let updatedAt = model.updatedAt {
            OfflineNote(problem: problem, updatedAt: updatedAt)
        }
    }

    /// In its own task: SwiftUI cancels a refresh action when the view it
    /// belongs to is rebuilt, which showing the result does.
    private func reload() async {
        await Task { await model.refresh(source) }.value
    }
}

/// Says that the content above is old, and why.
struct OfflineNote: View {
    let problem: String
    let updatedAt: Date

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("Not up to date. Last update \(updatedAt.formatted(.relative(presentation: .named))).")
            Text(problem).foregroundStyle(.secondary)
        }
        .font(.footnote)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal)
        .padding(.vertical, 8)
        .background(.bar)
        .accessibilityElement(children: .combine)
    }
}
