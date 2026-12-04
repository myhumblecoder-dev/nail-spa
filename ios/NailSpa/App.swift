import SwiftUI

@main
struct NailSpaApp: App {
    /// Owns the Router and sets the notification delegate before launch
    /// finishes, so a tap that launches the app is not lost.
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @State private var appState = AppState(baseURL: AppConfig.apiBaseURL, tokenStore: KeychainTokenStore())

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(appState)
                .environment(appDelegate.router)
                // Universal links, and `nailspa://` in Debug. A URL that is
                // not ours (none yet; Google Sign-In's callback in S4.5) is
                // left for its own handler.
                .onOpenURL { url in appDelegate.router.open(url: url) }
                .task { await launch() }
        }
    }

    private func launch() async {
        #if DEBUG
        let arguments = ProcessInfo.processInfo.arguments
        if DevNotifications.requested(in: arguments) {
            await DevNotifications.requestPermission()
        }
        // UI tests (and anyone in the Simulator) can start as a persona:
        // `-UITestPersona persona_l1` (architecture §14.8). A test that does
        // not pass one passes `-UITestResetSession`, so it starts signed out
        // whatever the previous test left in the Keychain.
        if DevLaunch.resetSession(in: arguments) {
            await appState.resetSessionForUITest()
            return
        }
        if let token = DevLaunch.sessionToken(in: arguments) {
            await appState.signIn(token: token)
            return
        }
        if let persona = DevLaunch.persona(in: arguments),
           await appState.signIn(asPersona: persona) {
            return
        }
        // A failed persona sign-in falls through: whatever session was
        // stored is still there, and start() shows it (or sign-in).
        #endif
        await appState.start()
    }
}
