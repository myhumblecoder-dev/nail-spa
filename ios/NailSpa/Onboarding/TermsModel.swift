import Foundation
import Observation
import OSLog

/// `GET /api/v1/terms` (`termsDto`). Lenient: a reply without the link
/// fields falls back to the website's own pages, and fields added later are
/// ignored.
struct Terms: Decodable, Equatable {
    let version: Int
    let studioTerms: String
    let platformTermsUrl: String
    let privacyUrl: String

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        // Without a version there is nothing to accept (ADR 0034).
        version = try c.decode(Int.self, forKey: .version)
        studioTerms = try c.decodeIfPresent(String.self, forKey: .studioTerms) ?? ""
        platformTermsUrl = try c.decodeIfPresent(String.self, forKey: .platformTermsUrl) ?? "/terms"
        privacyUrl = try c.decodeIfPresent(String.self, forKey: .privacyUrl) ?? "/privacy"
    }

    private enum CodingKeys: String, CodingKey { case version, studioTerms, platformTermsUrl, privacyUrl }

    /// The paths are the website's, which the API host also serves.
    func platformTermsURL(base: URL) -> URL? { Self.resolve(platformTermsUrl, base) }
    func privacyURL(base: URL) -> URL? { Self.resolve(privacyUrl, base) }

    private static func resolve(_ path: String, _ base: URL) -> URL? {
        guard let url = URL(string: path, relativeTo: base)?.absoluteURL,
              ["http", "https"].contains(url.scheme?.lowercased() ?? "") else { return nil }
        return url
    }
}

/// The terms step (`needs_terms`, ADR 0034): the studio terms at the
/// server's current version, accepted together with the platform terms and
/// privacy policy. Also where an admitted member lands when the version is
/// bumped: the stage says `needs_terms`, so this stands in front of the tabs.
///
/// When the server holds no name (Apple gave none, or one the person-name
/// rule refused), the screen also asks for it: required, saved with
/// `PATCH /api/v1/me` before the terms are accepted, because the server
/// accepts nobody nameless (`409 needs_name`; ADR 0110, ux-design §4.2a).
@MainActor
@Observable
final class TermsModel {
    private(set) var terms: Terms?
    private(set) var problem: String?
    private(set) var isAccepting = false
    /// Whether the name field shows. Turned on, never off, by the server's
    /// `409 needs_name`: once shown, the field stays until the screen goes.
    private(set) var asksName: Bool
    var name: String
    /// Shown under the name field, not in the banner: it is about the field.
    private(set) var nameProblem: String?

    @ObservationIgnored private let api: APIClient
    @ObservationIgnored private let refreshMe: @MainActor () async -> Void
    /// The name the server last took, so a retry after `terms_changed` does
    /// not send it again.
    @ObservationIgnored private var savedName: String?
    @ObservationIgnored private static let log = Logger(subsystem: "dev.myhumblecoder.nailspa", category: "onboarding")

    /// - Parameters:
    ///   - asksName: the server holds no name, or said it needs one.
    ///   - name: what the field starts with: any name the server holds.
    ///   - refreshMe: reloads `/me`; the next screen is the stage's (ADR 0032).
    init(api: APIClient, asksName: Bool, name: String, refreshMe: @escaping @MainActor () async -> Void) {
        self.api = api
        self.asksName = asksName
        self.name = name
        self.refreshMe = refreshMe
    }

    @discardableResult
    func load() async -> Bool {
        do {
            terms = try await api.terms()
            problem = nil
            return true
        } catch {
            Self.log.error("GET /api/v1/terms failed: \(String(describing: error), privacy: .public)")
            problem = ErrorCopy.terms(error)
            return false
        }
    }

    /// Saves the name if the screen asks for one, then accepts exactly the
    /// version on screen, so nobody agrees to text they were not shown.
    func agree() async {
        guard let terms, !isAccepting else { return }
        isAccepting = true
        defer { isAccepting = false }
        if asksName, await !saveName() { return }
        do {
            try await api.acceptTerms(version: terms.version)
            problem = nil
            await refreshMe()
        } catch APIError.server(409, "terms_changed", _) {
            // Changed while on screen: show the newer text, accept nothing.
            let reloaded = await load()
            problem = reloaded ? ErrorCopy.termsChanged : ErrorCopy.generic
        } catch APIError.server(409, "needs_name", _) {
            // The app thought there was a name and the server holds none:
            // back to the field, prefilled, rather than a dead end.
            asksName = true
            savedName = nil
            problem = nil
            nameProblem = ErrorCopy.needsName
        } catch {
            Self.log.error("POST /api/v1/terms/accept failed: \(String(describing: error), privacy: .public)")
            problem = ErrorCopy.terms(error)
        }
    }

    /// False, with the reason on screen, if the terms must not be accepted yet.
    private func saveName() async -> Bool {
        if MessageDraft.trim(name).isEmpty {
            nameProblem = ErrorCopy.needsName
            return false
        }
        // The server's own rule (min 1 on PATCH /me), so a name it would
        // refuse is never sent; the server stays the authority.
        guard let clean = PersonName.clean(name, min: 1) else {
            nameProblem = ErrorCopy.badName
            return false
        }
        nameProblem = nil
        if clean == savedName { return true }
        do {
            try await api.updateName(clean)
            savedName = clean
            problem = nil
            return true
        } catch APIError.server(400, "bad_name", _) {
            nameProblem = ErrorCopy.badName
        } catch {
            Self.log.error("PATCH /api/v1/me failed: \(String(describing: error), privacy: .public)")
            problem = ErrorCopy.generic
        }
        return false
    }
}
