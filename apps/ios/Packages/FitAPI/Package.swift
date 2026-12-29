// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "FitAPI",
    // macOS only so that `swift test` runs without a simulator.
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [.library(name: "FitAPI", targets: ["FitAPI"])],
    targets: [
        .target(name: "FitAPI"),
        .testTarget(name: "FitAPITests", dependencies: ["FitAPI"], resources: [.copy("Fixtures")]),
    ]
)
