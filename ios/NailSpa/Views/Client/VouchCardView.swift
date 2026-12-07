import SwiftUI
import Observation

/// My unanswered vouch asks, for the cards at the top of Visit (ux-design
/// §4.3). Reloaded when Visit appears, on a vouch push and after an answer
/// (`Router.vouchPings`); never polled (ADR 0012).
@MainActor
@Observable
final class VouchAsksStore {
    private(set) var asks: [ConfirmationAsk] = []
    @ObservationIgnored private let api: APIClient

    init(api: APIClient) {
        self.api = api
    }

    func refresh() async {
        do {
            asks = try await api.confirmations()
        } catch {
            // The cards are an extra on Visit: a failed load keeps whatever
            // was showing rather than putting an error over her appointment.
        }
    }
}

/// "Quick question" at the top of Visit: one per ask, opening the
/// confirmation screen. Only the name the requester typed.
struct VouchCardView: View {
    let ask: ConfirmationAsk
    let onAnswer: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(VouchCopy.title)
                .font(.headline)
                .foregroundStyle(Theme.ink)
            Text(VouchCopy.question(ask.requesterName))
                .font(.body)
                .foregroundStyle(Theme.ink)
                .fixedSize(horizontal: false, vertical: true)
            Button("Answer", action: onAnswer)
                .buttonStyle(SecondaryButtonStyle())
                .padding(.top, 4)
                .accessibilityIdentifier("vouch.open.\(ask.id)")
        }
        .padding(Theme.cardPadding)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.accentWash, in: RoundedRectangle(cornerRadius: Theme.cardRadius))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("vouch.card.\(ask.id)")
    }
}
