// swift-tools-version:6.0
import Foundation
import PackageDescription

// Language comparison: the three macOS hot paths, plus the Freefall-as-library probe.
// Freefall is a library only (FreefallClient + FreefallCore); its app and brain are not linked.
// Pinned commit (see plans/computer-use-spike.md): df37774d3d7c7da9dc87eb2af8f74bdb2ba6e594.
// Freefall's Package.swift lives in app/, not at the repo root, so SwiftPM cannot take it as a git
// dependency. Point FREEFALL_APP_DIR at <checkout at the pinned commit>/app.
let freefallApp = ProcessInfo.processInfo.environment["FREEFALL_APP_DIR"] ?? "../../.freefall/app"

let package = Package(
    name: "HotPaths",
    platforms: [.macOS(.v14)],
    dependencies: [
        .package(name: "freefall", path: freefallApp),
    ],
    targets: [
        .target(
            name: "HotPaths",
            dependencies: [
                .product(name: "FreefallClient", package: "freefall"),
                .product(name: "FreefallCore", package: "freefall"),
            ],
            swiftSettings: [.swiftLanguageMode(.v5)]
        ),
        .testTarget(name: "HotPathsTests", dependencies: ["HotPaths"], swiftSettings: [.swiftLanguageMode(.v5)]),
    ]
)
