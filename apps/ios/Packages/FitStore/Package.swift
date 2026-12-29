// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "FitStore",
    // macOS only so that `swift test` runs without a simulator.
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [.library(name: "FitStore", targets: ["FitStore"])],
    dependencies: [.package(path: "../FitAPI"), .package(path: "../FitCore")],
    targets: [
        .target(name: "FitStore", dependencies: ["FitAPI", "FitCore"]),
        .testTarget(name: "FitStoreTests", dependencies: ["FitStore", "FitCore"]),
    ]
)
