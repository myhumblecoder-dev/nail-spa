import SwiftUI

@main
struct NailSpaApp: App {
    /// Owns the Router and sets the notification delegate before launch
    /// finishes, so a tap that launches the app is not lost.
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @State private var appState = AppState(
        baseURL: AppConfig.apiBaseURL, tokenStore: KeychainTokenStore(), push: Self.pushSystem(),
        deviceTokens: UserDefaultsDeviceTokenStore()
    )
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(appState)
                .environment(appDelegate.router)
                // Universal links, and `nailspa://` in Debug. A URL that is
                // not ours is left alone.
                .onOpenURL { url in appDelegate.router.open(url: url) }
                .task { await launch() }
        }
        .onChange(of: scenePhase) { _, phase in
            switch phase {
            // The studio address is held only while the app is in front (ADR 0110).
            case .background: appState.wentToBackground()
            // Back from Settings, notifications may have been turned on or off.
            case .active: appState.push.refresh()
            default: break
            }
        }
    }

    /// iOS's permission and APNs, or in Debug the stand-in UI tests ask for
    /// with `-UITestNotifications` (DevPushSystem).
    private static func pushSystem() -> PushSystem {
        #if DEBUG
        if let dev = DevPushSystem(arguments: ProcessInfo.processInfo.arguments) { return dev }
        #endif
        return SystemPush.shared
    }

    private func launch() async {
        #if DEBUG
        let arguments = ProcessInfo.processInfo.arguments
        // UI tests (and anyone in the Simulator) can start as a persona:
        // `-UITestPersona persona_l1` (architecture §14.8). A test that does
        // not pass one passes `-UITestResetSession`, so it starts signed out
        // whatever the previous test left in the Keychain.
        if DevLaunch.resetSession(in: arguments) {
            await appState.resetSessionForUITest()
            return
        }
        if let persona = DevLaunch.persona(in: arguments),
           await appState.signIn(asPersona: persona) {
            return
        }
        // A failed persona sign-in falls through: whatever session was
        // stored is still there, and start() shows it (or sign-in).

        // Sign in with Apple minus the sheet, with a testkit token. A failed
        // one falls through the same way, leaving whatever session was stored.
        if let credential = DevLaunch.appleCredential(in: arguments) {
            await AppleSignInModel(appState: appState).finish(.success(credential))
            if appState.me != nil { return }
        }
        #endif
        await appState.start()
    }
}
