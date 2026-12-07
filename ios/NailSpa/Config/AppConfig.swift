import Foundation

/// Build-time configuration.
///
/// The API base URL is a per-configuration build setting (`API_BASE_URL` in
/// project.yml → `NSApiBaseURL` in Info.plist), not a constant, so a Debug
/// build in the Simulator talks to the local stack and a Release build talks
/// to production (architecture §14.2).
enum AppConfig {
    static let apiBaseURL: URL = {
        let plistValue = Bundle.main.object(forInfoDictionaryKey: "NSApiBaseURL") as? String
        guard let url = resolveBaseURL(plistValue: plistValue, arguments: ProcessInfo.processInfo.arguments) else {
            // A build misconfiguration, not a runtime condition: fail at launch
            // where the cause is obvious, not on the first request.
            fatalError("NSApiBaseURL is missing or invalid: \(plistValue ?? "nil")")
        }
        return url
    }()

    /// The domain the associated-domains entitlement claims (`APP_DOMAIN` in
    /// project.yml → `NailSpaAppDomain`), or nil if the build has none.
    static let appDomain: String? = Bundle.main.object(forInfoDictionaryKey: "NailSpaAppDomain") as? String

    /// Hosts whose `https` URLs the Router treats as our links.
    static let linkHosts: Set<String> = linkHosts(apiBaseURL: apiBaseURL, appDomain: appDomain)

    /// The API host and APP_DOMAIN. Both, because the entitlement claims
    /// APP_DOMAIN whatever host the API answers on: if the API ever moves off
    /// the domain, the invite links iOS hands the app must still route
    /// (S13.2). In Release today they are one host, which the set holds
    /// once. Pure so it can be tested without the bundle.
    static func linkHosts(apiBaseURL: URL, appDomain: String?) -> Set<String> {
        var hosts = Set([apiBaseURL.host?.lowercased()].compactMap { $0 })
        if let domain = appDomain.flatMap(bareHost) { hosts.insert(domain) }
        return hosts
    }

    /// A bare host name, or nil for anything else: an unexpanded
    /// `$(APP_DOMAIN)` (the setting is missing for this configuration), a URL
    /// or a path. Silently taking those would claim links on a host nobody
    /// meant.
    private static func bareHost(_ value: String) -> String? {
        let host = value.lowercased()
        guard host.range(of: #"^[a-z0-9-]+(\.[a-z0-9-]+)*$"#, options: .regularExpression) != nil else { return nil }
        return host
    }

    /// Pure so it can be tested without relaunching the app.
    ///
    /// In Debug, `-APIBaseURL <url>` overrides the plist (UI tests, or a LAN
    /// address for a physical phone). Release ignores it, so nobody can point
    /// a store build at another server with a launch argument.
    static func resolveBaseURL(plistValue: String?, arguments: [String]) -> URL? {
        #if DEBUG
        if let flag = arguments.firstIndex(of: "-APIBaseURL"),
           arguments.indices.contains(flag + 1),
           let override = absoluteHTTPURL(arguments[flag + 1]) {
            return override
        }
        #endif
        return plistValue.flatMap(absoluteHTTPURL)
    }

    /// Rejects an unexpanded `$(API_BASE_URL)` or a bare host, either of which
    /// would otherwise become a relative URL that fails far from the cause.
    private static func absoluteHTTPURL(_ string: String) -> URL? {
        guard let url = URL(string: string),
              let scheme = url.scheme, ["http", "https"].contains(scheme),
              url.host != nil else { return nil }
        return url
    }
}
