import Foundation

struct EngineReadyEvent: Decodable, Sendable {
    let event: String
    let url: String
    let port: Int
    let projectName: String
    let projectRoot: String
    let framesDir: String
}

enum EngineError: LocalizedError {
    case bunNotFound
    case engineScriptNotFound
    case failedToStart(String)

    var errorDescription: String? {
        switch self {
        case .bunNotFound:
            return "Could not find `bun` in PATH or standard install locations."
        case .engineScriptNotFound:
            return "Could not locate Frames engine/cli.ts."
        case .failedToStart(let message):
            return "Frames engine failed to start: \(message)"
        }
    }
}

private final class StartAccumulator: @unchecked Sendable {
    private let lock = NSLock()
    private var resolved = false
    private var stdoutBuffer = Data()
    private var stderrBuffer = Data()
    private let onReady: @Sendable (Result<EngineReadyEvent, Error>) -> Void

    init(onReady: @escaping @Sendable (Result<EngineReadyEvent, Error>) -> Void) {
        self.onReady = onReady
    }

    func appendStdout(_ chunk: Data) -> EngineReadyEvent? {
        lock.lock()
        defer { lock.unlock() }
        stdoutBuffer.append(chunk)
        while let newlineRange = stdoutBuffer.range(of: Data([0x0A])) {
            let lineData = stdoutBuffer.subdata(in: 0..<newlineRange.lowerBound)
            stdoutBuffer.removeSubrange(0..<newlineRange.upperBound)
            if let event = try? JSONDecoder().decode(EngineReadyEvent.self, from: lineData),
               event.event == "ready"
            {
                return event
            }
        }
        return nil
    }

    func appendStderr(_ chunk: Data) {
        lock.lock()
        stderrBuffer.append(chunk)
        lock.unlock()
    }

    func stderrText() -> String {
        lock.lock()
        defer { lock.unlock() }
        return String(data: stderrBuffer, encoding: .utf8)?
            .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    }

    func finish(_ result: Result<EngineReadyEvent, Error>) {
        lock.lock()
        let already = resolved
        resolved = true
        lock.unlock()
        if !already {
            onReady(result)
        }
    }
}

final class EngineProcess: @unchecked Sendable {
    private var process: Process?
    private let lock = NSLock()

    static func locateBun() -> String? {
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        let candidates = [
            ProcessInfo.processInfo.environment["BUN_BIN"],
            "\(home)/.local/share/vite-plus/bin/bun",
            "\(home)/.bun/bin/bun",
            "/opt/homebrew/bin/bun",
            "/usr/local/bin/bun",
        ].compactMap { $0 }

        for path in candidates {
            if FileManager.default.isExecutableFile(atPath: path) {
                return path
            }
        }

        if let pathEnv = ProcessInfo.processInfo.environment["PATH"] {
            for dir in pathEnv.split(separator: ":") {
                let candidate = "\(dir)/bun"
                if FileManager.default.isExecutableFile(atPath: candidate) {
                    return candidate
                }
            }
        }
        return nil
    }

    static func locateEngineScript() -> String? {
        let fm = FileManager.default
        var roots: [String] = []

        if let envRoot = ProcessInfo.processInfo.environment["FRAMES_REPO_ROOT"] {
            roots.append(envRoot)
        }
        if let infoRoot = Bundle.main.infoDictionary?["FramesRepoRoot"] as? String {
            roots.append(infoRoot)
        }
        if let resourcePath = Bundle.main.resourcePath {
            roots.append(resourcePath)
        }

        var current = URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent()
        for _ in 0..<6 {
            roots.append(current.path)
            current = current.deletingLastPathComponent()
        }

        for root in roots {
            let cli = URL(fileURLWithPath: root).appendingPathComponent("engine/cli.ts").path
            if fm.fileExists(atPath: cli) {
                return cli
            }
        }
        return nil
    }

    func start(
        projectDirectory: String,
        onReady: @escaping @Sendable (Result<EngineReadyEvent, Error>) -> Void
    ) {
        stop()

        guard let bunPath = Self.locateBun() else {
            onReady(.failure(EngineError.bunNotFound))
            return
        }
        guard let cliPath = Self.locateEngineScript() else {
            onReady(.failure(EngineError.engineScriptNotFound))
            return
        }

        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: bunPath)
        proc.arguments = [cliPath, projectDirectory, "--json"]
        proc.currentDirectoryURL = URL(fileURLWithPath: cliPath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()

        var env = ProcessInfo.processInfo.environment
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        let extraPaths = [
            "\(home)/.local/share/vite-plus/bin",
            "\(home)/.bun/bin",
            "/opt/homebrew/bin",
            "/usr/local/bin",
            "/usr/bin",
            "/bin",
        ]
        let existingPath = env["PATH"] ?? ""
        env["PATH"] = (extraPaths + [existingPath]).filter { !$0.isEmpty }.joined(separator: ":")
        proc.environment = env

        let stdoutPipe = Pipe()
        let stderrPipe = Pipe()
        proc.standardOutput = stdoutPipe
        proc.standardError = stderrPipe

        let accumulator = StartAccumulator(onReady: onReady)

        stdoutPipe.fileHandleForReading.readabilityHandler = { handle in
            let chunk = handle.availableData
            if chunk.isEmpty {
                handle.readabilityHandler = nil
                return
            }
            if let event = accumulator.appendStdout(chunk) {
                handle.readabilityHandler = nil
                accumulator.finish(.success(event))
            }
        }

        stderrPipe.fileHandleForReading.readabilityHandler = { handle in
            let chunk = handle.availableData
            if chunk.isEmpty {
                handle.readabilityHandler = nil
                return
            }
            accumulator.appendStderr(chunk)
        }

        proc.terminationHandler = { finished in
            stdoutPipe.fileHandleForReading.readabilityHandler = nil
            stderrPipe.fileHandleForReading.readabilityHandler = nil
            let errText = accumulator.stderrText()
            let msg = errText.isEmpty ? "Exited with status \(finished.terminationStatus)" : errText
            accumulator.finish(.failure(EngineError.failedToStart(msg)))
        }

        do {
            try proc.run()
            lock.lock()
            self.process = proc
            lock.unlock()
        } catch {
            accumulator.finish(.failure(error))
        }
    }

    func stop() {
        lock.lock()
        let proc = self.process
        self.process = nil
        lock.unlock()

        if let proc, proc.isRunning {
            proc.terminate()
        }
    }

    deinit {
        stop()
    }
}
