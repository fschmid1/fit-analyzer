import FitAPI
import Foundation

/// The coach models to choose from, and what is known about them.
public struct ModelCatalog: Equatable, Sendable {
    /// The list built into the server (coachModels.ts), for as long as the
    /// server has not sent its own.
    public static let builtIn: [ModelEntry] = [
        ModelEntry(id: "moonshotai/kimi-k2.6", name: "Kimi K2.6", provider: .openrouter, vision: false),
        ModelEntry(id: "z-ai/glm-5.2", name: "GLM 5.2", provider: .openrouter, vision: false),
        ModelEntry(id: "deepseek/deepseek-v4-pro", name: "DeepSeek V4 Pro", provider: .openrouter, vision: false),
        ModelEntry(id: "kimi-k2.6", name: "Kimi K2.6", provider: .ollamaCloud, vision: false),
        ModelEntry(id: "deepseek-v4-pro", name: "DeepSeek V4 Pro", provider: .ollamaCloud, vision: false),
    ]

    public struct Section: Equatable, Sendable, Identifiable {
        public let provider: Provider
        public let models: [ModelEntry]
        public var id: String { provider.rawValue }
    }

    public var models: [ModelEntry]

    public init(models: [ModelEntry] = builtIn) { self.models = models }

    /// The model a thread runs on.
    public func activeModel(thread: String?, default standard: String?) -> String {
        thread ?? standard ?? models.first?.id ?? Self.builtIn[0].id
    }

    public func name(of id: String) -> String { entry(id)?.name ?? id }

    public func provider(of id: String) -> Provider? { entry(id)?.provider }

    /// Whether the server is known to keep images from this model. An unknown
    /// model gets them, so nothing is said about it.
    public func isTextOnly(_ id: String) -> Bool {
        (Self.builtIn + models).contains { $0.id == id && $0.vision == false }
    }

    public func favorites(_ ids: [String], search: String = "") -> [ModelEntry] {
        matches(search).filter { ids.contains($0.id) }
    }

    public func sections(search: String = "") -> [Section] {
        let found = matches(search)
        var providers: [Provider] = []
        for model in found where !providers.contains(model.provider) { providers.append(model.provider) }
        return providers.map { provider in
            Section(provider: provider, models: found.filter { $0.provider == provider })
        }
    }

    private func matches(_ search: String) -> [ModelEntry] {
        let search = search.trimmingCharacters(in: .whitespaces).lowercased()
        return search.isEmpty ? models : models.filter { $0.name.lowercased().contains(search) }
    }

    private func entry(_ id: String) -> ModelEntry? {
        models.first { $0.id == id } ?? Self.builtIn.first { $0.id == id }
    }
}

extension Provider {
    public var label: String {
        switch self {
        case .openrouter: "OpenRouter"
        case .ollamaCloud: "Ollama Cloud"
        default: rawValue
        }
    }
}
