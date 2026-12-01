import SwiftUI
import UIKit

/// Status bar style requested by the engine's `surface` message.
/// SwiftUI cannot set a per-screen status bar style, so the root view controller is a
/// UIHostingController subclass that reads this and overrides preferredStatusBarStyle.
enum ShellState {
    static let statusStyleChanged = Notification.Name("FrictionStatusStyleChanged")
    private(set) static var statusStyle: UIStatusBarStyle = .default

    static func setStatusStyle(_ style: UIStatusBarStyle) {
        guard style != statusStyle else { return }
        statusStyle = style
        NotificationCenter.default.post(name: statusStyleChanged, object: nil)
    }
}

final class RootController: UIHostingController<AnyView> {
    init() {
        super.init(rootView: AnyView(BrowserView().ignoresSafeArea()))
        NotificationCenter.default.addObserver(
            self, selector: #selector(styleChanged), name: ShellState.statusStyleChanged, object: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
    }

    override var preferredStatusBarStyle: UIStatusBarStyle { ShellState.statusStyle }

    @objc private func styleChanged() {
        UIView.animate(withDuration: 0.2) { self.setNeedsStatusBarAppearanceUpdate() }
    }
}

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        FrictionSettings.registerDefaults()
        return true
    }

    func application(_ application: UIApplication,
                     configurationForConnecting connectingSceneSession: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name: "Default", sessionRole: connectingSceneSession.role)
        config.delegateClass = SceneDelegate.self
        return config
    }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession,
               options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: windowScene)
        window.backgroundColor = .systemBackground
        window.rootViewController = RootController()
        window.makeKeyAndVisible()
        self.window = window
    }
}
