import XCTest
@testable import NailSpa

/// The app renders the server's stage; this is the one place that decides
/// which screen that is (architecture §10.3, ADR 0032).
final class StageScreenTests: XCTestCase {
    private func screen(_ stage: Stage, _ role: Role = .client, canInvite: Bool = false) -> Screen {
        StageScreen.screen(stage: stage, role: role, canInvite: canInvite)
    }

    func testOnboardingStages() {
        XCTAssertEqual(screen(.needsTerms), .terms)
        XCTAssertEqual(screen(.needsDoor), .join)
        XCTAssertEqual(screen(.requestPending), .requestSent)
    }

    /// ADR 0069: declined and removed people see the same neutral screen.
    func testDeclinedAndRemovedShareTheNeutralScreen() {
        XCTAssertEqual(screen(.requestDeclined), .closed)
        XCTAssertEqual(screen(.removed), .closed)
    }

    /// ADR 0065.
    func testActiveOwnerGetsTheOwnerTabs() {
        XCTAssertEqual(screen(.active, .owner), .owner(tabs: [.today, .calendar, .people, .messages, .settings]))
        // canInvite says nothing about the owner's tabs.
        XCTAssertEqual(screen(.active, .owner, canInvite: true), screen(.active, .owner, canInvite: false))
    }

    /// ADR 0064, ADR 0066: Invite is present for level 1 and absent, not
    /// disabled, for everyone the server says cannot invite.
    func testActiveClientTabsFollowCanInvite() {
        XCTAssertEqual(screen(.active, .client, canInvite: true), .client(tabs: [.visit, .messages, .invite, .account]))
        XCTAssertEqual(screen(.active, .client, canInvite: false), .client(tabs: [.visit, .messages, .account]))
    }

    /// The server ships before the app: a stage or role this build does not
    /// know goes to sign-in rather than guessing at a screen.
    func testUnknownStageOrRoleGoesToSignIn() {
        XCTAssertEqual(screen(.unknown, .client, canInvite: true), .signIn)
        XCTAssertEqual(screen(.unknown, .owner), .signIn)
        XCTAssertEqual(screen(.active, .unknown, canInvite: true), .signIn)
    }

    /// `409 needs_name` past the terms (ADR 0110): the terms screen, for its
    /// name field, at every stage where joining or an invite can still be
    /// refused for want of a name; nowhere else.
    func testAskingForANameShowsTheTerms() {
        func asking(_ stage: Stage, _ role: Role = .client) -> Screen {
            let me = Me(id: "u", name: nil, role: role, stage: stage, canInvite: false, termsVersionRequired: 1, isDemo: false)
            return StageScreen.screen(for: me, askingName: true)
        }
        XCTAssertEqual(asking(.needsTerms), .terms)
        XCTAssertEqual(asking(.needsDoor), .terms)
        XCTAssertEqual(asking(.requestPending), .terms)
        XCTAssertEqual(asking(.requestDeclined), .terms)
        XCTAssertEqual(asking(.removed), .closed)
        XCTAssertEqual(asking(.unknown), .signIn)
        XCTAssertEqual(asking(.active), .client(tabs: [.visit, .messages, .account]))
        XCTAssertEqual(StageScreen.screen(for: nil, askingName: true), .signIn)
    }

    func testNoUserIsSignIn() {
        XCTAssertEqual(StageScreen.screen(for: nil), .signIn)
    }

    func testScreenForMeUsesItsFields() {
        let me = Me(
            id: "persona_l2", name: "Mia Chen", role: .client, stage: .active, canInvite: false,
            termsVersionRequired: 1, isDemo: false
        )
        XCTAssertEqual(StageScreen.screen(for: me), .client(tabs: [.visit, .messages, .account]))
    }

    /// The labels the UI tests and ux-design §3.3/§3.4 name.
    func testTabTitles() {
        XCTAssertEqual(ClientTab.allCases.map(\.title), ["Visit", "Messages", "Invite", "Account"])
        XCTAssertEqual(OwnerTab.allCases.map(\.title), ["Today", "Calendar", "People", "Messages", "Settings"])
    }

    /// "Thanks, Priya." (ux-design §4.2).
    func testRequestSentGreetingUsesTheFirstName() {
        XCTAssertEqual(StageScreen.thanks(name: "Priya Shah"), "Thanks, Priya.")
        XCTAssertEqual(StageScreen.thanks(name: "  Priya  "), "Thanks, Priya.")
        XCTAssertEqual(StageScreen.thanks(name: nil), "Thanks.")
        XCTAssertEqual(StageScreen.thanks(name: " "), "Thanks.")
    }

    /// The answer comes as a push and a line in the app, never a text
    /// (ADR 0110; ux-design §4.2).
    func testRequestSentSaysTheAnswerComesInTheApp() {
        XCTAssertEqual(
            StageScreen.requestSentMessage,
            "Your request is in. If it can go ahead, you'll hear from Yoyo in the app within a few days."
        )
        XCTAssertFalse(StageScreen.requestSentMessage.contains("text"))
    }
}
