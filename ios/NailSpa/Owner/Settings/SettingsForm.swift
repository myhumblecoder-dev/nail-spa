import Foundation

/// The conversions Yoyo's Settings forms need (S9.8). Studio times stay
/// minutes after midnight end to end (AGENTS.md › Studio time): a picker
/// lists minutes and labels them, so no `Date` or time zone is involved.
enum SettingsForm {
    // MARK: - Times

    /// "10:00am"; the end of the day (1440, a valid closing time) reads
    /// "Midnight" so it can't be mistaken for the start of one.
    static func timeLabel(_ minute: Int) -> String {
        minute == 24 * 60 ? "Midnight" : OwnerFormat.time(minute)
    }

    /// Hours sit on the quarter hour (the server's rule, ADR 0085), so the
    /// pickers offer only those.
    static let openingMinutes: [Int] = Array(stride(from: 0, to: 24 * 60, by: 15))
    static let closingMinutes: [Int] = Array(stride(from: 15, through: 24 * 60, by: 15))

    static func minute(hour: Int, minute: Int) -> Int { hour * 60 + minute }

    static func parts(_ minute: Int) -> (hour: Int, minute: Int) { (minute / 60, minute % 60) }

    // MARK: - Prices

    /// What Yoyo typed, in dollars, as cents: "20" → 2000, "$20.5" → 2050.
    /// Nil for anything that isn't a plain amount with at most two decimals;
    /// the server's own bounds still apply.
    static func cents(from text: String) -> Int? {
        var s = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if s.hasPrefix("$") { s.removeFirst() }
        guard !s.isEmpty, s.allSatisfy({ $0.isASCII && ($0.isNumber || $0 == ".") }) else { return nil }
        let pieces = s.split(separator: ".", omittingEmptySubsequences: false)
        guard pieces.count <= 2 else { return nil }
        let whole = pieces[0].isEmpty ? 0 : Int(pieces[0])
        guard let whole, whole <= 1_000_000 else { return nil }
        guard pieces.count == 2 else { return whole * 100 }
        let fraction = pieces[1]
        guard fraction.count <= 2, let part = fraction.isEmpty ? 0 : Int(fraction) else { return nil }
        return whole * 100 + (fraction.count == 1 ? part * 10 : part)
    }

    /// Cents as Yoyo would type them: "20", "20.50".
    static func priceText(_ cents: Int) -> String {
        cents % 100 == 0 ? "\(cents / 100)" : String(format: "%d.%02d", cents / 100, cents % 100)
    }

    // MARK: - Service lengths

    /// Quarter hours (the server's rule); ten hours is longer than any day
    /// Yoyo works, and the server refuses one longer than her hours anyway.
    static let durationRange = 15...600
    static let durationStep = 15

    static func durationLabel(_ minutes: Int) -> String { "\(minutes) min" }

    // MARK: - Text

    static func trimmed(_ text: String) -> String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

    /// Blank clears an optional field.
    static func clearable(_ text: String) -> String? {
        let t = trimmed(text)
        return t.isEmpty ? nil : t
    }
}

/// Yoyo's edits to the settings row, as the forms hold them. Starts from the
/// server's values; `patch(against:)` sends only what differs, so a screen
/// that edits the hours never resends the phrase or the terms.
struct SettingsDraft: Equatable {
    var secretPhrase: String
    var dayStartMinute: Int
    var dayEndMinute: Int
    var slotStepMinutes: Int
    var bookingWindowDays: Int
    var maxUpcoming: Int
    var noShowLimit: Int
    var inviteTtlDays: Int
    var studioTerms: String
    var venmoHandle: String
    var address: String
    var addressNote: String

    init(_ s: OwnerSettings) {
        secretPhrase = s.secretPhrase
        dayStartMinute = s.dayStartMinute
        dayEndMinute = s.dayEndMinute
        slotStepMinutes = s.slotStepMinutes
        bookingWindowDays = s.bookingWindowDays
        maxUpcoming = s.maxUpcoming
        noShowLimit = s.noShowLimit
        inviteTtlDays = s.inviteTtlDays
        studioTerms = s.studioTerms
        venmoHandle = s.venmoHandle ?? ""
        address = s.address ?? ""
        addressNote = s.addressNote ?? ""
    }

    /// Blank terms are refused by the server (owner ruling, ADR 0085).
    var canSaveTerms: Bool { !SettingsForm.trimmed(studioTerms).isEmpty }

    /// Text is compared trimmed, as the server stores it, so a stray space
    /// or newline is not a change (and new terms re-ask nobody for one).
    func patch(against s: OwnerSettings) -> OwnerSettingsPatch {
        var p = OwnerSettingsPatch()
        let phrase = SettingsForm.trimmed(secretPhrase)
        if phrase != s.secretPhrase { p.secretPhrase = phrase }
        if dayStartMinute != s.dayStartMinute { p.dayStartMinute = dayStartMinute }
        if dayEndMinute != s.dayEndMinute { p.dayEndMinute = dayEndMinute }
        if slotStepMinutes != s.slotStepMinutes { p.slotStepMinutes = slotStepMinutes }
        if bookingWindowDays != s.bookingWindowDays { p.bookingWindowDays = bookingWindowDays }
        if maxUpcoming != s.maxUpcoming { p.maxUpcoming = maxUpcoming }
        if noShowLimit != s.noShowLimit { p.noShowLimit = noShowLimit }
        if inviteTtlDays != s.inviteTtlDays { p.inviteTtlDays = inviteTtlDays }
        let terms = SettingsForm.trimmed(studioTerms)
        if terms != SettingsForm.trimmed(s.studioTerms) { p.studioTerms = terms }
        let venmo = SettingsForm.clearable(venmoHandle)
        if venmo != s.venmoHandle { p.venmoHandle = .some(venmo) }
        let address = SettingsForm.clearable(address)
        if address != s.address.flatMap(SettingsForm.clearable) { p.address = .some(address) }
        let note = SettingsForm.clearable(addressNote)
        if note != s.addressNote.flatMap(SettingsForm.clearable) { p.addressNote = .some(note) }
        return p
    }
}

/// One menu item as the add/edit form holds it: the price as typed.
struct ServiceDraft: Equatable {
    var name = ""
    var priceText = ""
    var durationMinutes = 60
    var active = true

    init() {}

    init(_ service: OwnerService) {
        name = service.name
        priceText = SettingsForm.priceText(service.priceCents)
        durationMinutes = service.durationMinutes
        active = service.active
    }

    private var trimmedName: String { SettingsForm.trimmed(name) }
    var priceCents: Int? { SettingsForm.cents(from: priceText) }

    /// Nil until there is a name and a price that reads as money.
    var newService: NewServiceBody? {
        guard !trimmedName.isEmpty, let priceCents else { return nil }
        return NewServiceBody(name: trimmedName, priceCents: priceCents, durationMinutes: durationMinutes, active: active)
    }

    /// The row as clients will see it in Book: "Polish change — $20 · 30 min".
    var summary: String {
        let price = priceCents.map(OwnerFormat.price(cents:)) ?? "$–"
        return "\(trimmedName) — \(price) · \(SettingsForm.durationLabel(durationMinutes))"
    }

    /// Only the fields that changed; nil while the name is blank or the
    /// price doesn't read as money, so nothing half-typed is sent.
    func patch(against service: OwnerService) -> ServicePatch? {
        guard !trimmedName.isEmpty, let priceCents else { return nil }
        var p = ServicePatch()
        if trimmedName != service.name { p.name = trimmedName }
        if priceCents != service.priceCents { p.priceCents = priceCents }
        if durationMinutes != service.durationMinutes { p.durationMinutes = durationMinutes }
        if active != service.active { p.active = active }
        return p
    }
}

/// What a Settings screen says when a save or load fails, shown under the
/// field. The settings, menu, payments and closed-day routes answer with
/// messages written for Yoyo to read (ADR 0085: "a message Yoyo can read"),
/// so for those codes the server's words are shown. Any other code, or no
/// message, reads as the app's generic line: raw server text for a code this
/// build doesn't know never reaches the screen (ADR 0107).
enum SettingsError {
    static let ownerFacingCodes: Set<String> = [
        "invalid_settings", "invalid_service", "not_found", "invalid_range",
        "day_has_booking", "invalid_date", "invalid_body",
    ]

    static func message(for error: Error) -> String {
        if case APIError.server(_, let code, let message?) = error,
           ownerFacingCodes.contains(code), !message.isEmpty {
            return message
        }
        return ErrorCopy.generic
    }
}
