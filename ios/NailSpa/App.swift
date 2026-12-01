import OSLog
import SwiftUI

@main
struct NailSpaApp: App {
    var body: some Scene {
        WindowGroup {
            PlaceholderView()
        }
    }
}

/// Stands in until S4.2's RootView. Shows the theme tokens in both
/// appearances and proves the app can reach the configured server.
private struct PlaceholderView: View {
    private static let log = Logger(subsystem: "dev.myhumblecoder.nailspa", category: "api")
    @State private var health = "Checking the server…"

    var body: some View {
        ZStack {
            Theme.bg.ignoresSafeArea()
            VStack(alignment: .leading, spacing: 16) {
                Text("Nail Spa")
                    .font(.largeTitle.bold())
                    .foregroundStyle(Theme.ink)
                VStack(alignment: .leading, spacing: 8) {
                    Text("Your next visit")
                        .font(.title3.weight(.semibold))
                        .foregroundStyle(Theme.ink)
                    Text(AppConfig.apiBaseURL.absoluteString)
                        .font(.footnote)
                        .foregroundStyle(Theme.secondary)
                    Text(health)
                        .font(.footnote)
                        .foregroundStyle(Theme.accentInk)
                        .padding(8)
                        .background(Theme.accentWash, in: RoundedRectangle(cornerRadius: Theme.controlRadius))
                }
                .padding(Theme.cardPadding)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.card, in: RoundedRectangle(cornerRadius: Theme.cardRadius))
                .overlay(RoundedRectangle(cornerRadius: Theme.cardRadius).stroke(Theme.border, lineWidth: 1))
                Text("Book")
                    .font(.headline)
                    .foregroundStyle(Theme.onAccent)
                    .frame(maxWidth: .infinity, minHeight: Theme.buttonHeight)
                    .background(Theme.accent, in: RoundedRectangle(cornerRadius: Theme.controlRadius))
                Spacer()
            }
            .padding(Theme.gutter)
        }
        .task { await checkHealth() }
    }

    private func checkHealth() async {
        let client = APIClient(baseURL: AppConfig.apiBaseURL, tokenStore: KeychainTokenStore())
        do {
            let result = try await client.health()
            health = result.ok ? "Server: ok" : "Server: not ok"
            Self.log.notice("GET /api/health: \(result.ok ? "ok" : "not ok", privacy: .public)")
        } catch {
            health = "Server unreachable"
            Self.log.error("GET /api/health failed: \(String(describing: error), privacy: .public)")
        }
    }
}
