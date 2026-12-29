import FitAPI
import FitCore
import SwiftUI

/// The coach models, favourites first.
struct ModelPicker: View {
    let coach: CoachStore
    let activeModel: String
    let select: (String) -> Void
    @State private var search = ""
    @State private var problem: String?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            let favorites = coach.catalog.favorites(coach.favorites, search: search)
            let sections = coach.catalog.sections(search: search)
            List {
                if !favorites.isEmpty {
                    Section("Favorites") { ForEach(favorites) { row($0, showsProvider: true) } }
                }
                ForEach(sections) { section in
                    Section(section.provider.label) { ForEach(section.models) { row($0) } }
                }
            }
            .overlay {
                if sections.isEmpty {
                    ContentUnavailableView("No models found", systemImage: "magnifyingglass")
                }
            }
            .searchable(
                text: $search, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search models")
            .autocorrectionDisabled()
            .textInputAutocapitalization(.never)
            .navigationTitle("Model")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
        }
        .problemAlert("Could not save the favorite", $problem)
    }

    private func row(_ model: ModelEntry, showsProvider: Bool = false) -> some View {
        let isActive = model.id == activeModel
        let isFavorite = coach.favorites.contains(model.id)
        return HStack {
            Button {
                select(model.id)
                dismiss()
            } label: {
                HStack {
                    VStack(alignment: .leading) {
                        Text(model.name)
                        if showsProvider {
                            Text(model.provider.label).font(.caption).foregroundStyle(.secondary)
                        }
                    }
                    Spacer()
                    if isActive { Image(systemName: "checkmark").foregroundStyle(.tint) }
                }
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(isActive ? .isSelected : [])
            Button {
                Task {
                    do { try await coach.toggleFavorite(model.id) } catch { problem = error.localizedDescription }
                }
            } label: {
                Image(systemName: isFavorite ? "star.fill" : "star")
                    .foregroundStyle(isFavorite ? Color.interval : .secondary)
                    .frame(width: 44, height: 44)
                    .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(isFavorite ? "Remove \(model.name) from favorites" : "Add \(model.name) to favorites")
        }
    }
}
