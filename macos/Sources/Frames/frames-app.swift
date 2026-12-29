import AppKit
import SwiftUI
import UniformTypeIdentifiers

struct FramesContentView: View {
    @Bindable var state: AppState
    @State private var isDropTargeted = false

    var body: some View {
        NavigationSplitView(columnVisibility: $state.columnVisibility) {
            sidebar
        } detail: {
            detailCanvas
        }
        .navigationTitle(state.activePageTitle)
        .navigationSubtitle(state.projectName)
        .toolbar {
            ToolbarItemGroup(placement: .principal) {
                Picker("Tool", selection: Binding(
                    get: { state.toolMode },
                    set: { state.setTool($0) }
                )) {
                    ForEach(CanvasToolMode.allCases) { mode in
                        Label(mode.label, systemImage: mode.systemImage)
                            .tag(mode)
                    }
                }
                .pickerStyle(.segmented)
                .labelsHidden()
                .help("Interact (V) or Hand pan (H)")

                Picker("Appearance", selection: Binding(
                    get: { state.themeMode },
                    set: { state.setTheme($0) }
                )) {
                    ForEach(CanvasThemeMode.allCases) { mode in
                        Label(mode.label, systemImage: mode.systemImage)
                            .tag(mode)
                    }
                }
                .pickerStyle(.segmented)
                .labelsHidden()
                .help("Light, Dark, or Both (⇧⌘A)")
            }

            ToolbarItemGroup(placement: .primaryAction) {
                Button {
                    state.zoomOut()
                } label: {
                    Label("Zoom Out", systemImage: "minus.magnifyingglass")
                }
                .help("Zoom Out (⌘-)")

                Button {
                    state.zoomReset()
                } label: {
                    Text("\(state.zoomPercent)%")
                        .monospacedDigit()
                        .frame(minWidth: 38)
                }
                .help("Actual Size (⌘0)")

                Button {
                    state.zoomIn()
                } label: {
                    Label("Zoom In", systemImage: "plus.magnifyingglass")
                }
                .help("Zoom In (⌘+)")

                Button {
                    state.zoomToFit()
                } label: {
                    Label("Zoom to Fit", systemImage: "arrow.up.left.and.arrow.down.right")
                }
                .help("Zoom to Fit (⌘1)")

                Button {
                    state.promptForProjectFolder()
                } label: {
                    Label("Open Project", systemImage: "folder")
                }
                .help("Open Project Folder (⌘O)")
            }
        }
        .onDrop(of: [.fileURL], isTargeted: $isDropTargeted) { providers in
            guard let provider = providers.first else { return false }
            _ = provider.loadObject(ofClass: URL.self) { url, _ in
                guard let url else { return }
                var isDir: ObjCBool = false
                if FileManager.default.fileExists(atPath: url.path, isDirectory: &isDir), isDir.boolValue {
                    Task { @MainActor in
                        state.openProject(at: url.path)
                    }
                }
            }
            return true
        }
        .preferredColorScheme(
            state.themeMode == .dark ? .dark : (state.themeMode == .light ? .light : nil)
        )
    }

    private var sidebar: some View {
        List(selection: Binding(
            get: { state.selectedPageId },
            set: { newValue in
                if !newValue.isEmpty {
                    state.selectPage(newValue)
                }
            }
        )) {
            if state.pages.isEmpty {
                ContentUnavailableView(
                    "No Explorations",
                    systemImage: "rectangle.dashed",
                    description: Text("Add .tsx files to .frames/")
                )
            } else {
                ForEach(state.groupedPages, id: \.folder) { group in
                    Section(group.folder.isEmpty ? "Explorations" : group.folder) {
                        ForEach(group.pages) { page in
                            HStack {
                                Label(page.title, systemImage: "rectangle.3.group")
                                    .lineLimit(1)
                                Spacer()
                                Text("\(page.frameCount)")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                                    .monospacedDigit()
                            }
                            .tag(page.id)
                        }
                    }
                }
            }
        }
        .listStyle(.sidebar)
        .navigationSplitViewColumnWidth(min: 200, ideal: 230, max: 300)
        .safeAreaInset(edge: .bottom) {
            HStack {
                Button {
                    state.revealFramesFolder()
                } label: {
                    Label("Reveal .frames", systemImage: "folder")
                        .font(.caption)
                }
                .buttonStyle(.borderless)
                .foregroundStyle(.secondary)
                Spacer()
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
        }
    }

    private var detailCanvas: some View {
        ZStack {
            CanvasWebView(url: state.serverURL, state: state)
                .ignoresSafeArea(.container, edges: .top)

            if state.isLoading {
                VStack(spacing: 10) {
                    ProgressView()
                        .controlSize(.small)
                    Text("Opening \(state.projectName)…")
                        .font(.callout)
                        .foregroundStyle(.secondary)
                }
                .padding(24)
                .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 14))
            }

            if let errorMessage = state.errorMessage {
                VStack(spacing: 10) {
                    Image(systemName: "exclamationmark.triangle")
                        .font(.title2)
                        .foregroundStyle(.red)
                    Text(errorMessage)
                        .font(.callout)
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: 420)
                }
                .padding(24)
                .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 14))
            }

            if isDropTargeted {
                RoundedRectangle(cornerRadius: 16)
                    .strokeBorder(.tint, lineWidth: 2)
                    .padding(12)
                    .allowsHitTesting(false)
            }
        }
    }
}

final class FramesLifecycleDelegate: NSObject, NSApplicationDelegate {
    var onTerminate: (() -> Void)?
    var onOpenFolder: ((String) -> Void)?

    func applicationWillTerminate(_ notification: Notification) {
        onTerminate?()
    }

    func application(_ sender: NSApplication, openFile filename: String) -> Bool {
        var isDir: ObjCBool = false
        if FileManager.default.fileExists(atPath: filename, isDirectory: &isDir), isDir.boolValue {
            onOpenFolder?(filename)
            return true
        }
        return false
    }
}

struct FramesDesktopApp: App {
    @NSApplicationDelegateAdaptor(FramesLifecycleDelegate.self) private var delegate
    @State private var state = AppState()

    var body: some Scene {
        WindowGroup {
            FramesContentView(state: state)
                .frame(minWidth: 780, minHeight: 520)
                .onAppear {
                    delegate.onTerminate = {
                        MainActor.assumeIsolated {
                            state.stopEngine()
                        }
                    }
                    delegate.onOpenFolder = { path in
                        Task { @MainActor in
                            state.openProject(at: path)
                        }
                    }
                    if state.projectRoot == nil {
                        state.openInitialProjectIfAvailable()
                    }
                }
        }
        .defaultSize(width: 1440, height: 900)
        .windowToolbarStyle(.unified(showsTitle: true))
        .commands {
            CommandGroup(replacing: .newItem) {
                Button("Open Project…") {
                    state.promptForProjectFolder()
                }
                .keyboardShortcut("o", modifiers: .command)

                Button("Reveal .frames in Finder") {
                    state.revealFramesFolder()
                }
                .keyboardShortcut("r", modifiers: [.command, .shift])
            }

            CommandMenu("Canvas") {
                Button("Interact Tool") { state.setTool(.interact) }
                    .keyboardShortcut("v", modifiers: [])
                Button("Hand Tool") { state.setTool(.hand) }
                    .keyboardShortcut("h", modifiers: [])
                Divider()
                Button("Zoom In") { state.zoomIn() }
                    .keyboardShortcut("=", modifiers: .command)
                Button("Zoom Out") { state.zoomOut() }
                    .keyboardShortcut("-", modifiers: .command)
                Button("Actual Size") { state.zoomReset() }
                    .keyboardShortcut("0", modifiers: .command)
                Button("Zoom to Fit") { state.zoomToFit() }
                    .keyboardShortcut("1", modifiers: .command)
                Divider()
                Button("Cycle Theme (Light / Dark / Both)") { state.cycleTheme() }
                    .keyboardShortcut("a", modifiers: [.command, .shift])
                Divider()
                Button("Reload Canvas") { state.reloadCanvas() }
                    .keyboardShortcut("r", modifiers: .command)
            }
        }
    }
}
