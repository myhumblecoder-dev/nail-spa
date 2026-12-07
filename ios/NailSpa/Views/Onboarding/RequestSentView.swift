import SwiftUI

/// `request_pending` (ux-design §4.2): right after "Send request", and every
/// launch until Yoyo decides. The same screen whatever the request matched,
/// even a filtered one, so it reveals nothing (ADR 0037, ADR 0069); and
/// nothing about who was asked or who answered. "Sent Mon 30 Nov" waits for
/// a request date in an API response; `/me` does not carry one.
struct RequestSentView: View {
    let name: String?

    var body: some View {
        MessageScreen(
            symbol: "checkmark.circle",
            title: StageScreen.thanks(name: name),
            message: StageScreen.requestSentMessage
        ) {
            SignOutButton()
            DeleteAccountLink()
        }
    }
}
