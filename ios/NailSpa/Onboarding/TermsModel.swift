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
@MainActor
@Observable
final class TermsModel {
    private(set) var terms: Terms?
    private(set) var problem: String?
    private(set) var isAccepting = false

    @ObservationIgnored private let api: APIClient
    @ObservationIgnored private let refreshMe: @MainActor () async -> Void
    @ObservationIgnored private static let log = Logger(subsystem: "dev.myhumblecoder.nailspa", category: "onboarding")

    /// `refreshMe` reloads `/me`: the next screen is the stage's (ADR 0032).
    init(api: APIClient, refreshMe: @escaping @MainActor () async -> Void) {
        self.api = api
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

    /// Accepts exactly the version on screen, so nobody agrees to text they
    /// were not shown.
    func agree() async {
        guard let terms, !isAccepting else { return }
        isAccepting = true
        defer { isAccepting = false }
        do {
            try await api.acceptTerms(version: terms.version)
            problem = nil
            await refreshMe()
        } catch APIError.server(409, "terms_changed", _) {
            // Changed while on screen: show the newer text, accept nothing.
            let reloaded = await load()
            problem = reloaded ? ErrorCopy.termsChanged : ErrorCopy.generic
        } catch APIError.server(409, "needs_phone", _) {
            // Out of order; `/me` says where to go instead.
            await refreshMe()
        } catch {
            Self.log.error("POST /api/v1/terms/accept failed: \(String(describing: error), privacy: .public)")
            problem = ErrorCopy.terms(error)
        }
    }
}
