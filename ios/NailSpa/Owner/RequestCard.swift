import Foundation

/// One named person on the card: a mark, the words beside it and what
/// VoiceOver reads (ux §4.6, §7). The mark is never the only signal.
struct RequestRow: Equatable {
    let mark: String
    let text: String
    let note: String?
    let accessibilityLabel: String
}

/// What the request card shows, from the server's facts (ADR 0053). Wording
/// only: who confirmed, who becomes the inviter and whether a card can be
/// decided are the server's, so nothing here counts or decides.
enum RequestCard {
    static func rows(_ facts: RequestFacts, status: RequestStatus) -> [RequestRow] {
        facts.people.map { row(for: $0, status: status) }
    }

    private static func row(for person: PersonFact, status: RequestStatus) -> RequestRow {
        let who = name(of: person)
        let noteSuffix = person.note.map { " Note: \($0)" } ?? ""
        switch person.outcome {
        case .yes:
            return RequestRow(mark: "✓", text: "\(who) — Yes", note: person.note,
                              accessibilityLabel: "\(who) confirmed: Yes.\(noteSuffix)")
        case .no:
            return RequestRow(mark: "✗", text: "\(who) — No", note: person.note,
                              accessibilityLabel: "\(who) answered: No.\(noteSuffix)")
        case .noAnswer:
            // The facts say "not answered"; only while confirming can that change.
            let words = status == .confirming ? "no answer yet" : "no answer before the deadline"
            return RequestRow(mark: "–", text: "\(who) — \(words)", note: nil, accessibilityLabel: "\(who): \(words).")
        case .noMember:
            let text = "No client matched \"\(person.namedAs)\""
            return RequestRow(mark: "?", text: text, note: nil, accessibilityLabel: "\(text).")
        case .unknown:
            return RequestRow(mark: "•", text: who, note: nil, accessibilityLabel: "\(who).")
        }
    }

    /// The member's name, and how the requester typed it when that differs.
    private static func name(of person: PersonFact) -> String {
        guard let member = person.member, !member.name.isEmpty else { return person.namedAs }
        return member.name == person.namedAs ? member.name : "\(member.name) (named as \"\(person.namedAs)\")"
    }

    /// Each warning as a line; the view adds the icon and the "Warning:"
    /// VoiceOver prefix. A kind this build doesn't know is left out rather
    /// than shown as something it isn't.
    static func warnings(_ facts: RequestFacts) -> [String] {
        let known: [String] = facts.warnings.compactMap {
            switch $0 {
            case .saidNo: "Someone they named said no."
            case .noAnswer: "Someone they named didn't answer before the deadline."
            case .unmatchedName: "A name they gave matched no client."
            case .unknown: nil
            }
        }
        return known + facts.similarNames.map { "Similar to a removed or blocked person: \"\($0)\"" }
    }

    /// ux §4.6, ADR 0070. "Confirmed by" is the card's earliest YES, shown by
    /// name only: that member may since have left.
    static func approvePrompt(_ request: OwnerRequest) -> String {
        if let by = request.facts.confirmedBy?.name, !by.isEmpty {
            return "Approve \(request.name)? They'll join via request (confirmed by \(by)) and can book right away."
        }
        return "Approve \(request.name)? They'll join via request and can book right away."
    }

    /// ux §4.6. No texts (ADR 0110): the declined person sees the stage
    /// screen, so the prompt promises a message in the app.
    static func declinePrompt(_ request: OwnerRequest) -> String {
        "Decline \(request.name)? They'll see a polite message in the app. They won't be told why."
    }

    /// Approve and Decline show when the server says she may decide: while
    /// the card is with her, or early while it is still confirming (ADR
    /// 0119). The flag, not the status, so the rule stays the server's. A
    /// server from before 0119 sends none and decides only `WITH_OWNER`.
    static func canDecide(_ request: OwnerRequestSummary) -> Bool {
        request.canDecide ?? (request.status == .withOwner)
    }

    /// The line under the name. `day` turns an ISO instant into a studio
    /// day ("Wed 2 Dec"), or nil.
    static func statusLine(_ request: OwnerRequestSummary, day: (String?) -> String?) -> String {
        switch request.status {
        case .confirming:
            let due = day(request.deadlineAt).map { " until \($0)" } ?? ""
            let next = canDecide(request)
                ? "You can decide now, or wait for their answers."
                : "You can decide once they answer."
            return "Waiting on the people they named\(due). \(next)"
        case .approved, .declined:
            return [request.status.label, day(request.decidedAt)].compactMap { $0 }.joined(separator: " · ")
        case .withOwner, .unknown:
            return request.status.label
        }
    }

    /// A card opened to be decided (a push, a link, the Ready list) that is
    /// already decided is gone, like a 404 (ux §4.10): the server answers 200
    /// with the decided card, so the app tells by its status. The Decided
    /// list opens the same card read-only.
    static func isGone(_ status: RequestStatus, opened destination: Destination) -> Bool {
        guard case .request = destination else { return false }
        return status.isDecided
    }

    /// "1 of 2 confirmed · 1 warning", under a name in a list.
    static func counts(_ request: OwnerRequestSummary) -> String {
        let confirmed = "\(request.confirmedCount) of \(request.namedCount) confirmed"
        switch request.warningsCount {
        case 0: return confirmed
        case 1: return "\(confirmed) · 1 warning"
        case let n: return "\(confirmed) · \(n) warnings"
        }
    }

}

/// What a refused decision means on screen (ADR 0097).
enum DecisionFailure: Equatable {
    /// Decided elsewhere: back to Requests with the banner (ux §4.10).
    case gone
    /// No longer there (`404`), most often because the requester withdrew
    /// it (ADR 0119): back to Requests with a line that claims no decision.
    case missing
    /// The card stays, with this line, and reloads.
    case stays(String)

    init(_ error: Error) {
        guard case APIError.server(let status, let code, _) = error else {
            self = (error as? APIError)?.isNotFound == true ? .missing : .stays(OwnerError.message(for: error))
            return
        }
        // `409 not_ready` is gone with ADR 0119; an older server's would read
        // as any other refusal.
        switch (status, code) {
        case (404, _):
            self = .missing
        case (409, "already_decided"):
            self = .gone
        // The requester got in another way (or left); nobody decided this
        // request, so it must not say it was decided.
        case (409, "requester_unavailable"):
            self = .stays("This person can't join through this request any more.")
        default:
            self = .stays(OwnerError.message(for: error))
        }
    }
}

private extension Character {
    var isASCIIDigit: Bool { isASCII && isNumber }
}
