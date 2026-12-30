import Foundation

/// What can be told about a .fit file without parsing it, which is up to the
/// server. It keeps files from being sent that can never become a ride.
public enum FitFile {
    /// The server takes no more.
    public static let maxBytes = 32 * 1024 * 1024
    /// How much of the start of a file `check` wants to see.
    public static let headerBytes = 14

    public enum Problem: LocalizedError, Equatable {
        case empty, tooLarge, compressed, notFit

        public var errorDescription: String? {
            switch self {
            case .empty: "The file is empty."
            case .tooLarge: "The file is too large. A ride can have at most 32 MB."
            case .compressed: "The file is compressed. Unpack it first, then open the .fit file in it."
            case .notFit: "This is not a FIT file."
            }
        }
    }

    public static func check(start: Data, size: Int) throws(Problem) {
        let bytes = [UInt8](start.prefix(headerBytes))
        if size == 0 { throw .empty }
        if size > maxBytes { throw .tooLarge }
        if bytes.starts(with: [0x1F, 0x8B]) || bytes.starts(with: Array("PK".utf8)) { throw .compressed }
        // The first byte is the length of the header, 12 or 14.
        guard bytes.count >= 12, bytes[8..<12].elementsEqual(".FIT".utf8) else { throw .notFit }
    }
}
