import Foundation

/// Client for the Next.js API.
///
/// Bearer only (architecture §10.3): the app holds no credential but the
/// session token, sends no cookies, and so never picks up a web session.
final class APIClient {
    private let baseURL: URL
    private let session: URLSession
    private let tokenStore: TokenStoring
    /// Called on the main actor after a 401 has cleared the session, so the
    /// app state can drop `me` and show sign-in (AppState, S4.2).
    private let onUnauthorized: (@MainActor @Sendable () -> Void)?

    /// Ephemeral, so responses (names, appointments) never reach a disk cache
    /// and no cookie jar is kept; and every request goes to the server, since
    /// a cached `/me` would show a stage the server has already moved past.
    static let defaultSession: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.httpShouldSetCookies = false
        config.httpCookieAcceptPolicy = .never
        return URLSession(configuration: config)
    }()

    init(
        baseURL: URL,
        session: URLSession = defaultSession,
        tokenStore: TokenStoring,
        onUnauthorized: (@MainActor @Sendable () -> Void)? = nil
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

    /// Revokes this session on the server only; other devices stay signed in.
    func signOut() async throws {
        let _: Ack = try await send("/api/v1/auth/signout", method: "POST")
    }

    // MARK: - Booking (architecture §4)

    func studio() async throws -> Studio {
        try await send("/api/v1/studio")
    }

    func services() async throws -> [Service] {
        let list: ServiceList = try await send("/api/v1/services")
        return list.services
    }

    /// Every date from tomorrow to the window end. No `from`/`to`: the server
    /// clamps them to exactly that range anyway, and leaving them out means
    /// the phone's clock never decides where the window starts.
    func availability() async throws -> [DayAvailability] {
        let reply: AvailabilityDates = try await send("/api/v1/availability")
        return reply.dates
    }

    /// `404 not_bookable` when the day stopped being bookable meanwhile.
    func starts(on date: String) async throws -> [StartTime] {
        let reply: DayStarts = try await send("/api/v1/availability/\(date)")
        return reply.starts
    }

    func bookings() async throws -> BookingList {
        try await send("/api/v1/bookings")
    }

    func book(_ booking: NewBooking) async throws -> Booking {
        let reply: BookingReply = try await send("/api/v1/bookings", method: "POST", body: booking)
        return reply.booking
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
        var sentToken: String?
        if authenticated {
            guard let token = tokenStore.read() else { throw APIError.notSignedIn }
            sentToken = token
        }
        let request = try makeRequest(path, method: method, body: body, token: sentToken)
        let (data, response) = try await session.data(for: request)
        try await validate(response, data, sentToken: sentToken)
        return try JSONDecoder.api.decode(T.self, from: data)
    }

    private func makeRequest(
        _ path: String, method: String, body: (any Encodable)?, token: String?
    ) throws -> URLRequest {
        // Resolved relative to the base rather than appended as a path
        // component: appendingPathComponent percent-encodes "?", so a query
        // string would arrive as part of the path.
        guard let url = URL(string: path, relativeTo: baseURL) else { throw APIError.badStatus(0) }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.httpShouldHandleCookies = false
        request.setValue("application/json", forHTTPHeaderField: "Accept")

        if let token {
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONEncoder().encode(body)
        }
        return request
    }

    private func validate(_ response: URLResponse, _ data: Data, sentToken: String?) async throws {
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if (200..<300).contains(status) { return }

        if status == 401, let sentToken {
            // Only the session this request carried is known to be dead. If the
            // user signed in again while it was in flight, the store holds a
            // newer token that this 401 says nothing about. And a call that
            // sent no session (a sign-in with a bad provider token, say) never
            // gets here, so it cannot sign anyone out.
            if tokenStore.read() == sentToken {
                tokenStore.clear()
                await onUnauthorized?()
            }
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
