import Foundation
import Observation

/// The one place links and push taps become navigation (architecture §9,
/// §10.4, ADR 0051). `onOpenURL` and the notification delegate both call
/// `open`; the tab views bind their selection and stacks to the state here.
///
/// Parsing and "where does this land" are static and pure, so they are
/// unit-tested without a view. The state is per role: the owner's five tabs
/// and the client's four each keep their own `NavigationStack` path.
@MainActor
@Observable
final class Router {
    var ownerTab: OwnerTab = .today
    var clientTab: ClientTab = .visit
    var ownerPaths: [OwnerTab: [Destination]] = [:]
    var clientPaths: [ClientTab: [Destination]] = [:]
    /// People's segment and the Requests list on show (S7.7). Here, not in
    /// the views, so a route, Today's "Needs you" and a decision can each
    /// land on the right list.
    var peopleSection: PeopleSection = .clients
    var requestsFilter: RequestFilter = .ready
    /// One line over the tabs when a routed-to target no longer exists.
    var banner: String?
    /// Bumped when a request card's push arrives or is tapped, so the People
    /// badge and the Requests list reload (no polling, ADR 0012).
    private(set) var requestPings = 0
    /// Bumped each time a booking route lands on the client's Visit tab. Visit
    /// may already be showing when Yoyo moves or cancels the visit, so
    /// selecting the tab is not enough: Visit reloads when this changes (#108).
    private(set) var visitReloads = 0
    /// Bumped when a message push arrives while the app is open, or a message
    /// route is tapped. iOS refreshes threads on open and on push, with no
    /// polling (ADR 0012): the open thread and the inbox reload when this
    /// changes, if `lastMessageRoute` is about them.
    private(set) var messagePings = 0
    private(set) var lastMessageRoute: AppRoute?
    /// Bumped when a vouch ask arrives or is tapped, or one is answered, so
    /// the cards at the top of the client's Visit reload (S7.6; no polling,
    /// ADR 0012).
    private(set) var vouchPings = 0
    /// Routes that arrived before stage `active` (signed out, onboarding, or
    /// a cold-launch tap before `/me` answered), applied in order once it is.
    private(set) var pending: [AppRoute] = []

    /// The code of the last invite link opened, until AppState takes it to
    /// hold through onboarding and redeem (ADR 0024, 0109). The Router only
    /// passes it on; RootView hands it over.
    private(set) var receivedInviteCode: String?

    /// Hands the invite code over, once.
    func takeInviteCode() -> String? {
        defer { receivedInviteCode = nil }
        return receivedInviteCode
    }

    @ObservationIgnored private let webHosts: Set<String>
    @ObservationIgnored private let schemes: Set<String>
    /// The signed-in, active screen; nil until there is one.
    @ObservationIgnored private var active: Screen?

    /// - Parameters:
    ///   - webHosts: hosts whose `https` URLs are universal links to us.
    ///   - schemes: custom schemes treated like those URLs. Only Debug passes
    ///     one (`nailspa`, from NailSpa/Dev/), matching the scheme only Debug
    ///     registers (ADR 0058).
    init(webHosts: Set<String>, schemes: Set<String> = []) {
        self.webHosts = Set(webHosts.map { $0.lowercased() })
        self.schemes = Set(schemes.map { $0.lowercased() })
    }

    // MARK: - Parsing

    /// An app path (a push `route`, or a link's path) → route. Anything not
    /// in the table is `.unknown`, never an error: a newer server may send a
    /// route this build has never heard of.
    nonisolated static func parse(path: String) -> AppRoute {
        // Routes are bare paths, but a link may carry a query or fragment.
        let bare = path.prefix { $0 != "?" && $0 != "#" }
        // Split before decoding, so an id containing an encoded "/" stays one
        // segment (links.ts encodes ids with encodeURIComponent).
        var parts: [String] = []
        for raw in bare.split(separator: "/") {
            guard let part = String(raw).removingPercentEncoding, !part.isEmpty else { return .unknown }
            parts.append(part)
        }

        switch parts.count {
        case 1:
            if parts[0] == "messages" { return .messages }
        case 2:
            let (head, value) = (parts[0], parts[1])
            if head == "owner" { return value == "today" ? .ownerToday : .unknown }
            guard isSafeID(value) else { return .unknown }
            switch head {
            case "bookings": return .booking(id: value)
            case "confirmations": return .confirmation(id: value)
            case "i": return .invite(code: value)
            default: break
            }
        case 3 where parts[0] == "owner":
            let value = parts[2]
            switch parts[1] {
            case "requests" where isSafeID(value): return .ownerRequest(id: value)
            case "threads" where isSafeID(value): return .ownerThread(clientId: value)
            case "calendar" where isStudioDate(value): return .ownerCalendar(date: value)
            case "briefing" where isStudioDate(value): return .ownerBriefing(date: value)
            default: break
            }
        default:
            break
        }
        return .unknown
    }

    /// A URL → route, or nil when the URL is not ours (another domain or
    /// scheme), so another handler may take it.
    ///
    /// `nailspa://i/<code>` puts the first segment in the host position;
    /// `https://<domain>/i/<code>` has it in the path. Both become `/i/<code>`.
    func parse(url: URL) -> AppRoute? {
        guard let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              let scheme = parts.scheme?.lowercased() else { return nil }
        let host = parts.percentEncodedHost ?? ""
        if schemes.contains(scheme) {
            return Self.parse(path: "/\(host)\(parts.percentEncodedPath)")
        }
        if scheme == "https", webHosts.contains(host.lowercased()) {
            return Self.parse(path: parts.percentEncodedPath)
        }
        return nil
    }

    /// Ids come from links and pushes, i.e. from outside the app, and later
    /// become parts of API paths. Only what real ids use (cuids, seed ids,
    /// invite codes) gets through, checked after percent-decoding, so `/`,
    /// `..`, whitespace and control characters never reach a request
    /// (ADR 0082). Detail stories still percent-encode ids in API paths.
    private nonisolated static func isSafeID(_ value: String) -> Bool {
        let bytes = value.utf8
        return (1...64).contains(bytes.count) && bytes.allSatisfy { byte in
            switch byte {
            case UInt8(ascii: "0")...UInt8(ascii: "9"), UInt8(ascii: "A")...UInt8(ascii: "Z"),
                 UInt8(ascii: "a")...UInt8(ascii: "z"), UInt8(ascii: "_"), UInt8(ascii: "-"):
                return true
            default:
                return false
            }
        }
    }

    /// A real `YYYY-MM-DD` calendar date. Plain arithmetic, not a Calendar:
    /// the string is a studio date with no time zone to apply.
    private nonisolated static func isStudioDate(_ value: String) -> Bool {
        guard value.range(of: #"^\d{4}-\d{2}-\d{2}$"#, options: .regularExpression) != nil else { return false }
        let fields = value.split(separator: "-").compactMap { Int($0) }
        guard fields.count == 3 else { return false }
        let (year, month, day) = (fields[0], fields[1], fields[2])
        guard year >= 1, (1...12).contains(month) else { return false }
        let leap = (year % 4 == 0 && year % 100 != 0) || year % 400 == 0
        let days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]
        return (1...days).contains(day)
    }

    // MARK: - Where a route lands

    /// The tab and stack for a route on the current screen (ux-design §4.10),
    /// or nil before stage `active`. Unknown routes, and routes for the other
    /// role, open the landing tab: owner Today, client Visit (architecture §9).
    nonisolated static func target(for route: AppRoute, on screen: Screen) -> RouteTarget? {
        switch screen {
        case .owner:
            switch route {
            case .ownerRequest(let id): return .owner(.people, [.request(id: id)])
            case .ownerCalendar(let date): return .owner(.calendar, [.day(date: date)])
            case .ownerThread(let clientId): return .owner(.messages, [.thread(clientId: clientId)])
            case .ownerBriefing(let date): return .owner(.today, [.briefing(date: date)])
            case .messages: return .owner(.messages, [])
            case .ownerToday, .booking, .confirmation, .invite, .unknown: return .owner(.today, [])
            }
        case .client(let tabs):
            let target: RouteTarget
            switch route {
            case .messages: target = .client(.messages, [])
            case .confirmation(let id): target = .client(.visit, [.confirmation(id: id)])
            // Visit is "My appointment": the booking is what it shows, and a
            // cancelled one leaves its empty state with Book (ux-design §4.10).
            case .booking: target = .client(.visit, [])
            // An active member has nothing to redeem.
            case .invite, .ownerRequest, .ownerCalendar, .ownerThread, .ownerBriefing, .ownerToday, .unknown:
                target = .client(.visit, [])
            }
            if case .client(let tab, _) = target, !tabs.contains(tab) { return .client(.visit, []) }
            return target
        case .signIn, .terms, .join, .requestSent, .closed:
            return nil
        }
    }

    // MARK: - Opening

    func open(_ route: AppRoute) {
        if case .invite(let code) = route {
            receivedInviteCode = code
            // AppState holds the code through onboarding (ADR 0109). Queued
            // here as well, it would be handed over again when the queue is
            // replayed at stage active, after the redeem.
            guard active != nil else { return }
        }
        guard let active, let target = Self.target(for: route, on: active) else {
            pending.append(route)
            return
        }
        apply(target)
        if case .booking = route, case .client = target { visitReloads += 1 }
        // A tap for the thread already on screen sets the same path, which
        // SwiftUI shows as no change at all; the ping is what reloads it.
        pingIfMessage(route)
        pingIfRequest(route)
        pingIfVouch(route)
    }

    /// A push that arrived while the app is open (shown as a banner, not
    /// tapped): nothing moves, but a message push refreshes its thread.
    /// Before stage `active` there is no thread to refresh, and the banner
    /// is not a tap, so nothing is held.
    func received(path: String) {
        guard active != nil else { return }
        let route = Self.parse(path: path)
        pingIfMessage(route)
        pingIfRequest(route)
        pingIfVouch(route)
    }

    private func pingIfRequest(_ route: AppRoute) {
        if case .ownerRequest = route, case .owner = active { requestPings += 1 }
    }

    /// Only a client has vouch cards; an owner's confirmation route is just
    /// an unknown one.
    private func pingIfVouch(_ route: AppRoute) {
        if case .confirmation = route, case .client = active { vouchPings += 1 }
    }

    /// The confirmation screen got an answer through (or learned it was
    /// already answered or sorted): that card comes off Visit.
    func vouchAnswered() {
        vouchPings += 1
    }

    // MARK: - People › Requests

    /// Today's "Needs you" requests row: the cards waiting for her.
    func showRequests() {
        requestsFilter = .ready
        peopleSection = .requests
        apply(.owner(.people, []))
    }

    /// The menu prompt on Today or Calendar (#197): that Settings page on
    /// the Settings tab, so Back leads to Settings and the fix is where she
    /// would look for it next time.
    func showSettings(_ page: SettingsPage) {
        apply(.owner(.settings, [.settings(page)]))
    }

    /// After she approves or declines, the card moves to Decided (ux §4.6).
    func requestDecided() {
        requestsFilter = .decided
        peopleSection = .requests
        apply(.owner(.people, []))
    }

    /// Whether the thread `ref` should reload for the latest ping: only if
    /// the ping is about it and it is on screen. Reading a thread marks the
    /// other side's messages read (ADR 0093), so a thread left open in a tab
    /// she isn't looking at must not read a message she hasn't seen; it
    /// reloads when it appears again instead.
    func reloadsOnPing(_ ref: ThreadRef) -> Bool {
        guard let route = lastMessageRoute, ref.isAbout(route) else { return false }
        return isShowing(ref)
    }

    /// The thread is the top of the selected tab's stack.
    func isShowing(_ ref: ThreadRef) -> Bool {
        switch (ref, active) {
        case (.mine, .client):
            return clientTab == .messages && (clientPaths[.messages] ?? []).isEmpty
        case (.client(let id), .owner):
            return ownerTab == .messages && ownerPaths[.messages]?.last == .thread(clientId: id)
        default:
            return false
        }
    }

    /// Only routes this role has a thread for: a client has no use for an
    /// owner thread route, and it must not disturb anything of theirs.
    private func pingIfMessage(_ route: AppRoute) {
        switch (route, active) {
        case (.messages, .owner), (.messages, .client), (.ownerThread, .owner):
            lastMessageRoute = route
            messagePings += 1
        default:
            break
        }
    }

    func open(path: String) {
        open(Self.parse(path: path))
    }

    /// Returns false for a URL that is not ours.
    @discardableResult
    func open(url: URL) -> Bool {
        guard let route = parse(url: url) else { return false }
        open(route)
        return true
    }

    /// Call whenever the root screen changes. Held routes apply once the
    /// screen is active; leaving active (sign-out, a stage change) forgets
    /// where the last person was, so the next one starts on their landing tab.
    func update(screen: Screen) {
        guard Self.target(for: .unknown, on: screen) != nil else {
            if active != nil { reset() }
            active = nil
            return
        }
        if let active, !Self.sameRole(active, screen) { reset() }
        active = screen
        // Invite can disappear (ADR 0066) while it is selected.
        if case .client(let tabs) = screen, !tabs.contains(clientTab) { clientTab = .visit }

        let held = pending
        pending = []
        held.forEach(open)
    }

    /// The detail fetch for `destination` got a 404: back to the tab root
    /// with a one-line banner (ux-design §4.10). Ignored if the user has
    /// already moved on from it. `notFound`: the server answered `404`,
    /// rather than the target turning out to be decided or answered.
    func targetMissing(_ destination: Destination, notFound: Bool = false) {
        if let tab = ownerPaths.first(where: { $0.value.last == destination })?.key {
            ownerPaths[tab] = []
            // A gone card lands on Requests, with its banner, not on Clients.
            if destination.isRequest { peopleSection = .requests }
        } else if let tab = clientPaths.first(where: { $0.value.last == destination })?.key {
            clientPaths[tab] = []
        } else {
            return
        }
        banner = notFound ? destination.notFoundMessage : destination.goneMessage
    }

    /// What a routed-to detail screen calls when its fetch fails. A 404 means
    /// the target is gone (a decided request, an answered question): back to
    /// the tab root with the banner, and true. Anything else is the screen's
    /// own error to show.
    @discardableResult
    func detailFetchFailed(_ error: Error, for destination: Destination) -> Bool {
        guard let error = error as? APIError, error.isNotFound else { return false }
        targetMissing(destination, notFound: true)
        return true
    }

    private func apply(_ target: RouteTarget) {
        banner = nil
        switch target {
        case .owner(let tab, let path):
            if path.contains(where: \.isRequest) { peopleSection = .requests }
            ownerPaths[tab] = path
            ownerTab = tab
        case .client(let tab, let path):
            clientPaths[tab] = path
            clientTab = tab
        }
    }

    private func reset() {
        ownerTab = .today
        clientTab = .visit
        ownerPaths = [:]
        clientPaths = [:]
        peopleSection = .clients
        requestsFilter = .ready
        banner = nil
    }

    private static func sameRole(_ a: Screen, _ b: Screen) -> Bool {
        switch (a, b) {
        case (.owner, .owner), (.client, .client): true
        default: false
        }
    }
}

extension APIError {
    /// The routed-to thing is gone (a decided request, a cancelled booking).
    var isNotFound: Bool {
        switch self {
        case .server(let status, _, _), .badStatus(let status): status == 404
        default: false
        }
    }
}
