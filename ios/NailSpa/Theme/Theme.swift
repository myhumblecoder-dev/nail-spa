import SwiftUI
import UIKit

/// The design tokens from ux-design.md §2.
///
/// Colours live in the asset catalog, one colour set per token with Any and
/// Dark values, so the system switches appearance without the views knowing.
/// Token names match the ux doc and the website's CSS custom properties, so a
/// change there is greppable here (ThemeTests checks every value).
enum Theme {
    enum Token: String, CaseIterable {
        /// Page background.
        case bg
        /// Cards, sheets, list rows.
        case card
        /// 1px card and row borders.
        case border
        /// Primary text.
        case ink
        /// Secondary text, captions.
        case secondary
        /// Disabled text and placeholders only, never body copy.
        case faint
        /// Primary buttons, selected day/time, links.
        case accent
        /// Text on `accent`.
        case onAccent
        /// Selected chip background, info banners.
        case accentWash
        /// Text on `accentWash`.
        case accentInk
        /// Paid, confirmed.
        case success
        /// Request-card warnings, unpaid.
        case warning
        /// Destructive buttons and errors only.
        case danger
    }

    static func color(_ token: Token) -> Color { Color(token.rawValue, bundle: .main) }

    static func uiColor(_ token: Token) -> UIColor? {
        UIColor(named: token.rawValue, in: .main, compatibleWith: nil)
    }

    static let bg = color(.bg)
    static let card = color(.card)
    static let border = color(.border)
    static let ink = color(.ink)
    static let secondary = color(.secondary)
    static let faint = color(.faint)
    static let accent = color(.accent)
    static let onAccent = color(.onAccent)
    static let accentWash = color(.accentWash)
    static let accentInk = color(.accentInk)
    static let success = color(.success)
    static let warning = color(.warning)
    static let danger = color(.danger)

    // ux-design.md §2.3. Spacing scale: 4, 8, 12, 16, 24, 32.
    static let gutter: CGFloat = 16
    static let cardPadding: CGFloat = 16
    static let cardRadius: CGFloat = 16
    static let controlRadius: CGFloat = 12
    static let buttonHeight: CGFloat = 50
}
