import XCTest
@testable import NailSpa

/// The number field formats as the person types and sends E.164, accepting
/// exactly what the server's `usPhone` accepts for a real US number
/// (src/lib/phone.ts, ADR 0033: US only in v1).
final class PhoneFormatterTests: XCTestCase {
    // MARK: - As you type

    func testGroupsDigitsAsTheyAreTyped() {
        XCTAssertEqual(PhoneFormatter.display(""), "")
        XCTAssertEqual(PhoneFormatter.display("5"), "5")
        XCTAssertEqual(PhoneFormatter.display("555"), "555")
        XCTAssertEqual(PhoneFormatter.display("5555"), "555 5")
        XCTAssertEqual(PhoneFormatter.display("555555"), "555 555")
        XCTAssertEqual(PhoneFormatter.display("5555550"), "555 555 0")
        XCTAssertEqual(PhoneFormatter.display("5555550104"), "555 555 0104")
    }

    /// No separator trails the last digit, so backspace always removes a
    /// digit instead of a space that the formatter would put straight back.
    func testBackspaceAfterAGroupRemovesTheDigit() {
        XCTAssertEqual(PhoneFormatter.display("555 55"), "555 55")
        XCTAssertEqual(PhoneFormatter.display("555 5"), "555 5")
        XCTAssertEqual(PhoneFormatter.display("555 "), "555")
    }

    /// Whatever was typed or pasted, the same number reads the same.
    func testReformatsPunctuationAndSpacing() {
        XCTAssertEqual(PhoneFormatter.display("(555) 555-0104"), "555 555 0104")
        XCTAssertEqual(PhoneFormatter.display("555.555.0104"), "555 555 0104")
        XCTAssertEqual(PhoneFormatter.display("555 555 0104"), "555 555 0104")
    }

    /// The +1 or 1 country code (AutoFill gives "+1 (555) 555-0104") is
    /// dropped from the field: a US area code never starts with 1.
    func testDropsTheUSCountryCode() {
        XCTAssertEqual(PhoneFormatter.display("+1 (555) 555-0104"), "555 555 0104")
        XCTAssertEqual(PhoneFormatter.display("+15555550104"), "555 555 0104")
        XCTAssertEqual(PhoneFormatter.display("1 555 555 0104"), "555 555 0104")
        XCTAssertEqual(PhoneFormatter.display("1"), "")
        XCTAssertEqual(PhoneFormatter.display("+1"), "")
    }

    /// Another country's number is left as typed, never squeezed into ten
    /// digits that would make a different, US-shaped number.
    func testLeavesAnotherCountrysNumberAlone() {
        XCTAssertEqual(PhoneFormatter.display("+44 7700 900123"), "+447700900123")
        XCTAssertNil(PhoneFormatter.e164(PhoneFormatter.display("+44 7700 900123")))
    }

    /// Too many digits stay visible (and unsendable) rather than being cut
    /// to a number the person did not type.
    func testDoesNotTruncateExtraDigits() {
        XCTAssertEqual(PhoneFormatter.display("55555501045"), "55555501045")
        XCTAssertNil(PhoneFormatter.e164("55555501045"))
    }

    // MARK: - E.164

    func testSendsE164ForACompleteUSNumber() {
        XCTAssertEqual(PhoneFormatter.e164("555 555 0104"), "+15555550104")
        XCTAssertEqual(PhoneFormatter.e164("(555) 555-0104"), "+15555550104")
        XCTAssertEqual(PhoneFormatter.e164("1-555-555-0104"), "+15555550104")
        XCTAssertEqual(PhoneFormatter.e164("+1 555 555 0104"), "+15555550104")
    }

    /// The server's `bad_phone` cases (src/lib/phone.test.ts): never sent.
    func testRefusesWhatTheServerRefuses() {
        for bad in ["", "123", "hello", "+1555", "555 555 010", "+33612345678", "+447700900123"] {
            XCTAssertNil(PhoneFormatter.e164(bad), bad)
        }
    }

    /// The code screen shows the number back the way the field showed it.
    func testDisplaysAnE164NumberForTheCodeScreen() {
        XCTAssertEqual(PhoneFormatter.display("+15555550105"), "555 555 0105")
    }
}
