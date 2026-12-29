import AppKit
import Foundation
import WebKit

/// Headless native WebKit screenshot renderer for AI agents (`Frames --screenshot ...`).
/// Uses the exact same WKWebView engine as the desktop app with zero Chromium dependency.
@MainActor
final class ScreenshotRunner: NSObject, WKNavigationDelegate {
    private let projectDir: String
    private let pageId: String
    private let frameId: String
    private let theme: String
    private let scale: Double
    private let outputPath: String

    private let engine = EngineProcess()
    private var webView: WKWebView?
    private var offscreenWindow: NSWindow?

    init(
        projectDir: String,
        pageId: String,
        frameId: String,
        theme: String,
        scale: Double,
        outputPath: String
    ) {
        self.projectDir = projectDir
        self.pageId = pageId
        self.frameId = frameId
        self.theme = theme
        self.scale = scale
        self.outputPath = outputPath
    }

    func run() {
        NSApp.setActivationPolicy(.prohibited)

        engine.start(projectDirectory: projectDir) { [weak self] result in
            Task { @MainActor in
                guard let self else { return }
                switch result {
                case .success(let ready):
                    self.loadCapturePage(baseURL: ready.url)
                case .failure(let error):
                    self.fail(error.localizedDescription)
                }
            }
        }
    }

    private func loadCapturePage(baseURL: String) {
        var components = URLComponents(string: baseURL)
        var items = [
            URLQueryItem(name: "capture", value: "1"),
            URLQueryItem(name: "theme", value: theme),
        ]
        if !pageId.isEmpty {
            items.append(URLQueryItem(name: "page", value: pageId))
        }
        if !frameId.isEmpty {
            items.append(URLQueryItem(name: "frame", value: frameId))
        }
        components?.queryItems = items

        guard let targetURL = components?.url else {
            fail("Invalid capture URL")
            return
        }

        let initialRect = NSRect(x: -10000, y: -10000, width: 1600, height: 1200)
        let window = NSWindow(
            contentRect: initialRect,
            styleMask: [.borderless],
            backing: .buffered,
            defer: false
        )
        window.isOpaque = false
        window.backgroundColor = .clear
        window.orderBack(nil)
        self.offscreenWindow = window

        let config = WKWebViewConfiguration()
        let wv = WKWebView(frame: NSRect(x: 0, y: 0, width: 1600, height: 1200), configuration: config)
        wv.navigationDelegate = self
        wv.setValue(false, forKey: "drawsBackground")
        window.contentView = wv
        self.webView = wv

        wv.load(URLRequest(url: targetURL))
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        // Wait for React render + fonts, then measure `#frames-capture-target`.
        Task { @MainActor in
            await self.measureAndCapture(webView: webView, attempts: 0)
        }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        fail(error.localizedDescription)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        fail(error.localizedDescription)
    }

    private func measureAndCapture(webView: WKWebView, attempts: Int) async {
        let js = """
        if (document.fonts && document.fonts.ready) {
          await document.fonts.ready;
        }
        const el = document.getElementById('frames-capture-target');
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { width: Math.ceil(r.width), height: Math.ceil(r.height) };
        """

        do {
            let result = try await webView.callAsyncJavaScript(js, arguments: [:], in: nil, contentWorld: .page)
            if let dict = result as? [String: Any],
               let width = (dict["width"] as? NSNumber)?.doubleValue,
               let height = (dict["height"] as? NSNumber)?.doubleValue,
               width > 0, height > 0
            {
                let targetSize = NSSize(width: width, height: height)
                offscreenWindow?.setContentSize(targetSize)
                webView.frame = NSRect(origin: .zero, size: targetSize)

                try await Task.sleep(nanoseconds: 180_000_000)

                let snapConfig = WKSnapshotConfiguration()
                snapConfig.rect = CGRect(origin: .zero, size: targetSize)
                snapConfig.snapshotWidth = NSNumber(value: Int(round(width * scale)))

                let image = try await webView.takeSnapshot(configuration: snapConfig)
                guard let tiff = image.tiffRepresentation,
                      let bitmap = NSBitmapImageRep(data: tiff),
                      let png = bitmap.representation(using: .png, properties: [:])
                else {
                    fail("Failed to encode PNG snapshot")
                    return
                }

                let outputURL = URL(fileURLWithPath: outputPath)
                try FileManager.default.createDirectory(
                    at: outputURL.deletingLastPathComponent(),
                    withIntermediateDirectories: true
                )
                try png.write(to: outputURL)

                let payload: [String: Any] = [
                    "ok": true,
                    "output": outputURL.path,
                    "width": Int(width),
                    "height": Int(height),
                    "scale": scale,
                ]
                if let json = try? JSONSerialization.data(withJSONObject: payload),
                   let str = String(data: json, encoding: .utf8)
                {
                    FileHandle.standardOutput.write(Data((str + "\n").utf8))
                }
                engine.stop()
                exit(0)
            } else if attempts < 40 {
                try await Task.sleep(nanoseconds: 100_000_000)
                await measureAndCapture(webView: webView, attempts: attempts + 1)
            } else {
                fail("Timed out waiting for #frames-capture-target to mount")
            }
        } catch {
            fail(error.localizedDescription)
        }
    }

    private func fail(_ message: String) {
        engine.stop()
        FileHandle.standardError.write(Data(("[frames screenshot] \(message)\n").utf8))
        exit(1)
    }
}
