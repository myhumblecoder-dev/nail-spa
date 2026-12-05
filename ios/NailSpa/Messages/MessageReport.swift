import Foundation

/// Why a message is reported (ADR 0113): the server's fixed list, never free
/// text, so nothing the reporter types is kept or shown and Report stays one
/// tap. Optional: the sheet can send without one.
enum ReportReason: String, CaseIterable, Encodable {
    case offensive, harassment, spam, other

    var label: String {
        switch self {
        case .offensive: "Offensive"
        case .harassment: "Harassment"
        case .spam: "Spam"
        case .other: "Something else"
        }
    }
}

/// Which messages offer Report (ADR 0113, architecture §8.6).
enum MessageReport {
    /// The other side's words only: a client reports Yoyo's messages in her
    /// own thread, Yoyo reports a client's. Never your own message, never a
    /// system line (the studio's record of a notice, which the server marks
    /// `fromOwner`). The server refuses the rest with a 404; offering Report
    /// there would only ever earn the "couldn't report" line.
    static func canReport(_ message: Message, in ref: ThreadRef) -> Bool {
        if message.system { return false }
        switch ref {
        case .mine: return message.fromOwner
        case .client: return !message.fromOwner
        }
    }
}

/// What the thread says after a report, in the app's own words (ADR 0107):
/// the server's `message` is never shown.
enum ReportResult: Equatable {
    case reported
    case failed(String)

    static let thanks = "Reported. Thanks for telling us."
    /// Every refusal of the message itself is one `404` (ADR 0037), and a
    /// `400` is a request this build got wrong: a retry changes neither, so
    /// the line doesn't ask for one.
    static let couldNotReport = "We couldn't report that message."
    static let tooMany = "That's a lot of reports for one day. Try again tomorrow."

    var text: String {
        switch self {
        case .reported: Self.thanks
        case .failed(let line): line
        }
    }

    static func failure(_ error: Error) -> ReportResult {
        guard case .server(let status, let code, _)? = error as? APIError else { return .failed(ErrorCopy.generic) }
        switch code {
        case "not_found", "invalid_report": return .failed(couldNotReport)
        case "too_many_reports": return .failed(tooMany)
        default: return .failed(status == 429 ? tooMany : ErrorCopy.generic)
        }
    }
}

/// `POST /api/v1/reports` body. `reason` is left out, not sent as null, when
/// there is none (the synthesised `Encodable` skips a nil optional).
struct NewReport: Encodable {
    let messageId: String
    let reason: ReportReason?
}
