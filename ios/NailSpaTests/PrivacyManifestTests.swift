import XCTest
@testable import NailSpa

/// The privacy manifest in the built app (S13.1, ADR 0118). Read from the
/// bundle the tests are hosted in, so a manifest that is not copied into the
/// app fails here rather than at App Store Connect upload.
final class PrivacyManifestTests: XCTestCase {
    private func manifest() throws -> [String: Any] {
        let url = try XCTUnwrap(
            Bundle.main.url(forResource: "PrivacyInfo", withExtension: "xcprivacy"),
            "PrivacyInfo.xcprivacy is not in the app bundle"
        )
        let data = try Data(contentsOf: url)
        return try XCTUnwrap(PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any])
    }

    func testNoTracking() throws {
        let plist = try manifest()
        XCTAssertEqual(plist["NSPrivacyTracking"] as? Bool, false)
        XCTAssertEqual((plist["NSPrivacyTrackingDomains"] as? [String])?.count, 0)
    }

    /// UserDefaultsDeviceTokenStore is the only required-reason API in use.
    func testDeclaresUserDefaultsForTheAppItself() throws {
        let types = try XCTUnwrap(manifest()["NSPrivacyAccessedAPITypes"] as? [[String: Any]])
        XCTAssertEqual(types.count, 1)
        XCTAssertEqual(types.first?["NSPrivacyAccessedAPIType"] as? String, "NSPrivacyAccessedAPICategoryUserDefaults")
        XCTAssertEqual(types.first?["NSPrivacyAccessedAPITypeReasons"] as? [String], ["CA92.1"])
    }

    /// Exactly what the app sends and the server keeps; every one linked,
    /// never tracking, App Functionality only. No phone number (ADR 0110).
    func testCollectedDataTypesAreLinkedAndForAppFunctionalityOnly() throws {
        let entries = try XCTUnwrap(manifest()["NSPrivacyCollectedDataTypes"] as? [[String: Any]])
        let types = entries.compactMap { $0["NSPrivacyCollectedDataType"] as? String }
        XCTAssertEqual(Set(types), [
            "NSPrivacyCollectedDataTypeName",
            "NSPrivacyCollectedDataTypeEmailAddress",
            "NSPrivacyCollectedDataTypePhysicalAddress",
            "NSPrivacyCollectedDataTypeUserID",
            "NSPrivacyCollectedDataTypeDeviceID",
            "NSPrivacyCollectedDataTypePurchaseHistory",
            "NSPrivacyCollectedDataTypeOtherUserContent",
            "NSPrivacyCollectedDataTypeCustomerSupport",
        ])
        XCTAssertEqual(types.count, Set(types).count, "a type is listed twice")
        XCTAssertFalse(types.contains("NSPrivacyCollectedDataTypePhoneNumber"))
        for entry in entries {
            let type = entry["NSPrivacyCollectedDataType"] as? String ?? "?"
            XCTAssertEqual(entry["NSPrivacyCollectedDataTypeLinked"] as? Bool, true, type)
            XCTAssertEqual(entry["NSPrivacyCollectedDataTypeTracking"] as? Bool, false, type)
            XCTAssertEqual(
                entry["NSPrivacyCollectedDataTypePurposes"] as? [String],
                ["NSPrivacyCollectedDataTypePurposeAppFunctionality"], type
            )
        }
    }
}
