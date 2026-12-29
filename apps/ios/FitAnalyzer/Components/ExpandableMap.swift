import SwiftUI

/// A map inside a page. There it is a picture, because a map that scrolls would
/// hold on to the finger; a tap opens one to explore.
struct ExpandableMap<Map: View, Legend: View>: View {
    let label: String
    var height: CGFloat = 240
    @ViewBuilder let map: (_ isInteractive: Bool) -> Map
    /// Stays visible below the opened map.
    @ViewBuilder let legend: Legend
    @State private var isOpen = false

    var body: some View {
        Button { isOpen = true } label: {
            map(false)
                .allowsHitTesting(false)
                .frame(height: height)
                .clipShape(.rect(cornerRadius: 12))
                .overlay(alignment: .topTrailing) {
                    Image(systemName: "arrow.up.left.and.arrow.down.right")
                        .font(.footnote.weight(.semibold))
                        .padding(9)
                        .background(.regularMaterial, in: .circle)
                        .padding(8)
                }
                .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityHint("Opens the map")
        .fullScreenCover(isPresented: $isOpen) {
            NavigationStack {
                map(true)
                    .ignoresSafeArea(edges: .bottom)
                    .safeAreaInset(edge: .bottom) {
                        legend.padding().frame(maxWidth: .infinity).background(.bar)
                    }
                    .navigationTitle("Route")
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar { Button("Done") { isOpen = false } }
            }
        }
    }
}
