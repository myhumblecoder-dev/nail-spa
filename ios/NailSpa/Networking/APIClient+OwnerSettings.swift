import Foundation

/// Yoyo's Settings (S9.8, architecture §4 "Owner"). Each refuses a client
/// session with 403. The answers carry the phrase and the address: the
/// session is ephemeral with no disk cache and the server sends `no-store`,
/// so they exist only in the caller's memory (ADR 0110).
extension APIClient {
    func ownerSettings() async throws -> OwnerSettings {
        let reply: OwnerSettingsReply = try await send("/api/v1/owner/settings")
        return reply.settings
    }

    /// `400 invalid_settings` with a message for Yoyo, nothing written.
    func updateOwnerSettings(_ patch: OwnerSettingsPatch) async throws -> OwnerSettings {
        let reply: OwnerSettingsReply = try await send("/api/v1/owner/settings", method: "PATCH", body: patch)
        return reply.settings
    }

    /// The whole menu, switched-off items too, in the order clients see it.
    func ownerServices() async throws -> [OwnerService] {
        let reply: OwnerServiceList = try await send("/api/v1/owner/services")
        return reply.services
    }

    func addService(_ service: NewServiceBody) async throws -> OwnerService {
        let reply: OwnerServiceReply = try await send("/api/v1/owner/services", method: "POST", body: service)
        return reply.service
    }

    /// There is no delete: `active: false` takes a service off the menu.
    func updateService(_ id: String, _ patch: ServicePatch) async throws -> OwnerService {
        let reply: OwnerServiceReply = try await send(
            "/api/v1/owner/services/\(Self.encoded(id))", method: "PATCH", body: patch
        )
        return reply.service
    }

    /// Completed visits in one studio month ("YYYY-MM"), with the server's totals.
    func ownerPayments(month: String) async throws -> PaymentsLog {
        let range = StudioDates.monthRange(month)
        return try await send("/api/v1/owner/payments?from=\(range.first)&to=\(range.last)")
    }
}
