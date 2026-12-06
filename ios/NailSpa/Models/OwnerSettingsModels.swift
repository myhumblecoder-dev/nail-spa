import Foundation

// Yoyo's Settings (S9.8): `GET/PATCH owner/settings`, `owner/services`,
// `owner/payments` (architecture §4). Owner-only: the phrase and the studio
// address are in here, so nothing below is ever shown outside Settings or
// kept anywhere but memory (ADR 0110).

/// `ownerSettingsDto` (`src/lib/settings.ts`), field for field.
struct OwnerSettings: Decodable, Equatable {
    let studioName: String
    let ownerName: String
    let timezone: String
    let secretPhrase: String
    let dayStartMinute: Int
    let dayEndMinute: Int
    let slotStepMinutes: Int
    let bookingWindowDays: Int
    let maxUpcoming: Int
    let noShowLimit: Int
    let inviteTtlDays: Int
    let requestTimeoutHours: Int
    /// Read-only: the server bumps it when the terms text changes (ADR 0034).
    let termsVersion: Int
    let studioTerms: String
    var venmoHandle: String?
    var address: String?
    var addressNote: String?
    let updatedAt: String
}

struct OwnerSettingsReply: Decodable {
    let settings: OwnerSettings
}

/// A `PATCH owner/settings` body: only the fields Yoyo changed. The server
/// refuses read-only and unknown keys, and an empty body ("Nothing to save."),
/// so nothing unchanged is ever sent (ADR 0085). Built by `SettingsDraft`.
struct OwnerSettingsPatch: Encodable, Equatable {
    var secretPhrase: String?
    var dayStartMinute: Int?
    var dayEndMinute: Int?
    var slotStepMinutes: Int?
    var bookingWindowDays: Int?
    var maxUpcoming: Int?
    var noShowLimit: Int?
    var inviteTtlDays: Int?
    var studioTerms: String?
    /// `.some(nil)` clears the field: sent as an explicit `null`, since a
    /// missing key would change nothing.
    var venmoHandle: String??
    var address: String??
    var addressNote: String??

    var isEmpty: Bool { self == OwnerSettingsPatch() }

    /// New terms send every member, Yoyo too, back to the terms screen
    /// (ADR 0034): the screen warns before it saves.
    var reasksEveryone: Bool { studioTerms != nil }

    private enum CodingKeys: String, CodingKey {
        case secretPhrase, dayStartMinute, dayEndMinute, slotStepMinutes, bookingWindowDays, maxUpcoming
        case noShowLimit, inviteTtlDays, studioTerms, venmoHandle, address, addressNote
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(secretPhrase, forKey: .secretPhrase)
        try c.encodeIfPresent(dayStartMinute, forKey: .dayStartMinute)
        try c.encodeIfPresent(dayEndMinute, forKey: .dayEndMinute)
        try c.encodeIfPresent(slotStepMinutes, forKey: .slotStepMinutes)
        try c.encodeIfPresent(bookingWindowDays, forKey: .bookingWindowDays)
        try c.encodeIfPresent(maxUpcoming, forKey: .maxUpcoming)
        try c.encodeIfPresent(noShowLimit, forKey: .noShowLimit)
        try c.encodeIfPresent(inviteTtlDays, forKey: .inviteTtlDays)
        try c.encodeIfPresent(studioTerms, forKey: .studioTerms)
        try Self.encodeClearable(venmoHandle, .venmoHandle, in: &c)
        try Self.encodeClearable(address, .address, in: &c)
        try Self.encodeClearable(addressNote, .addressNote, in: &c)
    }

    private static func encodeClearable(
        _ value: String??, _ key: CodingKeys, in c: inout KeyedEncodingContainer<CodingKeys>
    ) throws {
        switch value {
        case .none: return
        case .some(.none): try c.encodeNil(forKey: key)
        case .some(.some(let text)): try c.encode(text, forKey: key)
        }
    }
}

/// `OwnerServiceDto` (`src/lib/menu.ts`): a menu item, active or not.
struct OwnerService: Decodable, Equatable, Identifiable, Hashable {
    let id: String
    let name: String
    let priceCents: Int
    let durationMinutes: Int
    let active: Bool
    let sortOrder: Int
}

struct OwnerServiceList: Decodable {
    let services: [OwnerService]
}

struct OwnerServiceReply: Decodable {
    let service: OwnerService
}

/// `POST owner/services`. No `sortOrder`: the server puts it at the end.
struct NewServiceBody: Encodable, Equatable {
    let name: String
    let priceCents: Int
    let durationMinutes: Int
    let active: Bool
}

/// `PATCH owner/services/[id]`: only the fields that changed.
struct ServicePatch: Encodable, Equatable {
    var name: String?
    var priceCents: Int?
    var durationMinutes: Int?
    var active: Bool?

    var isEmpty: Bool { self == ServicePatch() }
}

/// `PaymentDto` (`src/lib/payments.ts`): one completed visit.
struct PaymentRow: Decodable, Equatable, Identifiable {
    let id: String
    let date: String
    let startMinute: Int
    let clientId: String
    /// Null for a deleted account's tombstone.
    let clientName: String?
    let serviceName: String
    let priceCents: Int
    let paid: Bool
    let paidAt: String?

    var displayName: String { clientName ?? "Former client" }
    /// Words as well as a colour (ux-design §7).
    var statusLabel: String { paid ? "Paid" : "Unpaid" }
}

/// The server's sums for the range: the app shows them, never adds its own.
struct PaymentTotals: Decodable, Equatable {
    let count: Int
    let totalCents: Int
    let paidCount: Int
    let paidCents: Int
    let unpaidCount: Int
    let unpaidCents: Int
}

struct PaymentsLog: Decodable, Equatable {
    let from: String
    let to: String
    let payments: [PaymentRow]
    let totals: PaymentTotals
}
