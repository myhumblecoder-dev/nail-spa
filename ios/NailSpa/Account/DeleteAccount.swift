import AuthenticationServices
import UIKit
import Foundation
import Observation
import OSLog

/// What deleting the account says (ux-design §4.8). Facts come from the
/// server (`/bookings`, `me.canInvite`); this only words them.
enum DeleteCopy {
    /// What the app knows of the person's visits when it asks.
    enum Visits: Equatable {
        /// Not asked (a stage with no bookings), or the load failed.
        case unknown
        /// The server's `upcoming` list.
        case loaded([Booking])
    }

    static let title = "Delete your account?"
    static let confirm = "Delete account"
    static let keep = "Keep my account"
    /// On the sign-in screen once the server has confirmed.
    static let deleted = "Your account has been deleted."
    static let failed = "Couldn't delete your account. Check your connection and try again."
    /// The server refuses the owner (`owner_cannot_delete`, ADR 0105): the
    /// studio would be left with no owner for good.
    static let ownerCannotDelete =
        "Your account runs the studio, so it can't be deleted in the app. Contact support if you want to close it."

    private static let tail = "removes your details and messages, and signs you out. This can't be undone."

    static func message(visits: Visits, invitesOthers: Bool, calendar: StudioCalendar) -> String {
        var text: String
        switch visits {
        case .unknown:
            text = "This cancels any upcoming visit, \(tail)"
        case .loaded(let bookings):
            // Only a booked visit is cancelled by a deletion (bookingService
            // cancelForRemoval); the server's order is soonest first.
            if let visit = bookings.first(where: { $0.status == .booked }) {
                text = "This cancels your upcoming visit (\(SlotFormatter.date(visit.date, in: calendar))), \(tail)"
            } else {
                text = "This \(tail)"
            }
        }
        // ux-design §4.8 step 4: a level-1 client's invitees stay (ADR 0040).
        if invitesOthers { text += " People you invited keep their accounts." }
        return text
    }
}

/// Asks Apple for a fresh authorization code for the signed-in Apple ID.
/// Deleting sends one so the server can revoke Apple's tokens (ADR 0041):
/// a code is single-use and lives about five minutes, so the one from
/// sign-in is usually spent or stale by the time anyone deletes. Throws
/// `ASAuthorizationError(.canceled)` when the person closes the sheet.
@MainActor
protocol AppleReauthorizing {
    func authorizationCode() async throws -> String?
}

/// "Delete account" (ux-design §4.8): the question, then Apple's sheet, then
/// `DELETE /api/v1/me`. Apple's sheet is the second confirmation
/// (architecture §10.5: "confirm twice"); closing it deletes nothing.
@MainActor
@Observable
final class DeleteAccountModel {
    enum Status: Equatable {
        case idle
        case deleting
        case failed(String)
    }

    private(set) var status: Status = .idle
    private(set) var visits: DeleteCopy.Visits = .unknown
    private var calendar = StudioCalendar(timeZone: "America/Los_Angeles")

    @ObservationIgnored private let appState: AppState
    @ObservationIgnored private let reauthorizer: AppleReauthorizing
    @ObservationIgnored private static let log = Logger(subsystem: "dev.myhumblecoder.nailspa", category: "account")

    init(appState: AppState, reauthorizer: AppleReauthorizing) {
        self.appState = appState
        self.reauthorizer = reauthorizer
    }

    var isDeleting: Bool { status == .deleting }

    var message: String {
        DeleteCopy.message(visits: visits, invitesOthers: appState.me?.canInvite ?? false, calendar: calendar)
    }

    /// The visit the deletion would cancel, for the question's date. Only an
    /// active client has bookings to ask about; a removed or onboarding
    /// person's question doesn't need a round trip the server would refuse.
    func load() async {
        guard let me = appState.me, me.stage == .active, me.role == .client else { return }
        do {
            async let studio = appState.api.studio()
            async let bookings = appState.api.bookings()
            let (s, b) = try await (studio, bookings)
            calendar = StudioCalendar(timeZone: s.timezone)
            visits = .loaded(b.upcoming)
        } catch {
            // The question still makes sense without the date.
            Self.log.notice("Delete question without visits: \(String(describing: error), privacy: .public)")
            visits = .unknown
        }
    }

    func delete() async {
        guard !isDeleting else { return }
        status = .deleting
        let code: String?
        do {
            code = try await reauthorizer.authorizationCode()
        } catch let error as ASAuthorizationError where error.code == .canceled {
            status = .idle
            return
        } catch {
            // Apple can't give a code (no Apple ID on this device, offline,
            // an account that never used Apple: a Debug persona). Deleting
            // must not depend on Apple: the server deletes without one and
            // records the revoke as `no_code` (ADR 0105). The one from this
            // launch's sign-in, if any, may still be fresh enough.
            Self.log.notice("Apple reauthorization failed: \(String(describing: error), privacy: .public)")
            code = appState.appleAuthorizationCode
        }

        do {
            try await appState.deleteAccount(appleAuthorizationCode: code)
            status = .idle
        } catch APIError.server(_, "owner_cannot_delete", _) {
            status = .failed(DeleteCopy.ownerCannotDelete)
        } catch {
            Self.log.error("DELETE /api/v1/me failed: \(String(describing: error), privacy: .public)")
            status = .failed(DeleteCopy.failed)
        }
    }
}

/// Apple's sheet, run with no scopes: it only confirms the Apple ID that is
/// signed in and hands back a new authorization code.
@MainActor
final class SystemAppleReauthorization: NSObject, AppleReauthorizing {
    private var continuation: CheckedContinuation<String?, Error>?
    /// The controller must outlive the sheet; ASAuthorizationController does
    /// not keep itself alive.
    private var controller: ASAuthorizationController?

    func authorizationCode() async throws -> String? {
        try await withCheckedThrowingContinuation { continuation in
            self.continuation = continuation
            let request = ASAuthorizationAppleIDProvider().createRequest()
            let controller = ASAuthorizationController(authorizationRequests: [request])
            controller.delegate = self
            controller.presentationContextProvider = self
            self.controller = controller
            controller.performRequests()
        }
    }

    private func finish(_ result: Result<String?, Error>) {
        continuation?.resume(with: result)
        continuation = nil
        controller = nil
    }
}

extension SystemAppleReauthorization: ASAuthorizationControllerDelegate, ASAuthorizationControllerPresentationContextProviding {
    nonisolated func authorizationController(controller: ASAuthorizationController, didCompleteWithAuthorization authorization: ASAuthorization) {
        let code = (authorization.credential as? ASAuthorizationAppleIDCredential)?
            .authorizationCode.flatMap { String(data: $0, encoding: .utf8) }
        MainActor.assumeIsolated { finish(.success(code)) }
    }

    nonisolated func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: Error) {
        MainActor.assumeIsolated { finish(.failure(error)) }
    }

    nonisolated func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
        MainActor.assumeIsolated {
            let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
            return scenes.flatMap(\.windows).first(where: \.isKeyWindow) ?? ASPresentationAnchor()
        }
    }
}

enum AppleReauthorization {
    /// Apple's sheet, or in Debug the stand-in a testkit launch asks for
    /// (`-DevAppleIdentityToken`, ADR 0080), so the delete UI test runs
    /// without an Apple ID.
    @MainActor
    static func current() -> AppleReauthorizing {
        #if DEBUG
        if let dev = DevLaunch.appleReauthorizer(in: ProcessInfo.processInfo.arguments) { return dev }
        #endif
        return SystemAppleReauthorization()
    }
}
