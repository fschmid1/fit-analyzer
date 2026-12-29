import SwiftUI
import WidgetKit

@main
struct FitWidgets: WidgetBundle {
    var body: some Widget {
        WorkoutWidget()
        LoadWidget()
        CheckinsWidget()
        CoachRunActivity()
    }
}
