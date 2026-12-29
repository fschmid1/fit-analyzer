// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "FitHealth",
    // macOS only so that `swift test` runs without a simulator.
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [.library(name: "FitHealth", targets: ["FitHealth"])],
    dependencies: [.package(path: "../FitAPI"), .package(path: "../FitCore")],
    targets: [
        .target(name: "FitHealth", dependencies: ["FitAPI", "FitCore"]),
        .testTarget(name: "FitHealthTests", dependencies: ["FitHealth"]),
    ]
)
