import Foundation

/// What a link or a push asks the app to open (architecture §9, §10.4).
///
/// The push routes are `appRoute` in `src/lib/links.ts`; the one link is
/// the invite, `webPath.invite` there (ADR 0110: no texts, so no other web
/// paths). Route strings are a contract with every shipped build: the server
/// may add routes, never rename them, and a route this build does not know
/// is `.unknown`, which opens the landing tab.
enum AppRoute: Hashable {
    /// `/owner/requests/<id>`: People › Requests › that card.
    case ownerRequest(id: String)
    /// `/owner/calendar/<YYYY-MM-DD>`: Calendar › that day.
    case ownerCalendar(date: String)
    /// `/owner/threads/<clientId>`: Messages › that thread.
    case ownerThread(clientId: String)
    /// `/owner/briefing/<YYYY-MM-DD>`: Today, with that day's briefing.
    case ownerBriefing(date: String)
    /// `/owner/today`
    case ownerToday
    /// `/bookings/<id>`: the client's Visit tab, which shows their one booking.
    case booking(id: String)
    /// `/messages`
    case messages
    /// `/confirmations/<id>` (the push): "Does Kara know you?".
    case confirmation(id: String)
    /// `/i/<code>`: an invite, held through sign-in and onboarding (ADR 0024).
    case invite(code: String)
    case unknown
}

/// A screen pushed onto a tab's `NavigationStack`. The detail screens arrive
/// with their stories; until then each shows a placeholder.
enum Destination: Hashable {
    /// A request card to decide: from a push or link, or the Ready and
    /// Confirming lists. Already decided when it loads means gone (ux §4.10).
    case request(id: String)
    /// The same card from the Decided list: read-only, never "gone".
    case decidedRequest(id: String)
    case day(date: String)
    case thread(clientId: String)
    case briefing(date: String)
    case confirmation(id: String)
    /// Client detail (S8.2): from People › Clients, a thread's "View client"
    /// (S10.3), or another client's Invited by / People they invited.
    case client(id: String)
    /// A page of Yoyo's Settings (S9.8). In-app only: no link or push parses
    /// to one, so the Router never lands a route here.
    case settings(SettingsPage)

    var isRequest: Bool {
        switch self {
        case .request, .decidedRequest: true
        default: false
        }
    }

    /// The one-line banner when the target no longer exists (ux-design §4.10).
    var goneMessage: String {
        switch self {
        case .request: "That request has already been decided."
        case .decidedRequest: "That request is no longer available."
        case .confirmation: "That question has already been answered."
        case .thread: "That conversation is no longer available."
        case .client: "That client is no longer available."
        case .day, .briefing: "That day is no longer available."
        case .settings: "That page is no longer available."
        }
    }

    /// The banner when the detail fetch answered `404`. For a card opened to
    /// decide that is not a decision: most often the requester withdrew it
    /// (ADR 0119), so it must not say "decided". Anything else reads as gone.
    var notFoundMessage: String {
        switch self {
        case .request: "That request is no longer there. They may have withdrawn it."
        default: goneMessage
        }
    }
}

/// People's two segments (ux-design §3.4, ADR 0065). Kept in the Router
/// because a request route, Today's "Needs you" row and a decided card's
/// banner all land on Requests.
enum PeopleSection: String, CaseIterable, Hashable {
    case clients, requests

    var title: String {
        switch self {
        case .clients: "Clients"
        case .requests: "Requests"
        }
    }
}

/// Where a route lands for the signed-in role: a tab and its stack.
enum RouteTarget: Equatable {
    case owner(OwnerTab, [Destination])
    case client(ClientTab, [Destination])
}
