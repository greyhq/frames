import AppKit
import Observation
import SwiftUI
import WebKit

enum CanvasThemeMode: String, CaseIterable, Identifiable {
    case light
    case dark
    case both

    var id: String { rawValue }

    var label: String {
        switch self {
        case .light: return "Light"
        case .dark: return "Dark"
        case .both: return "Both"
        }
    }

    var systemImage: String {
        switch self {
        case .light: return "sun.max"
        case .dark: return "moon"
        case .both: return "circle.lefthalf.filled"
        }
    }
}

enum CanvasToolMode: String, CaseIterable, Identifiable {
    case interact
    case hand

    var id: String { rawValue }

    var label: String {
        switch self {
        case .interact: return "Interact"
        case .hand: return "Hand"
        }
    }

    var systemImage: String {
        switch self {
        case .interact: return "cursorarrow"
        case .hand: return "hand.raised"
        }
    }
}

struct FrameItemSummary: Identifiable, Hashable {
    let id: String
    let title: String
    let width: Int
    let height: Int?
}

struct PageSummary: Identifiable, Hashable {
    let id: String
    let title: String
    let folder: String
    let relPath: String
    let frameCount: Int
    let frames: [FrameItemSummary]
}

@MainActor
@Observable
final class AppState {
    private static let lastProjectKey = "FramesLastProjectPath"

    var projectName: String = "Frames"
    var projectRoot: String?
    var framesDir: String?
    var serverURL: URL?
    var isLoading: Bool = false
    var errorMessage: String?

    var pages: [PageSummary] = []
    var selectedPageId: String = ""
    var themeMode: CanvasThemeMode = .light
    var toolMode: CanvasToolMode = .interact
    var zoomPercent: Int = 100
    var columnVisibility: NavigationSplitViewVisibility = .detailOnly

    let engine = EngineProcess()
    weak var webView: WKWebView?

    var activePageTitle: String {
        pages.first(where: { $0.id == selectedPageId })?.title ?? projectName
    }

    var groupedPages: [(folder: String, pages: [PageSummary])] {
        var map: [String: [PageSummary]] = [:]
        var order: [String] = []
        for page in pages {
            if map[page.folder] == nil {
                order.append(page.folder)
            }
            map[page.folder, default: []].append(page)
        }
        return order.map { ($0, map[$0] ?? []) }
    }

    func openInitialProjectIfAvailable() {
        if let initial = Self.resolveInitialProjectPath() {
            openProject(at: initial)
        } else {
            promptForProjectFolder()
        }
    }

    func openProject(at rawPath: String) {
        let normalized = URL(fileURLWithPath: rawPath).standardizedFileURL.path
        projectRoot = normalized
        projectName = URL(fileURLWithPath: normalized).lastPathComponent
        isLoading = true
        errorMessage = nil
        serverURL = nil

        engine.start(projectDirectory: normalized) { [weak self] result in
            Task { @MainActor in
                guard let self else { return }
                switch result {
                case .success(let ready):
                    self.projectName = ready.projectName
                    self.projectRoot = ready.projectRoot
                    self.framesDir = ready.framesDir
                    UserDefaults.standard.set(ready.projectRoot, forKey: Self.lastProjectKey)
                    self.serverURL = URL(string: ready.url)
                case .failure(let error):
                    self.isLoading = false
                    self.errorMessage = error.localizedDescription
                }
            }
        }
    }

    func promptForProjectFolder() {
        let panel = NSOpenPanel()
        panel.title = "Open Project in Frames"
        panel.message = "Choose a repository folder to explore designs in."
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.allowsMultipleSelection = false

        if panel.runModal() == .OK, let url = panel.url {
            openProject(at: url.path)
        }
    }

    func revealFramesFolder() {
        if let dir = framesDir {
            NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: dir)])
        } else if let root = projectRoot {
            NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: root)])
        }
    }

    func selectPage(_ pageId: String) {
        selectedPageId = pageId
        runBridge("selectPage(\(Self.jsString(pageId)))")
    }

    func setTheme(_ mode: CanvasThemeMode) {
        themeMode = mode
        runBridge("setTheme(\(Self.jsString(mode.rawValue)))")
    }

    func cycleTheme() {
        let next: CanvasThemeMode
        switch themeMode {
        case .light: next = .dark
        case .dark: next = .both
        case .both: next = .light
        }
        setTheme(next)
    }

    func setTool(_ mode: CanvasToolMode) {
        toolMode = mode
        runBridge("setTool(\(Self.jsString(mode.rawValue)))")
    }

    func zoomIn() { runBridge("zoomIn()") }
    func zoomOut() { runBridge("zoomOut()") }
    func zoomReset() { runBridge("zoomReset()") }
    func zoomToFit() { runBridge("zoomToFit()") }
    func reloadCanvas() { webView?.reload() }

    func stopEngine() {
        engine.stop()
    }

    func handleBridgeMessage(_ body: Any) {
        guard let dict = body as? [String: Any],
              let type = dict["type"] as? String
        else { return }

        if type == "zoom", let percent = dict["percent"] as? Int {
            zoomPercent = percent
            return
        }

        if type == "state" {
            if let name = dict["projectName"] as? String {
                projectName = name
            }
            if let activeId = dict["activePageId"] as? String {
                selectedPageId = activeId
            }
            if let themeRaw = dict["themeMode"] as? String,
               let parsed = CanvasThemeMode(rawValue: themeRaw)
            {
                themeMode = parsed
            }
            if let toolRaw = dict["toolMode"] as? String,
               let parsed = CanvasToolMode(rawValue: toolRaw)
            {
                toolMode = parsed
            }
            if let rawPages = dict["pages"] as? [[String: Any]] {
                pages = rawPages.compactMap { item in
                    guard let id = item["id"] as? String,
                          let title = item["title"] as? String
                    else { return nil }
                    let folder = item["folder"] as? String ?? ""
                    let relPath = item["relPath"] as? String ?? id
                    let count = item["frameCount"] as? Int ?? 0
                    let rawFrames = item["frames"] as? [[String: Any]] ?? []
                    let frames = rawFrames.compactMap { f -> FrameItemSummary? in
                        guard let fid = f["id"] as? String,
                              let ftitle = f["title"] as? String
                        else { return nil }
                        let width = f["width"] as? Int ?? 1280
                        let height = f["height"] as? Int
                        return FrameItemSummary(id: fid, title: ftitle, width: width, height: height)
                    }
                    return PageSummary(
                        id: id,
                        title: title,
                        folder: folder,
                        relPath: relPath,
                        frameCount: count,
                        frames: frames
                    )
                }
            }
        }
    }

    private func runBridge(_ expression: String) {
        webView?.evaluateJavaScript("window.__frames && window.__frames.\(expression)", completionHandler: nil)
    }

    private static func jsString(_ value: String) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: [value]),
              let raw = String(data: data, encoding: .utf8),
              raw.count >= 2
        else { return "\"\"" }
        return String(raw.dropFirst().dropLast())
    }

    private static func resolveInitialProjectPath() -> String? {
        let args = Array(CommandLine.arguments.dropFirst())
        for arg in args where !arg.hasPrefix("-") {
            var isDir: ObjCBool = false
            if FileManager.default.fileExists(atPath: arg, isDirectory: &isDir), isDir.boolValue {
                return URL(fileURLWithPath: arg).standardizedFileURL.path
            }
        }

        if let envDir = ProcessInfo.processInfo.environment["FRAMES_PROJECT_DIR"],
           FileManager.default.fileExists(atPath: envDir)
        {
            return envDir
        }

        if let saved = UserDefaults.standard.string(forKey: Self.lastProjectKey),
           FileManager.default.fileExists(atPath: saved)
        {
            return saved
        }
        return nil
    }
}
