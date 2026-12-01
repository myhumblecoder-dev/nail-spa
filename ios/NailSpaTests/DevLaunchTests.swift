#if DEBUG
import XCTest
@testable import NailSpa

/// `-UITestPersona <id>` signs in at launch (Debug only; architecture §14.8).
final class DevLaunchTests: XCTestCase {
    func testReadsThePersonaAfterTheFlag() {
        XCTAssertEqual(DevLaunch.persona(in: ["NailSpa", "-UITestPersona", "persona_l1"]), "persona_l1")
        XCTAssertEqual(
            DevLaunch.persona(in: ["NailSpa", "-APIBaseURL", "http://localhost:3001", "-UITestPersona", "persona_owner"]),
            "persona_owner"
        )
    }

    func testNoFlagOrNoValueIsNoPersona() {
        XCTAssertNil(DevLaunch.persona(in: ["NailSpa"]))
        XCTAssertNil(DevLaunch.persona(in: ["NailSpa", "-UITestPersona"]))
        XCTAssertNil(DevLaunch.persona(in: ["NailSpa", "-UITestPersona", ""]))
    }
}
#endif
