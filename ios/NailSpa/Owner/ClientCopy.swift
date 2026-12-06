import Foundation

/// Where a member came from, as Client detail says it (ux-design §3.4, §4.6,
/// ADR 0070): "Friend", "Friend of Kara Lee", "via request (confirmed by
/// Kara Lee)". Composed from the detail's own `invitedBy`, which names a
/// deleted member "Former client", so a confirmer who deleted their account
/// is still named (issue #139) the way a deleted inviter already was. These
/// are words over the server's facts; nothing here decides anything.
enum ClientLevelLabel {
    static func label(_ detail: ClientDetail) -> String? {
        label(
            depth: detail.summary.depth,
            joinedVia: detail.summary.joinedVia,
            invitedByName: detail.invitedBy?.name,
            serverLabel: detail.summary.levelLabel
        )
    }

    static func label(depth: Int?, joinedVia: JoinedVia?, invitedByName: String?, serverLabel: String?) -> String? {
        if depth == 0 { return "Owner" }
        switch joinedVia {
        case .request:
            // An approval with no YES has no inviter at all, not a deleted one.
            guard let by = invitedByName else { return "via request" }
            return "via request (confirmed by \(by))"
        case .invite:
            if depth == 1 { return "Friend" }
            if depth == 2 { return "Friend of \(invitedByName ?? FormerClient.name)" }
            return serverLabel
        default:
            // A way in this build doesn't know: the server's own words.
            return serverLabel
        }
    }
}

/// The Remove client sheet's words (ux-design §4.7, ADR 0110). No phone and
/// no text: the block is the Apple sign-in and the email, and the removed
/// person's whole record is the neutral screen.
struct RemoveSheetCopy: Equatable {
    static let confirm = "Remove and block"
    static let keep = "Keep client"

    let title: String
    let lines: [String]

    /// `ownerId`: the signed-in owner, who invited every level-1 friend and
    /// is never "affected" by her own decision.
    init(client: ClientDetail, ownerId: String?) {
        let summary = client.summary
        title = "Remove \(summary.name)?"

        var lines: [String] = []
        // One upcoming visit at a time (ADR 0005); the server's "next" is the one
        // removal cancels.
        if let next = summary.nextVisit {
            lines.append("Their visit on \(OwnerFormat.date(next.date)) will be cancelled.")
        }
        lines.append("The app will show them a short, neutral note.")
        lines.append("Their Apple sign-in and email are blocked for good — even if they delete their account.")
        if let by = client.invitedBy, by.id != ownerId, by.name != FormerClient.name {
            let role = summary.joinedVia == .request ? "who confirmed them" : "who invited them"
            lines.append("\(by.name) (\(role)) isn't affected.")
        }
        let staying = client.invitees.filter { $0.status == .active }.count
        let first = ClientRowText.firstName(summary.name)
        switch staying {
        case 0: break
        case 1: lines.append("1 person \(first) invited stays a client.")
        default: lines.append("\(staying) people \(first) invited stay as clients.")
        }
        self.lines = lines
    }
}

/// What People › Clients and Client detail say about visits and dates.
/// Formatting only: the dates, counts and pause are the server's.
enum ClientRowText {
    /// Under a name in the list: the next visit, else the last, and the pause.
    static func detail(_ client: OwnerClient) -> String {
        let visit: String
        if let next = client.nextVisit {
            visit = "Next visit \(OwnerFormat.date(next.date))"
        } else if let last = client.lastVisit {
            visit = "Last visit \(OwnerFormat.date(last))"
        } else {
            visit = "No visits yet"
        }
        return client.bookingPaused ? "\(visit) · Booking paused" : visit
    }

    /// "Member since September 2026". `memberSince` is an instant, so its
    /// month is read in the studio's zone, never the phone's.
    static func memberSince(_ iso: String?, in calendar: StudioCalendar) -> String? {
        guard let iso else { return nil }
        let day = MessageTime.studioDate(iso, in: calendar)
        guard let day else { return nil }
        return "Member since \(OwnerFormat.monthTitle(StudioDates.month(of: day)))"
    }

    static func noShows(_ count: Int) -> String {
        count == 1 ? "1 no-show" : "\(count) no-shows"
    }

    /// "Fri 27 Nov · Spa pedicure · $55 · Completed · Unpaid". Paid or not
    /// only once a visit is done (or marked paid); a cancelled one owes nothing.
    static func history(_ visit: OwnerBooking) -> String {
        var parts = [OwnerFormat.date(visit.date), visit.serviceName, OwnerFormat.price(cents: visit.priceCents),
                     OwnerDayState.statusLabel(visit)]
        if visit.isPaid {
            parts.append("Paid")
        } else if visit.status == .completed {
            parts.append("Unpaid")
        }
        return parts.joined(separator: " · ")
    }

    static func firstName(_ name: String) -> String {
        name.split(separator: " ").first.map(String.init) ?? name
    }
}

/// A private note: 1 to 2000 characters once trimmed, the server's rule
/// (`NOTE_MAX`), checked here only so Save is off for one it would refuse.
enum NoteDraft {
    static let maxLength = 2000

    static func body(from text: String) -> String? {
        let body = text.trimmingCharacters(in: .whitespacesAndNewlines)
        // UTF-16 units, as the server (a JS string length) counts them.
        guard !body.isEmpty, body.utf16.count <= maxLength else { return nil }
        return body
    }
}
