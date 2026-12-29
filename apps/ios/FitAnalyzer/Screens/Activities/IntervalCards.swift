import FitAPI
import FitCore
import SwiftUI

/// Laps cut to a length, and ranges the athlete picked.
struct IntervalsCard: View {
    let model: RideIntervalsModel
    let onShow: (Interval) -> Void
    @State private var minutes = ""
    @State private var shown: Shown?
    @State private var toRemove: Interval?
    @FocusState private var isTyping: Bool

    private enum Shown: Hashable { case lap(Int), custom(Int) }

    private var hasLaps: Bool { model.lapCount >= 2 }

    var body: some View {
        let intervals = model.intervals
        if hasLaps || !intervals.custom.isEmpty || model.problem != nil {
            VStack(alignment: .leading, spacing: 12) {
                header
                if let problem = model.problem { saveProblem(problem) }
                if hasLaps { lengthField }
                if !intervals.laps.isEmpty {
                    rows(intervals.laps) { .lap($0.index) }
                } else if hasLaps, RideIntervals.seconds(minutes: intervals.minutes) > 0 {
                    note("No intervals found for this length")
                } else if hasLaps, intervals.custom.isEmpty {
                    note("Set an interval length to split laps into intervals")
                }
                if !intervals.custom.isEmpty {
                    Text("Custom intervals").font(.subheadline.weight(.semibold))
                    rows(intervals.custom, onRemove: { toRemove = $0 }) { .custom($0.index) }
                }
            }
            .card()
            .onChange(of: intervals.minutes, initial: true) { _, value in
                if !isTyping { minutes = value }
            }
            .alert(
                "Remove interval?", isPresented: Binding { toRemove != nil } set: { if !$0 { toRemove = nil } },
                presenting: toRemove
            ) { interval in
                Button("Remove", role: .destructive) {
                    shown = nil
                    model.removeCustom(interval)
                }
                Button("Cancel", role: .cancel) {}
            } message: { interval in
                Text("Custom interval \(interval.index + 1), starting at \(elapsedText(interval.startSeconds)).")
            }
        }
    }

    private var header: some View {
        HStack(alignment: .firstTextBaseline) {
            Text("Intervals").font(.headline).accessibilityAddTraits(.isHeader)
            if hasLaps {
                Text("\(model.lapCount - 1) \(model.lapCount == 2 ? "lap" : "laps") detected")
                    .font(.footnote).foregroundStyle(.secondary)
            }
        }
    }

    private var lengthField: some View {
        LabeledContent("Interval length") {
            HStack {
                TextField("—", text: $minutes)
                    .keyboardType(.decimalPad)
                    .multilineTextAlignment(.trailing)
                    .focused($isTyping)
                    .frame(minWidth: 44, maxWidth: 80)
                    .accessibilityLabel("Interval length in minutes")
                Text("min").foregroundStyle(.secondary)
            }
        }
        .frame(minHeight: 44)
        .disabled(!model.canEdit)
        .onChange(of: minutes) { _, value in
            guard isTyping else { return }
            shown = nil
            model.setMinutes(value)
        }
        .doneButton($isTyping)
    }

    private func saveProblem(_ problem: String) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Label("Intervals were not saved: \(problem)", systemImage: "exclamationmark.triangle.fill")
                .font(.footnote)
                .symbolRenderingMode(.multicolor)
            Spacer()
            Button("Retry") { model.retry() }.frame(minWidth: 44, minHeight: 44)
        }
    }

    private func note(_ text: String) -> some View {
        Text(text).font(.subheadline).foregroundStyle(.secondary)
    }

    private func rows(
        _ intervals: [Interval], onRemove: ((Interval) -> Void)? = nil, key: @escaping (Interval) -> Shown
    ) -> some View {
        VStack(spacing: 0) {
            ForEach(intervals, id: \.index) { interval in
                if interval.index > 0 { Divider() }
                HStack(spacing: 4) {
                    Button {
                        shown = key(interval)
                        onShow(interval)
                    } label: {
                        IntervalRow(interval: interval).contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint("Shows it in the chart")
                    .accessibilityAddTraits(shown == key(interval) ? .isSelected : [])
                    if let onRemove {
                        Button { onRemove(interval) } label: {
                            Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary)
                                .frame(width: 44, height: 44)
                        }
                        .buttonStyle(.plain)
                        .disabled(!model.canEdit)
                        .accessibilityLabel("Remove custom interval \(interval.index + 1)")
                    }
                }
                .padding(.horizontal, 8)
                .background(shown == key(interval) ? Color.accentColor.opacity(0.12) : .clear, in: .rect(cornerRadius: 8))
            }
        }
        .padding(.horizontal, -8)
    }
}

/// An interval in two lines, because eight columns do not fit a phone.
struct IntervalRow: View {
    let interval: Interval

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text("\(interval.index + 1)").foregroundStyle(.secondary).frame(minWidth: 18, alignment: .leading)
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline) {
                    Text(elapsedText(interval.duration)).fontWeight(.semibold)
                    Text("at \(elapsedText(interval.startSeconds))").foregroundStyle(.secondary)
                    Spacer(minLength: 8)
                    Text(text(interval.avgPower, "W")).fontWeight(.semibold)
                }
                Text(
                    "NP \(text(interval.normalizedPower, "W")) · \(text(interval.avgHeartRate, "bpm")) · "
                        + "\(text(interval.avgCadence, "rpm")) · NC \(text(interval.normalizedCadence, "rpm"))"
                )
                .font(.footnote)
                .foregroundStyle(.secondary)
            }
        }
        .font(.subheadline)
        .monospacedDigit()
        .padding(.vertical, 8)
        .frame(minHeight: 44)
        .accessibilityElement(children: .combine)
    }

    private func text(_ value: Double?, _ unit: String) -> String {
        value.map { "\(formatNumber($0)) \(unit)" } ?? "—"
    }
}

/// Finds efforts by power, to add them as custom intervals.
struct DetectionCard: View {
    let model: RideIntervalsModel
    @State private var isExpanded = false
    @State private var minPower = "200"
    @State private var minSeconds = "10"
    @State private var coasting = "5"
    @State private var search = IntervalSearch()
    @State private var found: [Interval]?
    @FocusState private var isTyping: Bool

    var body: some View {
        if model.hasPower {
            DisclosureGroup(isExpanded: $isExpanded) {
                content.padding(.top, 8)
            } label: {
                Text("Auto-detect intervals").font(.headline).foregroundStyle(Color.primary).frame(minHeight: 44)
            }
            .card()
            .task(id: [minPower, minSeconds, coasting]) {
                guard (try? await Task.sleep(for: .milliseconds(500))) != nil else { return }
                search = typed
            }
            .task(id: isExpanded ? search : nil) {
                guard isExpanded else { return }
                let result = await Self.run(search, model.records)
                if !Task.isCancelled { found = result }
            }
        }
    }

    @concurrent private static func run(_ search: IntervalSearch, _ records: [StoredRecord]) async -> [Interval] {
        search.intervals(in: records)
    }

    /// An unusable field keeps its last value.
    private var typed: IntervalSearch {
        func number(_ text: String) -> Double? { Double(jsPrefix: text.replacingOccurrences(of: ",", with: ".")) }
        return IntervalSearch(
            minPower: number(minPower)?.rounded(.towardZero) ?? search.minPower,
            minSeconds: number(minSeconds)?.rounded(.towardZero) ?? search.minSeconds,
            coastingSeconds: number(coasting).flatMap { $0 >= 0 ? $0 : nil } ?? search.coastingSeconds)
    }

    @ViewBuilder private var content: some View {
        VStack(alignment: .leading, spacing: 8) {
            field("Min power", $minPower, "W", .numberPad)
            field("Min duration", $minSeconds, "s", .numberPad)
            field("Coasting", $coasting, "s", .decimalPad)
            if let found {
                let available = found.filter { !model.isAdded($0) }
                if found.isEmpty {
                    Text("No intervals detected. Adjust min power or min duration.")
                        .font(.subheadline).foregroundStyle(.secondary)
                }
                if !available.isEmpty {
                    Button("Add all (\(available.count))", systemImage: "plus") { add(available) }
                        .buttonStyle(.bordered).controlSize(.large).font(.subheadline)
                        .disabled(!model.canEdit)
                }
                // Lazy: a low threshold finds hundreds in a long ride.
                LazyVStack(spacing: 0) {
                    ForEach(found, id: \.index) { interval in
                        if interval.index > 0 { Divider() }
                        row(interval)
                    }
                }
            } else {
                ProgressView().frame(maxWidth: .infinity)
            }
        }
        .doneButton($isTyping)
    }

    private func row(_ interval: Interval) -> some View {
        let isAdded = model.isAdded(interval)
        return Button { add([interval]) } label: {
            HStack {
                IntervalRow(interval: interval)
                Image(systemName: isAdded ? "checkmark" : "plus.circle")
                    .foregroundStyle(isAdded ? Color.secondary : .accentColor)
                    .frame(width: 32)
                    .accessibilityLabel(isAdded ? "Added" : "Add")
            }
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .disabled(isAdded || !model.canEdit)
    }

    private func field(
        _ label: String, _ text: Binding<String>, _ unit: String, _ keyboard: UIKeyboardType
    ) -> some View {
        LabeledContent(label) {
            HStack {
                TextField(label, text: text).keyboardType(keyboard).multilineTextAlignment(.trailing)
                    .focused($isTyping)
                    .frame(minWidth: 44, maxWidth: 80)
                Text(unit).foregroundStyle(.secondary).frame(width: 20, alignment: .leading)
            }
        }
        .font(.subheadline)
        .frame(minHeight: 44)
    }

    private func add(_ intervals: [Interval]) { model.add(intervals.map { [$0.startSeconds, $0.endSeconds] }) }
}

extension View {
    /// A way to put the keyboard away where it has no return key for it.
    func doneButton(_ isTyping: FocusState<Bool>.Binding) -> some View {
        toolbar {
            ToolbarItemGroup(placement: .keyboard) {
                if isTyping.wrappedValue {
                    Spacer()
                    Button("Done") { isTyping.wrappedValue = false }
                }
            }
        }
    }
}
