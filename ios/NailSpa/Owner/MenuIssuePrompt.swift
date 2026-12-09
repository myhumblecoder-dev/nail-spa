import Foundation

/// What Yoyo's Today and Calendar say when no client can book anything
/// (ADR 0120, #197), and which Settings pages fix it. The reason is the
/// server's (`menuIssue`); this only words it.
struct MenuIssuePrompt: Equatable {
    struct Action: Equatable {
        let title: String
        let page: SettingsPage
    }

    let title: String
    let detail: String
    let actions: [Action]

    init(_ issue: MenuIssue) {
        switch issue {
        case .noServices:
            title = "Clients can't book yet."
            detail = "Your menu has no services. Add one and your open days can be booked."
            actions = [Action(title: "Add a service", page: .menu)]
        case .noneFitHours:
            // Either fix works; the line names her hours, so they come first.
            title = "No service fits your hours, so clients can't book."
            detail = "Every service runs past your closing time. Lengthen your hours, or shorten a service."
            actions = [Action(title: "Hours & rules", page: .hours), Action(title: "Menu", page: .menu)]
        case .unknown:
            // A reason a newer server adds: still true, and still a way out.
            title = "Clients can't book right now."
            detail = "Check your menu and your hours: no service can be booked as they are."
            actions = [Action(title: "Menu", page: .menu), Action(title: "Hours & rules", page: .hours)]
        }
    }
}
