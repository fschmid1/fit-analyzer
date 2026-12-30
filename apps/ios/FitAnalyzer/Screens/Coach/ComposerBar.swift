import FitAPI
import FitCore
import PhotosUI
import SwiftUI

/// The text field with photos, model and send button.
struct ComposerBar: View {
    @Bindable var composer: Composer
    let isRunning: Bool
    let modelName: String
    let isTextOnlyModel: Bool
    let send: () -> Void
    let stop: () -> Void
    let pickModel: () -> Void

    @State private var isPickingPhotos = false
    @State private var isPickingFiles = false
    @State private var photos: [PhotosPickerItem] = []
    @State private var problem: String?
    @State private var isTakingPhoto = false
    @State private var isCameraDenied = false
    @State private var dictation = Dictation()
    @Environment(\.scenePhase) private var scenePhase
    @FocusState private var isFocused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if !composer.attachments.isEmpty {
                strip
                if isTextOnlyModel { BlindModelNote().padding(.horizontal, 12) }
            }
            TextField("Ask your trainer...", text: $composer.text, axis: .vertical)
                .lineLimit(1...7)
                .focused($isFocused)
                .padding(.horizontal, 12)
                .padding(.top, 10)
            HStack(spacing: 0) {
                attachMenu
                modelButton
                Spacer(minLength: 8)
                DictationButton(dictation: dictation, composer: composer)
                Group { if isRunning { stopButton } else { sendButton } }
                    // Larger, they would not fit their round corner.
                    .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
            }
        }
        .background(Color(.secondarySystemBackground), in: .rect(cornerRadius: 22))
        .overlay { RoundedRectangle(cornerRadius: 22).strokeBorder(.quaternary) }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(.bar)
        .photosPicker(
            isPresented: $isPickingPhotos, selection: $photos, maxSelectionCount: max(1, composer.room),
            matching: .images)
        .onChange(of: photos) { _, picked in
            guard !picked.isEmpty else { return }
            photos = []
            for photo in picked {
                composer.add(name: "photo.jpg") {
                    guard let data = try await photo.loadTransferable(type: Data.self) else {
                        throw AttachmentImage.Unreadable()
                    }
                    return data
                }
            }
        }
        .fileImporter(isPresented: $isPickingFiles, allowedContentTypes: [.image], allowsMultipleSelection: true) {
            switch $0 {
            case .success(let files):
                for file in files {
                    composer.add(name: file.lastPathComponent) {
                        let isScoped = file.startAccessingSecurityScopedResource()
                        defer { if isScoped { file.stopAccessingSecurityScopedResource() } }
                        return try Data(contentsOf: file)
                    }
                }
            case .failure(let error): problem = error.localizedDescription
            }
        }
        .problemAlert("Could not open the file", $problem)
        .fullScreenCover(isPresented: $isTakingPhoto) {
            CameraPicker { composer.add(photo: $0) }.ignoresSafeArea()
        }
        .settingsAlert(
            "No access to the camera", isPresented: $isCameraDenied,
            message: "Allow the camera for FIT Analyzer in Settings to take photos for your coach.")
        .onChange(of: composer.text) { dictation.textChanged() }
        .onChange(of: scenePhase) { _, phase in if phase == .background { dictation.stop() } }
        .onDisappear { dictation.stop() }
    }

    private var attachMenu: some View {
        Menu {
            if CameraPicker.isAvailable {
                Button("Camera", systemImage: "camera") {
                    Task { if await CameraPicker.isAllowed() { isTakingPhoto = true } else { isCameraDenied = true } }
                }
            }
            Button("Photos", systemImage: "photo.on.rectangle") { isPickingPhotos = true }
            Button("Files", systemImage: "folder") { isPickingFiles = true }
        } label: {
            Image(systemName: "plus").font(.body.weight(.medium)).frame(width: 44, height: 44).contentShape(.rect)
        }
        .disabled(isRunning || composer.room == 0)
        .accessibilityLabel("Attach photos")
        .accessibilityHint(composer.room == 0 ? "Max 4 images per message" : "")
    }

    private var modelButton: some View {
        Button(action: pickModel) {
            HStack(spacing: 4) {
                Text(modelName).lineLimit(1)
                Image(systemName: "chevron.up.chevron.down").font(.caption2)
            }
            .font(.footnote)
            .foregroundStyle(Color.secondary)
            .frame(minHeight: 44)
            .contentShape(.rect)
        }
        .accessibilityLabel("Model")
        .accessibilityValue(modelName)
    }

    private var sendButton: some View {
        Button {
            // What is still being recognised must not end up in the empty field.
            dictation.stop()
            send()
        } label: {
            Image(systemName: "arrow.up.circle.fill").font(.title).frame(width: 44, height: 44).contentShape(.rect)
        }
        .disabled(!composer.canSend)
        .accessibilityLabel(composer.isUploading ? "Uploading" : "Send message")
    }

    private var stopButton: some View {
        Button(action: stop) {
            Image(systemName: "stop.circle.fill").font(.title).frame(width: 44, height: 44).contentShape(.rect)
        }
        .tint(.red)
        .accessibilityLabel("Stop the reply")
    }

    private var strip: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(composer.attachments) { attachment in
                    PendingPhoto(
                        attachment: attachment, retry: { composer.retry(attachment.id) },
                        remove: { composer.remove(attachment.id) })
                }
            }
            .padding(.horizontal, 12)
            .padding(.top, 10)
        }
    }
}

private struct PendingPhoto: View {
    let attachment: PendingAttachment
    let retry: () -> Void
    let remove: () -> Void

    var body: some View {
        ZStack {
            if let preview = attachment.preview {
                Image(uiImage: preview).resizable().scaledToFill().frame(width: 92, height: 92).clipped()
            } else {
                Rectangle().fill(.fill.tertiary)
            }
            switch attachment.state {
            case .preparing:
                cover { ProgressView().tint(.white) }
            case .uploading(let progress):
                cover {
                    ProgressView(value: progress).tint(.white).padding(.horizontal, 10)
                }
            case .failed(let problem):
                Button(action: retry) {
                    // At the bottom, out of the reach of the remove button.
                    cover(alignment: .bottom) {
                        Label("Retry", systemImage: "arrow.clockwise").font(.footnote.weight(.medium))
                            .foregroundStyle(.white).padding(.bottom, 10)
                    }
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Upload failed: \(problem)")
                .accessibilityHint("Tries again")
            case .ready: EmptyView()
            }
        }
        .frame(width: 92, height: 92)
        .clipShape(.rect(cornerRadius: 12))
        .overlay(alignment: .topTrailing) {
            Button(action: remove) {
                Image(systemName: "xmark.circle.fill").symbolRenderingMode(.palette)
                    .foregroundStyle(.white, .black.opacity(0.65)).font(.title3)
                    .padding([.top, .trailing], 4).frame(width: 44, height: 44, alignment: .topTrailing)
                    .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Remove \(attachment.name)")
        }
        .overlay(alignment: .topLeading) {
            if case .failed = attachment.state {
                Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(.yellow).padding(8)
                    .accessibilityHidden(true)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(attachment.name)
    }

    private func cover(alignment: Alignment = .center, @ViewBuilder _ content: () -> some View) -> some View {
        content().frame(maxWidth: .infinity, maxHeight: .infinity, alignment: alignment).background(.black.opacity(0.45))
    }
}
