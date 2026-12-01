import UIKit
import XCTest
@testable import NailSpa

final class ThemeTests: XCTestCase {
    /// ux-design.md §2.1, verbatim. A token edited in one place and not the
    /// other fails here rather than shipping a mismatched app and website.
    private let expected: [String: (light: UInt32, dark: UInt32)] = [
        "bg": (0xFBF7F5, 0x1A1517),
        "card": (0xFFFFFF, 0x241E21),
        "border": (0xEDE4E7, 0x3A3035),
        "ink": (0x2B2226, 0xF3ECEF),
        "secondary": (0x6E6268, 0xB3A7AD),
        "faint": (0x8F8389, 0x8E8288),
        "accent": (0xA23E62, 0xE79AB4),
        "onAccent": (0xFFFFFF, 0x1A1517),
        "accentWash": (0xF7E9EE, 0x3A2630),
        "accentInk": (0x8A3354, 0xF2C3D3),
        "success": (0x2F7A5B, 0x7FCBA8),
        "warning": (0xA15C1A, 0xE8A65C),
        "danger": (0xB3261E, 0xF08A80),
    ]

    func testEveryUXTokenHasAThemeToken() {
        XCTAssertEqual(Set(Theme.Token.allCases.map(\.rawValue)), Set(expected.keys))
    }

    func testEveryTokenResolvesFromTheAssetCatalog() {
        for token in Theme.Token.allCases {
            XCTAssertNotNil(Theme.uiColor(token), "\(token.rawValue) has no colour set")
        }
    }

    func testLightAndDarkValuesMatchTheUXTable() throws {
        for token in Theme.Token.allCases {
            let want = try XCTUnwrap(expected[token.rawValue])
            let color = try XCTUnwrap(Theme.uiColor(token))
            XCTAssertEqual(hex(color, .light), want.light, "\(token.rawValue) light")
            XCTAssertEqual(hex(color, .dark), want.dark, "\(token.rawValue) dark")
        }
    }

    private func hex(_ color: UIColor, _ style: UIUserInterfaceStyle) -> UInt32 {
        let resolved = color.resolvedColor(with: UITraitCollection(userInterfaceStyle: style))
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        resolved.getRed(&r, green: &g, blue: &b, alpha: &a)
        func byte(_ c: CGFloat) -> UInt32 { UInt32((c * 255).rounded()) }
        return byte(r) << 16 | byte(g) << 8 | byte(b)
    }
}
