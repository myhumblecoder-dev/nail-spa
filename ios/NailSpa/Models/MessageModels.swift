import Foundation

// Messages (architecture §4, ADR 0012, ADR 0093). One thread per client, with
// Yoyo. Every type here decodes leniently: the server ships at once and this
// build lives for weeks, so a field it adds is ignored, a field it stops
// sending falls back to a safe default, and one row this build can't read is
// skipped rather than failing the whole thread or inbox.

/// `messageDto` (client) and `ownerMessageDto` (owner, with `readAt`).
struct Message: Decodable, Equatable, Identifiable, Hashable {
    let id: String
    let body: String
    let fromOwner: Bool
    /// An ISO instant; shown in studio time by `MessageTime`.
    let createdAt: String
    /// When the other side opened it. Only Yoyo's routes send it (ADR 0093).
    var readAt: String? = nil
    /// The studio's record of a notification (ADR 0110 Q7, ux-design §6.1),
    /// not something Yoyo typed: shown as a centred notice, not a bubble. The
    /// server marks these `fromOwner` too.
    var system: Bool = false

    init(id: String, body: String, fromOwner: Bool, createdAt: String, readAt: String? = nil, system: Bool = false) {
        self.id = id
        self.body = body
        self.fromOwner = fromOwner
        self.createdAt = createdAt
        self.readAt = readAt
        self.system = system
    }

    private enum CodingKeys: String, CodingKey { case id, body, fromOwner, createdAt, readAt, system }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        body = try c.decode(String.self, forKey: .body)
        fromOwner = try c.decode(Bool.self, forKey: .fromOwner)
        createdAt = try c.decode(String.self, forKey: .createdAt)
        readAt = try c.decodeIfPresent(String.self, forKey: .readAt)
        // Missing (a server from before S5a): a person's message.
        system = try c.decodeIfPresent(Bool.self, forKey: .system) ?? false
    }
}

/// `{messages, hasMore}`: newest last, 50 a page, `?before=<id>` for older.
struct MessagePage: Decodable, Equatable {
    let messages: [Message]
    let hasMore: Bool

    init(messages: [Message], hasMore: Bool) {
        self.messages = messages
        self.hasMore = hasMore
    }

    private enum CodingKeys: String, CodingKey { case messages, hasMore }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        messages = try c.decodeIfPresent(Lossy<Message>.self, forKey: .messages)?.items ?? []
        // Missing means there is nothing older to ask for: the safe answer,
        // since asking with a bad cursor is a 400.
        hasMore = try c.decodeIfPresent(Bool.self, forKey: .hasMore) ?? false
    }
}

/// One row of Yoyo's inbox (`ownerThreadDto`).
struct OwnerThreadSummary: Decodable, Equatable, Identifiable {
    let clientId: String
    let clientName: String
    /// A 100-character preview of the latest message.
    let lastMessage: String
    let lastFromOwner: Bool
    /// The preview is a system line (the studio's record of a notice, ADR
    /// 0110), stored `fromOwner` but written by nobody (issue #161).
    let lastSystem: Bool
    let lastAt: String
    /// Messages from the client she hasn't opened: a count, not a flag.
    var unread: Int
    /// False once the client is removed or deleted: read-only.
    let canReply: Bool

    var id: String { clientId }

    init(clientId: String, clientName: String, lastMessage: String, lastFromOwner: Bool,
         lastSystem: Bool = false, lastAt: String, unread: Int, canReply: Bool) {
        self.clientId = clientId
        self.clientName = clientName
        self.lastMessage = lastMessage
        self.lastFromOwner = lastFromOwner
        self.lastSystem = lastSystem
        self.lastAt = lastAt
        self.unread = unread
        self.canReply = canReply
    }

    /// How the row words its preview. A notice is not "You: …": Yoyo never
    /// typed it, and reading it as hers would misreport her own thread.
    enum Preview: Equatable {
        case notice(String)
        case mine(String)
        case theirs(String)

        var text: String {
            switch self {
            case .notice(let line), .theirs(let line): line
            case .mine(let line): "You: \(line)"
            }
        }

        /// What VoiceOver reads, which can't see the row's notice styling.
        var spoken: String {
            if case .notice(let line) = self { return "Notice: \(line)" }
            return text
        }
    }

    var preview: Preview {
        if lastSystem { return .notice(lastMessage) }
        return lastFromOwner ? .mine(lastMessage) : .theirs(lastMessage)
    }

    private enum CodingKeys: String, CodingKey {
        case clientId, clientName, lastMessage, lastFromOwner, lastSystem, lastAt, unread, canReply
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        // Without an id there is no thread to open; the row is skipped.
        clientId = try c.decode(String.self, forKey: .clientId)
        clientName = try c.decodeIfPresent(String.self, forKey: .clientName) ?? "Former client"
        lastMessage = try c.decodeIfPresent(String.self, forKey: .lastMessage) ?? ""
        lastFromOwner = try c.decodeIfPresent(Bool.self, forKey: .lastFromOwner) ?? false
        // Added in #166; a server without it sends only lines people wrote.
        lastSystem = (try? c.decodeIfPresent(Bool.self, forKey: .lastSystem)) ?? false
        lastAt = try c.decodeIfPresent(String.self, forKey: .lastAt) ?? ""
        unread = try c.decodeIfPresent(Int.self, forKey: .unread) ?? 0
        // The thread opens either way; its own `client.canReply` decides
        // the composer, and the server refuses a reply it won't take (409).
        canReply = try c.decodeIfPresent(Bool.self, forKey: .canReply) ?? true
    }
}

struct OwnerThreadsReply: Decodable {
    let threads: [OwnerThreadSummary]

    private enum CodingKeys: String, CodingKey { case threads }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        threads = try c.decodeIfPresent(Lossy<OwnerThreadSummary>.self, forKey: .threads)?.items ?? []
    }
}

/// Who an owner thread is with.
struct ThreadClient: Decodable, Equatable {
    let id: String
    let name: String
    let canReply: Bool

    init(id: String, name: String, canReply: Bool) {
        self.id = id
        self.name = name
        self.canReply = canReply
    }

    private enum CodingKeys: String, CodingKey { case id, name, canReply }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decodeIfPresent(String.self, forKey: .name) ?? "Former client"
        canReply = try c.decodeIfPresent(Bool.self, forKey: .canReply) ?? true
    }
}

/// `GET owner/threads/<clientId>`: `{client, messages, hasMore}`.
struct OwnerThreadPage: Decodable, Equatable {
    let client: ThreadClient
    let page: MessagePage

    private enum CodingKeys: String, CodingKey { case client }

    init(from decoder: Decoder) throws {
        client = try decoder.container(keyedBy: CodingKeys.self).decode(ThreadClient.self, forKey: .client)
        page = try MessagePage(from: decoder)
    }
}

struct MessageReply: Decodable {
    let message: Message
}

struct NewMessage: Encodable {
    let body: String
}

/// An array that skips the elements it can't decode instead of failing.
struct Lossy<Element: Decodable>: Decodable {
    let items: [Element]

    init(from decoder: Decoder) throws {
        var container = try decoder.unkeyedContainer()
        var items: [Element] = []
        while !container.isAtEnd {
            if let item = try? container.decode(Element.self) {
                items.append(item)
            } else {
                // Step past the bad element, or the loop would never move on.
                if (try? container.decode(Skip.self)) == nil { break }
            }
        }
        self.items = items
    }

    /// Reads nothing, so it accepts any element (object, string, null).
    private struct Skip: Decodable {
        init(from decoder: Decoder) throws {}
    }
}

extension APIError {
    /// Yoyo replied to a removed or deleted client: the thread is read-only.
    var isClientInactive: Bool {
        if case .server(409, "client_inactive", _) = self { return true }
        return false
    }

    /// The server refused the message body itself (empty or too long).
    var isInvalidBody: Bool {
        if case .server(400, "invalid_body", _) = self { return true }
        return false
    }
}
