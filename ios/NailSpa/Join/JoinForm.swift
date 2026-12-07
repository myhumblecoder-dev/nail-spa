import Foundation

/// The request-to-join form (ux-design §4.2), checked the way the server
/// checks the body (`parseJoinRequest` in src/lib/joinRequests.ts) so a form
/// the server would refuse never makes a request.
///
/// Only rules about the body itself: empty fields, lengths, the requester's
/// name being a plain person name, and the two members being one name. None
/// depends on the studio's data, so nothing here (or in the one neutral
/// "Request sent" that follows) says whether the phrase was right or a name
/// matched a member (ADR 0037, ADR 0069).
struct JoinForm: Equatable {
    var phrase = ""
    var name = ""
    var firstMember = ""
    var secondMember = ""

    /// zod's `text(1)`: trimmed, 1–60 for the phrase and each member.
    static let fieldLimit = 60

    enum Problem: Error, Equatable {
        case empty
        case badName
        case tooLong
        case sameMembers

        var message: String {
            switch self {
            case .empty: "Fill in all four fields."
            // The terms screen's wording for the same rule (ErrorCopy.badName).
            case .badName: "Enter your name in letters, up to 60 characters."
            case .tooLong: "Each answer can be up to 60 characters."
            case .sameMembers: "Name two different people."
            }
        }
    }

    func validated() -> Result<JoinRequestBody, Problem> {
        let phrase = MessageDraft.trim(self.phrase)
        let first = MessageDraft.trim(firstMember)
        let second = MessageDraft.trim(secondMember)
        let ownName = MessageDraft.trim(name)
        if [phrase, ownName, first, second].contains(where: \.isEmpty) { return .failure(.empty) }

        guard let cleanName = PersonName.clean(name) else { return .failure(.badName) }
        // zod counts JavaScript string length: UTF-16 units.
        if [phrase, first, second].contains(where: { $0.utf16.count > Self.fieldLimit }) { return .failure(.tooLong) }
        if PersonName.tokens(first) == PersonName.tokens(second) { return .failure(.sameMembers) }
        return .success(JoinRequestBody(phrase: phrase, name: cleanName, knownMembers: [first, second]))
    }

    /// What a refused or failed submit says. The server's 400s are only ever
    /// about the body; anything else is the connection.
    static func sendError(_ error: Error) -> String {
        if case .server(400, let code, _)? = error as? APIError {
            return code == "same_names" ? Problem.sameMembers.message : "Check your answers and try again."
        }
        return "Couldn't send your request. Check your connection and try again."
    }

    /// `409 needs_name`: the caller's own row has no name, which only a row
    /// that accepted the terms before they needed one can have (ADR 0110).
    /// Not a line on the form: the app sends the person to the name field.
    static func needsName(_ error: Error) -> Bool {
        if case .server(409, "needs_name", _)? = error as? APIError { return true }
        return false
    }
}

/// `src/lib/personName.ts` (ADR 0087), for the requester's own name: it is
/// quoted in a text sent in the studio's voice, so links, digits, line breaks
/// and invisible characters are refused. Kept in step with the server by
/// JoinFormValidationTests; the server stays the authority.
enum PersonName {
    static let max = 60

    private static func regex(_ pattern: String) -> NSRegularExpression {
        // The patterns are constants; a typo is a programming error.
        try! NSRegularExpression(pattern: pattern)
    }

    private static let spacesAndTabs = regex("[ \\t]+")
    // `\A…\z`, not `^…$`: ICU's `$` also matches before a final line
    // terminator, so "Nina\u{0085}" would pass here and fail on the server.
    private static let allowed = regex("\\A[\\p{L}\\p{M}'’\\-. ]+\\z")
    /// A period between two words reads as a domain ("evil.example", "x.co").
    private static let domainLike = regex("\\p{L}{2}\\.\\p{L}|\\.\\p{L}{2}")
    /// Fillers Unicode counts as letters or marks, which `allowed` lets through.
    private static let invisible = regex("[\\u034F\\u115F\\u1160\\u3164\\uFFA0]")
    private static let letter = regex("\\p{L}")
    /// `nameTokens` in src/lib/membership.ts: anything but letters, digits and
    /// whitespace becomes a space.
    private static let notWordish = regex("[^\\p{L}\\p{N}\\s]")

    /// The cleaned name (NFC, spaces and tabs collapsed, trimmed), or nil.
    static func clean(_ input: String, min: Int = 2) -> String? {
        let nfc = input.precomposedStringWithCanonicalMapping
        let name = MessageDraft.trim(replacing(spacesAndTabs, in: nfc, with: " "))
        guard (min...max).contains(name.utf16.count) else { return nil }
        guard matches(allowed, name), !matches(domainLike, name), !matches(invisible, name), matches(letter, name) else {
            return nil
        }
        return name
    }

    /// How the server decides two typed names are the same person.
    static func tokens(_ name: String) -> [String] {
        replacing(notWordish, in: name.lowercased(), with: " ")
            .split(whereSeparator: { $0.isWhitespace })
            .map(String.init)
    }

    private static func matches(_ regex: NSRegularExpression, _ s: String) -> Bool {
        regex.firstMatch(in: s, range: NSRange(s.startIndex..., in: s)) != nil
    }

    private static func replacing(_ regex: NSRegularExpression, in s: String, with template: String) -> String {
        regex.stringByReplacingMatches(in: s, range: NSRange(s.startIndex..., in: s), withTemplate: template)
    }
}
