import SwiftUI

/// `request_pending` (ux-design §4.2): right after "Send request", and every
/// launch until Yoyo decides. The same screen whatever the request matched,
/// even a filtered one, so it reveals nothing (ADR 0037, ADR 0069); and
/// nothing about who was asked or who answered. "Sent Mon 30 Nov" waits for
/// a request date in an API response; `/me` does not carry one.
///
/// "Withdraw request" shows only while `/me` offers it (ADR 0119), and it
/// looks and answers the same whatever happened to the request.
struct RequestSentView: View {
    @Environment(AppState.self) private var appState
    @State private var withdrawal: RequestWithdrawal?
    @State private var asking = false

    var body: some View {
        MessageScreen(
            symbol: "checkmark.circle",
            title: StageScreen.thanks(name: appState.me?.name),
            message: StageScreen.requestSentMessage
        ) {
            if RequestWithdrawal.isOffered(to: appState.me) {
                Button(withdrawal?.state == .withdrawing ? "Withdrawing…" : "Withdraw request") { asking = true }
                    .buttonStyle(SecondaryButtonStyle())
                    .disabled(withdrawal?.state == .withdrawing)
                    .accessibilityIdentifier("request.withdraw")
                    // On the button, not the screen: one alert per view, and
                    // the screen's is the refusal.
                    .alert(RequestWithdrawal.confirmTitle, isPresented: $asking) {
                        Button("Withdraw request", role: .destructive) {
                            Task { await model.withdraw() }
                        }
                        Button("Cancel", role: .cancel) {}
                    } message: {
                        Text(RequestWithdrawal.confirmMessage)
                    }
            }
            SignOutButton()
            DeleteAccountLink()
        }
        .alert("Request not withdrawn", isPresented: refused, presenting: refusal) { _ in
            Button("OK") { Task { await model.dismiss() } }
        } message: { line in
            Text(line)
        }
    }

    /// Made on first use, so the view needs nothing passed in.
    private var model: RequestWithdrawal {
        if let withdrawal { return withdrawal }
        let state = appState
        let made = RequestWithdrawal(
            withdraw: { try await state.api.withdrawJoinRequest() },
            reload: { await state.refresh() }
        )
        withdrawal = made
        return made
    }

    private var refusal: String? {
        if case .refused(let line)? = withdrawal?.state { return line }
        return nil
    }

    private var refused: Binding<Bool> {
        Binding(get: { refusal != nil }, set: { _ in })
    }
}
