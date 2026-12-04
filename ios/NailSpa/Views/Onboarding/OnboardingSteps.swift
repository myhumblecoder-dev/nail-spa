import SwiftUI

/// An onboarding step that a later story builds (verify phone, terms).
/// The routing to it is real now, so each persona lands where that screen
/// will live.
struct StepPlaceholderView: View {
    let title: String
    let detail: String

    var body: some View {
        MessageScreen(title: title, message: detail) {
            SignOutButton()
        }
    }
}
