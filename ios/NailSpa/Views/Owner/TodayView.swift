import SwiftUI

/// Owner Today (ux-design §3.4, §5): today's client with one-tap actions,
/// "Needs you" (requests, unpaid visits, unread messages) and tomorrow.
struct TodayView: View {
    @Environment(AppState.self) private var appState
    @Environment(Router.self) private var router

    private enum Load: Equatable {
        case loading
        case loaded(OwnerToday, tomorrow: OwnerDay?)
        case failed(String)
    }

    @State private var load: Load = .loading
    @State private var paying: String?
    @State private var problem: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                NotificationsOffBanner()
                switch load {
                case .loading:
                    skeleton
                case .failed(let message):
                    OwnerErrorBanner(message: message) { Task { await reload() } }
                case .loaded(let today, let tomorrow):
                    content(today, tomorrow: tomorrow)
                }
            }
            .padding(Theme.gutter)
        }
        .background(Theme.bg.ignoresSafeArea())
        .navigationTitle("Today")
        .refreshable { await reload() }
        .task { await reload() }
    }

    @ViewBuilder
    private func content(_ today: OwnerToday, tomorrow: OwnerDay?) -> some View {
        Text(OwnerFormat.spokenDate(today.date))
            .font(.headline)
            .foregroundStyle(Theme.secondary)

        // Above everything: while it shows, her open days are only open to her.
        if let issue = today.menuIssue {
            MenuIssueCard(issue: issue)
        }

        OwnerSection(title: "Today's client") {
            if let booking = today.booking {
                OwnerBookingCard(booking: booking, today: today.date, notesCount: today.notesCount) { _ in
                    Task { await reload() }
                }
            } else if today.closed {
                OwnerNoteCard(text: "You're closed today.", detail: today.closedNote)
            } else {
                OwnerNoteCard(text: "No one booked today. Enjoy the day off.")
            }
        }

        if needsAnything(today.needsYou) {
            OwnerSection(title: "Needs you") { needsYou(today.needsYou) }
        }

        OwnerSection(title: "Tomorrow") {
            if let booking = tomorrow?.booking, booking.status == .booked {
                OwnerNoteCard(
                    text: "\(booking.clientName) at \(OwnerFormat.time(booking.startMinute))",
                    detail: booking.serviceName
                )
            } else if tomorrow?.closed == true {
                OwnerNoteCard(text: "You're closed tomorrow.", detail: tomorrow?.closedNote)
            } else {
                OwnerNoteCard(text: "No one booked tomorrow.")
            }
        }
    }

    private func needsAnything(_ needs: NeedsYou) -> Bool {
        needs.requests > 0 || !needs.unpaid.isEmpty || needs.unreadThreads > 0
    }

    @ViewBuilder
    private func needsYou(_ needs: NeedsYou) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            if needs.requests > 0 {
                row {
                    Button {
                        // People › Requests › Ready, not wherever People was left.
                        router.showRequests()
                    } label: {
                        Label(needs.requests == 1 ? "1 request ready" : "\(needs.requests) requests ready", systemImage: "person.badge.clock")
                            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    }
                    .accessibilityIdentifier("needsYou.requests")
                }
            }
            ForEach(needs.unpaid) { item in
                row {
                    ViewThatFits(in: .horizontal) {
                        HStack { unpaidText(item); Spacer(); markPaid(item) }
                        VStack(alignment: .leading, spacing: 8) { unpaidText(item); markPaid(item) }
                    }
                }
            }
            if needs.unreadThreads > 0 {
                row {
                    Button {
                        router.ownerTab = .messages
                    } label: {
                        Label(needs.unreadThreads == 1 ? "1 unread message" : "\(needs.unreadThreads) unread messages", systemImage: "bubble.left")
                            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    }
                }
            }
        }
        .background(Theme.card)
        // Clipped so the last row's divider doesn't poke past the rounded corners.
        .clipShape(RoundedRectangle(cornerRadius: Theme.cardRadius))
        .overlay(RoundedRectangle(cornerRadius: Theme.cardRadius).stroke(Theme.border, lineWidth: 1))
        if let problem {
            Text(problem).font(.footnote).foregroundStyle(Theme.danger)
        }
    }

    private func row<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        content()
            .padding(.horizontal, Theme.cardPadding)
            .padding(.vertical, 6)
            .overlay(alignment: .bottom) { Theme.border.frame(height: 1) }
    }

    /// "Unpaid: Mia Chen · $55 · Tue 24 Nov" (ux §4.9).
    private func unpaidText(_ item: UnpaidItem) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("Unpaid: \(item.clientName) · \(OwnerFormat.price(cents: item.priceCents))")
                .font(.body.monospacedDigit())
                .foregroundStyle(Theme.ink)
            Text(OwnerFormat.date(item.date))
                .font(.footnote)
                .foregroundStyle(Theme.secondary)
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Unpaid: \(item.clientName), \(OwnerFormat.spokenPrice(cents: item.priceCents)), \(OwnerFormat.spokenDate(item.date))")
    }

    private func markPaid(_ item: UnpaidItem) -> some View {
        Button("Mark paid") { Task { await pay(item) } }
            .buttonStyle(.bordered)
            .tint(Theme.accent)
            .frame(minHeight: 44)
            .disabled(paying != nil)
            .accessibilityIdentifier("unpaid.\(item.bookingId)")
            .accessibilityLabel("Mark \(item.clientName) paid")
    }

    private var skeleton: some View {
        VStack(alignment: .leading, spacing: 16) {
            OwnerNoteCard(text: "Kara Lee · 10:30am · Gel manicure · $45", detail: "Booked")
            OwnerNoteCard(text: "Unpaid: Mia Chen · $55")
        }
        .redacted(reason: .placeholder)
        .accessibilityLabel("Loading")
    }

    private func pay(_ item: UnpaidItem) async {
        paying = item.bookingId
        defer { paying = nil }
        do {
            _ = try await appState.api.ownerBooking(item.bookingId, .paid)
            problem = nil
            await reload()
        } catch {
            problem = OwnerError.message(for: error)
        }
    }

    private func reload() async {
        do {
            let today = try await appState.api.ownerToday()
            // Tomorrow is a preview: if it can't load, Today still shows.
            let tomorrowDate = StudioDates.adding(days: 1, to: today.date)
            let tomorrow = try? await appState.api.ownerCalendar(from: tomorrowDate, to: tomorrowDate).first
            load = .loaded(today, tomorrow: tomorrow)
        } catch is CancellationError {
            return
        } catch {
            // Keep what was on screen after a failed refresh; show the banner only when there's nothing.
            if case .loaded = load { problem = OwnerError.message(for: error) } else { load = .failed(OwnerError.message(for: error)) }
        }
    }
}
