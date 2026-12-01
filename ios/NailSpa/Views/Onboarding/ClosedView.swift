import SwiftUI

/// Declined, removed and blocked people all see exactly this (ADR 0069,
/// ux-design §5): no hint of which one they are, and no way in but Sign out.
struct ClosedView: View {
    var body: some View {
        MessageScreen(
            title: "Thanks for your interest in Yoyo's.",
            message: "She isn't able to take new clients right now."
        ) {
            SignOutButton()
        }
    }
}
