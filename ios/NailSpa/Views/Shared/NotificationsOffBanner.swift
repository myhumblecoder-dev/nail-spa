import SwiftUI
import UIKit

/// "Notifications are off" (ux-design §3.3, §5; ADR 0110 Q8): at the top of
/// Visit (client) and Today (owner) while this phone has said no. There is
/// no text fallback, so without pushes reminders and approvals wait until
/// the app is opened; the banner says so and offers the way back.
struct NotificationsOffBanner: View {
    @Environment(AppState.self) private var appState
    @Environment(\.openURL) private var openURL

    static let message = "Notifications are off. Turn them on to hear about your visits."

    var body: some View {
        if appState.push.showsOffBanner {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                Image(systemName: "bell.slash")
                    .foregroundStyle(Theme.accentInk)
                    .accessibilityHidden(true)
                Text(Self.message)
                    .font(.subheadline)
                    .foregroundStyle(Theme.accentInk)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityIdentifier("notifications.off")
                Button("Turn on") {
                    // The app's notification settings; coming back refreshes
                    // the permission (App.swift, scene active).
                    if let url = URL(string: UIApplication.openNotificationSettingsURLString) { openURL(url) }
                }
                .font(.subheadline.weight(.semibold))
                .accessibilityIdentifier("notifications.turnOn")
            }
            .padding(12)
            .background(Theme.accentWash, in: RoundedRectangle(cornerRadius: Theme.controlRadius))
        }
    }
}
