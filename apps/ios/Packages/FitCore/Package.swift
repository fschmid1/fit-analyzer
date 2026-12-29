// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "FitCore",
    // macOS only so that `swift test` runs without a simulator.
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [.library(name: "FitCore", targets: ["FitCore"])],
    dependencies: [.package(path: "../FitAPI")],
    targets: [
        .target(name: "FitCore", dependencies: ["FitAPI"]),
        .testTarget(
            name: "FitCoreTests", dependencies: ["FitCore"], resources: [.copy("Fixtures")]),
    ]
)
