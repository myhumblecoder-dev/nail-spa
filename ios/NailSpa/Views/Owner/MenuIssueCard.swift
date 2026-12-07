import SwiftUI

/// The calm prompt on Today and Calendar while no client can book (#197):
/// what's wrong in one line, and a button to the Settings page that fixes it.
struct MenuIssueCard: View {
    let issue: MenuIssue
    @Environment(Router.self) private var router

    var body: some View {
        let prompt = MenuIssuePrompt(issue)
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Text(prompt.title)
                    .font(.body.weight(.semibold))
                    .foregroundStyle(Theme.ink)
                Text(prompt.detail)
                    .font(.footnote)
                    .foregroundStyle(Theme.secondary)
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("menuIssue.text")
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 12) { buttons(prompt) }
                VStack(alignment: .leading, spacing: 8) { buttons(prompt) }
            }
        }
        .padding(Theme.cardPadding)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.accentWash, in: RoundedRectangle(cornerRadius: Theme.cardRadius))
        // No identifier here: on a container it replaces the children's,
        // and the UI test finds the text and buttons by their own.
    }

    @ViewBuilder
    private func buttons(_ prompt: MenuIssuePrompt) -> some View {
        ForEach(prompt.actions, id: \.page) { action in
            Button(action.title) { router.showSettings(action.page) }
                .buttonStyle(.bordered)
                .tint(Theme.accent)
                .frame(minHeight: 44)
                .accessibilityIdentifier("menuIssue.\(action.page.identifier)")
        }
    }
}
