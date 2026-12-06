import SwiftUI

/// Settings › Money › Payments log (S9.8, ux-design §5): completed visits a
/// month at a time, each Paid or Unpaid, and the month's totals as the
/// server sums them. Amounts are the visit's booked price (ADR 0046).
/// Marking paid happens on Today or the day itself; this is the record.
struct PaymentsLogView: View {
    @Environment(AppState.self) private var appState
    /// "YYYY-MM"; starts on the server's current month.
    @State private var month: String?
    @State private var log: PaymentsLog?
    @State private var problem: String?

    var body: some View {
        List {
            if let month {
                Section { header(month) }
            }
            if let problem {
                Section {
                    OwnerErrorBanner(message: problem) { Task { await reload() } }
                        .listRowInsets(EdgeInsets())
                }
            }
            if let log, log.from.hasPrefix(month ?? "") {
                Section("Month totals") { totals(log.totals) }
                Section("Visits") {
                    if log.payments.isEmpty {
                        Text("Nothing to show yet.")
                            .foregroundStyle(Theme.secondary)
                            .accessibilityIdentifier("payments.empty")
                    }
                    ForEach(log.payments) { row($0) }
                }
            } else if problem == nil {
                Section {
                    Text("Kara Lee · Gel manicure · $45 · Paid").redacted(reason: .placeholder)
                        .accessibilityLabel("Loading")
                }
            }
        }
        .navigationTitle("Payments log")
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await reload() }
        .task(id: month) { await reload() }
    }

    private func header(_ month: String) -> some View {
        HStack {
            Button {
                self.month = StudioDates.addingMonths(-1, to: month)
            } label: {
                Image(systemName: "chevron.left").frame(minWidth: 44, minHeight: 44)
            }
            .buttonStyle(.borderless)
            .accessibilityLabel("Previous month")
            .accessibilityIdentifier("payments.previousMonth")
            Spacer()
            Text(OwnerFormat.monthTitle(month))
                .font(.headline)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("payments.month")
            Spacer()
            Button {
                self.month = StudioDates.addingMonths(1, to: month)
            } label: {
                Image(systemName: "chevron.right").frame(minWidth: 44, minHeight: 44)
            }
            .buttonStyle(.borderless)
            .accessibilityLabel("Next month")
            .accessibilityIdentifier("payments.nextMonth")
        }
    }

    @ViewBuilder
    private func totals(_ t: PaymentTotals) -> some View {
        LabeledContent("Total", value: "\(OwnerFormat.price(cents: t.totalCents)) · \(visits(t.count))")
            .accessibilityIdentifier("payments.total")
        LabeledContent("Paid", value: "\(OwnerFormat.price(cents: t.paidCents)) · \(visits(t.paidCount))")
            .accessibilityIdentifier("payments.paid")
        LabeledContent("Unpaid", value: "\(OwnerFormat.price(cents: t.unpaidCents)) · \(visits(t.unpaidCount))")
            .accessibilityIdentifier("payments.unpaid")
    }

    private func visits(_ n: Int) -> String { n == 1 ? "1 visit" : "\(n) visits" }

    private func row(_ p: PaymentRow) -> some View {
        HStack(alignment: .firstTextBaseline) {
            VStack(alignment: .leading, spacing: 2) {
                Text(p.displayName).foregroundStyle(Theme.ink)
                Text("\(OwnerFormat.date(p.date)), \(OwnerFormat.time(p.startMinute)) · \(p.serviceName)")
                    .font(.footnote)
                    .foregroundStyle(Theme.secondary)
            }
            Spacer()
            VStack(alignment: .trailing, spacing: 2) {
                Text(OwnerFormat.price(cents: p.priceCents)).font(.body.monospacedDigit())
                Text(p.statusLabel)
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(p.paid ? Theme.success : Theme.warning)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(p.displayName), \(OwnerFormat.spokenDate(p.date)), \(p.serviceName), \(OwnerFormat.spokenPrice(cents: p.priceCents)), \(p.statusLabel)")
        .accessibilityIdentifier("payments.row.\(p.id)")
    }

    private func reload() async {
        do {
            if month == nil {
                // The server's today, so the dev clock and the log agree.
                month = StudioDates.month(of: try await appState.api.ownerToday().date)
                return // the month change runs this again through .task(id:)
            }
            guard let month else { return }
            let loaded = try await appState.api.ownerPayments(month: month)
            // A quick month change may have moved on while this loaded.
            guard month == self.month else { return }
            log = loaded
            problem = nil
        } catch is CancellationError {
            return
        } catch {
            problem = SettingsError.message(for: error)
        }
    }
}
