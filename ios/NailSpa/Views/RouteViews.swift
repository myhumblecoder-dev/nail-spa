import SwiftUI

/// The screen a route pushes. Each detail screen arrives with its story;
/// until then a placeholder names what was asked for, so a tap visibly lands.
struct RouteDestinationView: View {
    let destination: Destination
    @Environment(AppState.self) private var appState

    var body: some View {
        switch destination {
        case .request(let id), .decidedRequest(let id):
            // S7.7: a card from a push (`/owner/requests/<id>`) or a Requests list.
            RequestCardView(destination: destination, id: id)
                // A route can swap the card on screen for another (or the
                // same card from Decided for one to decide) at the same
                // place in the stack; without a new identity SwiftUI keeps
                // the old state and never reloads.
                .id(destination)
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("route.\(identifier)")
        case .day(let date):
            // S9.6: the day pushed by the Calendar and by `/owner/calendar/<date>`.
            DayDetailView(date: date)
                .accessibilityIdentifier("route.\(identifier)")
        case .thread(let clientId):
            // S10.3: Yoyo's thread with one client, from the inbox, a push
            // (`/owner/threads/<clientId>`) or Client detail's Message.
            ThreadView(ref: .client(id: clientId), api: appState.api)
                // A container of its own, or this identifier would replace
                // the composer's and the bubbles' inside it.
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("route.\(identifier)")
        case .client(let id):
            // S8.2: from People › Clients, a thread's "View client", or
            // another client's Invited by / People they invited.
            ClientDetailView(id: id)
                .id(destination)
                // A container, so the rows' own identifiers survive.
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("route.\(identifier)")
        case .confirmation(let id):
            // S7.6: "Does Priya know you?", from a Visit card or the push
            // (`/confirmations/<id>`).
            ConfirmationView(id: id)
                .id(destination)
                // A container, so the form's own identifiers survive.
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("route.\(identifier)")
        case .settings(let page):
            // S9.8: a page of Yoyo's Settings. A container, so its fields keep
            // their own identifiers.
            page.view
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("route.\(identifier)")
        default:
            TabPlaceholder(title: title, detail: detail)
                .accessibilityIdentifier("route.\(identifier)")
        }
    }

    private var title: String {
        switch destination {
        case .request, .decidedRequest: "Request"
        case .day: "Day"
        case .thread: "Thread"
        case .briefing: "Briefing"
        case .confirmation: "Quick question"
        case .client: "Client"
        case .settings(let page): page.title
        }
    }

    private var detail: String {
        switch destination {
        case .request(let id), .decidedRequest(let id): "Request card \(id)"
        case .day(let date): "Calendar day \(date)"
        case .thread(let clientId): "Thread with \(clientId)"
        case .briefing(let date): "Briefing for \(date)"
        case .confirmation(let id): "Member confirmation \(id)"
        case .client(let id): "Client \(id)"
        case .settings(let page): "Settings \(page.title)"
        }
    }

    private var identifier: String {
        switch destination {
        // One identifier for both: it is the same card.
        case .request(let id), .decidedRequest(let id): "request.\(id)"
        case .day(let date): "day.\(date)"
        case .thread(let clientId): "thread.\(clientId)"
        case .briefing(let date): "briefing.\(date)"
        case .confirmation(let id): "confirmation.\(id)"
        case .client(let id): "client.\(id)"
        case .settings(let page): "settings.\(page.identifier)"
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
