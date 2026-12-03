import Foundation
import Observation
import OSLog

/// The 6-digit code field (ux-design §7: `.oneTimeCode`).
enum CodeEntry {
    static let length = 6

    /// ASCII digits only (the server's `codeShaped` is JavaScript's `\d`), and
    /// six at most, so a pasted or AutoFilled code can't overflow the field.
    static func sanitize(_ input: String) -> String {
        String(input.unicodeScalars.filter { ("0"..."9").contains($0) }.prefix(length).map(Character.init))
    }

    /// Six digits: the field submits itself.
    static func isComplete(_ code: String) -> Bool {
        code.count == length
    }
}

/// When "Send a new one" may be tapped (epics S4.4: after 30 s).
///
/// Codes cost money, so the server limits sends (architecture §8.1, ADR
/// 0038): three to one number per ten minutes, and more per user and IP, all
/// answered with one `429 too_many_codes`. This only keeps an honest person
/// from walking into a refusal the server is sure to give; the server stays
/// the authority, and its 429 holds every number for the ten minutes.
struct ResendCooldown {
    static let gap: TimeInterval = 30
    /// `phone-start:phone:<hmac>`: 3 per 10 minutes.
    static let window: TimeInterval = 10 * 60
    static let perWindow = 3
    static let afterLimit: TimeInterval = 10 * 60

    private var sends: [String: [Date]] = [:]
    private var limitedUntil: Date?

    mutating func recordSend(to phone: String, at date: Date) {
        sends[phone, default: []].append(date)
    }

    /// A `429` may be the per-user or per-IP bucket, so it holds every number.
    mutating func recordLimited(at date: Date) {
        limitedUntil = date + Self.afterLimit
    }

    func isLimited(now: Date) -> Bool {
        limitedUntil.map { $0 > now } ?? false
    }

    func secondsLeft(for phone: String, now: Date) -> Int {
        var until: [Date] = []
        if let limitedUntil { until.append(limitedUntil) }
        let sent = sends[phone] ?? []
        if let last = sent.last { until.append(last + Self.gap) }
        if sent.count >= Self.perWindow { until.append(sent[sent.count - Self.perWindow] + Self.window) }
        guard let available = until.max() else { return 0 }
        return max(0, Int((available.timeIntervalSince(now)).rounded(.up)))
    }

    static func label(secondsLeft: Int) -> String {
        guard secondsLeft > 0 else { return "Send a new one" }
        return String(format: "Send a new one in %d:%02d", secondsLeft / 60, secondsLeft % 60)
    }
}

/// `phone/check`'s reply. Only the token matters here: the app reloads `/me`
/// after every step (ADR 0032), so `me` is not read and cannot fail to decode.
struct PhoneCheckReply: Decodable, Equatable {
    /// Present only when the number linked this sign-in to the member who
    /// holds it (ADR 0031): the session this app held is gone, and this one
    /// replaces it in the Keychain.
    let token: String?

    init(token: String?) {
        self.token = token
    }
}

/// The phone step (`needs_phone`, ux-design §3.1): name and number, then the
/// code. Which screen follows is the server's: after an approved code the app
/// reloads `/me` (`onVerified`), never deciding the stage itself (ADR 0032).
///
/// The code screen follows from what was typed alone. `phone/start` answers
/// `{sent: true}` for every well-formed number, so a free number, a member's
/// and a blocked one all reach the same screen (ADR 0037, 0069).
@MainActor
@Observable
final class PhoneFlowModel {
    enum Step: Equatable {
        case details
        /// The E.164 number the code was sent to.
        case code(phone: String)
    }

    var name: String
    /// What the number field shows; formatted as it is typed.
    var number = "" {
        didSet {
            let formatted = PhoneFormatter.display(number)
            if formatted != number { number = formatted }
        }
    }

    private(set) var code = ""
    private(set) var step: Step = .details
    private(set) var problem: OnboardingProblem?
    /// "We sent a new code." after a resend.
    private(set) var notice: String?
    private(set) var isBusy = false

    @ObservationIgnored private let api: APIClient
    @ObservationIgnored private let now: () -> Date
    @ObservationIgnored private let onVerified: @MainActor (PhoneCheckReply) async -> Void
    @ObservationIgnored private var cooldown = ResendCooldown()
    @ObservationIgnored private static let log = Logger(subsystem: "dev.myhumblecoder.nailspa", category: "onboarding")

    /// `name` is what the server has (Apple's name, or a persona's): most
    /// people only check it.
    init(
        api: APIClient,
        name: String?,
        now: @escaping () -> Date = Date.init,
        onVerified: @escaping @MainActor (PhoneCheckReply) async -> Void
    ) {
        self.api = api
        self.name = name ?? ""
        self.now = now
        self.onVerified = onVerified
    }

    /// The number a send would go to: the one on the code screen, else the field's.
    private var phone: String? {
        if case .code(let phone) = step { return phone }
        return PhoneFormatter.e164(number)
    }

    /// Not observed (it moves with the clock): the view redraws it each second.
    var resendSecondsLeft: Int {
        cooldown.secondsLeft(for: phone ?? "", now: now())
    }

    // MARK: - Details

    func sendCode() async {
        guard !isBusy else { return }
        notice = nil
        // Both are checked before any text is sent, so nobody gets a code
        // only to have the name refused at `phone/check`.
        guard PersonName.clean(name, min: 1) != nil else {
            problem = OnboardingProblem(message: ErrorCopy.badName, next: .editNumber)
            return
        }
        guard let phone = PhoneFormatter.e164(number) else {
            problem = OnboardingProblem(message: ErrorCopy.badPhone, next: .editNumber)
            return
        }
        if cooldown.isLimited(now: now()) {
            problem = OnboardingProblem(message: ErrorCopy.tooMany, next: .wait)
            return
        }
        // Back to the same number within the resend wait: the code already
        // sent still works, so show its screen again rather than spend a send.
        if cooldown.secondsLeft(for: phone, now: now()) > 0 {
            problem = nil
            code = ""
            step = .code(phone: phone)
            return
        }

        isBusy = true
        defer { isBusy = false }
        do {
            try await api.startPhoneVerification(phone: phone)
            cooldown.recordSend(to: phone, at: now())
            problem = nil
            code = ""
            step = .code(phone: phone)
        } catch {
            refused(error, sending: true)
        }
    }

    // MARK: - Code

    /// Every change to the code field. Six digits submit at once.
    func typed(code input: String) async {
        if enter(code: input) { await submitCode() }
    }

    /// The synchronous half of `typed`, for the field's binding: keystrokes
    /// land in order, and only a complete code starts a request. True when
    /// the code is ready to submit.
    @discardableResult
    func enter(code input: String) -> Bool {
        let clean = CodeEntry.sanitize(input)
        code = clean
        guard !clean.isEmpty else { return false }
        problem = nil
        notice = nil
        guard case .code = step else { return false }
        return CodeEntry.isComplete(clean) && !isBusy
    }

    func submitCode() async {
        guard CodeEntry.isComplete(code), !isBusy, case .code(let phone) = step else { return }
        isBusy = true
        defer { isBusy = false }
        do {
            let name = PersonName.clean(name, min: 1) ?? name
            let reply = try await api.checkPhoneVerification(phone: phone, code: code, name: name)
            problem = nil
            await onVerified(reply)
        } catch {
            refused(error, sending: false)
        }
    }

    func resend() async {
        guard !isBusy, case .code(let phone) = step, cooldown.secondsLeft(for: phone, now: now()) == 0 else { return }
        isBusy = true
        defer { isBusy = false }
        problem = nil
        notice = nil
        do {
            try await api.startPhoneVerification(phone: phone)
            cooldown.recordSend(to: phone, at: now())
            code = ""
            notice = "We sent a new code."
        } catch {
            refused(error, sending: true)
        }
    }

    func useDifferentNumber() {
        guard !isBusy else { return }
        step = .details
        code = ""
        problem = nil
        notice = nil
    }

    // MARK: -

    private func refused(_ error: Error, sending: Bool) {
        // A refusal is the server's answer; anything else is worth a log line.
        // Never the number or the code (PRD §10: no phones in logs).
        if case .server(_, let code, _)? = error as? APIError {
            Self.log.notice("phone step refused: \(code, privacy: .public)")
        } else {
            Self.log.error("phone step failed: \(String(describing: error), privacy: .public)")
        }
        let problem = ErrorCopy.phone(error)
        // Only a refused *send* holds the resend button. A 429 on a guess is
        // either Twilio's per-code attempt cap, which a new code does clear,
        // or our own `phone-check:user:<id>:phone:<hmac>` bucket (5 per 10
        // minutes), which it does not: then the next guess is refused again
        // until that window passes, but sending stays within its own limits,
        // and the app cannot tell the two apart (both are `too_many_codes`).
        if sending, problem.next == .wait { cooldown.recordLimited(at: now()) }
        if problem.next == .editNumber { step = .details }
        code = ""
        self.problem = problem
    }
}
