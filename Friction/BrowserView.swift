import SwiftUI
import WebKit

/// Full-screen instagram.com with the friction engine injected.
struct BrowserView: UIViewRepresentable {
    static let home = URL(string: "https://www.instagram.com/")!

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> UIView {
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
        webView.scrollView.showsVerticalScrollIndicator = false      // pages scroll inside Instagram's own lists
        webView.scrollView.showsHorizontalScrollIndicator = false
        KeyboardAccessory.hide(in: webView)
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

        // The web view lives in a plain container so it can be shrunk above the keyboard in DM threads.
        let container = UIView()
        container.backgroundColor = .systemBackground
        webView.translatesAutoresizingMaskIntoConstraints = false
        container.addSubview(webView)
        let bottom = webView.bottomAnchor.constraint(equalTo: container.bottomAnchor)
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: container.topAnchor),
            webView.leadingAnchor.constraint(equalTo: container.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: container.trailingAnchor),
            bottom,
        ])
        context.coordinator.bottomConstraint = bottom
        context.coordinator.container = container

        context.coordinator.attach(webView)
        webView.load(URLRequest(url: Self.home))
        return container
    }

    func updateUIView(_ view: UIView, context: Context) {}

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
        weak var container: UIView?
        var bottomConstraint: NSLayoutConstraint?
        private var lastKeyboardFrame: CGRect?   // screen coordinates; nil when hidden
        private var keyboardUp = false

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
            NotificationCenter.default.addObserver(
                self, selector: #selector(keyboardWillChangeFrame(_:)),
                name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
            NotificationCenter.default.addObserver(
                self, selector: #selector(keyboardWillHide(_:)),
                name: UIResponder.keyboardWillHideNotification, object: nil)
            // Page lock: runs synchronously inside the scroll view's contentOffset setter (KVO "did change"),
            // i.e. in the same run-loop turn, before Core Animation commits the frame.
            offsetObservation = webView.scrollView.observe(\.contentOffset, options: [.new]) { [weak self] _, _ in
                self?.enforcePageLock()
            }
        }

        // MARK: Keyboard: resize the web view (like Capacitor's "native" keyboard resize mode)
        // On every page: iOS would otherwise pan the page for the keyboard (drifting caret, sliding header).
        // Shrinking the web view so its bottom meets the keyboard's top keeps the field visible, so no pan.

        private func logKeyboard(_ msg: String) {
            if FrictionSettings.debug { print("[friction] keyboard:", msg) }
        }

        private var lastReportedKeyboard: (up: Bool, height: Double)?

        /// Tells the engine the keyboard state, only when it changed.
        private func pushKeyboard(up: Bool, height: Double) {
            let h = up ? max(0, height) : 0
            if let last = lastReportedKeyboard, last.up == up, last.height == h { return }
            lastReportedKeyboard = (up, h)
            webView?.evaluateJavaScript("window.__friction && window.__friction.setKeyboard && window.__friction.setKeyboard(\(up ? "true" : "false"), \(h))") { _, _ in }
        }

        @objc private func keyboardWillChangeFrame(_ note: Notification) {
            guard let end = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue else { return }
            let screenH = webView?.window?.screen.bounds.height ?? UIScreen.main.bounds.height
            keyboardUp = end.minY < screenH - 1 && end.height > 0
            lastKeyboardFrame = keyboardUp ? end : nil
            let (d, o) = animationParams(note)
            applyKeyboardInset(duration: d, options: o)
            pushKeyboard(up: keyboardUp, height: Double(end.height))
            if !keyboardUp { zeroOffsetIfLocked() }
        }

        @objc private func keyboardWillHide(_ note: Notification) {
            keyboardUp = false
            lastKeyboardFrame = nil
            let (d, o) = animationParams(note)
            applyKeyboardInset(duration: d, options: o)
            pushKeyboard(up: false, height: 0)
            zeroOffsetIfLocked()
        }

        // MARK: Page lock (engine message {type:'page', lock:Bool})
        // While locked the page-level scroll view never moves and never bounces, so iOS's own scroll on
        // keyboard close can't show. Instagram scrolls inside its own lists, not this scroll view.

        private var pageLocked = false
        private var enforcingLock = false
        private var offsetObservation: NSKeyValueObservation?

        private func setPageLock(_ lock: Bool) {
            pageLocked = lock
            guard let scrollView = webView?.scrollView else { return }
            scrollView.bounces = !lock
            if lock { zeroOffsetIfLocked() }
        }

        private func enforcePageLock() {
            guard pageLocked, !enforcingLock, let scrollView = webView?.scrollView,
                  scrollView.contentOffset != .zero else { return }
            enforcingLock = true
            scrollView.setContentOffset(.zero, animated: false)
            enforcingLock = false
        }

        private func zeroOffsetIfLocked() { enforcePageLock() }

        private func animationParams(_ note: Notification) -> (Double, UIView.AnimationOptions) {
            let d = (note.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? NSNumber)?.doubleValue ?? 0.25
            let curve = (note.userInfo?[UIResponder.keyboardAnimationCurveUserInfoKey] as? NSNumber)?.uintValue ?? 7
            return (d, UIView.AnimationOptions(rawValue: curve << 16))
        }

        /// Sets the web view's bottom inset: the keyboard's height while it is up, else 0 (full-bleed).
        private func applyKeyboardInset(duration: Double, options: UIView.AnimationOptions) {
            guard let container = container, let constraint = bottomConstraint else { return }
            var inset: CGFloat = 0
            if keyboardUp, let kb = lastKeyboardFrame {
                let local = container.convert(kb, from: container.window?.screen.coordinateSpace ?? UIScreen.main.coordinateSpace)
                inset = max(0, container.bounds.height - local.minY)
            }
            guard constraint.constant != -inset else { return }
            logKeyboard("inset \(inset) path=\(webView?.url?.path ?? "-")")
            constraint.constant = -inset
            UIView.animate(withDuration: duration, delay: 0, options: [options, .beginFromCurrentState]) {
                container.layoutIfNeeded()
            }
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
            case "page":
                // Page lock (see above); main frame only, like the other page-level messages.
                guard message.frameInfo.isMainFrame, let lock = dict["lock"] as? Bool else { return }
                setPageLock(lock)
            case "report":
                // Only the Instagram main frame may open the report sheet.
                let host = message.frameInfo.request.url?.host?.lowercased() ?? ""
                guard message.frameInfo.isMainFrame,
                      host == "instagram.com" || host.hasSuffix(".instagram.com") else { return }
                handleReport(dict)
            default:
                break   // unknown types are ignored
            }
        }

        /// DEV ONLY (tuning panel "Report"). Snapshot first, then the sheet; no snapshot is not fatal.
        private func handleReport(_ dict: [String: Any]) {
            guard FrictionSettings.tuning, let webView = webView else { return }
            let cfg = WKSnapshotConfiguration()
            cfg.afterScreenUpdates = true
            webView.takeSnapshot(with: cfg) { image, _ in
                DispatchQueue.main.async {
                    ReportPresenter.present(ReportContext(body: dict, screenshot: image))
                }
            }
        }

        private func resetScroll() {
            webView?.scrollView.decelerationRate = .normal
        }

        func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) { resetScroll() }
        func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) { resetScroll(); setPageLock(false);KeyboardAccessory.hide(in: webView) }
        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { pushSafeTop(force: true); KeyboardAccessory.hide(in: webView) }
    }
}
