import SwiftUI

/// Picks .fit files to upload. How that goes, the banner above the screen says.
struct UploadButton: View {
    @Environment(AppModel.self) private var app
    @State private var isPicking = false

    var body: some View {
        let uploads = app.uploads
        Button("Upload FIT files", systemImage: "plus") { isPicking = true }
            // Any file, because another app may have given .fit a type of its own.
            .fileImporter(isPresented: $isPicking, allowedContentTypes: [.data], allowsMultipleSelection: true) {
                switch $0 {
                case .success(let files): uploads.add(files)
                case .failure(let error): uploads.problem = error.localizedDescription
                }
            }
    }
}
