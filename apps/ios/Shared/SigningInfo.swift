import Foundation

/// What the provisioning profile embedded in the running bundle allows. The
/// profile is written by whoever signed the build (Sideloadly), so it shows
/// which entitlements re-signing could keep; the signature may hold fewer. The
/// simulator has none.
struct SigningInfo {
    let bundleID = Bundle.main.bundleIdentifier ?? "unknown"
    let entitlements: [String: Any]
    let expires: Date?
    let hasProfile: Bool

    init() {
        let profile = Self.readProfile()
        hasProfile = profile != nil
        entitlements = profile?["Entitlements"] as? [String: Any] ?? [:]
        expires = profile?["ExpirationDate"] as? Date
    }

    /// What iOS puts in front of the app's Keychain groups, "TEAM123456.". The
    /// profile knows it best, because re-signing changes the team; without one,
    /// as in the simulator, the team of the build counts.
    var appIDPrefix: String {
        guard let id = entitlements["application-identifier"] as? String, let dot = id.firstIndex(of: ".") else {
            return Bundle.main.object(forInfoDictionaryKey: "AppIdentifierPrefix") as? String ?? ""
        }
        return String(id[...dot])
    }

    /// The profile is a signed CMS container with a plain XML plist inside.
    private static func readProfile() -> [String: Any]? {
        guard
            let url = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision"),
            let data = try? Data(contentsOf: url),
            let start = data.range(of: Data("<?xml".utf8)),
            let end = data.range(of: Data("</plist>".utf8), in: start.lowerBound..<data.endIndex)
        else { return nil }
        let plist = data[start.lowerBound..<end.upperBound]
        return try? PropertyListSerialization.propertyList(from: Data(plist), format: nil) as? [String: Any]
    }
}
