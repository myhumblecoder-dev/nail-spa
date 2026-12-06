import SwiftUI

/// Remove client (ux-design §4.7, ADR 0110): a full sheet, not a small
/// alert, because the consequences matter. Every line is RemoveSheetCopy's;
/// what removal actually does (cancel, end sessions, block the Apple sign-in
/// and email) is the server's.
struct RemoveClientSheet: View {
    let copy: RemoveSheetCopy
    let remove: () async throws -> RemovedClient
    let onRemoved: () -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var busy = false
    @State private var problem: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                Text(copy.title)
                    .font(.title2.weight(.semibold))
                    .foregroundStyle(Theme.ink)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("remove.title")
                VStack(alignment: .leading, spacing: 12) {
                    ForEach(Array(copy.lines.enumerated()), id: \.offset) { index, line in
                        HStack(alignment: .firstTextBaseline, spacing: 10) {
                            Text("•").foregroundStyle(Theme.secondary).accessibilityHidden(true)
                            Text(line).foregroundStyle(Theme.ink)
                        }
                        .font(.body)
                        .accessibilityElement(children: .combine)
                        .accessibilityIdentifier("remove.line.\(index)")
                    }
                }
                if let problem {
                    Text(problem)
                        .font(.footnote)
                        .foregroundStyle(Theme.danger)
                        .accessibilityIdentifier("remove.problem")
                }
                VStack(spacing: 12) {
                    Button(RemoveSheetCopy.confirm) { Task { await confirm() } }
                        .buttonStyle(DangerButtonStyle())
                        .disabled(busy)
                        .accessibilityIdentifier("remove.confirm")
                    Button(RemoveSheetCopy.keep) { dismiss() }
                        .font(.headline)
                        .frame(maxWidth: .infinity, minHeight: Theme.buttonHeight)
                        .disabled(busy)
                        .accessibilityIdentifier("remove.keep")
                }
                .padding(.top, 8)
            }
            .padding(Theme.gutter)
        }
        .background(Theme.bg.ignoresSafeArea())
        .presentationDetents([.large])
        // Not mid-request: a swipe would leave her unsure whether it happened.
        .interactiveDismissDisabled(busy)
    }

    private func confirm() async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        do {
            _ = try await remove()
            onRemoved()
        } catch {
            problem = OwnerError.message(for: error)
        }
    }
}
