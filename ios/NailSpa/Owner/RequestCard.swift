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

    /// AI text is always labelled (ADR 0004), and only AI text (ADR 0095).
    static func summaryTitle(isAi: Bool) -> String {
        isAi ? "Summary (written by AI)" : "Summary"
    }

    /// ux §4.6, ADR 0070. "Confirmed by" is the card's earliest YES, shown by
    /// name only: that member may since have left.
    static func approvePrompt(_ request: OwnerRequest) -> String {
        if let by = request.facts.confirmedBy?.name, !by.isEmpty {
            return "Approve \(request.name)? They'll join via request (confirmed by \(by)) and can book right away."
        }
        return "Approve \(request.name)? They'll join via request and can book right away."
    }

    static func declinePrompt(_ request: OwnerRequest) -> String {
        "Decline \(request.name)? They'll get a polite text. They won't be told why."
    }

    /// Approve and Decline exist only on a card that is with her (ADR 0003).
    static func canDecide(_ status: RequestStatus) -> Bool { status == .withOwner }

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

    /// "(555) 555-0123" for a US number; anything else as the server sent it.
    static func phone(_ e164: String) -> String {
        let digits = e164.dropFirst(2)
        guard e164.hasPrefix("+1"), digits.count == 10, digits.allSatisfy(\.isASCIIDigit) else { return e164 }
        let d = Array(digits)
        return "(\(String(d[0..<3]))) \(String(d[3..<6]))-\(String(d[6..<10]))"
    }
}

/// What a refused decision means on screen (ADR 0097).
enum DecisionFailure: Equatable {
    /// Decided elsewhere, or no longer there: back to Requests with the
    /// banner (ux §4.10).
    case gone
    /// The card stays, with this line, and reloads.
    case stays(String)

    init(_ error: Error) {
        guard case APIError.server(let status, let code, _) = error else {
            self = (error as? APIError)?.isNotFound == true ? .gone : .stays(OwnerError.message(for: error))
            return
        }
        switch (status, code) {
        case (404, _), (409, "already_decided"):
            self = .gone
        case (409, "not_ready"):
            self = .stays("This request is still waiting on the people they named.")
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
