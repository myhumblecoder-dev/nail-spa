import SwiftUI

/// Invite a friend (ux-design §3.3, §5): the friend's name and mobile number,
/// "Invite sent" with the link for the share sheet, and my invites with a
/// swipe to revoke one still waiting. A level-1 client's tab (absent for
/// level 2, ADR 0066); Yoyo gets the same view from People's "+" (S8.2).
///
/// "Invite sent" follows every invite the server takes, whoever the number
/// belongs to: inviting an existing client looks exactly the same (ADR 0037).
struct InviteView: View {
    @State private var store: InviteStore
    @FocusState private var focus: Field?

    private enum Field: Hashable { case name, number }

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
    }

    // MARK: - Form

    private var formSection: some View {
        Section {
            TextField("Friend's name", text: $store.form.name)
                // No name content type: contact suggestions are not wanted
                // in a field that names someone else.
                .textInputAutocapitalization(.words)
                .autocorrectionDisabled()
                .focused($focus, equals: .name)
                .submitLabel(.next)
                .onSubmit { focus = .number }
                .accessibilityIdentifier("invite.name")
            TextField("Mobile number", text: $store.form.number)
                .keyboardType(.phonePad)
                .monospacedDigit()
                .focused($focus, equals: .number)
                .accessibilityIdentifier("invite.number")
            if let problem = store.problem {
                Text(problem)
                    .font(.body)
                    .foregroundStyle(Theme.accentInk)
                    .accessibilityIdentifier("invite.problem")
            }
            Button(store.isSending ? "Sending…" : "Send invite") {
                focus = nil
                Task { await store.send() }
            }
            .buttonStyle(PrimaryButtonStyle())
            .disabled(store.isSending)
            .listRowInsets(EdgeInsets(top: 8, leading: 16, bottom: 8, trailing: 16))
            .accessibilityIdentifier("invite.send")
        } header: {
            Text("Invite a friend to book with Yoyo.")
                .textCase(nil)
        } footer: {
            Text("We'll text them a personal link. Their mobile number is needed so only they can use it.")
        }
    }

    // MARK: - Invite sent

    private func sentSection(_ sent: CreatedInvite) -> some View {
        Section {
            VStack(alignment: .leading, spacing: 6) {
                Label("Invite sent", systemImage: "checkmark.circle.fill")
                    .font(.headline)
                    .foregroundStyle(Theme.ink)
                    .accessibilityIdentifier("invite.sent")
                Text("We texted \(sent.invite.name) a link. You can share it yourself too.")
                    .font(.body)
                    .foregroundStyle(Theme.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.vertical, 4)
            ShareLink(item: sent.link) {
                Label("Share", systemImage: "square.and.arrow.up")
            }
            .buttonStyle(PrimaryButtonStyle())
            .listRowInsets(EdgeInsets(top: 8, leading: 16, bottom: 8, trailing: 16))
            .accessibilityIdentifier("invite.share")
            Button("Invite someone else") { store.inviteAnother() }
                .accessibilityIdentifier("invite.another")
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
                Button("Cancel invite", role: .destructive) {
                    Task { await store.revoke(invite) }
                }
                .accessibilityIdentifier("invite.revoke.\(invite.id)")
            }
        }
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
