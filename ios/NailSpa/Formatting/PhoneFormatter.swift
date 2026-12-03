import Foundation

/// The mobile number field: US only in v1 (ADR 0033). Formats as the person
/// types ("555 555 0104", the server's own example format) and sends E.164.
///
/// `e164` accepts what the server's `usPhone` (src/lib/phone.ts) accepts for
/// a real US number, so the app never sends a number the server would answer
/// `bad_phone`. The server stays the authority.
enum PhoneFormatter {
    /// The US national number is ten digits: area code, exchange, line.
    static let nationalLength = 10

    /// What the field shows for `input`.
    ///
    /// No separator is added after the last digit, so backspace always
    /// removes a digit rather than a space the formatter would put back.
    static func display(_ input: String) -> String {
        switch parse(input) {
        case .national(let digits):
            guard digits.count <= nationalLength else { return digits }
            return group(digits)
        case .foreign(let raw):
            return raw
        }
    }

    /// `+1XXXXXXXXXX` for a complete US number, else nil.
    static func e164(_ input: String) -> String? {
        guard case .national(let digits) = parse(input), digits.count == nationalLength else { return nil }
        return "+1" + digits
    }

    // MARK: - Parsing

    private enum Parsed {
        /// The digits after any US country code.
        case national(String)
        /// Another country's code: kept as `+digits` and never sendable.
        case foreign(String)
    }

    private static func parse(_ input: String) -> Parsed {
        // ASCII digits only, as the server's `\D` strip leaves them.
        let digits = String(input.unicodeScalars.filter { ("0"..."9").contains($0) }.map(Character.init))
        let international = input.trimmingCharacters(in: .whitespaces).hasPrefix("+")
        if international {
            if digits.isEmpty { return .foreign("+") }
            guard digits.hasPrefix("1") else { return .foreign("+" + digits) }
            return .national(String(digits.dropFirst()))
        }
        // A US area code never starts with 1, so a leading 1 is the country
        // code (AutoFill and habit both type it). Dropping it as it is typed
        // keeps the field to the ten digits that matter.
        if digits.hasPrefix("1") { return .national(String(digits.dropFirst())) }
        return .national(digits)
    }

    /// "555", "555 5", "555 555 0104".
    private static func group(_ digits: String) -> String {
        var out = ""
        for (i, digit) in digits.enumerated() {
            if i == 3 || i == 6 { out.append(" ") }
            out.append(digit)
        }
        return out
    }
}
