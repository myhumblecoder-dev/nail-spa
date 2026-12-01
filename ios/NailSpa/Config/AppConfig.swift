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
