import SwiftUI

/// "Does Priya know you?" (ux-design §4.3), from a Visit card or the push
/// (`/confirmations/<id>`). Yes or No and an
/// optional note only Yoyo reads; the server's state decides what shows, and
/// an answer is final (ADR 0094).
struct ConfirmationView: View {
    let id: String
    @Environment(AppState.self) private var appState
    @Environment(Router.self) private var router
    @State private var phase: VouchPhase = .loading
    @State private var loadFailed = false
    @State private var choice: ConfirmationAnswer.Choice?
    @State private var note = ""
    @State private var sending = false
    @State private var sendError: String?

    private var destination: Destination { .confirmation(id: id) }

    var body: some View {
        ScrollView {
            content
                .padding(Theme.gutter)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .background(Theme.bg.ignoresSafeArea())
        .scrollDismissesKeyboard(.interactively)
        // The note is multi-line: return is a new line there.
        .keyboardDoneButton()
        .navigationTitle(VouchCopy.title)
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
    }

    @ViewBuilder
    private var content: some View {
        switch phase {
        case .loading:
            if loadFailed {
                VStack(alignment: .leading, spacing: 12) {
                    Text("Couldn't load this question.")
                        .font(.body)
                        .foregroundStyle(Theme.secondary)
                    Button("Try again") { Task { await load() } }
                        .buttonStyle(SecondaryButtonStyle())
                }
                .accessibilityIdentifier("vouch.loadError")
            } else {
                ProgressView().frame(maxWidth: .infinity).padding(.top, 48)
            }
        case .open(let confirmation):
            form(confirmation)
        case .thanks:
            result(VouchCopy.thanks, detail: nil)
        case .alreadyAnswered:
            result(VouchCopy.alreadyAnswered, detail: VouchCopy.thanks)
        case .sorted:
            result(VouchCopy.sorted, detail: nil)
        }
    }

    private func form(_ confirmation: Confirmation) -> some View {
        VStack(alignment: .leading, spacing: 20) {
            Text(VouchCopy.question(confirmation.requesterName))
                .font(.title3.weight(.semibold))
                .foregroundStyle(Theme.ink)
                .fixedSize(horizontal: false, vertical: true)

            VStack(spacing: 8) {
                option(.yes, VouchCopy.yes, id: "vouch.yes")
                option(.no, VouchCopy.no, id: "vouch.no")
            }

            VStack(alignment: .leading, spacing: 6) {
                Text(VouchCopy.noteLabel)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Theme.ink)
                TextField(VouchCopy.notePrompt, text: $note, axis: .vertical)
                    .lineLimit(3...6)
                    .padding(.vertical, 12)
                    .padding(.horizontal, 14)
                    .background(Theme.card, in: RoundedRectangle(cornerRadius: Theme.controlRadius))
                    .overlay(RoundedRectangle(cornerRadius: Theme.controlRadius).stroke(Theme.border, lineWidth: 1))
                    .accessibilityIdentifier("vouch.note")
                if let counter = VouchNote.counter(for: note) {
                    Text(counter)
                        .font(.caption)
                        .foregroundStyle(VouchNote.isSendable(note) ? Theme.secondary : Theme.danger)
                        .frame(maxWidth: .infinity, alignment: .trailing)
                }
            }

            if let sendError {
                Text(sendError)
                    .font(.body)
                    .foregroundStyle(Theme.accentInk)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(12)
                    .background(Theme.accentWash, in: RoundedRectangle(cornerRadius: Theme.controlRadius))
                    .accessibilityIdentifier("vouch.error")
            }

            VStack(spacing: 8) {
                Button(sending ? "Sending…" : "Send") { Task { await send() } }
                    .buttonStyle(PrimaryButtonStyle())
                    .disabled(answer == nil || sending)
                    .accessibilityIdentifier("vouch.send")
                Text(VouchCopy.footer)
                    .font(.footnote)
                    .foregroundStyle(Theme.secondary)
            }
        }
    }

    private func option(_ value: ConfirmationAnswer.Choice, _ label: String, id: String) -> some View {
        let selected = choice == value
        return Button { choice = value } label: {
            HStack(spacing: 12) {
                Image(systemName: selected ? "largecircle.fill.circle" : "circle")
                    .foregroundStyle(selected ? Theme.accent : Theme.faint)
                    .accessibilityHidden(true)
                Text(label)
                    .foregroundStyle(Theme.ink)
                Spacer(minLength: 0)
            }
            .padding(.vertical, 14)
            .padding(.horizontal, 14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.card, in: RoundedRectangle(cornerRadius: Theme.controlRadius))
            .overlay(
                RoundedRectangle(cornerRadius: Theme.controlRadius)
                    .stroke(selected ? Theme.accent : Theme.border, lineWidth: selected ? 2 : 1)
            )
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityIdentifier(id)
    }

    private func result(_ title: String, detail: String?) -> some View {
        VStack(spacing: 12) {
            Image(systemName: "checkmark.circle")
                .font(.system(size: 44, weight: .semibold))
                .foregroundStyle(Theme.accent)
                .accessibilityHidden(true)
            Text(title)
                .font(.title3.weight(.semibold))
                .foregroundStyle(Theme.ink)
                .multilineTextAlignment(.center)
                .accessibilityIdentifier("vouch.result")
            if let detail {
                Text(detail)
                    .font(.body)
                    .foregroundStyle(Theme.secondary)
                    .multilineTextAlignment(.center)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 48)
    }

    private var answer: ConfirmationAnswer? { ConfirmationAnswer.from(choice: choice, note: note) }

    private func load() async {
        loadFailed = false
        do {
            phase = .loaded(try await appState.api.confirmation(id))
        } catch is CancellationError {
            return
        } catch let error as URLError where error.code == .cancelled {
            return
        } catch {
            // Someone else's id, or a request that no longer exists: back to
            // Visit with the one-line banner (ux §4.10).
            if router.detailFetchFailed(error, for: destination) { return }
            loadFailed = true
        }
    }

    private func send() async {
        guard let answer, !sending else { return }
        sending = true
        sendError = nil
        defer { sending = false }
        do {
            phase = .answered(try await appState.api.answer(id, answer))
            router.vouchAnswered()
        } catch {
            if let ended = VouchPhase.refused(error) {
                phase = ended
                router.vouchAnswered()
            } else if !router.detailFetchFailed(error, for: destination) {
                sendError = VouchCopy.sendError(error)
            }
        }
    }
}
