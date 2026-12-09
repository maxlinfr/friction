import SwiftUI
import UIKit

/// DEV ONLY (see ReportUploader). Plain system UI, per DESIGN.md "App UI".
@MainActor
final class ReportModel: ObservableObject {
    let context: ReportContext
    @Published var text = ""
    @Published var includeScreenshot: Bool
    @Published var tokenInput = ""
    @Published var hasToken = ReportKeychain.load() != nil
    @Published var sending = false
    @Published var progress = ""
    @Published var errorText: String?
    @Published var doneText: String?
    @Published var copied = false

    init(context: ReportContext) {
        self.context = context
        self.includeScreenshot = context.screenshot != nil
    }

    func send() {
        errorText = nil
        if !hasToken {
            let t = tokenInput.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !t.isEmpty else { errorText = "Paste a GitHub token first."; return }
            guard ReportKeychain.save(t) else { errorText = "Could not save the token to the Keychain."; return }
            tokenInput = ""
            hasToken = true
        }
        guard let token = ReportKeychain.load() else { hasToken = false; return }
        sending = true
        progress = "Starting…"
        let desc = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let shot = includeScreenshot
        Task {
            do {
                let r = try await ReportUploader.send(
                    context, description: desc, includeScreenshot: shot,
                    token: token, repo: ReportUploader.repo) { [weak self] in self?.progress = $0 }
                doneText = r.number > 0 ? "Sent. Issue #\(r.number)." : "Sent."
            } catch {
                errorText = error.localizedDescription
            }
            sending = false
        }
    }

    func copyReport() {
        UIPasteboard.general.string = ReportUploader.copyText(context, description: text.trimmingCharacters(in: .whitespacesAndNewlines))
        copied = true
    }

    func forgetToken() {
        ReportKeychain.delete()
        hasToken = false
    }
}

struct ReportSheet: View {
    @ObservedObject var model: ReportModel
    var dismiss: () -> Void

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text("Sends: your description, device info, engine status, the log and the page layout (may include text on the page, e.g. DMs), and the screenshot if on. To \(ReportUploader.repo) (private repo).")
                        .font(.footnote).foregroundStyle(.secondary)
                }
                Section("What happened?") {
                    TextField("Describe the problem", text: $model.text, axis: .vertical)
                        .lineLimit(4...10)
                        .disabled(model.sending || model.doneText != nil)
                }
                if let image = model.context.screenshot {
                    Section {
                        Toggle("Include screenshot", isOn: $model.includeScreenshot)
                        if model.includeScreenshot {
                            Image(uiImage: image)
                                .resizable().scaledToFit()
                                .frame(maxHeight: 160)
                                .frame(maxWidth: .infinity)
                        }
                    }
                } else {
                    Section { Text("No screenshot available.").foregroundStyle(.secondary) }
                }
                if !model.hasToken {
                    Section("GitHub token") {
                        SecureField("Paste fine-grained token", text: $model.tokenInput)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                        Text("Stored in the iOS Keychain only. Sent to \(ReportUploader.repo).")
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                }
                Section {
                    if model.sending {
                        HStack { ProgressView(); Text(model.progress).padding(.leading, 8) }
                    }
                    if let done = model.doneText {
                        Label(done, systemImage: "checkmark.circle").foregroundStyle(.green)
                    }
                    if let err = model.errorText {
                        Text(err).foregroundStyle(.red).textSelection(.enabled)
                    }
                    Button(model.copied ? "Copied" : "Copy report") { model.copyReport() }
                    Text("Copy report puts the full report (may include page text) on the clipboard.")
                        .font(.footnote).foregroundStyle(.secondary)
                    if model.hasToken {
                        Button("Forget token", role: .destructive) { model.forgetToken() }
                            .disabled(model.sending)
                    }
                }
            }
            .navigationTitle("Report a problem")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(model.doneText == nil ? "Cancel" : "Close") { dismiss() }
                        .disabled(model.sending)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Send") { model.send() }
                        .disabled(model.sending || model.doneText != nil)
                }
            }
        }
        .interactiveDismissDisabled(model.sending)
    }
}

enum ReportPresenter {
    /// Presents the sheet over the top-most view controller of the key window.
    @MainActor
    static func present(_ context: ReportContext) {
        guard var top = UIApplication.shared.connectedScenes
            .compactMap({ $0 as? UIWindowScene }).flatMap({ $0.windows }).first(where: { $0.isKeyWindow })?.rootViewController
        else { return }
        while let next = top.presentedViewController { top = next }
        let model = ReportModel(context: context)
        var host: UIHostingController<ReportSheet>?
        host = UIHostingController(rootView: ReportSheet(model: model) { host?.dismiss(animated: true) })
        host?.modalPresentationStyle = .pageSheet
        if let host = host { top.present(host, animated: true) }
    }
}
