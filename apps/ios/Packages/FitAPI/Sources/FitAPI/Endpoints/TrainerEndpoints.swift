import Foundation

extension API {
    public enum Trainer {
        /// Longer than the pauses in a healthy stream; attaching again is cheap.
        private static let streamTimeout: TimeInterval = 120

        // MARK: Coach runs

        /// Sends a message and streams the reply. The run belongs to the server
        /// and goes on when the connection drops; see `attach`.
        public static func chat(_ request: ChatRequest) -> Endpoint<NoContent> {
            Endpoint(.post, "trainer", "chat", body: .json(request), timeout: streamTimeout)
        }

        /// Streams a run that was already started, from its first event. 404
        /// when the server no longer has it.
        public static func attach(_ streamId: String) -> Endpoint<NoContent> {
            Endpoint(.get, "trainer", "chat", streamId, timeout: streamTimeout)
        }

        /// Stops a run for good. 404 when it is already over.
        public static func cancelRun(_ streamId: String) -> Endpoint<CancelRunResponse> {
            Endpoint(.delete, "trainer", "chat", streamId)
        }

        /// Streams the analysis of a ride: joins the one in progress, otherwise
        /// starts one. `regenerate` discards a run in progress.
        public static func analyze(_ activityId: String, regenerate: Bool = false) -> Endpoint<NoContent> {
            Endpoint(
                .post, "trainer", "analyze", activityId,
                query: regenerate ? [URLQueryItem(name: "regenerate", value: "true")] : [], timeout: streamTimeout)
        }

        /// Streams the analysis in progress and never starts one. 404 when none
        /// is running.
        public static func attachAnalysis(_ activityId: String) -> Endpoint<NoContent> {
            Endpoint(.get, "trainer", "analyze", activityId, timeout: streamTimeout)
        }

        /// Stops the analysis in progress; the previous report stays.
        public static func stopAnalysis(_ activityId: String) -> Endpoint<NoContent> {
            Endpoint(.delete, "trainer", "analyze", activityId)
        }

        public static func models() -> Endpoint<ModelsResponse> {
            Endpoint(.get, "trainer", "models")
        }

        // MARK: Threads

        /// The threads about a ride, or the general ones for
        /// `TrainerThread.generalActivityId`.
        public static func threads(_ activityId: String) -> Endpoint<ThreadsResponse> {
            Endpoint(.get, "trainer", "threads", activityId)
        }

        public static func createThread(
            _ activityId: String, name: String, coachModel: String? = nil
        ) -> Endpoint<ThreadResponse> {
            Endpoint(
                .post, "trainer", "threads", activityId, body: .json(ThreadBody(name: name, coachModel: coachModel)))
        }

        public static func renameThread(_ id: String, name: String) -> Endpoint<NoContent> {
            Endpoint(.patch, "trainer", "threads", id, body: .json(ThreadBody(name: name)))
        }

        public static func setThreadModel(_ id: String, coachModel: String) -> Endpoint<NoContent> {
            Endpoint(.patch, "trainer", "threads", id, body: .json(ThreadBody(coachModel: coachModel)))
        }

        public static func deleteThread(_ id: String) -> Endpoint<NoContent> {
            Endpoint(.delete, "trainer", "threads", id)
        }

        /// Copies a thread, so that the copy can go another way.
        public static func fork(_ threadId: String) -> Endpoint<ThreadResponse> {
            Endpoint(.post, "trainer", "fork", threadId)
        }

        /// Copies a thread with its older messages summarised by the coach.
        public static func compact(_ threadId: String) -> Endpoint<CompactThreadResponse> {
            Endpoint(.post, "trainer", "compact", threadId, timeout: 5 * 60)
        }

        public static func compactionStatus(_ threadId: String) -> Endpoint<CompactionStatusResponse> {
            Endpoint(.get, "trainer", "compact", threadId, "status")
        }

        /// The thread as a Markdown file.
        public static func exportThread(_ threadId: String) -> Endpoint<RawResponse> {
            Endpoint(.get, "trainer", "export", threadId)
        }

        // MARK: Messages

        /// The newest messages, or the page before `cursor`.
        public static func history(
            _ threadId: String, cursor: String? = nil, limit: Int? = nil
        ) -> Endpoint<TrainerChatHistory> {
            Endpoint(
                .get, "trainer", "history", threadId,
                query: .init(present: ["cursor": cursor, "limit": limit.map(String.init)]))
        }

        public static func appendMessages(
            _ threadId: String, _ body: AppendTrainerMessagesBody
        ) -> Endpoint<NoContent> {
            Endpoint(.post, "trainer", "history", threadId, "messages", body: .json(body))
        }

        /// Deletes everything after a message and any run still answering.
        public static func truncateAfter(_ threadId: String, messageId: String) -> Endpoint<DeletedMessagesResponse> {
            Endpoint(.delete, "trainer", "history", threadId, "after", messageId)
        }

        public static func deleteMessage(_ threadId: String, messageId: String) -> Endpoint<DeletedMessagesResponse> {
            Endpoint(.delete, "trainer", "history", threadId, "messages", messageId)
        }

        // MARK: Attachments

        /// Uploads an image before the message that carries it. Width and height
        /// are in pixels; the server takes JPEG, PNG, WebP and GIF up to 10 MB.
        public static func uploadAttachment(
            _ data: Data, name: String, mediaType: String, width: Int, height: Int
        ) -> Endpoint<AttachmentResponse> {
            var form = MultipartForm()
            form.append(data, name: "file", filename: name, contentType: mediaType)
            form.append(String(width), name: "width")
            form.append(String(height), name: "height")
            return Endpoint(
                .post, "trainer", "attachments", body: .data(form.finished(), contentType: form.contentType),
                timeout: 120)
        }

        public static func attachment(_ id: String) -> Endpoint<RawResponse> {
            Endpoint(.get, "trainer", "attachments", id, timeout: 60)
        }

        private struct ThreadBody: Encodable {
            var name: String?
            var coachModel: String?
        }
    }
}

/// A multipart/form-data body.
struct MultipartForm {
    let boundary = "fit-\(UUID().uuidString)"
    private var body = Data()

    var contentType: String { "multipart/form-data; boundary=\(boundary)" }

    mutating func append(_ value: String, name: String) {
        append(headers: "Content-Disposition: form-data; name=\"\(name)\"", content: Data(value.utf8))
    }

    mutating func append(_ data: Data, name: String, filename: String, contentType: String) {
        // The escapes that browsers use for a file name.
        let escaped =
            filename
            .replacingOccurrences(of: "\"", with: "%22")
            .replacingOccurrences(of: "\r", with: "%0D")
            .replacingOccurrences(of: "\n", with: "%0A")
        append(
            headers: "Content-Disposition: form-data; name=\"\(name)\"; filename=\"\(escaped)\"\r\n"
                + "Content-Type: \(contentType)",
            content: data)
    }

    func finished() -> Data {
        body + Data("--\(boundary)--\r\n".utf8)
    }

    private mutating func append(headers: String, content: Data) {
        body += Data("--\(boundary)\r\n\(headers)\r\n\r\n".utf8) + content + Data("\r\n".utf8)
    }
}
