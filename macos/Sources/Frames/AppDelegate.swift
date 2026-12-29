import AppKit

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    private static let lastProjectKey = "FramesLastProjectPath"
    private var windowController: CanvasWindowController?

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        setupMenuBar()

        let controller = CanvasWindowController()
        controller.onProjectOpened = { path in
            UserDefaults.standard.set(path, forKey: Self.lastProjectKey)
        }
        self.windowController = controller
        controller.showWindow(nil)
        NSApp.activate(ignoringOtherApps: true)

        if let initialPath = resolveInitialProjectPath() {
            controller.openProject(at: initialPath)
        } else {
            promptForProjectFolder()
        }
    }

    func application(_ sender: NSApplication, openFile filename: String) -> Bool {
        var isDir: ObjCBool = false
        if FileManager.default.fileExists(atPath: filename, isDirectory: &isDir), isDir.boolValue {
            windowController?.openProject(at: filename)
            windowController?.showWindow(nil)
            NSApp.activate(ignoringOtherApps: true)
            return true
        }
        return false
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag {
            windowController?.showWindow(nil)
        }
        return true
    }

    func applicationWillTerminate(_ notification: Notification) {
        windowController?.stopEngine()
    }

    private func resolveInitialProjectPath() -> String? {
        // 1. CLI argument (skip Xcode/macOS system flags like -NSDocumentRevisionsDebugMode)
        let args = Array(CommandLine.arguments.dropFirst())
        for arg in args where !arg.hasPrefix("-") {
            var isDir: ObjCBool = false
            if FileManager.default.fileExists(atPath: arg, isDirectory: &isDir), isDir.boolValue {
                return URL(fileURLWithPath: arg).standardizedFileURL.path
            }
        }

        // 2. Environment variable
        if let envDir = ProcessInfo.processInfo.environment["FRAMES_PROJECT_DIR"],
           FileManager.default.fileExists(atPath: envDir)
        {
            return envDir
        }

        // 3. Remembered last project
        if let saved = UserDefaults.standard.string(forKey: Self.lastProjectKey),
           FileManager.default.fileExists(atPath: saved)
        {
            return saved
        }

        return nil
    }

    private func setupMenuBar() {
        let mainMenu = NSMenu()

        // App menu
        let appItem = NSMenuItem()
        let appMenu = NSMenu(title: "Frames")
        appMenu.addItem(withTitle: "About Frames", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Hide Frames", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Quit Frames", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu
        mainMenu.addItem(appItem)

        // File menu
        let fileItem = NSMenuItem()
        let fileMenu = NSMenu(title: "File")
        fileMenu.addItem(withTitle: "Open Project…", action: #selector(openProjectMenuAction), keyEquivalent: "o")
        let revealItem = NSMenuItem(title: "Reveal .frames in Finder", action: #selector(revealFramesAction), keyEquivalent: "r")
        revealItem.keyEquivalentModifierMask = [.command, .shift]
        fileMenu.addItem(revealItem)
        fileMenu.addItem(.separator())
        fileMenu.addItem(withTitle: "Close Window", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        fileItem.submenu = fileMenu
        mainMenu.addItem(fileItem)

        // Edit menu (enables Cmd+C/V/X/A inside interactive inputs on frames)
        let editItem = NSMenuItem()
        let editMenu = NSMenu(title: "Edit")
        editMenu.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
        editMenu.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "Z")
        editMenu.addItem(.separator())
        editMenu.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editItem.submenu = editMenu
        mainMenu.addItem(editItem)

        // View menu
        let viewItem = NSMenuItem()
        let viewMenu = NSMenu(title: "View")
        viewMenu.addItem(withTitle: "Zoom In", action: #selector(zoomInAction), keyEquivalent: "=")
        viewMenu.addItem(withTitle: "Zoom Out", action: #selector(zoomOutAction), keyEquivalent: "-")
        viewMenu.addItem(withTitle: "Actual Size", action: #selector(zoomResetAction), keyEquivalent: "0")
        viewMenu.addItem(withTitle: "Zoom to Fit", action: #selector(zoomToFitAction), keyEquivalent: "1")
        viewMenu.addItem(.separator())
        let themeItem = NSMenuItem(title: "Cycle Theme (Light / Dark / Both)", action: #selector(cycleThemeAction), keyEquivalent: "a")
        themeItem.keyEquivalentModifierMask = [.command, .shift]
        viewMenu.addItem(themeItem)
        viewMenu.addItem(.separator())
        viewMenu.addItem(withTitle: "Reload Canvas", action: #selector(reloadCanvasAction), keyEquivalent: "r")
        viewItem.submenu = viewMenu
        mainMenu.addItem(viewItem)

        // Window menu
        let windowItem = NSMenuItem()
        let windowMenu = NSMenu(title: "Window")
        windowMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        windowItem.submenu = windowMenu
        mainMenu.addItem(windowItem)

        NSApp.mainMenu = mainMenu
        NSApp.windowsMenu = windowMenu
    }

    @objc private func openProjectMenuAction() {
        promptForProjectFolder()
    }

    @objc private func revealFramesAction() {
        windowController?.revealFramesFolder()
    }

    @objc private func zoomInAction() {
        windowController?.runBridge("zoomIn()")
    }

    @objc private func zoomOutAction() {
        windowController?.runBridge("zoomOut()")
    }

    @objc private func zoomResetAction() {
        windowController?.runBridge("zoomReset()")
    }

    @objc private func zoomToFitAction() {
        windowController?.runBridge("zoomToFit()")
    }

    @objc private func cycleThemeAction() {
        windowController?.runBridge("cycleTheme()")
    }

    @objc private func reloadCanvasAction() {
        windowController?.reloadCanvas()
    }

    private func promptForProjectFolder() {
        let panel = NSOpenPanel()
        panel.title = "Open Project in Frames"
        panel.message = "Choose a repository folder to explore designs in."
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.allowsMultipleSelection = false

        if panel.runModal() == .OK, let url = panel.url {
            windowController?.openProject(at: url.path)
        }
    }
}
