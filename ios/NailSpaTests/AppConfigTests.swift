import XCTest
@testable import NailSpa

final class AppConfigTests: XCTestCase {
    // MARK: - The built app (tests are hosted in a Debug build of NailSpa)

    #if DEBUG
    func testDebugBuildTalksToLocalhost() {
        XCTAssertEqual(AppConfig.apiBaseURL, URL(string: "http://localhost:3000")!)
    }

    /// The keys debug-plist.sh adds. Checked on the plist the app actually
    /// launched with, so a broken build phase fails here and not in the
    /// Simulator as an opaque ATS error.
    func testDebugInfoPlistAllowsLocalNetworkingAndTheNailspaScheme() throws {
        let info = try XCTUnwrap(Bundle.main.infoDictionary)
        let ats = try XCTUnwrap(info["NSAppTransportSecurity"] as? [String: Any])
        XCTAssertEqual(ats["NSAllowsLocalNetworking"] as? Bool, true)
        // Only local hosts: ATS must stay on for the internet.
        XCTAssertNil(ats["NSAllowsArbitraryLoads"])

        let types = try XCTUnwrap(info["CFBundleURLTypes"] as? [[String: Any]])
        let schemes = types.flatMap { $0["CFBundleURLSchemes"] as? [String] ?? [] }
        XCTAssertEqual(schemes.filter { $0 == "nailspa" }.count, 1)
    }

    /// APP_DOMAIN reaches the built plist, and the Router the app builds
    /// takes https links on it as well as on the API host (S13.2).
    func testDebugBuildTakesLinksOnTheStudioDomainAndTheAPIHost() {
        XCTAssertEqual(AppConfig.appDomain, "yocandynails.beauty")
        XCTAssertEqual(AppConfig.linkHosts, ["yocandynails.beauty", "localhost"])
    }
    #endif

    // MARK: - Link hosts

    func testLinkHostsAreTheAPIHostAndTheAppDomainLowercased() {
        XCTAssertEqual(
            AppConfig.linkHosts(apiBaseURL: URL(string: "https://API.example")!, appDomain: "YoCandyNails.beauty"),
            ["api.example", "yocandynails.beauty"]
        )
    }

    /// Release's API_BASE_URL and APP_DOMAIN are the same host (project.yml):
    /// the Router gets it once, and an upper-case setting changes nothing.
    func testReleaseHostsCollapseToOneWhenTheAPIIsOnTheAppDomain() {
        XCTAssertEqual(
            AppConfig.linkHosts(apiBaseURL: URL(string: "https://yocandynails.beauty")!, appDomain: "yocandynails.beauty"),
            ["yocandynails.beauty"]
        )
        XCTAssertEqual(
            AppConfig.linkHosts(apiBaseURL: URL(string: "https://YoCandyNails.beauty/")!, appDomain: "yocandynails.BEAUTY"),
            ["yocandynails.beauty"]
        )
    }

    /// A missing build setting leaves `$(APP_DOMAIN)` unexpanded, or nothing.
    /// Neither is a host: links then fall back to the API host alone, as
    /// before the domain existed.
    func testAMissingOrUnexpandedAppDomainIsIgnored() {
        let api = URL(string: "https://api.example")!
        for value in [nil, "", "  ", "$(APP_DOMAIN)", "https://yocandynails.beauty", "yocandynails.beauty/i"] {
            XCTAssertEqual(AppConfig.linkHosts(apiBaseURL: api, appDomain: value), ["api.example"], "\(value ?? "nil")")
        }
    }

    // MARK: - Resolution

    func testUsesThePlistValueWithoutAnOverride() {
        XCTAssertEqual(
            AppConfig.resolveBaseURL(plistValue: "https://example.test", arguments: ["NailSpa"]),
            URL(string: "https://example.test")!
        )
    }

    #if DEBUG
    func testLaunchArgumentOverridesThePlistInDebug() {
        XCTAssertEqual(
            AppConfig.resolveBaseURL(
                plistValue: "http://localhost:3000",
                arguments: ["NailSpa", "-APIBaseURL", "http://192.168.1.20:3000"]
            ),
            URL(string: "http://192.168.1.20:3000")!
        )
    }

    func testAnOverrideWithNoValueIsIgnored() {
        XCTAssertEqual(
            AppConfig.resolveBaseURL(plistValue: "http://localhost:3000", arguments: ["NailSpa", "-APIBaseURL"]),
            URL(string: "http://localhost:3000")!
        )
    }
    #endif

    /// An unexpanded `$(API_BASE_URL)` means the build setting is missing for
    /// this configuration. That must be an error, not a request to a relative
    /// URL that fails somewhere far from the cause.
    func testMissingOrUnexpandedPlistValueResolvesToNil() {
        XCTAssertNil(AppConfig.resolveBaseURL(plistValue: nil, arguments: []))
        XCTAssertNil(AppConfig.resolveBaseURL(plistValue: "", arguments: []))
        XCTAssertNil(AppConfig.resolveBaseURL(plistValue: "$(API_BASE_URL)", arguments: []))
        XCTAssertNil(AppConfig.resolveBaseURL(plistValue: "localhost:3000", arguments: []))
    }
}
