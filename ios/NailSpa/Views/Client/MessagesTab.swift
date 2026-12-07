import SwiftUI

/// The client's Messages tab: their one thread with Yoyo (ux-design §3.3,
/// ADR 0012). A push from Yoyo routes here (`/messages`).
struct MessagesTab: View {
    let api: APIClient

    var body: some View {
        ThreadView(ref: .mine, api: api)
    }
}
