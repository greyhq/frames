import AppKit
import WebKit

/// Transparent drag handle along the frameless titlebar edge so the user can
/// drag the window without interfering with canvas interactions below.
final class TitlebarDragView: NSView {
    override var mouseDownCanMoveWindow: Bool { true }

    override func hitTest(_ point: NSPoint) -> NSView? {
        // Only capture drags in the narrow top 10px edge or far-left traffic-light strip
        // so floating HUD buttons at y=12..46 remain clickable.
        let local = convert(point, from: superview)
        if local.y > bounds.height - 10 || local.x < 78 {
            return self
        }
        return nil
    }
}

/// Drop target overlay allowing the user to drag any project folder onto the window.
final class FolderDropContainerView: NSView {
    var onFolderDropped: ((URL) -> Void)?

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        registerForDraggedTypes([.fileURL])
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation {
        return extractDirectoryURL(from: sender) != nil ? .copy : []
    }

    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        guard let url = extractDirectoryURL(from: sender) else {
            return false
        }
        onFolderDropped?(url)
        return true
    }

    private func extractDirectoryURL(from info: NSDraggingInfo) -> URL? {
        guard let items = info.draggingPasteboard.readObjects(forClasses: [NSURL.self]) as? [URL],
              let first = items.first
        else {
            return nil
        }
        var isDir: ObjCBool = false
        guard FileManager.default.fileExists(atPath: first.path, isDirectory: &isDir), isDir.boolValue else {
            return nil
        }
        return first
    }
}

@MainActor
final class CanvasWindowController: NSWindowController, WKNavigationDelegate {
    private let webView: WKWebView
    private let loadingView: NSVisualEffectView
    private let statusLabel: NSTextField
    private let spinner: NSProgressIndicator
    private let engine = EngineProcess()

    private(set) var currentProjectRoot: String?
    private(set) var currentFramesDir: String?
    var onProjectOpened: ((String) -> Void)?

    init() {
        let initialFrame = NSRect(x: 0, y: 0, width: 1440, height: 900)
        let window = NSWindow(
            contentRect: initialFrame,
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        window.title = "Frames"
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.minSize = NSSize(width: 720, height: 480)
        window.isReleasedWhenClosed = false
        window.backgroundColor = NSColor(calibratedRed: 0.906, green: 0.906, blue: 0.914, alpha: 1.0)
        window.center()
        window.setFrameAutosaveName("FramesMainWindow")

        let webConfig = WKWebViewConfiguration()
        webConfig.preferences.setValue(true, forKey: "developerExtrasEnabled")

        let wv = WKWebView(frame: initialFrame, configuration: webConfig)
        wv.autoresizingMask = [.width, .height]
        wv.allowsBackForwardNavigationGestures = false
        wv.allowsMagnification = false
        wv.setValue(false, forKey: "drawsBackground")
        if #available(macOS 13.3, *) {
            wv.isInspectable = true
        }
        self.webView = wv

        let loading = NSVisualEffectView(frame: initialFrame)
        loading.autoresizingMask = [.width, .height]
        loading.material = .underWindowBackground
        loading.blendingMode = .behindWindow
        loading.state = .active
        self.loadingView = loading

        let spin = NSProgressIndicator()
        spin.style = .spinning
        spin.controlSize = .small
        spin.translatesAutoresizingMaskIntoConstraints = false
        self.spinner = spin

        let label = NSTextField(labelWithString: "Starting Frames…")
        label.font = NSFont.systemFont(ofSize: 13, weight: .medium)
        label.textColor = .secondaryLabelColor
        label.alignment = .center
        label.lineBreakMode = .byWordWrapping
        label.maximumNumberOfLines = 6
        label.translatesAutoresizingMaskIntoConstraints = false
        self.statusLabel = label

        super.init(window: window)

        let container = FolderDropContainerView(frame: initialFrame)
        container.autoresizingMask = [.width, .height]
        container.onFolderDropped = { [weak self] url in
            self?.openProject(at: url.path)
        }

        let dragStrip = TitlebarDragView(frame: NSRect(x: 0, y: initialFrame.height - 44, width: initialFrame.width, height: 44))
        dragStrip.autoresizingMask = [.width, .minYMargin]

        let stack = NSStackView(views: [spin, label])
        stack.orientation = .vertical
        stack.alignment = .centerX
        stack.spacing = 10
        stack.translatesAutoresizingMaskIntoConstraints = false
        loading.addSubview(stack)

        NSLayoutConstraint.activate([
            stack.centerXAnchor.constraint(equalTo: loading.centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: loading.centerYAnchor),
            label.widthAnchor.constraint(lessThanOrEqualToConstant: 460),
        ])

        container.addSubview(wv)
        container.addSubview(loading)
        container.addSubview(dragStrip)
        window.contentView = container

        wv.navigationDelegate = self
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    func openProject(at projectPath: String) {
        let normalized = URL(fileURLWithPath: projectPath).standardizedFileURL.path
        currentProjectRoot = normalized
        window?.title = "Frames — \(URL(fileURLWithPath: normalized).lastPathComponent)"
        showLoading("Opening \(URL(fileURLWithPath: normalized).lastPathComponent)…")

        engine.start(projectDirectory: normalized) { [weak self] result in
            Task { @MainActor in
                guard let self else { return }
                switch result {
                case .success(let ready):
                    self.currentFramesDir = ready.framesDir
                    self.window?.title = "Frames — \(ready.projectName)"
                    self.onProjectOpened?(ready.projectRoot)
                    if let url = URL(string: ready.url) {
                        self.webView.load(URLRequest(url: url))
                    }
                case .failure(let error):
                    self.showError(error.localizedDescription)
                }
            }
        }
    }

    func stopEngine() {
        engine.stop()
    }

    func reloadCanvas() {
        webView.reload()
    }

    func runBridge(_ expression: String) {
        webView.evaluateJavaScript("window.__frames && window.__frames.\(expression)", completionHandler: nil)
    }

    func revealFramesFolder() {
        if let dir = currentFramesDir {
            NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: dir)])
        } else if let root = currentProjectRoot {
            NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: root)])
        }
    }

    private func showLoading(_ message: String) {
        spinner.isHidden = false
        spinner.startAnimation(nil)
        statusLabel.stringValue = message
        statusLabel.textColor = .secondaryLabelColor
        loadingView.alphaValue = 1
        loadingView.isHidden = false
    }

    private func showError(_ message: String) {
        spinner.stopAnimation(nil)
        spinner.isHidden = true
        statusLabel.stringValue = message
        statusLabel.textColor = .systemRed
        loadingView.alphaValue = 1
        loadingView.isHidden = false
    }

    // MARK: - WKNavigationDelegate

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        spinner.stopAnimation(nil)
        NSAnimationContext.runAnimationGroup({ ctx in
            ctx.duration = 0.18
            loadingView.animator().alphaValue = 0
        }, completionHandler: { [weak self] in
            Task { @MainActor in
                self?.loadingView.isHidden = true
            }
        })
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        showError(error.localizedDescription)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        showError(error.localizedDescription)
    }
}
