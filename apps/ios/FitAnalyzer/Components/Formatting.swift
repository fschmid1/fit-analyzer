import FitCore
import Foundation
import SwiftUI

/// A calendar day the server sends as YYYY-MM-DD, without a timezone.
func formatDay(_ day: String) -> String {
    let style = Date.FormatStyle(date: .abbreviated, time: .omitted).weekday(.abbreviated)
    return PlanDay.formatted(String(day.prefix(10)), style)
}

func formatDuration(seconds: Double) -> String {
    Duration.seconds(seconds).formatted(.units(allowed: [.hours, .minutes], width: .narrow))
}

func formatDistance(_ kilometers: Double) -> String {
    Measurement(value: kilometers, unit: UnitLength.kilometers)
        .formatted(
            .measurement(
                width: .abbreviated, usage: .asProvided, numberFormatStyle: .number.precision(.fractionLength(0...1))))
}
