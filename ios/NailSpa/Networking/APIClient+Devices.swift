import Foundation

/// This phone's push token on the server (architecture §9, ADR 0112). Each
/// answers `{ok: true}`, or `400 invalid_device` for a token that isn't hex.
extension APIClient {
    /// `POST /api/v1/devices {token, apnsEnv}`: this phone gets the caller's
    /// pushes, from the APNs host its token belongs to. Sent on every launch
    /// while notifications are allowed: iOS may reissue the token.
    func registerDevice(token: String, environment: APNsEnvironment) async throws {
        let _: Ack = try await send(
            "/api/v1/devices", method: "POST", body: DeviceBody(token: token, apnsEnv: environment.rawValue)
        )
    }

    /// `DELETE /api/v1/devices {token}`: notifications are off, so stop
    /// sending. Only the caller's own row goes.
    func unregisterDevice(token: String) async throws {
        let _: Ack = try await send("/api/v1/devices", method: "DELETE", body: DeviceRemoval(token: token))
    }
}

private struct DeviceBody: Encodable {
    let token: String
    let apnsEnv: String
}

private struct DeviceRemoval: Encodable {
    let token: String
}
