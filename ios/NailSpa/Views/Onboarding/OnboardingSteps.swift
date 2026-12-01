import SwiftUI

/// `request_pending` (ux-design §4.2). The same screen whatever the request
/// matched, so it reveals nothing (ADR 0037). "Sent Mon 30 Nov" waits for a
/// request date in an API response; `/me` does not carry one.
struct RequestSentView: View {
    let name: String?

    var body: some View {
        MessageScreen(
            symbol: "checkmark.circle",
            title: StageScreen.thanks(name: name),
            message: "Your request is in. If it can go ahead, you'll get a text from Yoyo within a few days."
        ) {
            SignOutButton()
        }
    }
}

/// An onboarding step that a later story builds (verify phone, terms, request
/// to join). The routing to it is real now, so each persona lands where that
/// screen will live.
struct StepPlaceholderView: View {
    let title: String
    let detail: String

    var body: some View {
        MessageScreen(title: title, message: detail) {
            SignOutButton()
        }
    }
}
