import SwiftUI

/// One message. The signed-in side's sit on the right in the accent colour;
/// the other side's on the left on a card (ux-design §3.3, §3.4).
struct MessageBubble: View {
    enum Delivery: Equatable {
        case delivered
        case sending
        /// "Not sent · Tap to retry" (ux-design §5).
        case failed
    }

    let text: String
    let mine: Bool
    /// "Mon 1 Dec, 7:00am" in studio time, or "" when unknown.
    let time: String
    var delivery: Delivery = .delivered
    var onRetry: (() -> Void)? = nil
    /// Set only on the other side's messages (MessageReport.canReport): a
    /// Report action in the bubble's context menu, and for VoiceOver.
    var onReport: (() -> Void)? = nil

    var body: some View {
        HStack {
            if mine { Spacer(minLength: 48) }
            VStack(alignment: mine ? .trailing : .leading, spacing: 4) {
                Text(text)
                    .font(.body)
                    .foregroundStyle(mine ? Theme.onAccent : Theme.ink)
                    .padding(.vertical, 10)
                    .padding(.horizontal, 14)
                    .background(
                        mine ? Theme.accent : Theme.card,
                        in: RoundedRectangle(cornerRadius: 18, style: .continuous)
                    )
                    .overlay {
                        if !mine {
                            RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(Theme.border, lineWidth: 1)
                        }
                    }
                    .opacity(delivery == .sending ? 0.6 : 1)
                    .modifier(PressMenu(text: text, onReport: onReport))
                footer
            }
            if !mine { Spacer(minLength: 48) }
        }
        // Read as one line; a failed one keeps its retry button reachable.
        .modifier(SpokenAsOne(label: spoken, enabled: delivery != .failed, onReport: onReport))
    }

    @ViewBuilder
    private var footer: some View {
        switch delivery {
        case .failed:
            Button {
                onRetry?()
            } label: {
                Text("Not sent · Tap to retry")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(Theme.danger)
            }
            .accessibilityIdentifier("message.retry")
        case .sending:
            Text("Sending…").font(.caption).foregroundStyle(Theme.secondary)
        case .delivered:
            if !time.isEmpty {
                Text(time).font(.caption).foregroundStyle(Theme.secondary)
            }
        }
    }

    /// Text selection's own long-press menu, or, where the message can be
    /// reported, a context menu of Copy and Report: the two can't share one
    /// long press, so Copy moves into the menu.
    private struct PressMenu: ViewModifier {
        let text: String
        let onReport: (() -> Void)?

        func body(content: Content) -> some View {
            if let onReport {
                content
                    .contentShape(.contextMenuPreview, RoundedRectangle(cornerRadius: 18, style: .continuous))
                    .contextMenu {
                        Button("Copy", systemImage: "doc.on.doc") { UIPasteboard.general.string = text }
                        Button("Report", systemImage: "exclamationmark.bubble", action: onReport)
                            .accessibilityIdentifier("message.report")
                    }
            } else {
                content.textSelection(.enabled)
            }
        }
    }

    private struct SpokenAsOne: ViewModifier {
        let label: String
        let enabled: Bool
        let onReport: (() -> Void)?

        func body(content: Content) -> some View {
            if enabled {
                content
                    .accessibilityElement(children: .combine)
                    .accessibilityLabel(label)
                    .accessibilityIdentifier("message.bubble")
                    // The context menu is a long press; VoiceOver gets it
                    // as a named action on the one combined element.
                    .accessibilityActions {
                        if let onReport { Button("Report", action: onReport) }
                    }
            } else {
                content
            }
        }
    }

    private var spoken: String {
        let who = mine ? "You" : "They"
        switch delivery {
        case .failed: return "\(who): \(text). Not sent. Tap to retry."
        case .sending: return "\(who): \(text). Sending."
        case .delivered: return time.isEmpty ? "\(who): \(text)" : "\(who), \(time): \(text)"
        }
    }
}
