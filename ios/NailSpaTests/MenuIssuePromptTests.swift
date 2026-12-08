import XCTest
@testable import NailSpa

/// The prompt on Yoyo's Today and Calendar when no client can book
/// anything (ADR 0120, #197): what it says and where it takes her.
final class MenuIssuePromptTests: XCTestCase {
    func testNoServicesSendsHerToTheMenu() {
        let prompt = MenuIssuePrompt(.noServices)
        XCTAssertEqual(prompt.title, "Clients can't book yet.")
        XCTAssertEqual(prompt.detail, "Your menu has no services. Add one and your open days can be booked.")
        XCTAssertEqual(prompt.actions, [.init(title: "Add a service", page: .menu)])
    }

    /// Either fix works: longer hours, or a shorter service. Hours come
    /// first, since that is what the line names.
    func testNoneFitHoursOffersHoursThenMenu() {
        let prompt = MenuIssuePrompt(.noneFitHours)
        XCTAssertEqual(prompt.title, "No service fits your hours, so clients can't book.")
        XCTAssertEqual(prompt.detail, "Every service runs past your closing time. Lengthen your hours, or shorten a service.")
        XCTAssertEqual(prompt.actions, [.init(title: "Hours & rules", page: .hours), .init(title: "Menu", page: .menu)])
    }

    /// A reason a newer server adds still says something true and useful.
    func testAnUnknownReasonIsGeneric() {
        let prompt = MenuIssuePrompt(.unknown)
        XCTAssertEqual(prompt.title, "Clients can't book right now.")
        XCTAssertEqual(prompt.detail, "Check your menu and your hours: no service can be booked as they are.")
        XCTAssertEqual(prompt.actions, [.init(title: "Menu", page: .menu), .init(title: "Hours & rules", page: .hours)])
    }
}
