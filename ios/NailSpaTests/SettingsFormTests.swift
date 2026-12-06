import XCTest
@testable import NailSpa

/// Yoyo's Settings forms (S9.8): studio minutes ↔ the times she picks,
/// prices typed in dollars ↔ cents, and PATCH bodies that carry only what
/// she changed (the server refuses read-only and unknown fields, ADR 0085).
final class SettingsFormTests: XCTestCase {
    // MARK: - Minutes ↔ times

    func testMinutesReadAsStudioTimes() {
        XCTAssertEqual(SettingsForm.timeLabel(540), "9:00am")
        XCTAssertEqual(SettingsForm.timeLabel(600), "10:00am")
        XCTAssertEqual(SettingsForm.timeLabel(615), "10:15am")
        XCTAssertEqual(SettingsForm.timeLabel(720), "12:00pm")
        XCTAssertEqual(SettingsForm.timeLabel(840), "2:00pm")
        XCTAssertEqual(SettingsForm.timeLabel(0), "12:00am")
        // The end of the day is a valid closing time (dayEndMinute ≤ 1440):
        // it must not read like the start of the day.
        XCTAssertEqual(SettingsForm.timeLabel(1440), "Midnight")
    }

    func testOpeningAndClosingTimesAreQuarterHours() {
        let opening = SettingsForm.openingMinutes
        XCTAssertEqual(opening.first, 0)
        XCTAssertEqual(opening.last, 1425)
        XCTAssertEqual(opening.count, 96)
        XCTAssertTrue(opening.allSatisfy { $0 % 15 == 0 })

        let closing = SettingsForm.closingMinutes
        XCTAssertEqual(closing.first, 15)
        XCTAssertEqual(closing.last, 1440)
        XCTAssertEqual(closing.count, 96)
    }

    func testHourAndMinuteRoundTrip() {
        XCTAssertEqual(SettingsForm.minute(hour: 10, minute: 0), 600)
        XCTAssertEqual(SettingsForm.minute(hour: 14, minute: 30), 870)
        XCTAssertTrue(SettingsForm.parts(600) == (10, 0))
        XCTAssertTrue(SettingsForm.parts(870) == (14, 30))
        XCTAssertTrue(SettingsForm.parts(1440) == (24, 0))
    }

    // MARK: - Prices

    func testDollarsTypedBecomeCents() {
        XCTAssertEqual(SettingsForm.cents(from: "20"), 2000)
        XCTAssertEqual(SettingsForm.cents(from: " 45 "), 4500)
        XCTAssertEqual(SettingsForm.cents(from: "20.5"), 2050)
        XCTAssertEqual(SettingsForm.cents(from: "20.50"), 2050)
        XCTAssertEqual(SettingsForm.cents(from: "$20.50"), 2050)
        XCTAssertEqual(SettingsForm.cents(from: "0"), 0)
        XCTAssertEqual(SettingsForm.cents(from: ".5"), 50)
    }

    func testPricesThatAreNotMoneyAreRefused() {
        XCTAssertNil(SettingsForm.cents(from: ""))
        XCTAssertNil(SettingsForm.cents(from: "  "))
        XCTAssertNil(SettingsForm.cents(from: "abc"))
        XCTAssertNil(SettingsForm.cents(from: "-5"))
        XCTAssertNil(SettingsForm.cents(from: "20.555"))
        XCTAssertNil(SettingsForm.cents(from: "20.5.0"))
        XCTAssertNil(SettingsForm.cents(from: "1e3"))
    }

    func testCentsShowAsDollarsToEdit() {
        XCTAssertEqual(SettingsForm.priceText(2000), "20")
        XCTAssertEqual(SettingsForm.priceText(2050), "20.50")
        XCTAssertEqual(SettingsForm.priceText(5), "0.05")
        XCTAssertEqual(SettingsForm.priceText(0), "0")
    }

    func testServiceLengthsAreQuarterHours() {
        XCTAssertEqual(SettingsForm.durationRange, 15...600)
        XCTAssertEqual(SettingsForm.durationStep, 15)
        XCTAssertEqual(SettingsForm.durationLabel(30), "30 min")
        XCTAssertEqual(SettingsForm.durationLabel(90), "90 min")
    }

    // MARK: - Settings PATCH: only what changed

    private let settings = OwnerSettings(
        studioName: "Nail Spa", ownerName: "Yoyo", timezone: "America/New_York", secretPhrase: "babycakes",
        dayStartMinute: 540, dayEndMinute: 840, slotStepMinutes: 30, bookingWindowDays: 28, maxUpcoming: 1,
        noShowLimit: 2, inviteTtlDays: 7, requestTimeoutHours: 48, termsVersion: 1, studioTerms: "Be kind.",
        venmoHandle: "yoyo-nails", address: "123 Example Lane", addressNote: "Side door.", updatedAt: "2026-12-05T10:00:00.000Z"
    )

    private func json(_ patch: OwnerSettingsPatch) throws -> NSDictionary {
        let data = try JSONEncoder().encode(patch)
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? NSDictionary)
    }

    func testAnUntouchedDraftChangesNothing() throws {
        let draft = SettingsDraft(settings)
        XCTAssertTrue(draft.patch(against: settings).isEmpty)
        XCTAssertEqual(try json(draft.patch(against: settings)), [:])
    }

    func testOnlyTheChangedHoursAreSent() throws {
        var draft = SettingsDraft(settings)
        draft.dayStartMinute = 600
        let patch = draft.patch(against: settings)
        XCTAssertFalse(patch.isEmpty)
        XCTAssertEqual(try json(patch), ["dayStartMinute": 600])
    }

    func testEveryRuleFieldIsSentByItsServerName() throws {
        var draft = SettingsDraft(settings)
        draft.dayEndMinute = 900
        draft.slotStepMinutes = 15
        draft.bookingWindowDays = 30
        draft.maxUpcoming = 2
        draft.noShowLimit = 3
        draft.inviteTtlDays = 14
        draft.secretPhrase = "  velvet "
        XCTAssertEqual(try json(draft.patch(against: settings)), [
            "dayEndMinute": 900, "slotStepMinutes": 15, "bookingWindowDays": 30, "maxUpcoming": 2,
            "noShowLimit": 3, "inviteTtlDays": 14, "secretPhrase": "velvet",
        ])
    }

    /// Blank clears a clearable field, and the server is told so with an
    /// explicit null (leaving the key out would change nothing).
    func testABlankVenmoAddressOrNoteIsSentAsNull() throws {
        var draft = SettingsDraft(settings)
        draft.venmoHandle = "  "
        draft.address = ""
        draft.addressNote = "\n"
        XCTAssertEqual(try json(draft.patch(against: settings)), [
            "venmoHandle": NSNull(), "address": NSNull(), "addressNote": NSNull(),
        ])
    }

    func testTextIsComparedTrimmed() throws {
        var draft = SettingsDraft(settings)
        draft.secretPhrase = " babycakes "
        draft.address = "123 Example Lane  "
        draft.studioTerms = "Be kind.\n"
        XCTAssertTrue(draft.patch(against: settings).isEmpty)
    }

    func testAnAddressIsSentTrimmed() throws {
        var draft = SettingsDraft(settings)
        draft.address = " 9 New Road "
        draft.addressNote = "Ring twice."
        XCTAssertEqual(try json(draft.patch(against: settings)), ["address": "9 New Road", "addressNote": "Ring twice."])
    }

    // MARK: - Studio terms re-ask everyone (ADR 0034)

    func testNewTermsReaskEveryone() throws {
        var draft = SettingsDraft(settings)
        XCTAssertFalse(draft.patch(against: settings).reasksEveryone)
        draft.studioTerms = "Be kind. Be on time."
        let patch = draft.patch(against: settings)
        XCTAssertTrue(patch.reasksEveryone)
        XCTAssertEqual(try json(patch), ["studioTerms": "Be kind. Be on time."])
    }

    func testBlankTermsCannotBeSaved() {
        var draft = SettingsDraft(settings)
        draft.studioTerms = "   "
        XCTAssertFalse(draft.canSaveTerms)
        draft.studioTerms = "New."
        XCTAssertTrue(draft.canSaveTerms)
    }

    // MARK: - Services

    func testANewServiceNeedsANameAndAPrice() throws {
        var draft = ServiceDraft()
        XCTAssertNil(draft.newService)
        draft.name = "Polish change"
        XCTAssertNil(draft.newService, "no price yet")
        draft.priceText = "20"
        draft.durationMinutes = 30
        let body = try XCTUnwrap(draft.newService)
        let sent = try JSONSerialization.jsonObject(with: JSONEncoder().encode(body)) as? NSDictionary
        XCTAssertEqual(sent, ["name": "Polish change", "priceCents": 2000, "durationMinutes": 30, "active": true])
    }

    func testANewServiceIsShownAsTheBookFlowWillShowIt() {
        var draft = ServiceDraft()
        draft.name = " Polish change "
        draft.priceText = "20"
        draft.durationMinutes = 30
        XCTAssertEqual(draft.summary, "Polish change — $20 · 30 min")
    }

    func testEditingAServiceSendsOnlyWhatChanged() throws {
        let service = OwnerService(id: "svc_gel", name: "Gel manicure", priceCents: 4500, durationMinutes: 60, active: true, sortOrder: 0)
        var draft = ServiceDraft(service)
        XCTAssertTrue(draft.patch(against: service)?.isEmpty ?? false)

        draft.priceText = "50"
        draft.active = false
        let patch = try XCTUnwrap(draft.patch(against: service))
        let sent = try JSONSerialization.jsonObject(with: JSONEncoder().encode(patch)) as? NSDictionary
        XCTAssertEqual(sent, ["priceCents": 5000, "active": false])
    }

    func testAnEditWithABadPriceIsNotSent() {
        let service = OwnerService(id: "svc_gel", name: "Gel manicure", priceCents: 4500, durationMinutes: 60, active: true, sortOrder: 0)
        var draft = ServiceDraft(service)
        draft.priceText = "lots"
        XCTAssertNil(draft.patch(against: service))
        draft.priceText = "45"
        draft.name = "  "
        XCTAssertNil(draft.patch(against: service))
    }
}
