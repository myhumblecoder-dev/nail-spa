import XCTest
@testable import NailSpa

/// "Pay Yoyo on Venmo" (ux-design §4.9): the app link with the amount from
/// the booking's price snapshot, and the venmo.com page when the Venmo app
/// isn't installed.
final class VenmoLinkTests: XCTestCase {
    private let calendar = StudioCalendar(timeZone: "America/Los_Angeles")

    func testTheAppLinkCarriesHandleAmountAndANoteWithTheVisitDate() {
        let link = VenmoLink(handle: "yoyo-nails", priceCents: 4500, date: "2025-12-04", calendar: calendar)
        XCTAssertEqual(
            link?.app.absoluteString,
            "venmo://paycharge?txn=pay&recipients=yoyo-nails&amount=45&note=Nails%20Thu%204%20Dec"
        )
    }

    func testCentsAreKeptWhenThePriceHasThem() {
        let link = VenmoLink(handle: "yoyo-nails", priceCents: 4550, date: "2025-12-04", calendar: calendar)
        XCTAssertTrue(link?.app.absoluteString.contains("amount=45.50") ?? false, link?.app.absoluteString ?? "nil")
    }

    func testTheFallbackIsTheHandlesVenmoPage() {
        let link = VenmoLink(handle: "yoyo-nails", priceCents: 4500, date: "2025-12-04", calendar: calendar)
        XCTAssertEqual(link?.web.absoluteString, "https://venmo.com/yoyo-nails")
    }

    /// Yoyo hasn't set a handle (settings allow null): no link at all, so no
    /// button that opens nowhere.
    func testNoHandleMeansNoLink() {
        XCTAssertNil(VenmoLink(handle: nil, priceCents: 4500, date: "2025-12-04", calendar: calendar))
        XCTAssertNil(VenmoLink(handle: "", priceCents: 4500, date: "2025-12-04", calendar: calendar))
    }

    func testThePayCardThanksWithTheTotal() {
        XCTAssertEqual(PayCopy.thanks(priceCents: 4500), "Thanks for coming in! Total $45.")
        XCTAssertEqual(PayCopy.button(ownerName: "Yoyo"), "Pay Yoyo on Venmo")
    }
}
