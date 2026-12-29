import FitCore
import FitStore
import Foundation
import Testing

@testable import FitAnalyzer

@MainActor
struct ScreenModelTests {
    private struct Broken: Error {}

    /// Lets a request wait until the test says so.
    @MainActor private final class Gate {
        private var waiting: [CheckedContinuation<Void, Never>] = []
        private var isOpen = false
        func wait() async { if !isOpen { await withCheckedContinuation { waiting.append($0) } } }
        func open() {
            isOpen = true
            waiting.forEach { $0.resume() }
            waiting = []
        }
    }

    @Test func aRefreshThatOverlapsAWriteIsNotShown() async throws {
        let model = ScreenModel<String>()
        let gate = Gate()
        var answers = ["old", "new"]
        let source = ScreenSource<String>(cached: { nil }) {
            let answer = answers.removeFirst()
            await gate.wait()
            return Cached(value: answer, updatedAt: .now)
        }
        let refresh = Task { await model.refresh(source) }
        while answers.count == 2 { await Task.yield() }
        try await model.write { Cached(value: "written", updatedAt: .now) }
        #expect(model.value == "written")
        gate.open()
        await refresh.value
        #expect(model.value == "new")
        #expect(answers.isEmpty)
    }

    @Test func aFailedWriteKeepsTheContent() async throws {
        let model = ScreenModel<String>()
        try await model.write { Cached(value: "a", updatedAt: .now) }
        await #expect(throws: Broken.self) { try await model.write { throw Broken() } }
        #expect(model.value == "a")
    }
}

@MainActor
struct ActionRunnerTests {
    private func finish(_ runner: ActionRunner) async { while runner.isBusy { await Task.yield() } }

    @Test func reportsHowAnActionEnded() async {
        let runner = ActionRunner()
        runner.run("a") { ActionOutcome("Saved.") }
        #expect(runner.holdsScreen)
        await finish(runner)
        #expect(runner.success == "Saved.")
        #expect(!runner.holdsScreen)

        runner.run("a") { ActionOutcome("Half done.", isProblem: true) }
        await finish(runner)
        #expect(runner.success == nil)
        #expect(runner.problem == "Half done.")

        runner.run("a") { throw URLError(.notConnectedToInternet) }
        await finish(runner)
        #expect(runner.problem != nil)
    }

    @Test func doesNotStartTwice() async {
        let runner = ActionRunner()
        var runs = 0
        for _ in 0..<3 {
            runner.run("sync", mayLeave: true) {
                runs += 1
                return nil
            }
        }
        #expect(!runner.holdsScreen)
        await finish(runner)
        #expect(runs == 1)
    }
}
