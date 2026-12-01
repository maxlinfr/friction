import SwiftUI
import WebKit

/// Full-screen instagram.com with the friction engine injected.
struct BrowserView: UIViewRepresentable {
    static let home = URL(string: "https://www.instagram.com/")!

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WebContainer {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()              // keeps you logged in
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []

        let content = WKUserContentController()
        content.add(context.coordinator, name: "friction")
        config.userContentController = content

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.allowsBackForwardNavigationGestures = true
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        webView.scrollView.contentInsetAdjustmentBehavior = .never   // page draws under the island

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

        let container = WebContainer(webView: webView)
        context.coordinator.container = container
        context.coordinator.attach(webView)
        webView.load(URLRequest(url: Self.home))
        return container
    }

    func updateUIView(_ container: WebContainer, context: Context) {}

    /// Hosts the web view and owns its top edge. Everywhere except Reels the web view starts
    /// below the status bar / Dynamic Island (the strip above shows the system background);
    /// on Reels it runs edge to edge. Only a constraint changes, so the WKWebView survives.
    final class WebContainer: UIView {
        let webView: WKWebView
        private var topConstraint: NSLayoutConstraint?
        private var fullBleed = false   // the app opens on the feed

        init(webView: WKWebView) {
            self.webView = webView
            super.init(frame: .zero)
            backgroundColor = .systemBackground
            webView.translatesAutoresizingMaskIntoConstraints = false
            addSubview(webView)
            let t = webView.topAnchor.constraint(equalTo: topAnchor)
            NSLayoutConstraint.activate([
                t,
                webView.leadingAnchor.constraint(equalTo: leadingAnchor),
                webView.trailingAnchor.constraint(equalTo: trailingAnchor),
                webView.bottomAnchor.constraint(equalTo: bottomAnchor),
            ])
            topConstraint = t
        }

        @available(*, unavailable)
        required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

        /// The real device inset (SwiftUI's ignoresSafeArea can zero the view's own value).
        private var inset: CGFloat { window?.safeAreaInsets.top ?? safeAreaInsets.top }

        func setFullBleed(_ value: Bool, animated: Bool) {
            guard value != fullBleed else { return }
            fullBleed = value
            apply(animated: animated)
        }

        private func apply(animated: Bool) {
            topConstraint?.constant = fullBleed ? 0 : inset
            guard animated, window != nil else { return layoutIfNeeded() }
            UIView.animate(withDuration: 0.2, delay: 0, options: [.curveEaseInOut, .beginFromCurrentState]) {
                self.layoutIfNeeded()
            }
        }

        override func didMoveToWindow() {
            super.didMoveToWindow()
            apply(animated: false)
        }

        override func safeAreaInsetsDidChange() {
            super.safeAreaInsetsDidChange()
            apply(animated: false)
        }
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
        private weak var webView: WKWebView?
        weak var container: WebContainer?
        private var injectedSignature = ""
        private var lastLiveCheck = Date.distantPast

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
            let config = FrictionSettings.configScript(engineLabel: engine.label)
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
                DispatchQueue.main.async { [weak self] in
                    self?.container?.setFullBleed(surface == "reels", animated: true)
                }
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
    }
}
