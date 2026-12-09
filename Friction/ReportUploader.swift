import Foundation
import Security
import UIKit

/// DEV ONLY (tuning panel "Report"): sends a bug report to a PRIVATE GitHub repo.
/// The main repo is public and reports can contain DMs and usernames.
/// TODO(Phase 2): compile this out (or replace it) for TestFlight / App Store builds; beta testers have no token.

/// The GitHub token lives only in the iOS Keychain. Never logged, never in UserDefaults or the repo.
enum ReportKeychain {
    static let service = "com.maxlin.friction.github-report"
    private static let account = "token"

    private static var baseQuery: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: service,
         kSecAttrAccount as String: account]
    }

    static func load() -> String? {
        var q = baseQuery
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: AnyObject?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess,
              let data = out as? Data, let s = String(data: data, encoding: .utf8), !s.isEmpty else { return nil }
        return s
    }

    @discardableResult
    static func save(_ token: String) -> Bool {
        delete()
        var q = baseQuery
        q[kSecValueData as String] = Data(token.utf8)
        q[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        return SecItemAdd(q as CFDictionary, nil) == errSecSuccess
    }

    static func delete() {
        SecItemDelete(baseQuery as CFDictionary)
    }
}

struct ReportError: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

/// What the engine sent, plus the snapshot taken at that moment.
struct ReportContext {
    let body: [String: Any]
    let screenshot: UIImage?

    var path: String { body["path"] as? String ?? "?" }
    var status: [String: Any] { body["status"] as? [String: Any] ?? [:] }
    var logs: [String] { (body["logs"] as? [Any])?.compactMap { $0 as? String } ?? [] }
    var engineLabel: String { status["engine"] as? String ?? "?" }
}

enum ReportUploader {
    static let repoKey = "reportRepo"
    static let defaultRepo = "maxlinfr/friction-reports"

    static var repo: String {
        let raw = (UserDefaults.standard.string(forKey: repoKey) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return raw.isEmpty ? defaultRepo : raw
    }

    static func validRepo(_ r: String) -> Bool {
        let parts = r.split(separator: "/", omittingEmptySubsequences: false)
        let ok = Set("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789._-")
        return parts.count == 2 && parts.allSatisfy {
            !$0.isEmpty && $0 != "." && $0 != ".." && !$0.lowercased().hasSuffix(".git")
                && $0.allSatisfy { ok.contains($0) }
        }
    }

    /// The public project repo: reports (DMs, usernames) must never go there.
    static func isPublicRepo(_ r: String) -> Bool { r.lowercased() == "maxlinfr/friction" }

    // MARK: Device and report text

    static var modelIdentifier: String {
        var u = utsname()
        uname(&u)
        return withUnsafePointer(to: &u.machine) {
            $0.withMemoryRebound(to: CChar.self, capacity: Int(_SYS_NAMELEN)) { String(cString: $0) }
        }
    }

    static func deviceInfo() -> [String: Any] {
        let window = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }.flatMap { $0.windows }.first { $0.isKeyWindow }
        let screen = window?.screen ?? UIScreen.main
        let ins = window?.safeAreaInsets ?? .zero
        let info = Bundle.main.infoDictionary
        return [
            "model": modelIdentifier,
            "ios": UIDevice.current.systemVersion,
            "screen": "\(Int(screen.bounds.width))x\(Int(screen.bounds.height)) @\(screen.scale)x",
            "safeArea": "top \(ins.top) left \(ins.left) bottom \(ins.bottom) right \(ins.right)",
            "app": "\(info?["CFBundleShortVersionString"] as? String ?? "?") (\(info?["CFBundleVersion"] as? String ?? "?"))",
        ]
    }

    static func makeID() -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = TimeZone(identifier: "UTC")
        f.dateFormat = "yyyyMMdd-HHmmss"
        let hex = (0..<4).map { _ in String(format: "%x", Int.random(in: 0..<16)) }.joined()
        return "\(f.string(from: Date()))-\(hex)"
    }

    static func jsonData(_ ctx: ReportContext, description: String) -> Data {
        var payload = ctx.body
        payload["description"] = description
        payload["device"] = deviceInfo()
        let opts: JSONSerialization.WritingOptions = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        if JSONSerialization.isValidJSONObject(payload), let d = try? JSONSerialization.data(withJSONObject: payload, options: opts) {
            return d
        }
        let fallback: [String: Any] = ["description": description, "device": deviceInfo(),
                                       "note": "engine payload was not valid JSON", "raw": "\(ctx.body)"]
        return (try? JSONSerialization.data(withJSONObject: fallback, options: opts)) ?? Data("{}".utf8)
    }

    static func title(_ ctx: ReportContext, description: String) -> String {
        let first = description.split(whereSeparator: \.isNewline).first.map(String.init)?
            .trimmingCharacters(in: .whitespaces) ?? ""
        let base = first.isEmpty ? ctx.path : first
        return "Report: " + String(base.prefix(70))
    }

    /// Markdown body. `screenshotID` is non-nil when a PNG/JPEG was uploaded under that name.
    static func markdown(_ ctx: ReportContext, description: String, jsonURL: String?, screenshotURL: String?) -> String {
        let dev = deviceInfo()
        var s = ""
        s += description.isEmpty ? "_(no description)_\n\n" : description + "\n\n"
        s += "**Device:** \(dev["model"] ?? "?"), iOS \(dev["ios"] ?? "?"), screen \(dev["screen"] ?? "?")\n"
        s += "**Safe area:** \(dev["safeArea"] ?? "?")\n"
        s += "**App:** \(dev["app"] ?? "?")\n"
        s += "**Engine:** \(ctx.engineLabel)\n"
        s += "**Path:** `\(ctx.path)`\n"
        if let at = ctx.body["at"] as? String { s += "**At:** \(at)\n" }
        if ctx.body["trimmed"] as? Bool == true { s += "_Logs were trimmed by the engine._\n" }
        s += "\n"
        if let shot = screenshotURL { s += "![screenshot](\(shot))\n\n" }
        if let json = jsonURL { s += "[Full report JSON](\(json))\n\n" }
        var lines = Array(ctx.logs.suffix(40)).map { $0.replacingOccurrences(of: "```", with: "'''") }
        func logBlock() -> String {
            if lines.isEmpty { return "" }
            var b = "<details><summary>Last \(lines.count) log lines</summary>\n\n```text\n"
            b += lines.joined(separator: "\n")
            b += "\n```\n\n</details>\n"
            return b
        }
        // Over the limit: drop the oldest log lines, never cut the end (keeps <details> and the fence closed).
        while !lines.isEmpty && s.count + logBlock().count > 60_000 { lines.removeFirst() }
        s += logBlock()
        if s.count > 60_000 { s = String(s.prefix(59_900)) + "\n\n_(truncated)_\n" }
        return s
    }

    /// Markdown + JSON, for the "Copy report" fallback.
    static func copyText(_ ctx: ReportContext, description: String) -> String {
        let json = String(data: jsonData(ctx, description: description), encoding: .utf8) ?? "{}"
        return markdown(ctx, description: description, jsonURL: nil, screenshotURL: nil)
            + "\n```json\n" + json + "\n```\n"
    }

    static func screenshotData(_ image: UIImage) -> (data: Data, ext: String)? {
        if let png = image.pngData(), png.count <= 3_000_000 { return (png, "png") }
        if let jpg = image.jpegData(compressionQuality: 0.8) { return (jpg, "jpg") }
        return nil
    }

    // MARK: Upload

    struct Result { let number: Int; let url: String }

    static func send(_ ctx: ReportContext, description: String, includeScreenshot: Bool,
                     token: String, repo: String,
                     progress: @escaping @MainActor (String) -> Void) async throws -> Result {
        if isPublicRepo(repo) { throw ReportError(message: "This repo is public; reports must go to a private repo. Change Report repo in Settings > Friction.") }
        guard validRepo(repo) else { throw ReportError(message: "Report repo \"\(repo)\" is not in owner/name form. Fix it in Settings > Friction.") }
        let id = makeID()
        await progress("Uploading report…")
        let jsonURL = try await putFile(repo: repo, path: "reports/\(id).json", data: jsonData(ctx, description: description),
                          message: "Report \(id)", token: token)
        var shotURL: String?
        if includeScreenshot, let img = ctx.screenshot, let shot = screenshotData(img) {
            await progress("Uploading screenshot…")
            let name = "\(id).\(shot.ext)"
            let u = try await putFile(repo: repo, path: "reports/\(name)", data: shot.data, message: "Screenshot \(id)", token: token)
            shotURL = u + (u.contains("?") ? "&raw=true" : "?raw=true")
        }
        await progress("Opening issue…")
        let body = markdown(ctx, description: description, jsonURL: jsonURL, screenshotURL: shotURL)
        let issue: [String: Any] = ["title": title(ctx, description: description), "body": body]
        let data = try await request(repo: repo, path: "issues", method: "POST",
                                     json: try JSONSerialization.data(withJSONObject: issue), token: token)
        let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
        return Result(number: obj?["number"] as? Int ?? 0, url: obj?["html_url"] as? String ?? "")
    }

    /// Returns the file's html_url from GitHub's response (works on any default branch).
    private static func putFile(repo: String, path: String, data: Data, message: String, token: String) async throws -> String {
        let body: [String: Any] = ["message": message, "content": data.base64EncodedString()]
        let resp = try await request(repo: repo, path: "contents/\(path)", method: "PUT",
                                     json: try JSONSerialization.data(withJSONObject: body), token: token)
        let obj = (try? JSONSerialization.jsonObject(with: resp)) as? [String: Any]
        guard let url = (obj?["content"] as? [String: Any])?["html_url"] as? String else {
            throw ReportError(message: "GitHub saved \(path) but did not return its URL.")
        }
        return url
    }

    private static func request(repo: String, path: String, method: String, json: Data, token: String) async throws -> Data {
        guard let url = URL(string: "https://api.github.com/repos/\(repo)/\(path)") else {
            throw ReportError(message: "Bad URL for \(path).")
        }
        var req = URLRequest(url: url, timeoutInterval: 60)
        req.httpMethod = method
        req.httpBody = json
        req.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("2022-11-28", forHTTPHeaderField: "X-GitHub-Api-Version")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("Friction", forHTTPHeaderField: "User-Agent")
        let (data, response): (Data, URLResponse)
        do { (data, response) = try await URLSession.shared.data(for: req) }
        catch { throw ReportError(message: "Network error: \(error.localizedDescription)") }
        guard let http = response as? HTTPURLResponse else { throw ReportError(message: "No response from GitHub.") }
        if (200..<300).contains(http.statusCode) { return data }
        let gh = ((try? JSONSerialization.jsonObject(with: data)) as? [String: Any])?["message"] as? String ?? ""
        var msg = "GitHub \(http.statusCode)" + (gh.isEmpty ? "" : ": \(gh)")
        if [401, 403, 404].contains(http.statusCode) {
            msg += "\nCheck the token: it needs access to \(repo) (Contents and Issues: read and write), and it must not be expired."
        }
        throw ReportError(message: msg)
    }
}
