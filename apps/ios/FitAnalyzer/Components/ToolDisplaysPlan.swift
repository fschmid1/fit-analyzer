import FitCore
import SwiftUI

struct ProfileUpdateView: View {
    let profile: ProfileUpdateDisplay

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            ForEach(profile.items, id: \.self) { Text($0) }
        }
    }
}

struct ZonesView: View {
    let zones: ZonesDisplay

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            section("Power", zones.power)
            section("Heart rate", zones.heartRate)
        }
    }

    @ViewBuilder private func section(_ title: LocalizedStringKey, _ zones: [ToolFact]) -> some View {
        if !zones.isEmpty {
            VStack(alignment: .leading, spacing: 4) {
                Text(title).fontWeight(.medium)
                ForEach(zones.indices, id: \.self) { ToolRow(name: zones[$0].name, value: zones[$0].value) }
            }
        }
    }
}

/// What a sync or a removal did to the planned workouts, per calendar.
struct PlanChangesView: View {
    let title: LocalizedStringKey
    let targets: [PlanTargetChanges]
    var errors: [String] = []

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(title).fontWeight(.medium)
            ForEach(targets.indices, id: \.self) { index in
                let target = targets[index]
                VStack(alignment: .leading, spacing: 6) {
                    Text([target.name, target.summary].compactMap { $0 }.joined(separator: " · "))
                        .foregroundStyle(.secondary)
                    ForEach(target.changes.indices, id: \.self) { index in
                        let change = target.changes[index]
                        ForEach(change.rows.indices, id: \.self) { row(change.kind, change.rows[$0]) }
                    }
                    problems(target.errors)
                }
            }
            problems(errors)
        }
    }

    private func row(_ kind: PlanChange.Kind, _ text: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Image(systemName: icon(kind)).foregroundStyle(color(kind)).accessibilityLabel(kind.rawValue)
            Text(text).strikethrough(kind == .removed)
                .foregroundStyle(kind == .removed ? .secondary : .primary)
        }
        .monospacedDigit()
        .accessibilityElement(children: .combine)
    }

    private func problems(_ errors: [String]) -> some View {
        ForEach(errors.indices, id: \.self) { index in
            Label(errors[index], systemImage: "exclamationmark.triangle").foregroundStyle(.red)
        }
    }

    private func icon(_ kind: PlanChange.Kind) -> String {
        switch kind {
        case .added: "plus.circle.fill"
        case .updated: "arrow.triangle.2.circlepath.circle.fill"
        case .overwritten: "exclamationmark.circle.fill"
        case .removed: "minus.circle.fill"
        }
    }

    private func color(_ kind: PlanChange.Kind) -> Color {
        switch kind {
        case .added: .good
        case .updated: .power
        case .overwritten: .interval
        case .removed: .secondary
        }
    }
}
