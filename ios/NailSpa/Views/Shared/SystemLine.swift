import SwiftUI

/// One line of the in-app record (ADR 0110 Q7, ux-design §6.1): what a
/// notification said, kept in the thread. Centred, in the secondary caption
/// style with its time, so it never reads as something Yoyo typed, in the
/// client's thread or in Yoyo's view of it.
struct SystemLine: View {
    let text: String
    /// "Mon 1 Dec, 7:00am" in studio time, or "" when unknown.
    let time: String

    var body: some View {
        VStack(spacing: 2) {
            Text(text)
                .font(.caption)
                .foregroundStyle(Theme.secondary)
                .multilineTextAlignment(.center)
            if !time.isEmpty {
                Text(time)
                    .font(.caption2)
                    .foregroundStyle(Theme.secondary)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 24)
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(time.isEmpty ? "Notice: \(text)" : "Notice, \(time): \(text)")
        .accessibilityIdentifier("message.system")
    }
}
