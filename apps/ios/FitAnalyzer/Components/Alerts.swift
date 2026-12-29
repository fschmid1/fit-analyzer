import SwiftUI

extension View {
    /// Shows `problem` until the athlete dismisses it.
    func problemAlert(_ title: LocalizedStringKey, _ problem: Binding<String?>) -> some View {
        alert(
            title,
            isPresented: Binding {
                problem.wrappedValue != nil
            } set: { isShown in
                if !isShown { problem.wrappedValue = nil }
            }
        ) {
            Button("OK") {}
        } message: {
            Text(problem.wrappedValue ?? "")
        }
    }

    func problemAlert(_ problem: Binding<String?>) -> some View {
        problemAlert("That did not work", problem)
    }
}
