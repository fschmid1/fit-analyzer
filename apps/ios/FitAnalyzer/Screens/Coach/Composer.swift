import FitAPI
import FitCore
import Observation
import UIKit

/// A photo on its way into a message: uploaded before the message is sent.
struct PendingAttachment: Identifiable {
    enum State: Equatable {
        case preparing
        /// From 0 to 1.
        case uploading(Double)
        case ready(TrainerAttachmentRef)
        case failed(String)
    }

    let id = UUID()
    let name: String
    /// Reads the original, again when the first attempt failed.
    fileprivate let load: @Sendable () async throws -> Data
    fileprivate var image: AttachmentImage?
    fileprivate(set) var preview: UIImage?
    fileprivate(set) var state = State.preparing

    var isBusy: Bool {
        switch state {
        case .preparing, .uploading: true
        case .ready, .failed: false
        }
    }
    fileprivate var reference: TrainerAttachmentRef? {
        if case .ready(let reference) = state { reference } else { nil }
    }
}

/// What the athlete has written but not sent in one thread. It outlives the
/// screen, and gets a message back that did not reach the server.
@MainActor @Observable
final class Composer {
    var text = ""
    private(set) var attachments: [PendingAttachment] = []
    /// The last message handed over that the server has not confirmed. Sending
    /// the same again keeps its id, because it may have arrived after all.
    @ObservationIgnored private(set) var unconfirmed: ChatUserMessage?

    @ObservationIgnored private let client: APIClient
    @ObservationIgnored private let images: AttachmentImages
    @ObservationIgnored private var uploads: [UUID: Task<Void, Never>] = [:]

    init(client: APIClient, images: AttachmentImages) {
        self.client = client
        self.images = images
    }

    var isEmpty: Bool { trimmed.isEmpty && attachments.isEmpty }
    var isUploading: Bool { attachments.contains(where: \.isBusy) }
    var canSend: Bool { !isUploading && !(trimmed.isEmpty && references.isEmpty) }
    /// How many more photos the message can take.
    var room: Int { max(0, AttachmentImage.maxPerMessage - attachments.count) }

    private var trimmed: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var references: [TrainerAttachmentRef] { attachments.compactMap(\.reference) }

    // MARK: Sending

    /// Empties the composer. A photo that could not be uploaded stays.
    func takeMessage() -> ChatUserMessage {
        let isRepeated = unconfirmed?.text == trimmed && unconfirmed?.attachments == references
        let message = ChatUserMessage(
            id: isRepeated ? unconfirmed!.id : UUID().uuidString.lowercased(), text: trimmed, attachments: references)
        unconfirmed = message
        text = ""
        attachments.removeAll { $0.reference != nil }
        return message
    }

    /// The server has the message.
    func confirm(_ id: String) {
        guard let message = unconfirmed, message.id == id else { return }
        unconfirmed = nil
        // It was given back because nobody knew that it had arrived.
        if message.text == trimmed, message.attachments == references {
            text = ""
            attachments.removeAll { $0.reference != nil }
        }
    }

    /// Puts a message back that was not sent, in front of what was written since.
    func giveBack(_ message: ChatUserMessage) {
        text = trimmed.isEmpty ? message.text : [message.text, text].filter { !$0.isEmpty }.joined(separator: "\n\n")
        let known = Set(references.map(\.id))
        attachments =
            message.attachments.filter { !known.contains($0.id) }.map { reference in
                var attachment = PendingAttachment(name: reference.name) { throw CancellationError() }
                attachment.preview = images.cached(reference.id)
                attachment.state = .ready(reference)
                return attachment
            } + attachments
    }

    /// Moves what was written in another thread here.
    func take(from other: Composer) {
        text = other.text
        attachments = other.attachments.filter { !$0.isBusy }
        other.clear()
    }

    // MARK: Photos

    func add(name: String, load: @escaping @Sendable () async throws -> Data) {
        guard room > 0 else { return }
        let attachment = PendingAttachment(name: name, load: load)
        attachments.append(attachment)
        upload(attachment.id)
    }

    /// A photo from the camera. It goes the way of every other one, which also
    /// removes where it was taken.
    func add(photo: UIImage) {
        add(name: "photo.jpg") {
            guard let data = photo.jpegData(compressionQuality: 0.95) else { throw AttachmentImage.Unreadable() }
            return data
        }
    }

    func remove(_ id: UUID) {
        uploads.removeValue(forKey: id)?.cancel()
        attachments.removeAll { $0.id == id }
    }

    func retry(_ id: UUID) { upload(id) }

    func clear() {
        for id in attachments.map(\.id) { remove(id) }
        text = ""
        unconfirmed = nil
    }

    private func upload(_ id: UUID) {
        guard let attachment = attachments.first(where: { $0.id == id }) else { return }
        change(id) { $0.state = .preparing }
        uploads[id] = Task { [weak self, client, images] in
            do {
                let image: AttachmentImage
                if let done = attachment.image {
                    image = done
                } else {
                    image = try await Composer.prepare(attachment.load)
                    let preview = await UIImage(data: image.data)?.byPreparingThumbnail(ofSize: Composer.previewSize(image))
                    self?.change(id) {
                        $0.image = image
                        $0.preview = preview
                    }
                }
                try Task.checkCancellation()
                self?.change(id) { $0.state = .uploading(0) }
                let response = try await client.send(
                    API.Trainer.uploadAttachment(
                        image.data, name: attachment.name, mediaType: AttachmentImage.mediaType, width: image.width,
                        height: image.height)
                ) { progress in
                    Task { @MainActor in
                        self?.change(id) { if case .uploading = $0.state { $0.state = .uploading(progress) } }
                    }
                }
                images.keep(image.data, for: response.attachment.id)
                self?.change(id) { $0.state = .ready(response.attachment) }
            } catch {
                guard !Task.isCancelled else { return }
                self?.change(id) { $0.state = .failed(error.localizedDescription) }
            }
            self?.uploads[id] = nil
        }
    }

    private func change(_ id: UUID, _ change: (inout PendingAttachment) -> Void) {
        guard let index = attachments.firstIndex(where: { $0.id == id }) else { return }
        change(&attachments[index])
    }

    private nonisolated static func prepare(
        _ load: @Sendable () async throws -> Data
    ) async throws -> AttachmentImage {
        try AttachmentImage(photo: await load())
    }

    private static func previewSize(_ image: AttachmentImage) -> CGSize {
        let scale = min(1, 240 / Double(max(image.width, image.height)))
        return CGSize(width: Double(image.width) * scale, height: Double(image.height) * scale)
    }
}
