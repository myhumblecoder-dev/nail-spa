import XCTest
@testable import NailSpa

/// One Router for links and push taps (architecture §9, §10.4, ADR 0051).
/// Route strings are a contract with the server (`src/lib/links.ts`):
/// every row of the push route table is covered here.
@MainActor
final class RouterTests: XCTestCase {
    private let owner = Screen.owner(tabs: OwnerTab.allCases)
    private let kara = Screen.client(tabs: [.visit, .messages, .invite, .account])
    private let mia = Screen.client(tabs: [.visit, .messages, .account])

    private func router() -> Router {
        Router(webHosts: ["nailspa.example"], schemes: ["nailspa"])
    }

    // MARK: - parse(path:): the push route table

    func testEveryRouteInThePushTable() {
        XCTAssertEqual(Router.parse(path: "/owner/requests/req_priya"), .ownerRequest(id: "req_priya"))
        XCTAssertEqual(Router.parse(path: "/owner/calendar/2026-12-04"), .ownerCalendar(date: "2026-12-04"))
        XCTAssertEqual(Router.parse(path: "/owner/threads/persona_l1"), .ownerThread(clientId: "persona_l1"))
        XCTAssertEqual(Router.parse(path: "/owner/briefing/2026-12-02"), .ownerBriefing(date: "2026-12-02"))
        XCTAssertEqual(Router.parse(path: "/owner/today"), .ownerToday)
        XCTAssertEqual(Router.parse(path: "/bookings/bk_kara_tomorrow"), .booking(id: "bk_kara_tomorrow"))
        XCTAssertEqual(Router.parse(path: "/messages"), .messages)
        XCTAssertEqual(Router.parse(path: "/confirmations/conf_priya_kara"), .confirmation(id: "conf_priya_kara"))
    }

    /// The one website path a link points at (`webPath` in links.ts).
    func testWebsiteLinkPaths() {
        XCTAssertEqual(Router.parse(path: "/i/DEVINVITE0000000000000"), .invite(code: "DEVINVITE0000000000000"))
    }

    /// `/m/<id>` was the vouch text's link. There are no texts (ADR 0110)
    /// and nothing builds it any more, so it is an unknown route like any other.
    func testTheOldTextLinkIsUnknown() {
        XCTAssertEqual(Router.parse(path: "/m/conf_priya_kara"), .unknown)
        XCTAssertEqual(router().parse(url: URL(string: "nailspa://m/conf_priya_kara")!), .unknown)
    }

    /// links.ts builds ids with encodeURIComponent, so a harmless encoded
    /// id still decodes.
    func testSegmentsArePercentDecoded() {
        XCTAssertEqual(Router.parse(path: "/owner/threads/persona%5Fl1"), .ownerThread(clientId: "persona_l1"))
    }

    /// An id from a link or push later becomes part of an API path. Only the
    /// characters real ids use (cuid, seed ids, invite codes) get through;
    /// anything that could walk a path or smuggle text opens the landing tab.
    func testIdsOutsideTheSafeAlphabetAreUnknown() {
        let long = String(repeating: "a", count: 65)
        for path in [
            "/owner/threads/a%2Fb",          // "/" after decoding
            "/owner/requests/..",            // traversal
            "/owner/requests/%2E%2E",        // traversal, encoded
            "/bookings/a%2F..%2Fadmin",
            "/owner/threads/a%20b",          // whitespace
            "/owner/threads/a%09b",          // tab
            "/confirmations/a%0Ab",          // newline
            "/confirmations/a%00b",          // NUL
            "/confirmations/caf%C3%A9",      // non-ASCII
            "/i/abc.def",
            "/i/a%3Fb",                      // "?"
            "/bookings/\(long)",             // too long
        ] {
            XCTAssertEqual(Router.parse(path: path), .unknown, path)
        }
        XCTAssertEqual(Router.parse(path: "/bookings/\(String(repeating: "a", count: 64))"), .booking(id: String(repeating: "a", count: 64)))
        XCTAssertEqual(Router.parse(path: "/owner/requests/clx-123_AB"), .ownerRequest(id: "clx-123_AB"))
    }

    /// The dates must exist on the calendar, not just look like dates.
    func testRouteDatesMustBeRealCalendarDates() {
        for path in [
            "/owner/calendar/2026-13-45", "/owner/calendar/2026-00-10", "/owner/calendar/2026-02-29",
            "/owner/calendar/2026-04-31", "/owner/briefing/2026-12-00", "/owner/briefing/0000-01-01",
        ] {
            XCTAssertEqual(Router.parse(path: path), .unknown, path)
        }
        XCTAssertEqual(Router.parse(path: "/owner/calendar/2028-02-29"), .ownerCalendar(date: "2028-02-29"))
        XCTAssertEqual(Router.parse(path: "/owner/briefing/2026-12-31"), .ownerBriefing(date: "2026-12-31"))
        XCTAssertEqual(Router.parse(path: "/owner/calendar/2000-02-29"), .ownerCalendar(date: "2000-02-29"))
        XCTAssertEqual(Router.parse(path: "/owner/calendar/2100-02-29"), .unknown)
    }

    func testATrailingSlashOrQueryIsTolerated() {
        XCTAssertEqual(Router.parse(path: "/messages/"), .messages)
        XCTAssertEqual(Router.parse(path: "/owner/today?from=push"), .ownerToday)
    }

    func testUnknownRoutes() {
        for path in [
            "/nope", "", "/", "/owner", "/owner/requests", "/owner/requests/a/b",
            "/owner/calendar/tomorrow", "/owner/briefing/2026-12", "/bookings/", "/i/", "/messages/extra",
            "/owner/requests/%",
        ] {
            XCTAssertEqual(Router.parse(path: path), .unknown, path)
        }
    }

    // MARK: - parse(url:): both link forms

    func testInviteLinkParsedFromBothForms() {
        let r = router()
        XCTAssertEqual(r.parse(url: URL(string: "nailspa://i/DEVINVITE0000000000000")!), .invite(code: "DEVINVITE0000000000000"))
        XCTAssertEqual(
            r.parse(url: URL(string: "https://nailspa.example/i/DEVINVITE0000000000000")!), .invite(code: "DEVINVITE0000000000000")
        )
    }

    func testDevSchemeCarriesAnyRoute() {
        let r = router()
        XCTAssertEqual(r.parse(url: URL(string: "nailspa://messages")!), .messages)
        XCTAssertEqual(r.parse(url: URL(string: "nailspa://owner/requests/req_priya")!), .ownerRequest(id: "req_priya"))
        XCTAssertEqual(r.parse(url: URL(string: "nailspa:///owner/today")!), .ownerToday)
        XCTAssertEqual(r.parse(url: URL(string: "nailspa://confirmations/conf_priya_kara")!), .confirmation(id: "conf_priya_kara"))
        XCTAssertEqual(r.parse(url: URL(string: "https://nailspa.example/bookings/bk_1")!), .booking(id: "bk_1"))
        XCTAssertEqual(r.parse(url: URL(string: "nailspa://nope")!), .unknown)
    }

    /// Someone else's URL (another app's scheme, another domain) is not
    /// ours to route: nil, so another handler can take it.
    func testForeignURLsAreNotOurs() {
        let r = router()
        XCTAssertNil(r.parse(url: URL(string: "https://evil.example/i/DEVINVITE0000000000000")!))
        XCTAssertNil(r.parse(url: URL(string: "com.example.other:/callback")!))
        XCTAssertNil(r.parse(url: URL(string: "http://nailspa.example/i/X")!))
    }

    /// Release registers no custom scheme (ADR 0058), so a Router built
    /// without one refuses it even if a URL somehow arrives.
    func testWithoutTheDevSchemeNailspaLinksAreNotOurs() {
        let release = Router(webHosts: ["nailspa.example"])
        XCTAssertNil(release.parse(url: URL(string: "nailspa://messages")!))
        XCTAssertEqual(release.parse(url: URL(string: "https://nailspa.example/messages")!), .messages)
    }

    // MARK: - Universal links on the studio domain (S13.2, #54)

    /// The hosts a Release build hands the Router: its API host and
    /// APP_DOMAIN, the domain the associated-domains entitlement claims. In
    /// Release today they are the same host (project.yml).
    private func releaseRouter() -> Router {
        Router(webHosts: AppConfig.linkHosts(
            apiBaseURL: URL(string: "https://yocandynails.beauty")!, appDomain: "yocandynails.beauty"
        ))
    }

    /// Links must not depend on the API and the domain being the same host:
    /// if the API moves, invite links on the domain still route.
    func testInviteLinkOnTheStudioDomainRoutesWhenTheAPIIsElsewhere() {
        let split = Router(webHosts: AppConfig.linkHosts(
            apiBaseURL: URL(string: "https://api.example")!, appDomain: "yocandynails.beauty"
        ))
        XCTAssertEqual(
            split.parse(url: URL(string: "https://yocandynails.beauty/i/DEVINVITE0000000000000")!),
            .invite(code: "DEVINVITE0000000000000")
        )
    }

    func testInviteLinkOnTheStudioDomainRoutesLikeTheDevScheme() {
        let https = releaseRouter().parse(url: URL(string: "https://yocandynails.beauty/i/DEVINVITE0000000000000")!)
        XCTAssertEqual(https, .invite(code: "DEVINVITE0000000000000"))
        XCTAssertEqual(https, router().parse(url: URL(string: "nailspa://i/DEVINVITE0000000000000")!))
        // Hosts are case-insensitive; Messages may capitalise a pasted link.
        XCTAssertEqual(
            releaseRouter().parse(url: URL(string: "https://YoCandyNails.beauty/i/DEVINVITE0000000000000?utm=x")!),
            .invite(code: "DEVINVITE0000000000000")
        )
    }

    /// `/m/<id>` is gone (ADR 0110) and the AASA no longer lists it, so on
    /// the studio domain it is ours but unknown, exactly as `nailspa://m/…`
    /// is: it opens the landing tab rather than another handler.
    func testOldTextLinkOnTheStudioDomainIsUnknownLikeTheDevScheme() {
        let https = releaseRouter().parse(url: URL(string: "https://yocandynails.beauty/m/conf_priya_kara")!)
        XCTAssertEqual(https, .unknown)
        XCTAssertEqual(https, router().parse(url: URL(string: "nailspa://m/conf_priya_kara")!))
    }

    /// Only the host the entitlement claims. `www.` is a different host that
    /// iOS would never hand us as a universal link; plain http is never one.
    func testOtherHostsAndSchemesOnTheStudioDomainAreNotOurs() {
        let r = releaseRouter()
        XCTAssertNil(r.parse(url: URL(string: "https://www.yocandynails.beauty/i/DEVINVITE0000000000000")!))
        XCTAssertNil(r.parse(url: URL(string: "http://yocandynails.beauty/i/DEVINVITE0000000000000")!))
        XCTAssertNil(r.parse(url: URL(string: "https://yocandynails.beauty.evil.example/i/X")!))
        XCTAssertNil(r.parse(url: URL(string: "nailspa://i/DEVINVITE0000000000000")!), "Release has no dev scheme")
    }

    // MARK: - Where each route lands, per role (ux-design §4.10)

    func testOwnerTargets() {
        XCTAssertEqual(Router.target(for: .ownerRequest(id: "r1"), on: owner), .owner(.people, [.request(id: "r1")]))
        XCTAssertEqual(Router.target(for: .ownerCalendar(date: "2026-12-04"), on: owner), .owner(.calendar, [.day(date: "2026-12-04")]))
        XCTAssertEqual(Router.target(for: .ownerThread(clientId: "c1"), on: owner), .owner(.messages, [.thread(clientId: "c1")]))
        XCTAssertEqual(Router.target(for: .ownerBriefing(date: "2026-12-02"), on: owner), .owner(.today, [.briefing(date: "2026-12-02")]))
        XCTAssertEqual(Router.target(for: .ownerToday, on: owner), .owner(.today, []))
        XCTAssertEqual(Router.target(for: .messages, on: owner), .owner(.messages, []))
    }

    func testClientTargets() {
        XCTAssertEqual(Router.target(for: .booking(id: "b1"), on: kara), .client(.visit, []))
        XCTAssertEqual(Router.target(for: .messages, on: kara), .client(.messages, []))
        XCTAssertEqual(Router.target(for: .confirmation(id: "c1"), on: kara), .client(.visit, [.confirmation(id: "c1")]))
    }

    /// Unknown routes, and routes meant for the other role, open the landing
    /// tab: owner Today, client Visit (architecture §9).
    func testUnknownAndOtherRoleRoutesOpenTheLandingTab() {
        XCTAssertEqual(Router.target(for: .unknown, on: owner), .owner(.today, []))
        XCTAssertEqual(Router.target(for: .unknown, on: mia), .client(.visit, []))
        XCTAssertEqual(Router.target(for: .booking(id: "b1"), on: owner), .owner(.today, []))
        XCTAssertEqual(Router.target(for: .confirmation(id: "c1"), on: owner), .owner(.today, []))
        XCTAssertEqual(Router.target(for: .ownerRequest(id: "r1"), on: kara), .client(.visit, []))
        XCTAssertEqual(Router.target(for: .ownerToday, on: kara), .client(.visit, []))
        // Already a member: there is nothing to redeem.
        XCTAssertEqual(Router.target(for: .invite(code: "X"), on: kara), .client(.visit, []))
    }

    func testNoTargetBeforeStageActive() {
        for screen: Screen in [.signIn, .terms, .join, .requestSent, .closed] {
            XCTAssertNil(Router.target(for: .messages, on: screen), "\(screen)")
        }
    }

    // MARK: - Reloading Visit (#108)

    /// Visit may already be showing when Yoyo moves or cancels the visit, so
    /// switching to it is not enough: a booking route asks it to reload.
    func testABookingRouteAsksTheVisitTabToReload() {
        let r = router()
        r.update(screen: kara)
        XCTAssertEqual(r.visitReloads, 0)
        r.open(path: "/bookings/bk_kara_tomorrow")
        XCTAssertEqual(r.visitReloads, 1)
        r.open(path: "/bookings/bk_kara_tomorrow")
        XCTAssertEqual(r.visitReloads, 2, "every arrival reloads, even for the same booking")
    }

    func testOtherRoutesDoNotReloadVisit() {
        let r = router()
        r.update(screen: kara)
        r.open(path: "/messages")
        r.open(path: "/confirmations/c1")
        XCTAssertEqual(r.visitReloads, 0)
    }

    func testABookingRouteHeldThroughLaunchReloadsOnceApplied() {
        let r = router()
        r.open(path: "/bookings/b1")
        XCTAssertEqual(r.visitReloads, 0, "nothing to reload before the client tabs exist")
        r.update(screen: kara)
        XCTAssertEqual(r.visitReloads, 1)
    }

    func testABookingRouteForTheOwnerDoesNotReloadVisit() {
        let r = router()
        r.update(screen: owner)
        r.open(path: "/bookings/b1")
        XCTAssertEqual(r.visitReloads, 0)
    }

    // MARK: - Reloading the vouch cards (S7.6, ADR 0012)

    /// A vouch ask that arrives while Visit is showing adds its card now, not
    /// at the next launch: iOS refreshes on push, with no polling.
    func testAVouchAskPushWhileOpenReloadsTheCardsWithoutNavigating() {
        let r = router()
        r.update(screen: kara)
        r.clientTab = .messages
        XCTAssertEqual(r.vouchPings, 0)

        r.received(path: "/confirmations/conf_priya_kara")

        XCTAssertEqual(r.vouchPings, 1)
        XCTAssertEqual(r.clientTab, .messages, "a banner arriving is not a tap")
        XCTAssertEqual(r.clientPaths, [:])
    }

    func testTappingAVouchAskOpensItAndReloadsTheCards() {
        let r = router()
        r.update(screen: kara)
        r.open(path: "/confirmations/conf_priya_kara")
        XCTAssertEqual(r.clientTab, .visit)
        XCTAssertEqual(r.clientPaths[.visit], [.confirmation(id: "conf_priya_kara")])
        XCTAssertEqual(r.vouchPings, 1)
    }

    /// Answering on the confirmation screen takes that card off Visit.
    func testAnsweringReloadsTheCards() {
        let r = router()
        r.update(screen: kara)
        r.vouchAnswered()
        XCTAssertEqual(r.vouchPings, 1)
    }

    /// The owner has no vouch cards; before stage active there is no Visit.
    func testOnlyAnActiveClientsVouchCardsReload() {
        let r = router()
        r.received(path: "/confirmations/c1")
        XCTAssertEqual(r.vouchPings, 0)
        r.update(screen: owner)
        r.received(path: "/confirmations/c1")
        r.open(path: "/confirmations/c1")
        XCTAssertEqual(r.vouchPings, 0)
        r.update(screen: kara)
        r.received(path: "/messages")
        r.received(path: "/bookings/b1")
        XCTAssertEqual(r.vouchPings, 0)
    }

    // MARK: - Refreshing messages on push (S10.3, ADR 0012)

    /// A message push that arrives while the app is open refreshes the open
    /// thread and the inbox, without taking the user anywhere.
    func testAMessagePushWhileOpenPingsWithoutNavigating() {
        let r = router()
        r.update(screen: owner)
        XCTAssertEqual(r.messagePings, 0)

        r.received(path: "/owner/threads/persona_l1")

        XCTAssertEqual(r.messagePings, 1)
        XCTAssertEqual(r.lastMessageRoute, .ownerThread(clientId: "persona_l1"))
        XCTAssertEqual(r.ownerTab, .today, "a banner arriving is not a tap")
        XCTAssertEqual(r.ownerPaths, [:])

        r.received(path: "/owner/threads/persona_l1")
        XCTAssertEqual(r.messagePings, 2, "every push refreshes, even for the same thread")
    }

    func testTheClientsMessagePushPingsToo() {
        let r = router()
        r.update(screen: kara)
        r.received(path: "/messages")
        XCTAssertEqual(r.messagePings, 1)
        XCTAssertEqual(r.lastMessageRoute, .messages)
        XCTAssertEqual(r.clientTab, .visit)
    }

    func testOtherPushesDoNotPingMessages() {
        let r = router()
        r.update(screen: owner)
        r.received(path: "/owner/requests/req_priya")
        r.received(path: "/bookings/b1")
        r.received(path: "")
        XCTAssertEqual(r.messagePings, 0)
        XCTAssertNil(r.lastMessageRoute)
    }

    /// Tapping a push for the thread already on screen sets the same path, so
    /// SwiftUI shows nothing new: the ping is what refreshes it.
    func testTappingAMessageRouteAlsoPings() {
        let r = router()
        r.update(screen: owner)
        r.open(path: "/owner/threads/persona_l1")
        XCTAssertEqual(r.ownerPaths[.messages], [.thread(clientId: "persona_l1")])
        XCTAssertEqual(r.messagePings, 1)
        r.open(path: "/owner/today")
        XCTAssertEqual(r.messagePings, 1)
    }

    func testAMessagePushBeforeStageActiveIsNotHeld() {
        let r = router()
        r.received(path: "/messages")
        XCTAssertEqual(r.messagePings, 0)
        XCTAssertEqual(r.pending, [], "only a tap is held for after sign-in")
    }

    // MARK: - Only a thread on screen reloads (PR #115 review)

    /// Repro: Yoyo opens Kara's thread, switches to Today, and Kara writes.
    /// A reload GETs the thread, which marks the message read on the server
    /// (ADR 0093) though Yoyo never saw it. The hidden thread must not reload.
    func testAThreadLeftOpenInAnotherTabDoesNotReloadOnAPing() {
        let r = router()
        r.update(screen: owner)
        r.open(path: "/owner/threads/persona_l1")
        r.ownerTab = .today

        r.received(path: "/owner/threads/persona_l1")

        XCTAssertEqual(r.messagePings, 2)
        XCTAssertFalse(r.reloadsOnPing(.client(id: "persona_l1")), "not on screen: reading it would mark it read")
    }

    func testTheOwnersThreadOnScreenReloadsOnItsPing() {
        let r = router()
        r.update(screen: owner)
        r.open(path: "/owner/threads/persona_l1")
        r.received(path: "/owner/threads/persona_l1")
        XCTAssertTrue(r.reloadsOnPing(.client(id: "persona_l1")))

        r.received(path: "/owner/threads/persona_l2")
        XCTAssertFalse(r.reloadsOnPing(.client(id: "persona_l1")), "another client's message")
    }

    /// View client pushed on top of the thread hides it too.
    func testTheOwnersThreadUnderViewClientDoesNotReload() {
        let r = router()
        r.update(screen: owner)
        r.ownerTab = .messages
        r.ownerPaths[.messages] = [.thread(clientId: "persona_l1"), .client(id: "persona_l1")]
        r.received(path: "/owner/threads/persona_l1")
        XCTAssertFalse(r.reloadsOnPing(.client(id: "persona_l1")))
    }

    /// The same for a client: the Messages thread stays mounted while Kara
    /// is on Visit.
    func testTheClientsThreadReloadsOnlyWhileMessagesIsShowing() {
        let r = router()
        r.update(screen: kara)
        r.clientTab = .messages
        r.received(path: "/messages")
        XCTAssertTrue(r.reloadsOnPing(.mine))

        r.clientTab = .visit
        r.received(path: "/messages")
        XCTAssertFalse(r.reloadsOnPing(.mine), "Kara is on Visit")
    }

    func testAnOwnerThreadPushForAClientChangesNoClientState() {
        let r = router()
        r.update(screen: kara)
        r.clientTab = .messages

        r.received(path: "/owner/threads/x")

        XCTAssertEqual(r.clientTab, .messages)
        XCTAssertEqual(r.clientPaths, [:])
        XCTAssertNil(r.banner)
        XCTAssertEqual(r.pending, [])
        XCTAssertEqual(r.visitReloads, 0)
        XCTAssertEqual(r.messagePings, 0, "not a route a client has a thread for")
        XCTAssertNil(r.lastMessageRoute)
        XCTAssertFalse(r.reloadsOnPing(.mine))
    }

    func testAThreadsClientLinkIsGoneWithItsOwnBanner() {
        let r = router()
        r.update(screen: owner)
        r.ownerPaths[.messages] = [.thread(clientId: "c1"), .client(id: "c1")]
        r.targetMissing(.client(id: "c1"))
        XCTAssertEqual(r.ownerPaths[.messages], [])
        XCTAssertEqual(r.banner, "That client is no longer available.")
    }

    // MARK: - Opening routes

    func testOpeningARouteSelectsTheTabAndSetsItsPath() {
        let r = router()
        r.update(screen: owner)
        r.open(path: "/owner/requests/req_priya")

        XCTAssertEqual(r.ownerTab, .people)
        XCTAssertEqual(r.ownerPaths[.people], [.request(id: "req_priya")])
    }

    /// A new route replaces what that tab showed; other tabs keep theirs.
    func testANewRouteReplacesThatTabsPath() {
        let r = router()
        r.update(screen: owner)
        r.open(path: "/owner/threads/c1")
        r.open(path: "/owner/requests/r1")
        r.open(path: "/owner/requests/r2")

        XCTAssertEqual(r.ownerTab, .people)
        XCTAssertEqual(r.ownerPaths[.people], [.request(id: "r2")])
        XCTAssertEqual(r.ownerPaths[.messages], [.thread(clientId: "c1")])
    }

    func testUnknownRouteShowsHome() {
        let r = router()
        r.update(screen: kara)
        r.open(path: "/messages")
        r.open(path: "/nope")

        XCTAssertEqual(r.clientTab, .visit)
        XCTAssertEqual(r.clientPaths[.visit] ?? [], [])
    }

    func testOpenURLReportsWhetherItWasOurs() {
        let r = router()
        r.update(screen: kara)
        XCTAssertTrue(r.open(url: URL(string: "nailspa://messages")!))
        XCTAssertEqual(r.clientTab, .messages)
        XCTAssertFalse(r.open(url: URL(string: "https://evil.example/messages")!))
    }

    // MARK: - Pending routes

    func testARouteWhileSignedOutIsHeldUntilStageActive() {
        let r = router()
        r.update(screen: .signIn)
        r.open(path: "/messages")
        XCTAssertEqual(r.pending, [.messages])

        // Onboarding steps are not active yet: still held.
        r.update(screen: .terms)
        XCTAssertEqual(r.pending, [.messages])

        r.update(screen: kara)
        XCTAssertEqual(r.pending, [])
        XCTAssertEqual(r.clientTab, .messages)
    }

    /// Several routes held in order: the last one is what shows.
    func testHeldRoutesApplyInOrder() {
        let r = router()
        r.update(screen: .signIn)
        r.open(path: "/owner/threads/c1")
        r.open(path: "/owner/requests/r1")
        r.update(screen: owner)

        XCTAssertEqual(r.ownerTab, .people)
        XCTAssertEqual(r.ownerPaths[.people], [.request(id: "r1")])
        XCTAssertEqual(r.ownerPaths[.messages], [.thread(clientId: "c1")])
        XCTAssertEqual(r.pending, [])
    }

    func testRoutesBeforeTheFirstScreenAreHeld() {
        // A cold-launch tap arrives before /me has answered.
        let r = router()
        r.open(path: "/owner/today")
        XCTAssertEqual(r.pending, [.ownerToday])
        r.update(screen: owner)
        XCTAssertEqual(r.ownerTab, .today)
        XCTAssertEqual(r.pending, [])
    }

    /// An invite link's code is handed to AppState, which holds it through
    /// sign-in and terms and redeems it (ADR 0024, 0109). The Router
    /// only passes it on, once, whatever the screen.
    func testAnInviteCodeIsHandedOverOnce() {
        let r = router()
        XCTAssertTrue(r.open(url: URL(string: "nailspa://i/DEVINVITE0000000000000")!))
        r.update(screen: .terms)
        XCTAssertEqual(r.receivedInviteCode, "DEVINVITE0000000000000")
        XCTAssertEqual(r.takeInviteCode(), "DEVINVITE0000000000000")
        XCTAssertNil(r.receivedInviteCode)
        XCTAssertNil(r.takeInviteCode())
    }

    /// The code is AppState's to hold, so the Router does not queue the route
    /// as well: replayed at stage active, it would hand the code over a
    /// second time after it was redeemed, and the welcome would be lost.
    func testAnInviteOpenedDuringOnboardingIsNotHandedOverAgainAtActive() {
        let r = router()
        r.update(screen: .terms)
        r.open(path: "/i/ABC")
        XCTAssertEqual(r.takeInviteCode(), "ABC")
        XCTAssertEqual(r.pending, [])
        r.update(screen: kara)
        XCTAssertNil(r.receivedInviteCode)
        XCTAssertEqual(r.clientTab, .visit)
    }

    /// A member who taps a link: the code is still handed over (the redeem is
    /// a no-op for them), and they land on Visit like any client route.
    func testAnInviteWhileActiveIsHandedOverAndLandsOnVisit() {
        let r = router()
        r.update(screen: .client(tabs: [.visit, .messages, .invite, .account]))
        r.clientTab = .invite
        r.open(path: "/i/ABC")
        XCTAssertEqual(r.takeInviteCode(), "ABC")
        XCTAssertEqual(r.clientTab, .visit)
    }

    /// Signing out forgets where the last person was: the next one starts
    /// on their own landing tab.
    func testLeavingActiveResetsNavigation() {
        let r = router()
        r.update(screen: owner)
        r.open(path: "/owner/requests/r1")
        r.update(screen: .signIn)
        r.update(screen: owner)

        XCTAssertEqual(r.ownerTab, .today)
        XCTAssertEqual(r.ownerPaths[.people] ?? [], [])
    }

    // MARK: - Missing targets (ux-design §4.10)

    func testAMissingTargetReturnsToTheTabRootWithABanner() {
        let r = router()
        r.update(screen: owner)
        r.open(path: "/owner/requests/r1")
        r.targetMissing(.request(id: "r1"))

        XCTAssertEqual(r.ownerTab, .people)
        XCTAssertEqual(r.ownerPaths[.people] ?? [], [])
        XCTAssertEqual(r.banner, "That request has already been decided.")
    }

    func testAMissingConfirmationOnTheClientSide() {
        let r = router()
        r.update(screen: kara)
        r.open(path: "/confirmations/c1")
        r.targetMissing(.confirmation(id: "c1"))

        XCTAssertEqual(r.clientTab, .visit)
        XCTAssertEqual(r.clientPaths[.visit] ?? [], [])
        XCTAssertEqual(r.banner, "That question has already been answered.")
    }

    /// A 404 that arrives after the user moved on must not yank them back.
    func testAStaleMissingTargetIsIgnored() {
        let r = router()
        r.update(screen: owner)
        r.open(path: "/owner/requests/r1")
        r.open(path: "/owner/requests/r2")
        r.targetMissing(.request(id: "r1"))

        XCTAssertEqual(r.ownerPaths[.people], [.request(id: "r2")])
        XCTAssertNil(r.banner)
    }

    func testA404FromTheDetailFetchDrivesTheBanner() {
        let r = router()
        r.update(screen: owner)
        r.open(path: "/owner/requests/r1")

        XCTAssertFalse(r.detailFetchFailed(APIError.badStatus(502), for: .request(id: "r1")))
        XCTAssertEqual(r.ownerPaths[.people], [.request(id: "r1")])
        XCTAssertNil(r.banner)

        XCTAssertTrue(r.detailFetchFailed(APIError.server(status: 404, code: "not_found", message: nil), for: .request(id: "r1")))
        XCTAssertEqual(r.ownerPaths[.people] ?? [], [])
        // A request's 404 is not a decision: most often the requester took
        // it back (ADR 0119).
        XCTAssertEqual(r.banner, "That request is no longer there. They may have withdrawn it.")
    }

    /// Any other detail's 404 keeps its own words.
    func testA404ForAnotherDetailKeepsItsBanner() {
        let r = router()
        r.update(screen: kara)
        r.open(path: "/confirmations/c1")
        XCTAssertTrue(r.detailFetchFailed(APIError.server(status: 404, code: "not_found", message: nil), for: .confirmation(id: "c1")))
        XCTAssertEqual(r.banner, "That question has already been answered.")
    }

    func testAMissingRequestCanSayItIsNoLongerThere() {
        let r = router()
        r.update(screen: owner)
        r.open(path: "/owner/requests/r1")
        r.targetMissing(.request(id: "r1"), notFound: true)
        XCTAssertEqual(r.ownerTab, .people)
        XCTAssertEqual(r.peopleSection, .requests)
        XCTAssertEqual(r.banner, "That request is no longer there. They may have withdrawn it.")
    }

    func testOnlyA404MeansTheTargetIsGone() {
        XCTAssertTrue(APIError.server(status: 404, code: "not_found", message: nil).isNotFound)
        XCTAssertTrue(APIError.badStatus(404).isNotFound)
        XCTAssertFalse(APIError.badStatus(500).isNotFound)
        XCTAssertFalse(APIError.unauthorized.isNotFound)
    }

    // MARK: - Push payloads

    /// The payload shape `apnsPayload()` builds: `{aps, route}`.
    func testTheRouteIsReadFromAPushPayload() {
        let userInfo: [AnyHashable: Any] = [
            "aps": ["alert": ["title": "New request", "body": "Priya Shah"], "sound": "default"],
            "route": "/owner/requests/req_priya",
        ]
        XCTAssertEqual(NotificationDelegate.route(from: userInfo), "/owner/requests/req_priya")
        XCTAssertNil(NotificationDelegate.route(from: ["aps": [:]]))
        XCTAssertNil(NotificationDelegate.route(from: ["route": 42]))
    }

    // MARK: - People › Requests (S7.7, ux-design §3.4, §4.6)

    func testARequestRouteOpensPeopleOnRequests() {
        let r = router()
        r.update(screen: owner)
        XCTAssertEqual(r.peopleSection, .clients)
        r.open(path: "/owner/requests/r1")

        XCTAssertEqual(r.ownerTab, .people)
        XCTAssertEqual(r.peopleSection, .requests)
        XCTAssertEqual(r.ownerPaths[.people], [.request(id: "r1")])
    }

    /// "Push for a decided request": back to Requests, not Clients, with the banner.
    func testADecidedRequestGoesBackToRequestsWithTheBanner() {
        let r = router()
        r.update(screen: owner)
        r.open(path: "/owner/requests/r1")
        r.peopleSection = .clients
        r.targetMissing(.request(id: "r1"))

        XCTAssertEqual(r.ownerTab, .people)
        XCTAssertEqual(r.peopleSection, .requests)
        XCTAssertEqual(r.ownerPaths[.people], [])
        XCTAssertEqual(r.banner, "That request has already been decided.")
    }

    /// Today's "Needs you" requests row leads to the cards waiting for her.
    func testShowRequestsOpensTheReadyList() {
        let r = router()
        r.update(screen: owner)
        r.ownerPaths[.people] = [.decidedRequest(id: "old")]
        r.requestsFilter = .decided
        r.showRequests()

        XCTAssertEqual(r.ownerTab, .people)
        XCTAssertEqual(r.peopleSection, .requests)
        XCTAssertEqual(r.requestsFilter, .ready)
        XCTAssertEqual(r.ownerPaths[.people], [])
    }

    /// The menu prompt on Today or Calendar (#197) opens that Settings page
    /// on the Settings tab, over whatever Settings was showing, so Back leads
    /// to Settings rather than to Today.
    func testShowSettingsOpensThePageOnTheSettingsTab() {
        let r = router()
        r.update(screen: owner)
        r.ownerTab = .today
        r.ownerPaths[.settings] = [.settings(.payments)]
        r.showSettings(.menu)

        XCTAssertEqual(r.ownerTab, .settings)
        XCTAssertEqual(r.ownerPaths[.settings], [.settings(.menu)])
    }

    /// "The card moves to Decided".
    func testADecisionShowsTheDecidedList() {
        let r = router()
        r.update(screen: owner)
        r.open(path: "/owner/requests/r1")
        r.requestDecided()

        XCTAssertEqual(r.ownerTab, .people)
        XCTAssertEqual(r.peopleSection, .requests)
        XCTAssertEqual(r.requestsFilter, .decided)
        XCTAssertEqual(r.ownerPaths[.people], [])
        XCTAssertNil(r.banner)
    }

    func testLeavingOwnerModeForgetsThePeopleState() {
        let r = router()
        r.update(screen: owner)
        r.open(path: "/owner/requests/r1")
        r.requestDecided()
        r.update(screen: .signIn)

        XCTAssertEqual(r.peopleSection, .clients)
        XCTAssertEqual(r.requestsFilter, .ready)
    }

    /// A card arriving while the app is open updates the People badge
    /// without moving her.
    func testARequestPushWhileOpenPingsWithoutNavigating() {
        let r = router()
        r.update(screen: owner)
        r.received(path: "/owner/requests/r1")

        XCTAssertEqual(r.requestPings, 1)
        XCTAssertEqual(r.ownerTab, .today)
        XCTAssertEqual(r.ownerPaths[.people] ?? [], [])

        r.open(path: "/owner/requests/r1")
        XCTAssertEqual(r.requestPings, 2)
    }

    func testARequestRouteMeansNothingToAClient() {
        let r = router()
        r.update(screen: kara)
        r.received(path: "/owner/requests/r1")
        r.open(path: "/owner/requests/r1")

        XCTAssertEqual(r.requestPings, 0)
        XCTAssertEqual(r.clientTab, .visit)
        XCTAssertEqual(r.peopleSection, .clients)
    }
}
