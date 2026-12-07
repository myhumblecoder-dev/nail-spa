import SwiftUI

/// `needs_door` (ux-design §4.2): the secret phrase, the requester's name and
/// two members who know them, then one neutral "Request sent" whatever the
/// server matched (ADR 0037). The form checks only what `JoinForm` checks;
/// there is no "phrase incorrect", no member suggestions and no lockout.
struct JoinRequestView: View {
    @Environment(AppState.self) private var appState
    @State private var form: JoinForm
    @State private var problem: String?
    @State private var sending = false
    @FocusState private var focus: Field?

    private enum Field: Hashable { case phrase, name, first, second }

    /// `name` is what the server holds (from Apple or the terms screen), so
    /// most people only check it.
    init(name: String?) {
        _form = State(initialValue: JoinForm(name: name ?? ""))
    }

    var body: some View {
        ZStack {
            Theme.bg.ignoresSafeArea()
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Request to join")
                            .font(.largeTitle.bold())
                            .foregroundStyle(Theme.ink)
                        Text("Yoyo's is invite-only. If a friend gave you the secret phrase, ask here.")
                            .font(.body)
                            .foregroundStyle(Theme.secondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .padding(.top, 32)

                    labelled("Secret phrase") {
                        entry("Secret phrase", text: $form.phrase, field: .phrase, id: "join.phrase")
                            .textInputAutocapitalization(.never)
                    }
                    labelled("Your full name") {
                        nameEntry("Your full name", text: $form.name, field: .name, id: "join.name")
                    }
                    labelled("Two people who know you (Yoyo's clients)") {
                        VStack(spacing: 8) {
                            nameEntry("Someone who knows you", text: $form.firstMember, field: .first, id: "join.member1")
                            nameEntry("Someone else who knows you", text: $form.secondMember, field: .second, id: "join.member2")
                        }
                    }

                    if let problem {
                        Text(problem)
                            .font(.body)
                            .foregroundStyle(Theme.accentInk)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(12)
                            .background(Theme.accentWash, in: RoundedRectangle(cornerRadius: Theme.controlRadius))
                            .accessibilityIdentifier("join.problem")
                    }

                    Button(sending ? "Sending…" : "Send request") { submit() }
                        .buttonStyle(PrimaryButtonStyle())
                        .disabled(sending)
                        .accessibilityIdentifier("join.send")

                    Text("Have an invite link? Tap it again to open it.")
                        .font(.footnote)
                        .foregroundStyle(Theme.secondary)
                        .fixedSize(horizontal: false, vertical: true)

                    SignOutButton()
                        .padding(.top, 8)
                    DeleteAccountLink()
                }
                .padding(Theme.gutter)
            }
            .scrollDismissesKeyboard(.interactively)
        }
    }

    private func labelled<Content: View>(_ label: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Theme.ink)
            content()
        }
    }

    private func entry(_ prompt: String, text: Binding<String>, field: Field, id: String) -> some View {
        TextField(prompt, text: text)
            // No suggestions of any kind: a suggested name would be a hint
            // about who is a member (ADR 0037).
            .autocorrectionDisabled()
            .focused($focus, equals: field)
            .submitLabel(field == .second ? .send : .next)
            .onSubmit { advance(from: field) }
            .padding(.vertical, 12)
            .padding(.horizontal, 14)
            .background(Theme.card, in: RoundedRectangle(cornerRadius: Theme.controlRadius))
            .overlay(RoundedRectangle(cornerRadius: Theme.controlRadius).stroke(Theme.border, lineWidth: 1))
            .accessibilityIdentifier(id)
    }

    /// No `textContentType`: a name content type invites contact
    /// suggestions, which here would autocomplete members' names.
    private func nameEntry(_ prompt: String, text: Binding<String>, field: Field, id: String) -> some View {
        entry(prompt, text: text, field: field, id: id)
            .textInputAutocapitalization(.words)
    }

    private func advance(from field: Field) {
        switch field {
        case .phrase: focus = .name
        case .name: focus = .first
        case .first: focus = .second
        case .second: submit()
        }
    }

    private func submit() {
        guard !sending else { return }
        switch form.validated() {
        case .failure(let problem):
            self.problem = problem.message
        case .success(let body):
            problem = nil
            focus = nil
            sending = true
            Task {
                do {
                    _ = try await appState.api.submitJoinRequest(body)
                    // The stage is the server's: `/me` now says request_pending
                    // and RootView shows "Request sent".
                    await appState.refresh()
                } catch where JoinForm.needsName(error) {
                    // The account has no name yet (ADR 0110): to the name
                    // field, with the one typed here, then back to this form.
                    appState.askForName(prefill: body.name)
                } catch {
                    problem = JoinForm.sendError(error)
                }
                sending = false
            }
        }
    }
}
