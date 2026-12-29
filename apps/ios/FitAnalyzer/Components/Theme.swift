import SwiftUI
import UIKit

extension UIColor {
    convenience init(light: Int, dark: Int) {
        self.init { $0.userInterfaceStyle == .dark ? UIColor(hex: dark) : UIColor(hex: light) }
    }

    private convenience init(hex: Int) {
        self.init(
            red: CGFloat(hex >> 16 & 0xFF) / 255, green: CGFloat(hex >> 8 & 0xFF) / 255,
            blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
    }
}

/// Colours of data. Neighbours in this order stay apart for colour-blind
/// readers in both appearances, so a chart takes them from the front and never
/// more than three where the marks mix. Text keeps the system's text colours.
enum ChartColor {
    static let blue = UIColor(light: 0x257DE0, dark: 0x338CED)
    static let orange = UIColor(light: 0xF47230, dark: 0xE76624)
    static let aqua = UIColor(light: 0x00B894, dark: 0x00A888)
    static let yellow = UIColor(light: 0xF2A600, dark: 0xD28E05)
    static let magenta = UIColor(light: 0xEE7FAC, dark: 0xE24D8B)
    static let green = UIColor(light: 0x008A17, dark: 0x0AAC23)
    static let violet = UIColor(light: 0x6A4CE2, dark: 0x9887EF)
    static let red = UIColor(light: 0xEC4647, dark: 0xEB6263)
}

/// What a colour stands for, wherever it appears.
extension Color {
    static let power = Color(uiColor: ChartColor.blue)
    static let heartRate = Color(uiColor: ChartColor.red)
    static let cadence = Color(uiColor: ChartColor.violet)
    static let speed = Color(uiColor: ChartColor.aqua)
    static let gradient = Color(uiColor: ChartColor.orange)
    static let interval = Color(uiColor: ChartColor.yellow)
    static let coach = Color(uiColor: ChartColor.magenta)
    static let good = Color(uiColor: ChartColor.green)
}

/// A figure with its name, for grids of key numbers.
struct StatTile: View {
    let title: String
    let value: String
    var detail: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title).font(.caption).foregroundStyle(.secondary)
            Text(value).font(.title3.weight(.semibold)).monospacedDigit().minimumScaleFactor(0.7).lineLimit(1)
            if let detail { Text(detail).font(.caption).foregroundStyle(.secondary) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

/// As many equal columns as fit, for `StatTile`s.
struct StatGrid<Content: View>: View {
    @ViewBuilder let content: Content
    /// Grows with the text, or large text would cut off the figures.
    @ScaledMetric(relativeTo: .title3) private var minimumWidth = 96.0

    var body: some View {
        LazyVGrid(
            columns: [GridItem(.adaptive(minimum: minimumWidth), spacing: 12, alignment: .topLeading)],
            alignment: .leading, spacing: 12
        ) { content }
    }
}

extension View {
    /// The box that groups content on a screen that is not a list.
    func card() -> some View {
        padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color(.secondarySystemGroupedBackground), in: .rect(cornerRadius: 12))
    }
}
