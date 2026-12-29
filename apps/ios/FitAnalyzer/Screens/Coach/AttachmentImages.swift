import FitAPI
import SwiftUI

/// Photos of messages. The server wants a token for them, so they are loaded
/// here and not by `AsyncImage`, and kept in memory while there is room.
@MainActor
final class AttachmentImages {
    private let client: APIClient
    private let memory = NSCache<NSString, UIImage>()
    private var loading: [String: Task<UIImage, any Error>] = [:]

    init(client: APIClient) {
        self.client = client
        memory.totalCostLimit = 60 * 1024 * 1024
    }

    struct Unreadable: LocalizedError {
        var errorDescription: String? { "The photo cannot be shown." }
    }

    func cached(_ id: String) -> UIImage? { memory.object(forKey: id as NSString) }

    func image(_ id: String) async throws -> UIImage {
        if let image = cached(id) { return image }
        if let task = loading[id] { return try await task.value }
        let task = Task { [client] in
            let data = try await client.send(API.Trainer.attachment(id)).data
            // Decoded here, off the main thread, and not when it is first drawn.
            guard let image = await UIImage(data: data)?.byPreparingForDisplay() else { throw Unreadable() }
            return image
        }
        loading[id] = task
        defer { loading[id] = nil }
        let image = try await task.value
        keep(image, for: id)
        return image
    }

    /// A photo that was just uploaded need not be downloaded.
    func keep(_ data: Data, for id: String) {
        if let image = UIImage(data: data) { keep(image, for: id) }
    }

    func reset() {
        loading.values.forEach { $0.cancel() }
        memory.removeAllObjects()
    }

    private func keep(_ image: UIImage, for id: String) {
        memory.setObject(image, forKey: id as NSString, cost: Int(image.size.width * image.size.height * 4))
    }
}

/// One photo, with its place kept free while it loads.
struct AttachmentPhoto: View {
    let attachment: TrainerAttachment
    let images: AttachmentImages
    var contentMode = ContentMode.fill
    @State private var image: UIImage?
    @State private var hasFailed = false
    @State private var attempt = 0

    var body: some View {
        ZStack {
            if let image {
                Image(uiImage: image).resizable().aspectRatio(contentMode: contentMode)
            } else if hasFailed {
                Button {
                    attempt += 1
                } label: {
                    Label("Load again", systemImage: "arrow.clockwise")
                        .labelStyle(.iconOnly)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .contentShape(.rect)
                }
            } else {
                ProgressView()
            }
        }
        .task(id: attempt) {
            hasFailed = false
            do {
                image = try await images.image(attachment.id)
            } catch {
                hasFailed = !Task.isCancelled
            }
        }
        .accessibilityLabel(attachment.name)
    }
}

/// The photos of a message, one large or several small.
struct AttachmentGrid: View {
    let attachments: [TrainerAttachment]
    let images: AttachmentImages
    @State private var opened: OpenedPhoto?

    private struct OpenedPhoto: Identifiable {
        let id: String
    }

    var body: some View {
        let side: CGFloat = attachments.count == 1 ? 220 : 120
        LazyVGrid(columns: columns(side), alignment: .trailing, spacing: 4) {
            ForEach(attachments) { attachment in
                Button {
                    opened = OpenedPhoto(id: attachment.id)
                } label: {
                    AttachmentPhoto(attachment: attachment, images: images)
                        .frame(width: side, height: height(attachment, side))
                        .background(.fill.tertiary)
                        .clipShape(.rect(cornerRadius: 12))
                        .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityHint("Shows the photo full screen")
            }
        }
        .fixedSize()
        .fullScreenCover(item: $opened) { opened in
            AttachmentViewer(attachments: attachments, images: images, selection: opened.id)
        }
    }

    private func columns(_ side: CGFloat) -> [GridItem] {
        Array(repeating: GridItem(.fixed(side), spacing: 4), count: min(attachments.count, 2))
    }

    /// A single photo keeps its shape, within limits.
    private func height(_ attachment: TrainerAttachment, _ side: CGFloat) -> CGFloat {
        guard attachments.count == 1, attachment.width > 0, attachment.height > 0 else { return side }
        return min(max(side * CGFloat(attachment.height) / CGFloat(attachment.width), 90), 300)
    }
}

/// Photos full screen: swipe between them, pinch or double tap to zoom.
private struct AttachmentViewer: View {
    let attachments: [TrainerAttachment]
    let images: AttachmentImages
    @State var selection: String
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        TabView(selection: $selection) {
            ForEach(attachments) { attachment in
                ZoomablePhoto(attachment: attachment, images: images).tag(attachment.id)
            }
        }
        .tabViewStyle(.page(indexDisplayMode: .never))
        .ignoresSafeArea()
        .background(.black)
        .overlay(alignment: .topTrailing) {
            Button("Close", systemImage: "xmark") { dismiss() }
                .labelStyle(.iconOnly)
                .font(.headline)
                .frame(width: 44, height: 44)
                .background(.ultraThinMaterial, in: .circle)
                .padding()
        }
        .overlay(alignment: .bottom) {
            if attachments.count > 1, let index = attachments.firstIndex(where: { $0.id == selection }) {
                Text("\(index + 1) / \(attachments.count)").monospacedDigit().padding(.horizontal, 12)
                    .padding(.vertical, 6).background(.ultraThinMaterial, in: .capsule)
            }
        }
        .environment(\.colorScheme, .dark)
    }
}

private struct ZoomablePhoto: View {
    let attachment: TrainerAttachment
    let images: AttachmentImages
    @State private var zoom = 1.0
    @State private var offset = CGSize.zero
    @GestureState private var pinch = 1.0
    @GestureState private var drag = CGSize.zero

    var body: some View {
        AttachmentPhoto(attachment: attachment, images: images, contentMode: .fit)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .scaleEffect(max(1, zoom * pinch))
            .offset(x: offset.width + drag.width, y: offset.height + drag.height)
            .contentShape(.rect)
            .gesture(
                MagnifyGesture()
                    .updating($pinch) { value, state, _ in state = value.magnification }
                    .onEnded { value in set(zoom: min(max(zoom * value.magnification, 1), 5)) })
            // Only when zoomed in; otherwise the swipe turns the page.
            .gesture(
                DragGesture()
                    .updating($drag) { value, state, _ in state = value.translation }
                    .onEnded {
                        offset.width += $0.translation.width
                        offset.height += $0.translation.height
                    },
                including: zoom > 1 ? .gesture : .none)
            .onTapGesture(count: 2) { withAnimation { set(zoom: zoom > 1 ? 1 : 2.5) } }
    }

    private func set(zoom: Double) {
        self.zoom = zoom
        if zoom == 1 { offset = .zero }
    }
}
