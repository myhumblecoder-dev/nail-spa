import SwiftUI

/// The screen a route pushes. Each detail screen arrives with its story (the
/// request card in S7.7, the day in the calendar stories, …); until then a
/// placeholder names what was asked for, so a tap visibly lands.
struct RouteDestinationView: View {
    let destination: Destination

    var body: some View {
        switch destination {
        case .day(let date):
            // S9.6: the day pushed by the Calendar and by `/owner/calendar/<date>`.
            DayDetailView(date: date)
                .accessibilityIdentifier("route.\(identifier)")
        default:
            TabPlaceholder(title: title, detail: detail)
                .accessibilityIdentifier("route.\(identifier)")
        }
    }

    private var title: String {
        switch destination {
        case .request: "Request"
        case .day: "Day"
        case .thread: "Thread"
        case .briefing: "Briefing"
        case .confirmation: "Quick question"
        }
    }

    private var detail: String {
        switch destination {
        case .request(let id): "Request card \(id)"
        case .day(let date): "Calendar day \(date)"
        case .thread(let clientId): "Thread with \(clientId)"
        case .briefing(let date): "Briefing for \(date)"
        case .confirmation(let id): "Member confirmation \(id)"
        }
    }

    private var identifier: String {
        switch destination {
        case .request(let id): "request.\(id)"
        case .day(let date): "day.\(date)"
        case .thread(let clientId): "thread.\(clientId)"
        case .briefing(let date): "briefing.\(date)"
        case .confirmation(let id): "confirmation.\(id)"
        }
    }
}

extension View {
    /// The one-line "that's gone" banner over the tabs (ux-design §4.10).
    func routeBanner() -> some View {
        modifier(RouteBanner())
    }
}

private struct RouteBanner: ViewModifier {
    @Environment(Router.self) private var router

    func body(content: Content) -> some View {
        content.overlay(alignment: .top) {
            if let banner = router.banner {
                Text(banner)
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Theme.ink)
                    .lineLimit(1)
                    .padding(.vertical, 10)
                    .padding(.horizontal, 16)
                    .background(Theme.card, in: Capsule())
                    .overlay(Capsule().stroke(Theme.border, lineWidth: 1))
                    .padding(.top, 8)
                    .accessibilityIdentifier("route.banner")
                    .onTapGesture { router.banner = nil }
                    .task(id: banner) {
                        try? await Task.sleep(for: .seconds(4))
                        if router.banner == banner { router.banner = nil }
                    }
            }
        }
    }
}
