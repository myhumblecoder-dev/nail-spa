import SwiftUI

/// Invite a friend (ux-design §4.1a, §5; ADR 0110): one field, "Who's this
/// for?", then **Create link**, which opens the iOS share sheet with the link
/// at once; the inviter picks how to send it, and the studio sends nothing.
/// "Invite sent" stays with Share afterwards. Below, my invites with a swipe
/// to revoke one still unused. A level-1 client's tab (absent for level 2,
/// ADR 0066); Yoyo gets the same view from People's "+" (S8.2).
struct InviteView: View {
    @State private var store: InviteStore
    @FocusState private var nameFocused: Bool

    init(api: APIClient, refreshMe: @escaping @MainActor () async -> Void = {}) {
        _store = State(initialValue: InviteStore(api: api, refreshMe: refreshMe))
    }

    var body: some View {
        List {
            if let sent = store.sent {
                sentSection(sent)
            } else {
                formSection
            }
            invitesSection
        }
        .scrollDismissesKeyboard(.interactively)
        .navigationTitle("Invite a friend")
        .refreshable { await store.refresh() }
        .task { await store.refresh() }
        // ShareLink can't be opened from code, so the sheet that follows
        // Create link is UIKit's own, presented the way ShareLink presents it.
        .onChange(of: store.sharing?.link) { _, link in
            guard let link else { return }
            ShareSheet.present(link) { store.shareDismissed() }
        }
    }

    // MARK: - Form

    private var formSection: some View {
        Section {
            VStack(alignment: .leading, spacing: 6) {
                Text(InviteCopy.nameLabel)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Theme.ink)
                TextField(InviteCopy.nameLabel, text: $store.form.name)
                    // No name content type: contact suggestions are not wanted
                    // in a field that names someone else.
                    .textInputAutocapitalization(.words)
                    .autocorrectionDisabled()
                    .focused($nameFocused)
                    .submitLabel(.go)
                    .onSubmit { create() }
                    .accessibilityIdentifier("invite.name")
            }
            if let problem = store.problem {
                Text(problem)
                    .font(.body)
                    .foregroundStyle(Theme.accentInk)
                    .accessibilityIdentifier("invite.problem")
            }
            Button(InviteCopy.create) { create() }
                .buttonStyle(PrimaryButtonStyle())
                .disabled(store.isSending)
                .listRowInsets(EdgeInsets(top: 8, leading: 16, bottom: 8, trailing: 16))
                .accessibilityIdentifier("invite.create")
        } header: {
            Text(InviteCopy.intro)
                .textCase(nil)
        } footer: {
            footnote
        }
    }

    private func create() {
        nameFocused = false
        Task { await store.send() }
    }

    /// "The link works once and expires in {inviteTtlDays} days…", there
    /// from the start: it is the warning that goes with every link. The days
    /// are the server's setting; without them the line names none.
    private var footnote: some View {
        Text(InviteCopy.footnote(days: store.ttlDays))
            .accessibilityIdentifier("invite.footnote")
    }

    // MARK: - Invite sent

    private func sentSection(_ sent: CreatedInvite) -> some View {
        Section {
            Label("Invite sent", systemImage: "checkmark.circle.fill")
                .font(.headline)
                .foregroundStyle(Theme.ink)
                .padding(.vertical, 4)
                .accessibilityIdentifier("invite.sent")
            ShareLink(item: sent.link) {
                Label("Share", systemImage: "square.and.arrow.up")
            }
            .buttonStyle(PrimaryButtonStyle())
            .listRowInsets(EdgeInsets(top: 8, leading: 16, bottom: 8, trailing: 16))
            .accessibilityIdentifier("invite.share")
            Button("Invite someone else") { store.inviteAnother() }
                .accessibilityIdentifier("invite.another")
        } footer: {
            footnote
        }
    }

    // MARK: - My invites

    @ViewBuilder
    private var invitesSection: some View {
        Section {
            switch store.load {
            case .loading:
                ProgressView().frame(maxWidth: .infinity)
            case .failed:
                Text("Couldn't load your invites. Pull to refresh.")
                    .foregroundStyle(Theme.secondary)
            case .loaded where store.invites.isEmpty:
                Text("No invites yet.")
                    .foregroundStyle(Theme.secondary)
            case .loaded:
                ForEach(store.invites) { invite in
                    row(invite)
                }
            }
            if let problem = store.listProblem {
                Text(problem)
                    .foregroundStyle(Theme.accentInk)
            }
        } header: {
            Text("Your invites")
        }
    }

    private func row(_ invite: Invite) -> some View {
        HStack {
            Text(invite.name)
                .foregroundStyle(Theme.ink)
            Spacer()
            Text(invite.state.label)
                .foregroundStyle(invite.state == .joined ? Theme.success : Theme.secondary)
                .accessibilityIdentifier("invite.state.\(invite.id)")
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("invite.row.\(invite.id)")
        .swipeActions(edge: .trailing, allowsFullSwipe: false) {
            if invite.state.canRevoke {
                Button(InviteCopy.revoke, role: .destructive) {
                    Task { await store.revoke(invite) }
                }
                .accessibilityIdentifier("invite.revoke.\(invite.id)")
            }
        }
    }
}

/// The system share sheet for a link, presented from code: SwiftUI's
/// ShareLink only opens on a tap, and Create link opens it by itself.
@MainActor
private enum ShareSheet {
    /// On top of whatever is showing. `onDone` runs when it closes, shared
    /// or not; and at once if there is nothing to present it from.
    static func present(_ link: String, onDone: @escaping () -> Void) {
        let scene = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .first { $0.activationState == .foregroundActive }
        guard var top = scene?.keyWindow?.rootViewController else {
            onDone()
            return
        }
        while let presented = top.presentedViewController { top = presented }
        let controller = UIActivityViewController(activityItems: [link], applicationActivities: nil)
        controller.completionWithItemsHandler = { _, _, _, _ in onDone() }
        top.present(controller, animated: true)
    }
}

/// "Welcome! You can book now." at the top of Visit, once, after an invite
/// admitted you (ux-design §4.1).
struct WelcomeCard: View {
    let onDismiss: () -> Void

    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            Text("Welcome! You can book now.")
                .font(.headline)
                .foregroundStyle(Theme.ink)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityIdentifier("invite.welcome")
            Button(action: onDismiss) {
                Image(systemName: "xmark")
                    .font(.body.weight(.semibold))
                    .foregroundStyle(Theme.secondary)
                    .frame(width: 44, height: 44)
            }
            .accessibilityLabel("Dismiss")
            .accessibilityIdentifier("invite.welcomeDismiss")
        }
        .padding(.leading, Theme.cardPadding)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.accentWash, in: RoundedRectangle(cornerRadius: Theme.cardRadius))
        .accessibilityElement(children: .contain)
    }
}
