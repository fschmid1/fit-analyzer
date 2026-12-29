import FitCore
import Foundation

/// The key of the widgets' snapshot in `SharedStore`.
let widgetSnapshotKey = "widgets"

/// Where widgets and Live Activities lead: links that `DeepLink` reads.
enum WidgetLink {
    static let plan = url("plan")
    static let inbox = url("inbox")

    /// The plan around a day, which also has what has started already.
    static func plan(on day: String) -> URL { url("plan?date=\(day)") }

    static func url(_ place: String) -> URL { URL(string: "fitanalyzer://\(place)") ?? .homeDirectory }
}
