import SwiftUI

/// The screens behind the More tab.
enum MoreRoute: Hashable {
    case stats, zones, heatmap, events, settings, integrations
}

struct MoreDestination: View {
    let connection: AppModel.Connection
    let route: MoreRoute

    var body: some View {
        // Replaced screen by screen.
        ContentUnavailableView("Not built yet", systemImage: "hammer")
    }
}
