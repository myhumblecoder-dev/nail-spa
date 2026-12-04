import Foundation

/// The member's side of a join request (ux-design §4.3, ADR 0094): "Priya
/// Shah says you know each other. Is that right?". Shows only the name the
/// requester typed; never the other named member, the phrase or a match
/// score, none of which the server sends.
enum VouchCopy {
    static let title = "Quick question"
    static let yes = "Yes, we know each other"
    static let no = "No, or I'm not sure"
    static let noteLabel = "Note for Yoyo (optional)"
    static let notePrompt = "Anything Yoyo should know? (only Yoyo sees this)"
    static let footer = "Only Yoyo sees your answer"
    static let thanks = "Thanks — that helps Yoyo a lot."
    static let alreadyAnswered = "You've already answered this one."
    static let sorted = "Thanks — this one's already been sorted."

    /// ux §4.3: "{Name} says you know each other", no guessed pronoun.
    static func question(_ requesterName: String) -> String {
        "\(requesterName) says you know each other. Is that right?"
    }

    /// A failed send that leaves the form up: the server's own words for a
    /// 400, otherwise a plain retry line.
    static func sendError(_ error: Error) -> String {
        if case .server(400, _, let message?)? = error as? APIError { return message }
        return "Couldn't send your answer. Try again."
    }
}

/// What the confirmation screen shows, decided only by what the server said.
enum VouchPhase: Equatable {
    case loading
    case open(Confirmation)
    /// My answer just landed.
    case thanks
    /// I had answered before (another device, an earlier tap, a reopened link).
    case alreadyAnswered
    /// Out of time or decided. The member is never told which.
    case sorted

    /// The server's state on load. Answered outranks closed there, so a
    /// reopened link never says what happened since (ADR 0094); a state this
    /// build doesn't know is shown as sorted rather than as a form.
    static func loaded(_ confirmation: Confirmation) -> VouchPhase {
        switch confirmation.state {
        case .open: .open(confirmation)
        case .answered: .alreadyAnswered
        case .closed, .unknown: .sorted
        }
    }

    static func answered(_ confirmation: Confirmation) -> VouchPhase { .thanks }

    /// A refused answer that ends the form, or nil for a failure the form
    /// shows and lets her retry (offline, a 400, a 500). A 404 is nil too:
    /// the screen hands it to `Router.detailFetchFailed`.
    static func refused(_ error: Error) -> VouchPhase? {
        guard case .server(409, let code, _)? = error as? APIError else { return nil }
        // The first answer stands; any other 409 (closed, or one added later)
        // means this answer can no longer count.
        return code == "already_answered" ? .alreadyAnswered : .sorted
    }
}

/// The optional note: trimmed like JavaScript, at most 280 UTF-16 units,
/// blank means none (`parseAnswer` in src/lib/joinRequests.ts).
enum VouchNote {
    static let limit = 280
    /// The counter appears this close to the limit.
    static let warnWithin = 40

    /// The note to send, or nil for none.
    static func body(from text: String) -> String? {
        let trimmed = MessageDraft.trim(text)
        return trimmed.isEmpty ? nil : trimmed
    }

    static func isSendable(_ text: String) -> Bool {
        MessageDraft.trim(text).utf16.count <= limit
    }

    /// "40 left", "3 too many", or nil while far from the limit.
    static func counter(for text: String) -> String? {
        let left = limit - MessageDraft.trim(text).utf16.count
        if left < 0 { return "\(-left) too many" }
        return left <= warnWithin ? "\(left) left" : nil
    }
}

extension ConfirmationAnswer {
    /// The body for what the form holds, or nil when it can't be sent yet:
    /// no answer chosen, or a note over the limit.
    static func from(choice: Choice?, note: String) -> ConfirmationAnswer? {
        guard let choice, VouchNote.isSendable(note) else { return nil }
        return ConfirmationAnswer(answer: choice, note: VouchNote.body(from: note))
    }
}
