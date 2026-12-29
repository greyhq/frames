// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "Frames",
    platforms: [
        .macOS(.v15)
    ],
    products: [
        .executable(name: "Frames", targets: ["Frames"])
    ],
    targets: [
        .executableTarget(
            name: "Frames",
            path: "Sources/Frames",
            linkerSettings: [
                .linkedFramework("AppKit"),
                .linkedFramework("SwiftUI"),
                .linkedFramework("WebKit")
            ]
        )
    ]
)
