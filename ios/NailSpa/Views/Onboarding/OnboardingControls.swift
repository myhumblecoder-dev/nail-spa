import SwiftUI

/// The pieces the phone and terms screens share: a large title with a line
/// under it, a labelled field, and the banner a refusal is shown in.
struct OnboardingHeader: View {
    let title: String
    let detail: String

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title)
                .font(.largeTitle.bold())
                .foregroundStyle(Theme.ink)
                .accessibilityAddTraits(.isHeader)
            Text(detail)
                .font(.body)
                .foregroundStyle(Theme.secondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.top, 32)
    }
}

/// A visible label above the field (ux-design §7: never placeholder-only).
struct OnboardingField<Content: View>: View {
    let label: String
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Theme.ink)
            content
                .padding(.vertical, 12)
                .padding(.horizontal, 14)
                .background(Theme.card, in: RoundedRectangle(cornerRadius: Theme.controlRadius))
                .overlay(RoundedRectangle(cornerRadius: Theme.controlRadius).stroke(Theme.border, lineWidth: 1))
        }
    }
}

/// A refusal or notice, in the info-banner colours: these are next steps,
/// not alarms (ux-design §2.4, ADR 0069).
struct OnboardingBanner: View {
    let text: String
    let identifier: String

    var body: some View {
        Text(text)
            .font(.body)
            .foregroundStyle(Theme.accentInk)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(12)
            .background(Theme.accentWash, in: RoundedRectangle(cornerRadius: Theme.controlRadius))
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityIdentifier(identifier)
    }
}
