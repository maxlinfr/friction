import Foundation

/// Settings live in the iOS Settings app (Settings > Friction), so the app
/// itself has zero UI of its own: it is just Instagram, slightly worse.
enum FrictionSettings {
    static let intensityKey = "intensity"
    static let debugKey = "debug"
    static let liveEngineKey = "liveEngine"
    static let liveEngineBranchKey = "liveEngineBranch"
    static let tuningKey = "tuning"
    private static let liveFetchedKey = "liveEngineFetched"   // ISO8601 date of the cached copy
    private static let liveCachedBranchKey = "liveEngineCachedBranch"

    static func registerDefaults() {
        UserDefaults.standard.register(defaults: [
            intensityKey: 1.0,
            debugKey: false,
            liveEngineKey: false,
            liveEngineBranchKey: "live",
            tuningKey: false,
        ])
    }

    /// 0 = off, 0.6 = light, 1.0 = normal, 1.6 = strong
    static var intensity: Double { UserDefaults.standard.double(forKey: intensityKey) }
    static var debug: Bool { UserDefaults.standard.bool(forKey: debugKey) }
    static var tuning: Bool { UserDefaults.standard.bool(forKey: tuningKey) }

    // MARK: Engine selection

    /// The engine to inject right now, plus a label for the engine config field.
    struct Engine {
        let source: String?
        let label: String
        /// Label without the fetch date: stable across identical re-fetches, used for change detection.
        let stableLabel: String
    }

    /// Never touches the network: the cached live copy if live is on and one exists, else bundled.
    static func currentEngine() -> Engine {
        if liveEngineEnabled, let live = cachedLive() {
            return Engine(source: live.source, label: "live:\(live.branch) \(live.fetched)",
                          stableLabel: "live:\(live.branch)")
        }
        return Engine(source: bundledEngine, label: "bundled", stableLabel: "bundled")
    }

    static var bundledEngine: String? {
        guard let url = Bundle.main.url(forResource: "friction", withExtension: "js") else { return nil }
        return try? String(contentsOf: url, encoding: .utf8)
    }

    /// Runs before friction.js so the engine picks up the current settings.
    static func configScript(engineLabel: String, safeTop: Double = 0) -> String {
        let info = Bundle.main.infoDictionary
        let version = info?["CFBundleShortVersionString"] as? String ?? "?"
        let build = info?["CFBundleVersion"] as? String ?? "?"
        let config: [String: Any] = [
            "intensity": intensity,
            "debug": debug,
            "tuning": tuning,
            "engine": engineLabel,
            "app": "\(version) (\(build))",
            "safeTop": safeTop,   // window top inset in points; engine fallback if env() is 0
        ]
        // JSON is a valid JS object literal; this keeps strings safely escaped.
        guard let data = try? JSONSerialization.data(withJSONObject: config, options: [.withoutEscapingSlashes]),
              let json = String(data: data, encoding: .utf8) else {
            return "window.__FRICTION_CONFIG__ = { intensity: \(intensity), debug: \(debug) };"
        }
        return "window.__FRICTION_CONFIG__ = \(json);"
    }

    // MARK: Live engine (DEV ONLY)
    // Downloading and running remote code is not allowed in App Store / TestFlight builds
    // (guideline 2.5.2). This whole section must be compiled out before any submission.
    // TODO(Phase 2): wrap in a compile-time flag (e.g. #if LIVE_ENGINE) that is off for release/TestFlight.
    // TODO(Phase 2): same for the bug report sheet (ReportUploader.swift, ReportSheet.swift): compile it
    // out or replace it for TestFlight/App Store; beta testers won't have a GitHub token.

    static var liveEngineEnabled: Bool { UserDefaults.standard.bool(forKey: liveEngineKey) }

    static var liveBranch: String {
        let raw = UserDefaults.standard.string(forKey: liveEngineBranchKey) ?? "live"
        let allowed = Set("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789._/-")
        let cleaned = String(raw.filter { allowed.contains($0) }.prefix(100))
        // Stay inside the hardcoded repo on raw.githubusercontent.com: no path walking.
        if cleaned.isEmpty || cleaned.contains("..") || cleaned.hasPrefix("/")
            || cleaned.hasSuffix("/") || cleaned.contains("//") {
            return "live"
        }
        return cleaned
    }

    private static var liveFileURL: URL? {
        guard let dir = try? FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                                     appropriateFor: nil, create: true) else { return nil }
        return dir.appendingPathComponent("friction-live.js")
    }

    private static func cachedLive() -> (source: String, branch: String, fetched: String)? {
        let d = UserDefaults.standard
        guard let url = liveFileURL,
              let branch = d.string(forKey: liveCachedBranchKey), branch == liveBranch,
              let fetched = d.string(forKey: liveFetchedKey),
              let source = try? String(contentsOf: url, encoding: .utf8),
              isAcceptable(source) else { return nil }
        return (source, branch, fetched)
    }

    private static func isAcceptable(_ source: String) -> Bool {
        let n = source.utf8.count
        return n >= 5 * 1024 && n <= 3 * 1024 * 1024 && source.contains("__friction")
    }

    /// Fetches the engine in the background; calls back on the main queue with the accepted
    /// source (already saved to disk), or nil on any failure.
    static func fetchLive(completion: @escaping (String?) -> Void) {
        let branch = liveBranch
        let stamp = Int(Date().timeIntervalSince1970)
        guard let url = URL(string: "https://raw.githubusercontent.com/maxlinfr/friction/\(branch)/Friction/Resources/friction.js?t=\(stamp)") else {
            return completion(nil)
        }
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 4)
        req.httpMethod = "GET"
        URLSession.shared.dataTask(with: req) { data, response, _ in
            var accepted: String?
            if let http = response as? HTTPURLResponse, http.statusCode == 200,
               let data = data, data.count >= 5 * 1024, data.count <= 3 * 1024 * 1024,
               let text = String(data: data, encoding: .utf8), isAcceptable(text) {
                accepted = text
            }
            DispatchQueue.main.async {
                if let text = accepted, cachedLive()?.source == text {
                    completion(nil)   // unchanged: leave cache and timestamp alone
                } else if let text = accepted, let file = liveFileURL,
                   (try? text.write(to: file, atomically: true, encoding: .utf8)) != nil {
                    let d = UserDefaults.standard
                    d.set(branch, forKey: liveCachedBranchKey)
                    d.set(ISO8601DateFormatter().string(from: Date()), forKey: liveFetchedKey)
                    completion(text)
                } else {
                    completion(nil)
                }
            }
        }.resume()
    }
}
