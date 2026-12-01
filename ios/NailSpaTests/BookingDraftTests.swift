import XCTest
@testable import NailSpa

/// Day → time → service (ADR 0067). What fits is the server's answer
/// (`serviceIds` per start); the draft only remembers the choice.
final class BookingDraftTests: XCTestCase {
    private let starts = [
        StartTime(minute: 720, serviceIds: ["svc_gel", "svc_polish", "svc_fullset"]),
        StartTime(minute: 750, serviceIds: ["svc_gel", "svc_polish"]),
        StartTime(minute: 780, serviceIds: ["svc_gel", "svc_polish"]),
        StartTime(minute: 795, serviceIds: ["svc_polish"]),
    ]

    private func draftOnADay() -> BookingDraft {
        var draft = BookingDraft()
        draft.selectDate("2026-12-04")
        draft.setStarts(starts, for: "2026-12-04")
        return draft
    }

    func testStartsEmptyAndIncomplete() {
        let draft = BookingDraft()
        XCTAssertNil(draft.date)
        XCTAssertNil(draft.startMinute)
        XCTAssertNil(draft.serviceId)
        XCTAssertFalse(draft.isComplete)
        XCTAssertNil(draft.request)
    }

    func testAServiceIsEnabledOnlyIfTheServerListsItForThatStart() {
        let draft = draftOnADay()
        XCTAssertTrue(draft.fits("svc_fullset", at: 720))
        XCTAssertFalse(draft.fits("svc_fullset", at: 780))
        XCTAssertFalse(draft.fits("svc_gel", at: 795))
        XCTAssertFalse(draft.fits("svc_gel", at: 600), "a time the server did not offer fits nothing")
    }

    func testChangingTimeKeepsTheServiceIfItStillFits() {
        var draft = draftOnADay()
        draft.selectTime(720)
        XCTAssertTrue(draft.selectService("svc_gel"))
        draft.selectTime(780)
        XCTAssertEqual(draft.serviceId, "svc_gel")
    }

    func testChangingTimeClearsTheServiceIfItNoLongerFits() {
        var draft = draftOnADay()
        draft.selectTime(720)
        XCTAssertTrue(draft.selectService("svc_fullset"))
        draft.selectTime(780)
        XCTAssertNil(draft.serviceId)
        XCTAssertEqual(draft.startMinute, 780)
    }

    func testATooLongServiceCannotBeChosen() {
        var draft = draftOnADay()
        draft.selectTime(780)
        XCTAssertFalse(draft.selectService("svc_fullset"))
        XCTAssertNil(draft.serviceId)
    }

    func testAServiceNeedsATimeFirst() {
        var draft = draftOnADay()
        XCTAssertFalse(draft.selectService("svc_gel"))
    }

    func testATimeNotOfferedIsIgnored() {
        var draft = draftOnADay()
        draft.selectTime(600)
        XCTAssertNil(draft.startMinute)
    }

    func testPickingAnotherDayClearsTimeServiceAndStarts() {
        var draft = draftOnADay()
        draft.selectTime(720)
        _ = draft.selectService("svc_gel")
        draft.selectDate("2026-12-05")
        XCTAssertEqual(draft.date, "2026-12-05")
        XCTAssertNil(draft.startMinute)
        XCTAssertNil(draft.serviceId)
        XCTAssertTrue(draft.starts.isEmpty)
    }

    /// A slow reply for the day picked before must not fill in today's chips.
    func testStartsForAnotherDayAreIgnored() {
        var draft = BookingDraft()
        draft.selectDate("2026-12-05")
        draft.setStarts(starts, for: "2026-12-04")
        XCTAssertTrue(draft.starts.isEmpty)
    }

    func testCompleteDraftMakesTheRequest() {
        var draft = draftOnADay()
        draft.selectTime(750)
        _ = draft.selectService("svc_polish")
        XCTAssertTrue(draft.isComplete)
        XCTAssertEqual(draft.request, NewBooking(serviceId: "svc_polish", date: "2026-12-04", startMinute: 750))
    }

    func testClearDayForgetsEverything() {
        var draft = draftOnADay()
        draft.selectTime(750)
        draft.clearDay()
        XCTAssertEqual(draft, BookingDraft())
    }

    // MARK: - Refusals (architecture §4, ADR 0077)

    func testRefusalsThatMeanTheCalendarIsStale() {
        for code in ["day_taken", "day_closed", "outside_window", "not_bookable"] {
            XCTAssertEqual(BookingRefusal.action(for: code), .refreshDays, code)
        }
    }

    func testRefusalsThatChangeTheWholeScreen() {
        XCTAssertEqual(BookingRefusal.action(for: "max_upcoming"), .alreadyBooked)
        XCTAssertEqual(BookingRefusal.action(for: "booking_paused"), .paused)
        XCTAssertEqual(BookingRefusal.action(for: "service_unavailable"), .reloadServices)
    }

    /// Anything else (too_long_for_start, a code added later) just shows the
    /// server's message and keeps the user's choices.
    func testOtherRefusalsStay() {
        XCTAssertEqual(BookingRefusal.action(for: "too_long_for_start"), .stay)
        XCTAssertEqual(BookingRefusal.action(for: "something_new"), .stay)
    }
}
