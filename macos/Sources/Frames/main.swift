import AppKit
import Foundation

// Route headless CLI screenshot mode (`Frames --screenshot ...`) before SwiftUI App launches.
let cliArgs = Array(CommandLine.arguments.dropFirst())
if cliArgs.contains("--screenshot") {
    var projectDir = FileManager.default.currentDirectoryPath
    var pageId = ""
    var frameId = ""
    var theme = "light"
    var scale = 2.0
    var outputPath = ""

    var i = 0
    while i < cliArgs.count {
        let arg = cliArgs[i]
        switch arg {
        case "--screenshot":
            if i + 1 < cliArgs.count, !cliArgs[i + 1].hasPrefix("-") {
                projectDir = cliArgs[i + 1]
                i += 1
            }
        case "--page":
            if i + 1 < cliArgs.count { pageId = cliArgs[i + 1]; i += 1 }
        case "--frame":
            if i + 1 < cliArgs.count { frameId = cliArgs[i + 1]; i += 1 }
        case "--theme":
            if i + 1 < cliArgs.count { theme = cliArgs[i + 1]; i += 1 }
        case "--scale":
            if i + 1 < cliArgs.count, let v = Double(cliArgs[i + 1]) { scale = v; i += 1 }
        case "--output", "-o":
            if i + 1 < cliArgs.count { outputPath = cliArgs[i + 1]; i += 1 }
        default:
            break
        }
        i += 1
    }

    if outputPath.isEmpty {
        FileHandle.standardError.write(Data("[frames screenshot] Missing --output <path.png>\n".utf8))
        exit(1)
    }

    let app = NSApplication.shared
    let runner = MainActor.assumeIsolated {
        ScreenshotRunner(
            projectDir: URL(fileURLWithPath: projectDir).standardizedFileURL.path,
            pageId: pageId,
            frameId: frameId,
            theme: theme,
            scale: scale,
            outputPath: URL(fileURLWithPath: outputPath).standardizedFileURL.path
        )
    }
    MainActor.assumeIsolated {
        runner.run()
    }
    app.run()
} else {
    FramesDesktopApp.main()
}
