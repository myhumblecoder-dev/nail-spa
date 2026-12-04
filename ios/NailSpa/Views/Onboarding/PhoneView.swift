import SwiftUI

/// `needs_phone` (ADR 0033): name and US mobile number, then the 6-digit
/// code. The logic is `PhoneFlowModel`; this only lays it out.
///
/// "We sent a code" follows any well-formed number, whoever holds it: the
/// server answers every one the same (ADR 0037, 0069), and nothing on the
/// screen depends on more than what the person typed.
struct PhoneView: View {
    @State private var model: PhoneFlowModel
    @FocusState private var focus: Field?

    private enum Field: Hashable { case name, number, code }

    init(api: APIClient, name: String?, onVerified: @escaping @MainActor (PhoneCheckReply) async -> Void) {
        _model = State(initialValue: PhoneFlowModel(api: api, name: name, onVerified: onVerified))
    }

    var body: some View {
        ZStack {
            Theme.bg.ignoresSafeArea()
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    switch model.step {
                    case .details: details
                    case .code(let phone): codeEntry(phone)
                    }
                }
                .padding(Theme.gutter)
            }
            .scrollDismissesKeyboard(.interactively)
        }
        .animation(.default, value: model.step)
    }

    // MARK: - Name and number

    @ViewBuilder
    private var details: some View {
        OnboardingHeader(
            title: "Verify your phone",
            detail: "We'll text you a 6-digit code. US mobile numbers only."
        )

        OnboardingField(label: "Your name") {
            // Your own name, so a name content type is right here (unlike the
            // join form's member fields, ADR 0037).
            TextField("First and last name", text: $model.name)
                .textContentType(.name)
                .textInputAutocapitalization(.words)
                .autocorrectionDisabled()
                .focused($focus, equals: .name)
                .submitLabel(.next)
                .onSubmit { focus = .number }
                .accessibilityIdentifier("phone.name")
        }

        OnboardingField(label: "Mobile number") {
            TextField("555 555 0123", text: $model.number)
                .textContentType(.telephoneNumber)
                .keyboardType(.phonePad)
                .monospacedDigit()
                .focused($focus, equals: .number)
                .accessibilityIdentifier("phone.number")
        }

        if let problem = model.problem {
            OnboardingBanner(text: problem.message, identifier: "phone.problem")
        }

        Button(model.isBusy ? "Sending…" : "Send code") {
            focus = nil
            Task { await model.sendCode() }
        }
        .buttonStyle(PrimaryButtonStyle())
        .disabled(model.isBusy)
        .accessibilityIdentifier("phone.send")

        SignOutButton()
            .padding(.top, 8)
    }

    // MARK: - Code

    @ViewBuilder
    private func codeEntry(_ phone: String) -> some View {
        OnboardingHeader(
            title: "We sent a code",
            detail: "Enter the 6-digit code we texted to \(PhoneFormatter.display(phone))."
        )

        OnboardingField(label: "Code") {
            TextField("000000", text: Binding(
                get: { model.code },
                // Each change goes through the model, which keeps digits only
                // and submits at six (also when AutoFill drops in the code).
                set: { typed in
                    if model.enter(code: typed) { Task { await model.submitCode() } }
                }
            ))
            .textContentType(.oneTimeCode)
            .keyboardType(.numberPad)
            .font(.title2.monospacedDigit())
            .focused($focus, equals: .code)
            .disabled(model.isBusy)
            .accessibilityIdentifier("phone.code")
        }
        .onAppear { focus = .code }
        // The field is disabled while a check or a resend is in flight, and
        // a disabled field drops the keyboard. Give it back once the request
        // is done (a refusal, a new code), so the next code is typed straight
        // in. A success leaves this screen, so there is nothing to focus.
        .onChange(of: model.isBusy) { _, busy in
            if !busy, case .code = model.step { focus = .code }
        }

        if model.isBusy {
            ProgressView()
                .frame(maxWidth: .infinity)
        }

        if let problem = model.problem {
            OnboardingBanner(text: problem.message, identifier: "phone.problem")
        } else if let notice = model.notice {
            OnboardingBanner(text: notice, identifier: "phone.notice")
        }

        // Redrawn each second for the countdown; the wait itself is the
        // model's (ResendCooldown).
        TimelineView(.periodic(from: .now, by: 1)) { _ in
            let left = model.resendSecondsLeft
            Button(ResendCooldown.label(secondsLeft: left)) {
                Task { await model.resend() }
            }
            .buttonStyle(SecondaryButtonStyle())
            .disabled(left > 0 || model.isBusy)
            .accessibilityIdentifier("phone.resend")
        }

        Button("Use a different number") {
            model.useDifferentNumber()
            focus = .number
        }
        .font(.body)
        .foregroundStyle(Theme.accent)
        .frame(maxWidth: .infinity, minHeight: 44)
        .disabled(model.isBusy)
        .accessibilityIdentifier("phone.changeNumber")
    }
}
