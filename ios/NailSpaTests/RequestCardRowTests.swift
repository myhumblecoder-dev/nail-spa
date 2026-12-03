import XCTest
@testable import NailSpa

/// Yoyo's request card (ux-design §4.6, ADRs 0003, 0053, 0070, 0095): the
/// `facts` the server computed become rows, warnings and dialog copy. The
/// JSON is what `ownerRequestDto` returns for the seeded cards.
final class RequestCardRowTests: XCTestCase {
    /// `GET owner/requests/req_jamie` on a seeded database.
    private let jamieJSON = """
    {"request":{"id":"req_jamie","name":"Jamie Ortiz","phoneMasked":"(•••) •••-0123",
      "createdAt":"2026-11-30T18:00:00.000Z","deadlineAt":"2026-12-02T18:00:00.000Z","decidedAt":null,
      "status":"WITH_OWNER","confirmedCount":1,"namedCount":2,"warningsCount":1,"phone":"+15555550123",
      "facts":{"version":1,"requesterName":"Jamie Ortiz",
        "people":[
          {"namedAs":"Kara Lee","member":{"id":"persona_l1","name":"Kara Lee"},"outcome":"yes","note":"Gym friend, lovely."},
          {"namedAs":"Mia Chen","member":{"id":"persona_l2","name":"Mia Chen"},"outcome":"no_answer","note":null}],
        "confirmedCount":1,"namedCount":2,"confirmedBy":{"id":"persona_l1","name":"Kara Lee"},
        "warnings":["no_answer"],"similarNames":[]},
      "summary":"One of two named clients confirmed.","summaryIsAi":true}}
    """

    private func decode(_ json: String) throws -> OwnerRequest {
        try JSONDecoder.api.decode(OwnerRequestReply.self, from: Data(json.utf8)).request
    }

    private func facts(_ json: String) throws -> RequestFacts {
        try JSONDecoder.api.decode(RequestFacts.self, from: Data(json.utf8))
    }

    // MARK: - Decoding

    func testTheSeededCardDecodes() throws {
        let card = try decode(jamieJSON)
        XCTAssertEqual(card.id, "req_jamie")
        XCTAssertEqual(card.name, "Jamie Ortiz")
        XCTAssertEqual(card.status, .withOwner)
        XCTAssertEqual(card.phone, "+15555550123")
        XCTAssertEqual(card.summary, "One of two named clients confirmed.")
        XCTAssertTrue(card.summaryIsAi)
        XCTAssertEqual(card.facts.people.count, 2)
        XCTAssertEqual(card.facts.confirmedBy?.name, "Kara Lee")
        XCTAssertEqual(card.facts.warnings, [.noAnswer])
    }

    /// A newer server may add fields and values; an older card may lack
    /// optionals. Neither may break a shipped build (architecture §10.3).
    func testUnknownFieldsAndValuesAreIgnoredAndMissingOptionalsAreSafe() throws {
        let card = try decode("""
        {"request":{"id":"req_x","name":"Sam Doe","status":"SOMETHING_NEW","colour":"blue",
          "facts":{"version":2,"people":[{"namedAs":"Kara Lee","outcome":"maybe","extra":1}],
                   "warnings":["said_no","brand_new"],"newThing":true}}}
        """)
        XCTAssertEqual(card.status, .unknown)
        XCTAssertNil(card.phone)
        XCTAssertNil(card.summary)
        XCTAssertFalse(card.summaryIsAi)
        XCTAssertNil(card.decidedAt)
        XCTAssertEqual(card.confirmedCount, 0)
        XCTAssertEqual(card.facts.people.first?.outcome, .unknown)
        XCTAssertNil(card.facts.people.first?.member)
        XCTAssertEqual(card.facts.warnings, [.saidNo, .unknown])
        XCTAssertNil(card.facts.confirmedBy)
        XCTAssertEqual(card.facts.similarNames, [])
    }

    func testACardWithNoFactsAtAllStillDecodes() throws {
        let card = try decode(#"{"request":{"id":"req_y","name":"Sam Doe","status":"CONFIRMING"}}"#)
        XCTAssertEqual(card.facts.people, [])
        XCTAssertEqual(RequestCard.rows(card.facts, status: card.status), [])
    }

    func testListRowsDecodeLeniently() throws {
        let list = try JSONDecoder.api.decode(OwnerRequestList.self, from: Data("""
        {"requests":[
          {"id":"req_jamie","name":"Jamie Ortiz","phoneMasked":"(•••) •••-0123","createdAt":"2026-11-30T18:00:00.000Z",
           "deadlineAt":"2026-12-02T18:00:00.000Z","decidedAt":null,"status":"WITH_OWNER",
           "confirmedCount":1,"namedCount":2,"warningsCount":1},
          {"id":"req_new","name":"New Shape","status":"APPROVED","decidedAt":"2026-12-03T17:00:00.000Z","later":"field"}]}
        """.utf8))
        XCTAssertEqual(list.requests.map(\.id), ["req_jamie", "req_new"])
        XCTAssertEqual(list.requests[1].status, .approved)
        XCTAssertEqual(list.requests[1].namedCount, 0)
        XCTAssertNil(list.requests[1].phoneMasked)
    }

    // MARK: - Rows: ✓ ✗ – ?, always with words (ux §4.6, §7)

    func testFactsBecomeOneRowPerNamedPerson() throws {
        let rows = RequestCard.rows(try decode(jamieJSON).facts, status: .withOwner)
        XCTAssertEqual(rows, [
            RequestRow(
                mark: "✓", text: "Kara Lee — Yes", note: "Gym friend, lovely.",
                accessibilityLabel: "Kara Lee confirmed: Yes. Note: Gym friend, lovely."
            ),
            RequestRow(
                mark: "–", text: "Mia Chen — no answer before the deadline", note: nil,
                accessibilityLabel: "Mia Chen: no answer before the deadline."
            ),
        ])
    }

    func testSaidNoAndNoMemberRows() throws {
        let rows = RequestCard.rows(try facts("""
        {"people":[
          {"namedAs":"Kara","member":{"id":"persona_l1","name":"Kara Lee"},"outcome":"no","note":"Never met her."},
          {"namedAs":"Bex","member":null,"outcome":"no_member","note":null}]}
        """), status: .withOwner)
        XCTAssertEqual(rows, [
            // Yoyo sees how the requester typed the name (ux §4.6: owner sees match details).
            RequestRow(
                mark: "✗", text: "Kara Lee (named as \"Kara\") — No", note: "Never met her.",
                accessibilityLabel: "Kara Lee (named as \"Kara\") answered: No. Note: Never met her."
            ),
            RequestRow(
                mark: "?", text: "No client matched \"Bex\"", note: nil,
                accessibilityLabel: "No client matched \"Bex\"."
            ),
        ])
    }

    /// While confirming, an unanswered member may still answer.
    func testAnUnansweredMemberWhileConfirmingIsStillWaiting() throws {
        let rows = RequestCard.rows(try facts("""
        {"people":[{"namedAs":"Kara Lee","member":{"id":"persona_l1","name":"Kara Lee"},"outcome":"no_answer","note":null}]}
        """), status: .confirming)
        XCTAssertEqual(rows.first?.text, "Kara Lee — no answer yet")
        XCTAssertEqual(rows.first?.accessibilityLabel, "Kara Lee: no answer yet.")
    }

    func testAnUnknownOutcomeShowsTheNameWithoutClaimingAnAnswer() throws {
        let rows = RequestCard.rows(try facts(#"{"people":[{"namedAs":"Kara Lee","outcome":"later_value"}]}"#), status: .withOwner)
        XCTAssertEqual(rows, [RequestRow(mark: "•", text: "Kara Lee", note: nil, accessibilityLabel: "Kara Lee.")])
    }

    // MARK: - Warnings

    func testWarningsIncludeEverySimilarName() throws {
        let lines = RequestCard.warnings(try facts("""
        {"warnings":["said_no","no_answer","unmatched_name","brand_new"],"similarNames":["Jamie Ortez","Jaime Ortiz"]}
        """))
        XCTAssertEqual(lines, [
            "Someone they named said no.",
            "Someone they named didn't answer before the deadline.",
            "A name they gave matched no client.",
            "Similar to a removed or blocked person: \"Jamie Ortez\"",
            "Similar to a removed or blocked person: \"Jaime Ortiz\"",
        ])
    }

    // MARK: - Summary label (ADRs 0004, 0095)

    func testTheSummaryIsLabelledAIOnlyWhenTheServerSaysSo() {
        XCTAssertEqual(RequestCard.summaryTitle(isAi: true), "Summary (written by AI)")
        XCTAssertEqual(RequestCard.summaryTitle(isAi: false), "Summary")
    }

    // MARK: - Dialogs (ux §4.6, ADR 0070)

    func testApprovePromptNamesWhoConfirmed() throws {
        let card = try decode(jamieJSON)
        XCTAssertEqual(
            RequestCard.approvePrompt(card),
            "Approve Jamie Ortiz? They'll join via request (confirmed by Kara Lee) and can book right away."
        )
    }

    func testApprovePromptWithNoYes() throws {
        let card = try decode(#"{"request":{"id":"r","name":"Sam Doe","status":"WITH_OWNER","facts":{"confirmedBy":null}}}"#)
        XCTAssertEqual(RequestCard.approvePrompt(card), "Approve Sam Doe? They'll join via request and can book right away.")
    }

    func testDeclinePrompt() throws {
        XCTAssertEqual(
            RequestCard.declinePrompt(try decode(jamieJSON)),
            "Decline Jamie Ortiz? They'll get a polite text. They won't be told why."
        )
    }

    // MARK: - Who may decide (ADR 0003)

    func testOnlyAWithOwnerCardHasButtons() {
        XCTAssertTrue(RequestCard.canDecide(.withOwner))
        for status in [RequestStatus.confirming, .approved, .declined, .unknown] {
            XCTAssertFalse(RequestCard.canDecide(status), "\(status)")
        }
    }

    /// A card opened to decide (a push, the Ready list) that turns out to be
    /// decided is gone, as a 404 would be (ux §4.10); the Decided list opens
    /// the same card read-only.
    func testADecidedCardOpenedToDecideIsGone() {
        XCTAssertTrue(RequestCard.isGone(.approved, opened: .request(id: "r")))
        XCTAssertTrue(RequestCard.isGone(.declined, opened: .request(id: "r")))
        XCTAssertFalse(RequestCard.isGone(.withOwner, opened: .request(id: "r")))
        XCTAssertFalse(RequestCard.isGone(.confirming, opened: .request(id: "r")))
        XCTAssertFalse(RequestCard.isGone(.approved, opened: .decidedRequest(id: "r")))
    }

    // MARK: - List rows

    func testListRowDetail() throws {
        let list = try JSONDecoder.api.decode(OwnerRequestList.self, from: Data("""
        {"requests":[
          {"id":"a","name":"A","status":"WITH_OWNER","confirmedCount":1,"namedCount":2,"warningsCount":1},
          {"id":"b","name":"B","status":"WITH_OWNER","confirmedCount":2,"namedCount":2,"warningsCount":0},
          {"id":"c","name":"C","status":"CONFIRMING","confirmedCount":0,"namedCount":2,"warningsCount":3}]}
        """.utf8)).requests
        XCTAssertEqual(RequestCard.counts(list[0]), "1 of 2 confirmed · 1 warning")
        XCTAssertEqual(RequestCard.counts(list[1]), "2 of 2 confirmed")
        XCTAssertEqual(RequestCard.counts(list[2]), "0 of 2 confirmed · 3 warnings")
    }

    func testStatusWords() {
        XCTAssertEqual(RequestStatus.approved.label, "Approved")
        XCTAssertEqual(RequestStatus.declined.label, "Declined")
        XCTAssertEqual(RequestStatus.confirming.label, "Waiting on confirmations")
        XCTAssertEqual(RequestStatus.withOwner.label, "Ready for you")
    }

    // MARK: - Phone

    func testPhoneIsShownTheUSWay() {
        XCTAssertEqual(RequestCard.phone("+15555550123"), "(555) 555-0123")
        // Anything else is shown as the server sent it.
        XCTAssertEqual(RequestCard.phone("+447700900123"), "+447700900123")
    }
}
