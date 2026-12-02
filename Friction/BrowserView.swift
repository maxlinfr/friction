import SwiftUI
import WebKit

/// Full-screen instagram.com with the friction engine injected.
struct BrowserView: UIViewRepresentable {
    static let home = URL(string: "https://www.instagram.com/")!

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()              // keeps you logged in
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []

        let content = WKUserContentController()
        content.add(context.coordinator, name: "friction")
        config.userContentController = content

        let webView = InsetReportingWebView(frame: .zero, configuration: config)
        webView.onInsetMayHaveChanged = { [weak coordinator = context.coordinator] in coordinator?.pushSafeTop() }
        webView.allowsBackForwardNavigationGestures = true
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        webView.scrollView.contentInsetAdjustmentBehavior = .never   // full-bleed; the page reads env(safe-area-inset-top) itself

        // No white flashes at launch, in light or dark mode.
        webView.isOpaque = false
        webView.backgroundColor = .systemBackground
        webView.scrollView.backgroundColor = .systemBackground
        webView.underPageBackgroundColor = .systemBackground

        let refresh = UIRefreshControl()
        refresh.addTarget(context.coordinator, action: #selector(Coordinator.pullToRefresh(_:)), for: .valueChanged)
        webView.scrollView.refreshControl = refresh

        #if DEBUG
        if #available(iOS 16.4, *) { webView.isInspectable = true }
        #endif

        context.coordinator.attach(webView)
        webView.load(URLRequest(url: Self.home))
        return webView
    }

    func updateUIView(_ webView: WKWebView, context: Context) {}

    /// Reports (via a callback) when the window or its safe area changes; no layout-pass polling.
    final class InsetReportingWebView: WKWebView {
        var onInsetMayHaveChanged: (() -> Void)?
        override func didMoveToWindow() {
            super.didMoveToWindow()
            onInsetMayHaveChanged?()
        }
        override func safeAreaInsetsDidChange() {
            super.safeAreaInsetsDidChange()
            onInsetMayHaveChanged?()
        }
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
        private weak var webView: WKWebView?
        private var injectedSignature = ""
        private var lastLiveCheck = Date.distantPast
        private var lastSafeTop: Double?

        /// The window's top safe-area inset in points, or 0 if there is no window yet.
        private var safeTop: Double { Double(webView?.window?.safeAreaInsets.top ?? 0) }

        /// Tells the engine the inset (its fallback when env(safe-area-inset-top) is 0).
        /// Called on window/inset changes (only when the value changed) and after each didFinish.
        func pushSafeTop(force: Bool = false) {
            DispatchQueue.main.async { [weak self] in
                guard let self = self, let webView = self.webView else { return }
                let top = self.safeTop
                guard force || top != self.lastSafeTop else { return }
                self.lastSafeTop = top
                webView.evaluateJavaScript("window.__friction && window.__friction.setSafeTop && window.__friction.setSafeTop(\(top))") { _, _ in }
            }
        }

        func attach(_ webView: WKWebView) {
            self.webView = webView
            installScripts()
            checkLiveEngine()
            NotificationCenter.default.addObserver(
                self, selector: #selector(didBecomeActive),
                name: UIApplication.didBecomeActiveNotification, object: nil)
        }

        /// (Re)injects config + engine. Called at launch, on settings changes and when a
        /// newer live engine arrives. Never touches the network.
        private func installScripts() {
            guard let content = webView?.configuration.userContentController else { return }
            let engine = FrictionSettings.currentEngine()
            let config = FrictionSettings.configScript(engineLabel: engine.label, safeTop: safeTop)
            content.removeAllUserScripts()
            content.addUserScript(WKUserScript(source: config,
                                               injectionTime: .atDocumentStart, forMainFrameOnly: true))
            if let source = engine.source {
                content.addUserScript(WKUserScript(source: source,
                                                   injectionTime: .atDocumentStart, forMainFrameOnly: true))
            }
            injectedSignature = signature()
        }

        /// Everything that, when changed in Settings, needs a reinstall + reload.
        private func signature() -> String {
            let engine = FrictionSettings.currentEngine()
            return FrictionSettings.configScript(engineLabel: engine.stableLabel) + "|\(engine.source?.hashValue ?? 0)"   // source hash, not the dated label
        }

        @objc private func didBecomeActive() {
            if signature() != injectedSignature {
                installScripts()
                webView?.reload()
            }
            checkLiveEngine()
        }

        /// DEV ONLY (see the live engine note in FrictionSettings). Background fetch, at most
        /// once a minute. If the new copy changes what is injected, reinstall and reload once.
        private func checkLiveEngine() {
            guard FrictionSettings.liveEngineEnabled,
                  Date().timeIntervalSince(lastLiveCheck) >= 60 else { return }
            lastLiveCheck = Date()
            FrictionSettings.fetchLive { [weak self] fetched in
                guard let self = self, fetched != nil else { return }
                if self.signature() != self.injectedSignature {
                    self.installScripts()
                    self.webView?.reload()
                }
            }
        }

        @objc func pullToRefresh(_ sender: UIRefreshControl) {
            webView?.reload()
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { sender.endRefreshing() }
        }

        // MARK: Navigation: keep Instagram (and its login flow) inside, send everything else out.

        private func isInternal(_ url: URL) -> Bool {
            guard let host = url.host?.lowercased() else { return true } // about:blank, data:, etc.
            let allowed = ["instagram.com", "cdninstagram.com", "facebook.com", "fbcdn.net", "fb.com"]
            return allowed.contains { host == $0 || host.hasSuffix("." + $0) }
        }

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard let url = action.request.url else { return decisionHandler(.allow) }
            let scheme = url.scheme?.lowercased() ?? ""
            if (scheme == "http" || scheme == "https") && !isInternal(url) && action.targetFrame?.isMainFrame != false {
                UIApplication.shared.open(url)
                return decisionHandler(.cancel)
            }
            if scheme != "http" && scheme != "https" && scheme != "about" && scheme != "data" && scheme != "blob" {
                // instagram://, mailto:, tel: etc. — don't bounce the user into the native app.
                return decisionHandler(.cancel)
            }
            decisionHandler(.allow)
        }

        // target=_blank links: open in place if Instagram, externally otherwise.
        func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                     for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
            if let url = action.request.url {
                if isInternal(url) { webView.load(action.request) } else { UIApplication.shared.open(url) }
            }
            return nil
        }

        // MARK: Engine -> Swift messages

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            guard let dict = message.body as? [String: Any], let type = dict["type"] as? String else {
                #if DEBUG
                print("[friction]", message.body)   // plain debug log lines
                #endif
                return
            }
            switch type {
            case "surface":
                // Light status bar (white text) over black Reels; default elsewhere.
                let surface = dict["surface"] as? String
                ShellState.setStatusStyle(surface == "reels" ? .lightContent : .default)
            case "scroll":
                // "Heavier scrolling": a lower deceleration rate means shorter momentum glides.
                guard let decel = (dict["decel"] as? NSNumber)?.doubleValue, decel.isFinite else { return }
                let clamped = min(max(decel, 0.95), 0.998)
                webView?.scrollView.decelerationRate = UIScrollView.DecelerationRate(rawValue: CGFloat(clamped))
            default:
                break   // unknown types are ignored
            }
        }

        private func resetScroll() {
            webView?.scrollView.decelerationRate = .normal
        }

        func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) { resetScroll() }
        func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) { resetScroll() }
        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { pushSafeTop(force: true) }
    }
}
