import FitAPI

/// How a sync or another action ended, in words for the athlete.
public struct ActionOutcome: Equatable, Sendable {
    public var message: String
    /// It did not, or not fully, work.
    public var isProblem: Bool

    public init(_ message: String, isProblem: Bool = false) {
        self.message = message
        self.isProblem = isProblem
    }
}

private func counts(_ counts: KeyValuePairs<String, Int?>) -> String {
    counts.compactMap { label, count in count.flatMap { $0 == 0 ? nil : "\($0) \(label)" } }.joined(separator: ", ")
}

extension SyncResult {
    public var outcome: ActionOutcome {
        let summary = counts(["imported": imported, "updated": updated, "skipped": skipped, "failed": failed])
        if rateLimited == true {
            return ActionOutcome(
                "The sync stopped early because of the provider's rate limit\(summary.isEmpty ? "" : " (\(summary))"). "
                    + "Sync again later to fetch the rest.", isProblem: true)
        }
        if let failed, failed > 0 {
            return ActionOutcome(
                "Not every ride could be synced: \(summary). Sync again to retry the failed ones.", isProblem: true)
        }
        return ActionOutcome(summary.isEmpty ? "No new rides found" : summary)
    }
}

extension IgpsportSyncResult {
    public var outcome: ActionOutcome {
        let summary = counts(["added": created, "updated": updated, "removed": removed, "unchanged": unchanged])
        var lines: [String] = []
        if !summary.isEmpty { lines.append("Workouts on iGPSPORT: \(summary).") }
        if !unsupported.isEmpty {
            lines.append(
                "Not sent to iGPSPORT, missing steps or targets it can use: \(unsupported.joined(separator: ", ")).")
        }
        if !errors.isEmpty { lines.append("Failed: \(errors.joined(separator: "; "))") }
        return ActionOutcome(
            lines.isEmpty ? "No structured rides planned in the next 7 days." : lines.joined(separator: " "),
            isProblem: !errors.isEmpty)
    }
}

extension IntervalsIcuSyncResult {
    public var outcome: ActionOutcome {
        var parts = counts([
            "rides imported": imported, "sessions imported": sessionsImported, "rides updated": updated,
            "sessions updated": sessionsUpdated,
        ])
        if parts.isEmpty, failed == 0 { parts = "Nothing new" }
        if skipped > 0 { parts += "\(parts.isEmpty ? "" : ", ")\(skipped) already known" }
        if failed > 0 { parts += "\(parts.isEmpty ? "" : ", ")\(failed) failed" }
        return ActionOutcome("\(parts).", isProblem: failed > 0)
    }
}

/// How far back an import from intervals.icu goes.
public enum BackfillRange {
    public static let options: [(days: Int, label: String)] = [
        (90, "Last 90 days"), (180, "Last 180 days"), (365, "Last year"), (730, "Last 2 years"),
        (1825, "Last 5 years"), (3650, "Last 10 years"),
    ]

    /// "the last 90 days", "the last year", "the last 2 years".
    public static func label(_ days: Int?) -> String {
        guard let days else { return "the last 90 days" }
        if days == 365 { return "the last year" }
        if days > 365, days % 365 == 0 { return "the last \(days / 365) years" }
        return "the last \(days) days"
    }
}

extension IntervalsIcuBackfill {
    /// Nil when no import was started.
    public var outcome: ActionOutcome? {
        let range = BackfillRange.label(days)
        let isStopped = ![.idle, .running, .done].contains(status)
        let lead: String
        switch status {
        case .idle: return nil
        case .running: lead = "Importing \(range)…"
        case .done: lead = "Imported \(range)."
        default: lead = "Import of \(range) stopped."
        }
        let failures = failed > 0 ? ", \(failed) failed" : ""
        return ActionOutcome(
            "\(lead) \(imported) imported\(failures)\(error.map { " — \($0)" } ?? "")", isProblem: isStopped)
    }
}
