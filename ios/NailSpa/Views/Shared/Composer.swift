import SwiftUI

/// The text field and Send under a thread. Send is enabled only for a draft
/// the server will take (`MessageDraft`: 1–2000 characters once trimmed),
/// and the counter shows near the limit.
struct Composer: View {
    @Binding var text: String
    let placeholder: String
    let onSend: (String) -> Void

    private var sendable: String? { MessageDraft.body(from: text) }

    var body: some View {
        VStack(alignment: .trailing, spacing: 4) {
            HStack(alignment: .bottom, spacing: 8) {
                TextField(placeholder, text: $text, axis: .vertical)
                    .lineLimit(1...5)
                    .padding(.vertical, 10)
                    .padding(.horizontal, 14)
                    .background(Theme.card, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).stroke(Theme.border, lineWidth: 1))
                    .accessibilityIdentifier("composer.field")
                Button {
                    guard let body = sendable else { return }
                    onSend(body)
                    text = ""
                } label: {
                    Image(systemName: "arrow.up.circle.fill")
                        .font(.system(size: 34))
                        .foregroundStyle(sendable == nil ? Theme.faint : Theme.accent)
                }
                .disabled(sendable == nil)
                .accessibilityLabel("Send")
                .accessibilityIdentifier("composer.send")
            }
            if let counter = MessageDraft.counter(for: text) {
                Text(counter)
                    .font(.caption)
                    .foregroundStyle(sendable == nil ? Theme.danger : Theme.secondary)
                    .accessibilityIdentifier("composer.counter")
            }
        }
        .padding(.horizontal, Theme.gutter)
        .padding(.vertical, 8)
        .background(Theme.bg)
    }
}
