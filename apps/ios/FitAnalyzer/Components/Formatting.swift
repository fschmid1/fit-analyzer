import Foundation
import SwiftUI

/// A calendar day the server sends as YYYY-MM-DD, without a timezone.
func formatDay(_ day: String) -> String {
    let utc = Date.ISO8601FormatStyle(timeZone: .gmt).year().month().day()
    guard let date = try? Date(String(day.prefix(10)), strategy: utc) else { return day }
    var style = Date.FormatStyle(date: .abbreviated, time: .omitted).weekday(.abbreviated)
    style.timeZone = .gmt
    return date.formatted(style)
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
