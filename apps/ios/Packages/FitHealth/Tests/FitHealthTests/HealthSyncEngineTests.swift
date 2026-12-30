import FitAPI
import FitCore
import Foundation
import Testing

@testable import FitHealth

/// The server's side of the upload.
private actor Inbox {
    private(set) var bodies: [HealthSyncBody] = []
    private var failAt: Int?
    private var failure: (any Error)?
    private var isHeld = false
    private var held: [CheckedContinuation<Void, Never>] = []

    var days: [String] { bodies.flatMap(\.days).map(\.date) }

    func fail(_ error: any Error, after count: Int = 0) {
        failAt = bodies.count + count
        failure = error
    }
    func recover() { failAt = nil }
    func clear() { bodies = [] }
    func hold() { isHeld = true }
    func release() {
        isHeld = false
        held.forEach { $0.resume() }
        held = []
    }

    func receive(_ body: HealthSyncBody) async throws -> HealthSyncStatus {
        if let failAt, bodies.count >= failAt, let failure { throw failure }
        bodies.append(body)
        if isHeld { await withCheckedContinuation { held.append($0) } }
        try Task.checkCancellation()
        return HealthSyncStatus()
    }
}

struct HealthSyncEngineTests {
    private struct Broken: LocalizedError { var errorDescription: String? { "Broken" } }

    private let health = FakeHealth()
    private let inbox = Inbox()
    private let folder = URL.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
    private let engine: HealthSyncEngine

    init() { engine = Self.engine(health, folder) }

    private static func engine(
        _ health: FakeHealth, _ folder: URL, now: String = "2026-12-29 12:00", patience: Duration = .seconds(120)
    ) -> HealthSyncEngine {
        HealthSyncEngine(
            source: health, store: HealthSyncStore(folder: folder), zone: { berlin }, now: { at(now) }, patience: patience)
    }

    private func sync(_ engine: HealthSyncEngine? = nil) async -> HealthSyncEngine.Outcome {
        let inbox = inbox
        return await (engine ?? self.engine).sync { try await inbox.receive($0) }
    }

    /// One HRV value on each of the last days.
    private func addHistory(_ count: Int) async {
        for offset in 0..<count {
            await health.add(.hrv, 50, CalendarDay.adding(-offset, to: at("2026-12-29 08:00"), in: berlin))
        }
    }

    @Test func theFirstSyncSendsAYearInBatches() async throws {
        await addHistory(500)
        #expect(await sync() == .done)
        let days = await inbox.days
        #expect(days.count == 366)
        #expect(Set(days).count == 366)
        #expect(await inbox.bodies.allSatisfy { $0.days.count <= HealthSyncEngine.batchDays })
        // The newest first.
        #expect(await inbox.bodies.first?.days.last?.date == "2026-12-29")

        await inbox.clear()
        #expect(await sync() == .done)
        #expect(await inbox.bodies.isEmpty)
    }

    @Test func anInterruptedFirstSyncGoesOnWhereItWas() async throws {
        await addHistory(100)
        await inbox.fail(Broken(), after: 2)
        #expect(await sync() == .failed("Broken"))
        #expect(await inbox.days.count == 60)
        // Changes while it was interrupted.
        await health.add(.hrv, 70, at("2026-12-29 09:00"))

        await inbox.recover()
        await inbox.clear()
        // After a restart of the app.
        #expect(await sync(Self.engine(health, folder)) == .done)
        #expect(await inbox.days.count == 41)
        // An upload tells the server that it knows the newest workouts.
        #expect(await inbox.bodies.first?.days.last == HealthSyncDay(date: "2026-12-29", hrvMs: 60))
    }

    @Test func onlyWhatChangedIsSent() async throws {
        await addHistory(100)
        _ = await sync()
        await inbox.clear()
        await health.forgetQuestions()

        await health.add(.weight, 70, at("2026-11-02 08:00"))
        #expect(await sync() == .done)
        #expect(await inbox.bodies == [HealthSyncBody(days: [HealthSyncDay(date: "2026-11-02", hrvMs: 50, weightKg: 70)])])
        // That day and the last ones, not the weeks between.
        #expect(await health.askedSleep.count == 2)
    }

    @Test func aFailedUploadIsRepeated() async throws {
        await addHistory(3)
        _ = await sync()
        await inbox.clear()
        await health.add(.weight, 70, at("2026-11-02 08:00"))
        await inbox.fail(Broken())
        #expect(await sync() == .failed("Broken"))
        await inbox.recover()
        #expect(await sync() == .done)
        #expect(await inbox.days == ["2026-11-02"])
    }

    @Test func aDeletedSampleChangesItsDay() async throws {
        await addHistory(100)
        let wrong = await health.add(.hrv, 150, at("2026-11-02 09:00"))
        _ = await sync()
        await inbox.clear()
        await health.delete(.hrv, wrong)
        #expect(await sync() == .done)
        #expect(await inbox.bodies == [HealthSyncBody(days: [HealthSyncDay(date: "2026-11-02", hrvMs: 50)])])
    }

    @Test func heartRateThatComesLateIsSent() async throws {
        await health.add(slept("2026-12-28 23:00", "2026-12-29 07:00"))
        _ = await sync()
        await inbox.clear()
        await health.add(.heartRate, 48, at("2026-12-29 03:00"))
        #expect(await sync() == .done)
        #expect(await inbox.bodies.first?.days.first?.sleepHeartRate == 48)
    }

    @Test func workoutsComeAndGo() async throws {
        await addHistory(1)
        _ = await sync()
        await inbox.clear()
        let id = UUID()
        await health.add(
            WorkoutSample(
                id: id, sport: .run, start: at("2026-10-01 08:00"), end: at("2026-10-01 09:00"), activeSeconds: 3600,
                source: "watch"))
        _ = await sync()
        #expect(await inbox.bodies.flatMap(\.workouts).map(\.id) == [id.uuidString])
        await inbox.clear()
        _ = await sync()
        #expect(await inbox.bodies.isEmpty)
        await health.delete(.workouts, id)
        _ = await sync()
        #expect(await inbox.bodies == [HealthSyncBody(deletedWorkoutIds: [id.uuidString])])
    }

    @Test func manyWorkoutsAreSplit() async throws {
        for minute in 0..<1200 {
            let start = at("2026-12-28 00:00") + Double(minute) * 60
            await health.add(WorkoutSample(id: UUID(), sport: .run, start: start, end: start + 30, activeSeconds: 30, source: "watch"))
        }
        #expect(await sync() == .done)
        #expect(await inbox.bodies.map(\.workouts.count) == [500, 500, 200])
    }

    @Test func theDaysComeAfterTheWorkouts() async throws {
        await addHistory(1)
        for minute in 0..<600 {
            let start = at("2026-12-28 00:00") + Double(minute) * 60
            await health.add(
                WorkoutSample(id: UUID(), sport: .run, start: start, end: start + 30, activeSeconds: 30, source: "watch"))
        }
        _ = await sync()
        #expect(await inbox.bodies.map(\.workouts.count) == [500, 100])
        #expect(await inbox.bodies.map(\.days.count) == [0, 1])
        #expect(await inbox.bodies.first?.workouts.first?.startTime == "09:59")
    }

    @Test func theTwinOfAWorkoutTakesItsPlace() async throws {
        await addHistory(1)
        let copy = UUID()
        let original = UUID()
        func add(_ id: UUID, _ source: String, _ heartRate: Double?) async {
            await health.add(
                WorkoutSample(
                    id: id, sport: .run, start: at("2026-10-01 08:00"), end: at("2026-10-01 09:00"), activeSeconds: 0,
                    avgHeartRate: heartRate, source: source))
        }
        await add(copy, "app", nil)
        _ = await sync()
        await inbox.clear()
        // The better one comes later and replaces it.
        await add(original, "watch", 150)
        _ = await sync()
        #expect(await inbox.bodies.flatMap(\.workouts).map(\.id) == [original.uuidString])
        #expect(await inbox.bodies.flatMap(\.deletedWorkoutIds) == [copy.uuidString])
        await inbox.clear()
        await health.delete(.workouts, original)
        _ = await sync()
        #expect(await inbox.bodies.flatMap(\.workouts).map(\.id) == [copy.uuidString])
        #expect(await inbox.bodies.flatMap(\.deletedWorkoutIds) == [original.uuidString])
    }

    @Test func aQuietDayIsReportedOnce() async throws {
        await addHistory(1)
        _ = await sync()
        await inbox.clear()
        let nextDay = Self.engine(health, folder, now: "2026-12-30 12:00")
        #expect(await sync(nextDay) == .done)
        #expect(await sync(nextDay) == .done)
        #expect(await inbox.bodies == [HealthSyncBody()])
    }

    @Test func nothingIsSentWithoutData() async throws {
        #expect(await sync() == .nothingFound)
        #expect(await inbox.bodies.isEmpty)
        // Allowed later, the past comes along.
        await addHistory(40)
        #expect(await sync() == .done)
        #expect(await inbox.days.count == 40)
    }

    @Test func aLockedPhoneChangesNothing() async throws {
        await addHistory(3)
        await health.fail(.locked)
        #expect(await sync() == .locked)
        await health.fail(nil)
        #expect(await sync() == .done)
        await health.add(.weight, 70, at("2026-11-02 08:00"))
        await health.fail(.locked)
        #expect(await sync() == .locked)
        await health.fail(nil)
        await inbox.clear()
        #expect(await sync() == .done)
        #expect(await inbox.days == ["2026-11-02"])
    }

    @Test func manyTriggersMakeOneMoreSync() async throws {
        await addHistory(1)
        await inbox.hold()
        async let first = sync()
        try await until { await !inbox.bodies.isEmpty }
        await health.add(.weight, 70, at("2026-12-29 08:00"))
        let more = (0..<5).map { _ in Task { await sync() } }
        try await Task.sleep(for: .milliseconds(50))
        await inbox.release()
        #expect(await first == .done)
        for task in more { #expect(await task.value == .done) }
        #expect(await inbox.bodies.count == 2)
    }

    @Test func cancellingTheOnlyCallerStopsIt() async throws {
        await addHistory(100)
        await inbox.hold()
        let task = Task { await sync() }
        try await until { await !inbox.bodies.isEmpty }
        task.cancel()
        #expect(await task.value == .interrupted)
        await inbox.release()
        // It can be asked again, even while the last one still ends.
        #expect(await sync() == .done)
        #expect(await Set(inbox.days).count == 100)
    }

    @Test func aSyncThatStandsStillIsGivenUp() async throws {
        await addHistory(1)
        await inbox.hold()
        let engine = Self.engine(health, folder, patience: .milliseconds(50))
        let stuck = Task { await sync(engine) }
        try await until { await !inbox.bodies.isEmpty }
        try await Task.sleep(for: .milliseconds(100))
        let next = Task { await sync(engine) }
        #expect(await stuck.value == .interrupted)
        try await until { await inbox.bodies.count == 2 }
        await inbox.release()
        #expect(await next.value == .done)
    }

    @Test func aResetForgetsEverythingEvenDuringASync() async throws {
        await addHistory(100)
        await inbox.hold()
        let task = Task { await sync() }
        try await until { await !inbox.bodies.isEmpty }
        // It does not wait for the upload that still hangs.
        await engine.reset()
        #expect(await task.value == .interrupted)
        await inbox.release()
        try await Task.sleep(for: .milliseconds(50))
        #expect(((try? FileManager.default.contentsOfDirectory(atPath: folder.path())) ?? []) == [])

        await inbox.clear()
        #expect(await sync() == .done)
        #expect(await inbox.days.count == 100)
    }

    // MARK: - Deleted samples

    private let old = "2026-11-02"

    /// Two values on an old day, both sent.
    private func sendWeight() async -> UUID {
        await health.add(.hrv, 50, at("\(old) 08:00"))
        let wrong = await health.add(.weight, 120, at("\(old) 08:00"))
        _ = await sync()
        await inbox.clear()
        return wrong
    }

    private var withoutWeight: [HealthSyncBody] {
        [HealthSyncBody(days: [HealthSyncDay(date: old, hrvMs: 50, cleared: [.weightKg])])]
    }

    @Test func aDeletedValueIsClearedOnce() async throws {
        let wrong = await sendWeight()
        await health.delete(.weight, wrong)
        #expect(await sync() == .done)
        #expect(await inbox.bodies == withoutWeight)
        await inbox.clear()
        #expect(await sync() == .done)
        #expect(await inbox.bodies.isEmpty)

        // The same value again is new to the server.
        await health.add(.weight, 120, at("\(old) 08:00"))
        _ = await sync()
        #expect(await inbox.bodies == [HealthSyncBody(days: [HealthSyncDay(date: old, hrvMs: 50, weightKg: 120)])])
    }

    @Test func aDayThatBecameEmptyIsSent() async throws {
        await addHistory(1)
        let wrong = await health.add(.weight, 120, at("\(old) 08:00"))
        _ = await sync()
        await inbox.clear()
        await health.delete(.weight, wrong)
        _ = await sync()
        #expect(await inbox.bodies == [HealthSyncBody(days: [HealthSyncDay(date: old, cleared: [.weightKg])])])
        await inbox.clear()
        _ = await sync()
        #expect(await inbox.bodies.isEmpty)
    }

    @Test func aHiddenValueIsNotCleared() async throws {
        await addHistory(1)
        let today = await health.add(.weight, 70, at("2026-12-29 08:00"))
        let other = await sendWeight()
        await health.hide(.weight)
        // Another kind has a deletion, and today is looked at every time.
        await health.delete(.hrv, await health.add(.hrv, 90, at("\(old) 09:00")))
        #expect(await sync() == .done)
        #expect(await inbox.bodies.isEmpty)

        // The app still knows that the server has them.
        await health.hide()
        await health.delete(.weight, today)
        await health.delete(.weight, other)
        _ = await sync()
        #expect(await inbox.bodies.flatMap(\.days).map(\.cleared) == [[.weightKg], [.weightKg]])
    }

    @Test func oneThermometerDoesNotClearTheOther() async throws {
        for day in 10...12 { await health.addWrist(NightlyValue(end: at("2026-11-\(day) 07:00"), value: 35)) }
        let fever = await health.add(.bodyTemperature, 39, at("\(old) 08:00"))
        _ = await sync()
        await inbox.clear()
        await health.hide(.wristTemperature)
        await health.delete(.bodyTemperature, fever)
        _ = await sync()
        #expect(await inbox.bodies.isEmpty)
    }

    @Test func aFailedUploadKeepsTheDeletion() async throws {
        let wrong = await sendWeight()
        await health.delete(.weight, wrong)
        await inbox.fail(Broken())
        #expect(await sync() == .failed("Broken"))
        #expect(await sync() == .failed("Broken"))
        await inbox.recover()
        // After a restart, and even if Apple Health now tells nothing.
        await health.hide(.weight)
        #expect(await sync(Self.engine(health, folder)) == .done)
        #expect(await inbox.bodies == withoutWeight)
    }

    @Test func anInterruptedPlanKeepsItsDeletionsAndTakesNewOnes() async throws {
        let night = await health.add(.restingHeartRate, 50, at("2026-10-01 08:00"))
        let wrong = await sendWeight()
        await addHistory(50)
        await health.delete(.weight, wrong)
        await inbox.fail(Broken(), after: 1)
        #expect(await sync() == .failed("Broken"))
        #expect(try HealthSyncStore(folder: folder).load().plan?.cleared == [old: [.weightKg]])
        await inbox.recover()
        await inbox.clear()
        await health.delete(.restingHeartRate, night)
        #expect(await sync() == .done)
        let cleared = await inbox.bodies.flatMap(\.days).filter { $0.cleared != nil }
        #expect(cleared.map(\.date) == ["2026-10-01", old])
        #expect(cleared.map(\.cleared) == [[.restingHeartRate], [.weightKg]])
        #expect(try HealthSyncStore(folder: folder).load().plan == nil)
    }

    @Test func aValueThatCameBackIsNotCleared() async throws {
        let wrong = await sendWeight()
        await health.delete(.weight, wrong)
        await inbox.fail(Broken())
        _ = await sync()
        await inbox.recover()
        await health.add(.weight, 70, at("\(old) 09:00"))
        _ = await sync()
        #expect(await inbox.bodies == [HealthSyncBody(days: [HealthSyncDay(date: old, hrvMs: 50, weightKg: 70)])])
    }

    @Test func theHeartRatesGoWithTheNight() async throws {
        await health.add(slept("2026-11-01 23:00", "2026-11-02 07:00"))
        await health.add(.heartRate, 48, at("2026-11-02 03:00"))
        await health.add(.heartRate, 55, at("2026-11-02 07:10"))
        _ = await sync()
        #expect(await inbox.bodies.first?.days.first?.morningHeartRate == 55)
        await inbox.clear()
        await health.deleteSleep(endingAt: at("2026-11-02 07:00"))
        _ = await sync()
        #expect(
            await inbox.bodies == [
                HealthSyncBody(days: [HealthSyncDay(date: old, cleared: [.sleep, .sleepHeartRate, .morningHeartRate])])
            ])
    }

    @Test func startingOverSendsEverythingAndTheDeletions() async throws {
        await addHistory(40)
        let run = UUID()
        await health.add(
            WorkoutSample(
                id: run, sport: .run, start: at("2026-10-01 08:00"), end: at("2026-10-01 09:00"), activeSeconds: 0,
                source: "watch"))
        let wrong = await sendWeight()
        await health.delete(.weight, wrong)
        await engine.startOver()
        // One batch at a time, also when it is interrupted.
        await inbox.fail(Broken(), after: 1)
        #expect(await sync() == .failed("Broken"))
        await inbox.recover()
        #expect(await sync(Self.engine(health, folder)) == .done)
        let days = await inbox.bodies.flatMap(\.days)
        #expect(Set(days.map(\.date)).count == 41)
        #expect(days.filter { $0.cleared != nil } == withoutWeight[0].days)
        #expect(await inbox.bodies.flatMap(\.workouts).map(\.id) == [run.uuidString])

        await inbox.clear()
        #expect(await sync() == .done)
        #expect(await inbox.bodies.isEmpty)
    }

    @Test func startingOverKeepsADeletionThatWaits() async throws {
        let wrong = await sendWeight()
        await health.delete(.weight, wrong)
        await inbox.fail(Broken())
        _ = await sync()
        await inbox.recover()
        await engine.startOver()
        _ = await sync()
        #expect(await inbox.bodies.flatMap(\.days) == withoutWeight[0].days)
    }

    @Test func startingOverWithoutPermissionSaysSoAndClearsNothing() async throws {
        _ = await sendWeight()
        await health.hide(.hrv, .weight)
        await engine.startOver()
        #expect(await sync() == .nothingFound)
        #expect(await inbox.bodies.isEmpty)
    }

    @Test func aResetForgetsDeletionsToo() async throws {
        let wrong = await sendWeight()
        await health.delete(.weight, wrong)
        await engine.reset()
        // Nothing to start over from, and nothing is written.
        await engine.startOver()
        #expect(((try? FileManager.default.contentsOfDirectory(atPath: folder.path())) ?? []) == [])
        _ = await sync()
        #expect(await inbox.bodies == [HealthSyncBody(days: [HealthSyncDay(date: old, hrvMs: 50)])])
    }

    @Test func theStateOfAnEarlierVersionLoads() async throws {
        let wrong = await health.add(.weight, 120, at("\(old) 08:00"))
        // Written by hand: "MQ==" is the place after one change.
        let saved = """
            {"anchors":["weight","MQ=="],"hasSentWorkouts":false,"preferredWorkouts":{},"lastUpload":"2026-12-29",
            "sent":{"\(old)":{"date":"\(old)","weightKg":120}},
            "plan":{"days":["2026-11-01"],"workoutDays":[],"deletedWorkouts":[],"anchors":["weight","MQ=="],"total":40}}
            """
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try Data(saved.utf8).write(to: folder.appending(path: "health-sync.json"))
        #expect(try HealthSyncStore(folder: folder).load().plan?.days == ["2026-11-01"])
        await health.delete(.weight, wrong)
        _ = await sync()
        #expect(await inbox.bodies == [HealthSyncBody(days: [HealthSyncDay(date: old, cleared: [.weightKg])])])
    }

    private func until(_ condition: () async -> Bool) async throws {
        for _ in 0..<1000 {
            if await condition() { return }
            try await Task.sleep(for: .milliseconds(5))
        }
        Issue.record("It did not happen")
    }
}
