import SwiftUI

/// "Show address" on a visit (ux-design §4.11, ADR 0110). Shown by the
/// caller only while the booking's `canShowAddress` is true; the tap asks the
/// server, which decides again. The address lives in `AppState.addresses`,
/// in memory only.
struct ShowAddressView: View {
    let booking: Booking
    let ownerName: String
    let onMessageOwner: () -> Void
    @Environment(AppState.self) private var appState
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        switch appState.addresses.state(for: booking.id) {
        // Only while the app is in front: the app switcher's snapshot is
        // taken as it leaves, and is saved to disk.
        case .shown(let home)? where scenePhase == .active:
            shown(home)
        case .unavailable?:
            unavailable
        case .loading?:
            button(loading: true)
        case .failed?:
            VStack(alignment: .leading, spacing: 8) {
                button(loading: false)
                Text(ErrorCopy.generic)
                    .font(.footnote)
                    .foregroundStyle(Theme.accentInk)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("address.failed.\(booking.id)")
            }
        case .shown?, nil:
            button(loading: false)
        }
    }

    private func button(loading: Bool) -> some View {
        Button {
            Task { await appState.addresses.show(booking.id) }
        } label: {
            HStack(spacing: 8) {
                if loading { ProgressView() }
                Text("Show address")
            }
        }
        .buttonStyle(SecondaryButtonStyle())
        .disabled(loading)
        .accessibilityLabel("Show address")
        .accessibilityIdentifier("address.show.\(booking.id)")
    }

    private func shown(_ home: StudioAddress) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Address")
                .font(.footnote.weight(.semibold))
                .foregroundStyle(Theme.secondary)
            Text(home.address)
                .font(.body)
                .foregroundStyle(Theme.ink)
                .fixedSize(horizontal: false, vertical: true)
            if let note = home.addressNote?.trimmingCharacters(in: .whitespacesAndNewlines), !note.isEmpty {
                Text(note)
                    .font(.footnote)
                    .foregroundStyle(Theme.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(Theme.cardPadding)
        .background(Theme.card, in: RoundedRectangle(cornerRadius: Theme.cardRadius))
        .overlay(RoundedRectangle(cornerRadius: Theme.cardRadius).stroke(Theme.border, lineWidth: 1))
        // ux §4.11: read as one element.
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("address.text.\(booking.id)")
    }

    private var unavailable: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(ErrorCopy.addressUnavailable(ownerName: ownerName))
                .font(.body)
                .foregroundStyle(Theme.ink)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("address.unavailable.\(booking.id)")
            Button("Message \(ownerName)", action: onMessageOwner)
                .buttonStyle(SecondaryButtonStyle())
                .accessibilityIdentifier("address.messageOwner.\(booking.id)")
        }
    }
}
