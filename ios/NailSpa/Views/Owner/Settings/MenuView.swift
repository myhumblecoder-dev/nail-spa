import SwiftUI

/// Settings › Menu (S9.8): what clients can book, in their order, and what
/// is switched off. There is no delete: a service with history is taken off
/// the menu instead, and visits already booked keep their name, length and
/// price (ADR 0046, 0085).
struct MenuView: View {
    @Environment(AppState.self) private var appState
    @State private var services: [OwnerService]?
    @State private var problem: String?

    var body: some View {
        List {
            if let problem {
                Section {
                    OwnerErrorBanner(message: problem) { Task { await reload() } }
                        .listRowInsets(EdgeInsets())
                }
            }
            if let services {
                Section {
                    let on = services.filter(\.active)
                    if on.isEmpty {
                        Text("Nothing on the menu. Clients can't book until something is.")
                            .foregroundStyle(Theme.secondary)
                    }
                    ForEach(on) { row($0) }
                } header: {
                    Text("On the menu")
                } footer: {
                    Text("Clients see these in this order.")
                }
                let off = services.filter { !$0.active }
                if !off.isEmpty {
                    Section("Off the menu") {
                        ForEach(off) { row($0) }
                    }
                }
            } else if problem == nil {
                Section { ProgressView().frame(maxWidth: .infinity) }
            }
        }
        .navigationTitle("Menu")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                NavigationLink(value: Destination.settings(.service(nil))) {
                    Label("Add a service", systemImage: "plus")
                }
                .accessibilityIdentifier("menu.add")
            }
        }
        .refreshable { await reload() }
        // Every appearance, so coming back from adding or editing one shows it.
        .onAppear { Task { await reload() } }
    }

    private func row(_ service: OwnerService) -> some View {
        NavigationLink(value: Destination.settings(.service(service))) {
            VStack(alignment: .leading, spacing: 2) {
                Text(service.name).foregroundStyle(Theme.ink)
                Text("\(OwnerFormat.price(cents: service.priceCents)) · \(SettingsForm.durationLabel(service.durationMinutes))")
                    .font(.footnote.monospacedDigit())
                    .foregroundStyle(Theme.secondary)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(service.name), \(OwnerFormat.spokenPrice(cents: service.priceCents)), \(service.durationMinutes) minutes\(service.active ? "" : ", off the menu")")
        .accessibilityIdentifier("menu.service.\(service.id)")
    }

    private func reload() async {
        do {
            services = try await appState.api.ownerServices()
            problem = nil
        } catch is CancellationError {
            return
        } catch {
            problem = SettingsError.message(for: error)
        }
    }
}
