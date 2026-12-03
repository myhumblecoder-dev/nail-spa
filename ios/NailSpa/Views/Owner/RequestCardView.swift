import SwiftUI

/// Yoyo's request card (ux-design §4.6): who the requester named and how
/// each answered, warnings, the summary, and Approve / Decline on a card that
/// is with her. Facts are the server's (ADR 0053) and so is the decision's
/// outcome; the AI label follows `summaryIsAi` (ADR 0095).
struct RequestCardView: View {
    /// `.request` (to decide) or `.decidedRequest` (read-only).
    let destination: Destination
    let id: String

    @Environment(AppState.self) private var appState
    @Environment(Router.self) private var router
    @Environment(RequestsStore.self) private var store

    private enum Load {
        case loading
        case loaded(OwnerRequest)
        case failed(String)
    }

    @State private var load: Load = .loading
    @State private var asking: RequestDecision?
    @State private var deciding = false
    @State private var problem: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                switch load {
                case .loading:
                    skeleton
                case .failed(let message):
                    OwnerErrorBanner(message: message) { Task { await reload() } }
                case .loaded(let request):
                    card(request)
                }
            }
            .padding(Theme.gutter)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .background(Theme.bg.ignoresSafeArea())
        .navigationTitle("Request")
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await reload() }
        .task { await reload() }
        .alert(prompt, isPresented: asked) {
            if asking == .approve {
                Button("Approve") { Task { await decide(.approve) } }
            } else {
                Button("Decline", role: .destructive) { Task { await decide(.decline) } }
            }
            Button("Cancel", role: .cancel) {}
        }
    }

    // MARK: - Card

    @ViewBuilder
    private func card(_ request: OwnerRequest) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(header(request))
                .font(.footnote)
                .foregroundStyle(Theme.secondary)
            Text(request.name)
                .font(.title2.weight(.semibold))
                .foregroundStyle(Theme.ink)
                .accessibilityAddTraits(.isHeader)
            if let phone = request.phone ?? request.phoneMasked {
                // Every requester verified this number before asking (ADR 0003).
                Text("\(RequestCard.phone(phone)) · verified")
                    .font(.subheadline.monospacedDigit())
                    .foregroundStyle(Theme.secondary)
                    .textSelection(.enabled)
            }
            Text(statusLine(request))
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Theme.ink)
                .padding(.top, 4)
                .accessibilityIdentifier("request.status")
        }

        let rows = RequestCard.rows(request.facts, status: request.status)
        if !rows.isEmpty {
            VStack(alignment: .leading, spacing: 12) {
                ForEach(Array(rows.enumerated()), id: \.offset) { index, row in
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Text(row.mark)
                            .font(.body.weight(.bold))
                            .frame(width: 18)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(row.text).font(.body).foregroundStyle(Theme.ink)
                            if let note = row.note {
                                Text("\u{201C}\(note)\u{201D}")
                                    .font(.subheadline)
                                    .foregroundStyle(Theme.secondary)
                            }
                        }
                    }
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(row.accessibilityLabel)
                    .accessibilityIdentifier("request.row.\(index)")
                }
            }
            .padding(Theme.cardPadding)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.card, in: RoundedRectangle(cornerRadius: Theme.cardRadius))
            .overlay(RoundedRectangle(cornerRadius: Theme.cardRadius).stroke(Theme.border, lineWidth: 1))
        }

        let warnings = RequestCard.warnings(request.facts)
        if !warnings.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                ForEach(Array(warnings.enumerated()), id: \.offset) { index, line in
                    Label {
                        Text(line).foregroundStyle(Theme.ink)
                    } icon: {
                        Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(Theme.warning)
                    }
                    .font(.subheadline)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("Warning: \(line)")
                    .accessibilityIdentifier("request.warning.\(index)")
                }
            }
        }

        if let summary = request.summary, !summary.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                Text(RequestCard.summaryTitle(isAi: request.summaryIsAi))
                    .font(.headline)
                    .foregroundStyle(Theme.ink)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("request.summaryTitle")
                Text(summary)
                    .font(.body)
                    .foregroundStyle(Theme.ink)
                    .accessibilityIdentifier("request.summary")
            }
        }

        if let problem {
            Text(problem)
                .font(.footnote)
                .foregroundStyle(Theme.danger)
                .accessibilityIdentifier("request.problem")
        }

        // Only Yoyo decides, and only a card that is with her (ADR 0003, 0004).
        if RequestCard.canDecide(request.status) {
            HStack(spacing: 12) {
                Button("Decline") { asking = .decline }
                    .buttonStyle(SecondaryButtonStyle())
                    .accessibilityIdentifier("request.decline")
                Button("Approve") { asking = .approve }
                    .buttonStyle(PrimaryButtonStyle())
                    .accessibilityIdentifier("request.approve")
            }
            .disabled(deciding)
            .padding(.top, 4)
        }
    }

    private func header(_ request: OwnerRequest) -> String {
        guard let created = request.createdAt else { return "Request" }
        return "Request · \(MessageTime.day(created, in: store.calendar))"
    }

    private func statusLine(_ request: OwnerRequest) -> String {
        let day = { (iso: String?) in iso.map { MessageTime.day($0, in: store.calendar) } }
        switch request.status {
        case .confirming:
            let due = day(request.deadlineAt).map { " until \($0)" } ?? ""
            return "Waiting on the people they named\(due). You can decide once they answer."
        case .approved, .declined:
            return [request.status.label, day(request.decidedAt)].compactMap { $0 }.joined(separator: " · ")
        case .withOwner, .unknown:
            return request.status.label
        }
    }

    private var skeleton: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Request · Mon 30 Nov")
            Text("Jamie Ortiz").font(.title2)
            Text("✓ Kara Lee — Yes")
            Text("– Mia Chen — no answer")
        }
        .redacted(reason: .placeholder)
        .accessibilityLabel("Loading")
    }

    // MARK: - Deciding

    private var asked: Binding<Bool> {
        Binding(get: { asking != nil }, set: { if !$0 { asking = nil } })
    }

    private var prompt: String {
        guard case .loaded(let request) = load, let asking else { return "" }
        return asking == .approve ? RequestCard.approvePrompt(request) : RequestCard.declinePrompt(request)
    }

    private func reload() async {
        do {
            let request = try await appState.api.ownerRequest(id)
            if RequestCard.isGone(request.status, opened: destination) {
                router.targetMissing(destination)
                return
            }
            load = .loaded(request)
        } catch is CancellationError {
            return
        } catch let error as URLError where error.code == .cancelled {
            return
        } catch {
            // A 404 is a card that's gone: Requests, with the banner.
            if router.detailFetchFailed(error, for: destination) { return }
            if case .loaded = load { problem = OwnerError.message(for: error) } else { load = .failed(OwnerError.message(for: error)) }
        }
    }

    private func decide(_ decision: RequestDecision) async {
        guard !deciding else { return }
        deciding = true
        defer { deciding = false }
        do {
            _ = try await appState.api.decideRequest(id, decision)
            problem = nil
            router.requestDecided()
            await store.refresh(.ready)
        } catch {
            switch DecisionFailure(error) {
            case .gone:
                router.targetMissing(destination)
            case .stays(let message):
                problem = message
                await reload()
            }
            await store.refresh(.ready)
        }
    }
}
