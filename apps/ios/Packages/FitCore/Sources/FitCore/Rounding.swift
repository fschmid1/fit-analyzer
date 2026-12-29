import Foundation

extension Double {
    /// Rounds like JavaScript's `Math.round`, so that the app and the web app
    /// show the same number: halves go up, also below zero.
    public var jsRounded: Double { (self + 0.5).rounded(.down) }

    /// Like `Math.round(value * 10 ** places) / 10 ** places`.
    public func jsRounded(places: Int) -> Double {
        let factor = pow(10, Double(places))
        return (self * factor).jsRounded / factor
    }
}
