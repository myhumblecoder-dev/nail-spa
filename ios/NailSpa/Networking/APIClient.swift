import Foundation

/// Client for the Next.js API.
///
/// Bearer only (architecture §10.3): the app holds no credential but the
/// session token, sends no cookies, and so never picks up a web session.
final class APIClient {
    private let baseURL: URL
    private let session: URLSession
    private let tokenStore: TokenStoring
    /// Called after a 401 on an authenticated call has cleared the token, so
    /// the app state can drop `me` and show sign-in (AppState, S4.2).
    private let onUnauthorized: (() -> Void)?

    init(
        baseURL: URL,
        session: URLSession = .shared,
        tokenStore: TokenStoring,
        onUnauthorized: (() -> Void)? = nil
    ) {
        self.baseURL = baseURL
        self.session = session
        self.tokenStore = tokenStore
        self.onUnauthorized = onUnauthorized
    }

    var isSignedIn: Bool { tokenStore.read() != nil }

    // MARK: - Endpoints

    func health() async throws -> Health {
        try await send("/api/health", authenticated: false)
    }

    func me() async throws -> Me {
        try await send("/api/v1/me")
    }

    // MARK: - Transport

    /// Every call goes through here, so the 401 and error-body rules hold for
    /// endpoints added by later stories without each one remembering them.
    func send<T: Decodable>(
        _ path: String,
        method: String = "GET",
        body: (any Encodable)? = nil,
        authenticated: Bool = true
    ) async throws -> T {
        let request = try makeRequest(path, method: method, body: body, authenticated: authenticated)
        let (data, response) = try await session.data(for: request)
        try validate(response, data, authenticated: authenticated)
        return try JSONDecoder.api.decode(T.self, from: data)
    }

    private func makeRequest(
        _ path: String, method: String, body: (any Encodable)?, authenticated: Bool
    ) throws -> URLRequest {
        // Resolved relative to the base rather than appended as a path
        // component: appendingPathComponent percent-encodes "?", so a query
        // string would arrive as part of the path.
        guard let url = URL(string: path, relativeTo: baseURL) else { throw APIError.badStatus(0) }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.httpShouldHandleCookies = false
        request.setValue("application/json", forHTTPHeaderField: "Accept")

        if authenticated {
            guard let token = tokenStore.read() else { throw APIError.notSignedIn }
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONEncoder().encode(body)
        }
        return request
    }

    private func validate(_ response: URLResponse, _ data: Data, authenticated: Bool) throws {
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if (200..<300).contains(status) { return }

        // Only a call that carried the session says anything about it. A 401
        // from, say, a sign-in attempt with a bad provider token must not
        // sign out whoever is already signed in.
        if status == 401, authenticated {
            tokenStore.clear()
            onUnauthorized?()
            throw APIError.unauthorized
        }
        if let failure = try? JSONDecoder.api.decode(Failure.self, from: data) {
            throw APIError.server(status: status, code: failure.error, message: failure.message)
        }
        throw APIError.badStatus(status)
    }

    private struct Failure: Decodable {
        let error: String
        let message: String?
    }
}
