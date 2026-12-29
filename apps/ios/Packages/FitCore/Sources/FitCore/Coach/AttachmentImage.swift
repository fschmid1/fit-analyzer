import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// A photo made ready for the coach: at most 1600 pixels on the long edge, as a
/// JPEG drawn anew, so that the place and camera of the original stay behind.
public struct AttachmentImage: Equatable, Sendable {
    public static let maxPerMessage = 4
    static let maxLongEdge = 1600
    static let quality = 0.8
    public static let mediaType = "image/jpeg"

    public let data: Data
    /// In pixels.
    public let width: Int
    public let height: Int

    public struct Unreadable: LocalizedError {
        public init() {}

        public var errorDescription: String? { "Couldn't read that image — unsupported format" }
    }

    /// Slow for a large photo; call it off the main actor.
    public init(photo: Data) throws {
        // ImageIO decodes to the size asked for, which keeps a 48 MP photo out of
        // memory, and turns the picture upright.
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: Self.maxLongEdge,
        ]
        guard let source = CGImageSourceCreateWithData(photo as CFData, nil),
            let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
        else { throw Unreadable() }
        (width, height) = (image.width, image.height)

        // JPEG has no transparency; a screenshot with some gets a white ground.
        let bounds = CGRect(x: 0, y: 0, width: width, height: height)
        let encoded = NSMutableData()
        guard let space = CGColorSpace(name: CGColorSpace.sRGB),
            let context = CGContext(
                data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: space,
                bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue),
            let destination = CGImageDestinationCreateWithData(encoded, UTType.jpeg.identifier as CFString, 1, nil)
        else { throw Unreadable() }
        context.setFillColor(CGColor(srgbRed: 1, green: 1, blue: 1, alpha: 1))
        context.fill(bounds)
        context.draw(image, in: bounds)
        guard let drawn = context.makeImage() else { throw Unreadable() }
        CGImageDestinationAddImage(
            destination, drawn, [kCGImageDestinationLossyCompressionQuality: Self.quality] as CFDictionary)
        guard CGImageDestinationFinalize(destination) else { throw Unreadable() }
        data = encoded as Data
    }
}
