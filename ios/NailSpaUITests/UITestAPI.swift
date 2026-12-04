import XCTest

/// Calls the local stack directly from a UI test, as a persona, to set up
/// what the app cannot do yet (or should not have to) before it launches.
/// Dev routes only exist on the `DEV_AUTH=1` server `scripts/ios-test.sh ui`
/// starts (ADR 0058).
struct UITestAPI {
    let token: String

    /// A fresh ordinary session for `persona` (`POST /api/dev/signin`).
    static func signIn(_ persona: String) throws -> UITestAPI {
        let reply = try call("POST", "/api/dev/signin", token: nil, body: ["persona": persona])
        return UITestAPI(token: try XCTUnwrap(reply.json["token"] as? String, "no token for \(persona)"))
    }

    @discardableResult
    func call(_ method: String, _ path: String, body: [String: Any]? = nil) throws -> (status: Int, json: [String: Any]) {
        try Self.call(method, path, token: token, body: body)
    }

    /// A call with no session: a sign-in, or a dev route.
    @discardableResult
    static func anonymous(_ method: String, _ path: String, body: [String: Any]? = nil) throws -> (status: Int, json: [String: Any]) {
        try call(method, path, token: nil, body: body)
    }

    /// The fake texts sent to `phone` (E.164), newest first (`GET /api/dev/outbox`).
    static func texts(to phone: String) throws -> [String] {
        let to = phone.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? phone
        let reply = try anonymous("GET", "/api/dev/outbox?to=\(to)")
        let entries = reply.json["entries"] as? [[String: Any]] ?? []
        return entries.filter { $0["kind"] as? String == "sms" }.compactMap { $0["body"] as? String }
    }

    private static func call(_ method: String, _ path: String, token: String?, body: [String: Any]?) throws -> (status: Int, json: [String: Any]) {
        var request = URLRequest(url: URL(string: UITestApp.baseURL + path)!)
        request.httpMethod = method
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        var result: (Int, Data)?
        var failure: Error?
        let done = XCTestExpectation(description: "\(method) \(path)")
        URLSession.shared.dataTask(with: request) { data, response, error in
            failure = error
            result = ((response as? HTTPURLResponse)?.statusCode ?? 0, data ?? Data())
            done.fulfill()
        }.resume()
        _ = XCTWaiter.wait(for: [done], timeout: 30)
        if let failure { throw failure }
        let (status, data) = try XCTUnwrap(result, "\(method) \(path) never answered")
        let json = (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
        return (status, json)
    }
}
