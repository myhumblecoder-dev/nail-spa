import XCTest
@testable import NailSpa

/// "Show address" (ADR 0110, ux-design §4.11): the address is fetched on a
/// tap, held in memory only, and forgotten on background and sign-out.
@MainActor
final class AddressRevealTests: XCTestCase {
    private let home = StudioAddress(address: "123 Example Lane, Springfield", addressNote: "Side door, ring the bell.")

    func testNothingIsHeldUntilATap() {
        let reveal = AddressReveal { _ in XCTFail("fetched without a tap"); return self.home }
        XCTAssertNil(reveal.state(for: "bk_1"))
    }

    func testATapShowsTheAddressForThatBookingOnly() async {
        var asked: [String] = []
        let reveal = AddressReveal { id in asked.append(id); return self.home }
        await reveal.show("bk_1")
        XCTAssertEqual(asked, ["bk_1"])
        XCTAssertEqual(reveal.state(for: "bk_1"), .shown(home))
        XCTAssertNil(reveal.state(for: "bk_2"))
    }

    /// Any refusal (window closed meanwhile, cancelled, no address any more)
    /// is one neutral state: the route's 404 never says which.
    func testANotFoundIsUnavailable() async {
        let reveal = AddressReveal { _ in throw APIError.server(status: 404, code: "not_found", message: nil) }
        await reveal.show("bk_1")
        XCTAssertEqual(reveal.state(for: "bk_1"), .unavailable)
    }

    /// Not a refusal (offline, a 500): the button stays, to try again.
    func testAnyOtherFailureIsRetryable() async {
        let reveal = AddressReveal { _ in throw APIError.badStatus(502) }
        await reveal.show("bk_1")
        XCTAssertEqual(reveal.state(for: "bk_1"), .failed)
    }

    func testClearForgetsEverything() async {
        let reveal = AddressReveal { _ in self.home }
        await reveal.show("bk_1")
        reveal.clear()
        XCTAssertNil(reveal.state(for: "bk_1"))
    }

    /// A fetch still in flight when the app goes to the background or signs
    /// out must not land afterwards: the next person on this phone, or the
    /// app switcher, would see it.
    func testAFetchThatAnswersAfterAClearIsDropped() async {
        var release: CheckedContinuation<Void, Never>?
        let reveal = AddressReveal { _ in
            await withCheckedContinuation { release = $0 }
            return self.home
        }
        let tap = Task { await reveal.show("bk_1") }
        while release == nil { await Task.yield() }
        XCTAssertEqual(reveal.state(for: "bk_1"), .loading)

        reveal.clear()
        release?.resume()
        await tap.value
        XCTAssertNil(reveal.state(for: "bk_1"))
    }

    /// After a reload the server no longer offers it (the window closed, the
    /// visit was cancelled): what was shown for it goes too.
    func testKeepingOnlyBookingsStillOfferedForgetsTheRest() async {
        let reveal = AddressReveal { _ in self.home }
        await reveal.show("bk_1")
        await reveal.show("bk_2")
        reveal.keep(only: ["bk_2"])
        XCTAssertNil(reveal.state(for: "bk_1"))
        XCTAssertEqual(reveal.state(for: "bk_2"), .shown(home))
    }

    /// A reload that drops a booking while its fetch is in flight (the visit
    /// was cancelled meanwhile): the late answer must not bring the address
    /// back for a booking the server no longer offers it for (I4 review).
    func testAFetchForADroppedBookingThatAnswersAfterKeepIsDropped() async {
        var release: CheckedContinuation<Void, Never>?
        let reveal = AddressReveal { _ in
            await withCheckedContinuation { release = $0 }
            return self.home
        }
        let tap = Task { await reveal.show("bk_1") }
        while release == nil { await Task.yield() }

        reveal.keep(only: ["bk_2"])
        release?.resume()
        await tap.value
        XCTAssertNil(reveal.state(for: "bk_1"))
    }

    /// The same reload must not strand a booking it keeps: its fetch still lands.
    func testAFetchForAKeptBookingStillLandsAfterKeep() async {
        var release: CheckedContinuation<Void, Never>?
        let reveal = AddressReveal { _ in
            await withCheckedContinuation { release = $0 }
            return self.home
        }
        let tap = Task { await reveal.show("bk_1") }
        while release == nil { await Task.yield() }

        reveal.keep(only: ["bk_1"])
        release?.resume()
        await tap.value
        XCTAssertEqual(reveal.state(for: "bk_1"), .shown(home))
    }

    /// ux-design §6.3: one line that says only what the person can do.
    func testUnavailableCopyRevealsNothing() {
        XCTAssertEqual(
            ErrorCopy.addressUnavailable(ownerName: "Yoyo"),
            "The address isn't available right now. Message Yoyo if you need it."
        )
    }
}
