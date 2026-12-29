#!/usr/bin/env swift
// Draws the app icon, the motif of apps/web/public/favicon.svg, into the asset
// catalog. Edge to edge, because iOS cuts the corners itself.
//
//   swift scripts/make-icon.swift      from apps/ios
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

struct Look {
    let name: String
    let background: [UInt32]
    let bars: UInt32
    let barAlpha: CGFloat
    let line: UInt32
}

let looks = [
    Look(name: "light", background: [0x6aa6ff, 0x3f6fd1], bars: 0x0c111b, barAlpha: 0.3, line: 0x0c111b),
    Look(name: "dark", background: [0x272a31, 0x101114], bars: 0x6aa6ff, barAlpha: 0.32, line: 0x6aa6ff),
    // iOS colours this one by its brightness.
    Look(name: "tinted", background: [0x000000, 0x000000], bars: 0xffffff, barAlpha: 0.35, line: 0xffffff),
]

func color(_ hex: UInt32, _ alpha: CGFloat = 1) -> CGColor {
    CGColor(
        srgbRed: CGFloat(hex >> 16 & 255) / 255, green: CGFloat(hex >> 8 & 255) / 255, blue: CGFloat(hex & 255) / 255,
        alpha: alpha)
}

let size = 1024
let space = CGColorSpace(name: CGColorSpace.sRGB)!
// In the 128 units of the web icon.
let bars: [(x: CGFloat, top: CGFloat)] = [(23, 78), (41, 62), (59, 72), (77, 52), (95, 66)]
let pulse: [(CGFloat, CGFloat)] = [
    (14, 64), (38, 64), (45, 53), (56, 26), (65, 66), (72, 66), (80, 44), (89, 64), (114, 64),
]

for look in looks {
    // Without an alpha channel, which the App Store and Xcode ask for.
    let context = CGContext(
        data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0, space: space,
        bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
    context.scaleBy(x: CGFloat(size) / 128, y: -CGFloat(size) / 128)
    context.translateBy(x: 0, y: -128)

    let gradient = CGGradient(colorsSpace: space, colors: look.background.map { color($0) } as CFArray, locations: nil)!
    context.drawLinearGradient(gradient, start: .zero, end: CGPoint(x: 128, y: 128), options: [])

    context.setFillColor(color(look.bars, look.barAlpha))
    for bar in bars {
        let rect = CGRect(x: bar.x, y: bar.top, width: 11, height: 104 - bar.top)
        context.addPath(CGPath(roundedRect: rect, cornerWidth: 3, cornerHeight: 3, transform: nil))
    }
    context.fillPath()

    context.setStrokeColor(color(look.line))
    context.setLineWidth(6.5)
    context.setLineCap(.round)
    context.setLineJoin(.round)
    context.addLines(between: pulse.map { CGPoint(x: $0.0, y: $0.1) })
    context.strokePath()

    let url = URL(filePath: "FitAnalyzer/Assets.xcassets/AppIcon.appiconset/\(look.name).png")
    let file = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(file, context.makeImage()!, nil)
    guard CGImageDestinationFinalize(file) else { fatalError("Cannot write \(url.path())") }
}
