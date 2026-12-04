import Foundation

/// An invite link's code, from the tap to the redeem (ux-design §4.1,
/// architecture §2.5, ADR 0024, 0109).
///
/// The code is held in memory through sign-in and terms, and redeemed
/// at the first stage after them. The server decides everything that
/// matters: whether the link can be used (the preview, then the redeem),
/// who used it first, and what the stage is afterwards. This only
/// decides when to ask and what stands in front of the stage's screen
/// meanwhile. Pure, so every transition is unit-tested (InviteFlowStateTests).
struct InviteFlow: Equatable {
    /// What the preview said about the held code.
    enum Preview: Equatable {
        case checking
        case invited(inviterFirstName: String?)
        case notValid
    }

    /// What a stage means for a held code.
    enum Step: Equatable {
        /// Onboarding is not done: keep holding it.
        case wait
        case redeem
        /// A removed account: the server refuses it before reading the code
        /// (ADR 0074), so nothing is sent and the refusal is shown exactly as
        /// a declined requester's refused redeem is (ux-design §3.1: blocked
        /// people see what declined ones see).
        case refuse
    }

    /// The screen `RootView` shows in front of the stage's, while there is one.
    enum Landing: Equatable {
        case checking
        case invited(inviterFirstName: String?)
        /// "This invite link isn't working…", for the preview's `{valid:false}`
        /// and for a refused redeem alike.
        case notValid
        case redeeming
        /// The redeem could not be made (offline, a server error).
        case retry
    }

    private(set) var code: String?
    private(set) var preview: Preview = .checking
    private(set) var isRedeeming = false
    private(set) var landingDismissed = false
    /// The redeem was refused: the generic copy shows until continued.
    private(set) var isRefused = false
    private(set) var redeemFailed = false
    /// "Welcome! You can book now." on Visit, until dismissed.
    private(set) var showsWelcome = false

    /// Sign-in and terms come first (PRD order; the server no longer sends
    /// `needs_phone` (S3), which waits until I2 removes the case); after them the code
    /// is redeemed whatever the door: a requester, pending or declined, may
    /// still be invited (architecture §5.3), and a member's redeem is the
    /// server's no-op (`already_member`).
    static func step(for stage: Stage) -> Step {
        switch stage {
        case .needsPhone, .needsTerms, .unknown: .wait
        case .needsDoor, .requestPending, .requestDeclined, .active: .redeem
        case .removed: .refuse
        }
    }

    /// ux-design §4.1. The preview's name is already a safe first name
    /// (the server's `firstNameForText`); without one, nobody is named.
    static func title(inviterFirstName: String?) -> String {
        let name = inviterFirstName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return name.isEmpty ? "You're invited to book with Yoyo." : "\(name) invited you to book with Yoyo."
    }

    func shouldRedeem(at stage: Stage) -> Bool {
        code != nil && !isRedeeming && Self.step(for: stage) == .redeem
    }

    func landing(on screen: Screen) -> Landing? {
        switch screen {
        // A member's redeem is a no-op: their tabs stay in front.
        case .owner, .client: return nil
        default: break
        }
        if isRedeeming { return .redeeming }
        if isRefused { return .notValid }
        guard code != nil else { return nil }
        switch screen {
        case .signIn, .verifyPhone, .terms:
            guard !landingDismissed else { return nil }
            switch preview {
            case .checking: return .checking
            case .invited(let name): return .invited(inviterFirstName: name)
            case .notValid: return .notValid
            }
        // Past terms the code is about to be redeemed: the join, pending or
        // closed screen must not flash up first. A declined requester is on
        // the closed screen and may still be invited (architecture §5.3).
        case .join, .requestSent, .closed:
            return redeemFailed ? .retry : .redeeming
        case .owner, .client:
            return nil
        }
    }

    // MARK: - Transitions

    /// A link was opened. The newest link is the one the person tapped.
    mutating func hold(_ code: String) {
        self = InviteFlow()
        self.code = code
    }

    /// The preview's answer, ignored if another code has replaced this one.
    mutating func previewed(_ answer: InvitePreview, for previewed: String? = nil) {
        guard code != nil, previewed == nil || previewed == code else { return }
        preview = answer.valid ? .invited(inviterFirstName: answer.inviterFirstName) : .notValid
    }

    /// No answer (offline, a limit): the landing names nobody and the code is
    /// kept, since the redeem is the real check.
    mutating func previewUnavailable(for previewed: String? = nil) {
        guard code != nil, previewed == nil || previewed == code else { return }
        preview = .invited(inviterFirstName: nil)
    }

    /// "Continue" on the landing. After an unusable link (or a refused
    /// redeem) there is nothing left to hold: the person goes on to the join
    /// form like anyone without an invite.
    mutating func continuePastLanding() {
        if isRefused || preview == .notValid {
            self = InviteFlow()
            return
        }
        landingDismissed = true
    }

    /// The code to redeem, once; nil if there is none or one is in flight.
    mutating func startRedeem() -> String? {
        guard let code, !isRedeeming else { return nil }
        isRedeeming = true
        redeemFailed = false
        return code
    }

    /// `200`. Only someone the invite admitted is welcomed; a member already
    /// in goes straight home (ux-design §4.1).
    mutating func admitted(wasMember: Bool) {
        self = InviteFlow()
        showsWelcome = !wasMember
    }

    /// `403 invite_not_valid`.
    mutating func refused() {
        self = InviteFlow()
        isRefused = true
    }

    /// Offline or a server error: keep the code and offer to try again.
    mutating func failed() {
        isRedeeming = false
        redeemFailed = true
    }

    /// `409 needs_terms` or `needs_name`: the stage moved back under us, and
    /// the code waits for those steps again.
    mutating func interrupted() {
        isRedeeming = false
        landingDismissed = true
    }


    mutating func dismissWelcome() {
        showsWelcome = false
    }
}
