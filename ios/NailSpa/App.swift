import SwiftUI

@main
struct NailSpaApp: App {
    @State private var appState = AppState(baseURL: AppConfig.apiBaseURL, tokenStore: KeychainTokenStore())

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(appState)
                .task { await launch() }
        }
    }

    private func launch() async {
        #if DEBUG
        // UI tests (and anyone in the Simulator) can start as a persona:
        // `-UITestPersona persona_l1` (architecture §14.8).
        if let persona = DevLaunch.persona(in: ProcessInfo.processInfo.arguments) {
            await appState.signIn(asPersona: persona)
            return
        }
        #endif
        await appState.start()
    }
}
