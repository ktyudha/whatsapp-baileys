import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

import type { ChatSummary, MessageStatus, StoredMessage, StoredMessageType } from "./store.types";

const STATUS_RANK: Record<MessageStatus, number> = { failed: 0, pending: 1, sent: 2, delivered: 3, read: 4 };

type MessageRow = {
  id: string;
  jid: string;
  from_me: number;
  sender_jid: string | null;
  push_name: string | null;
  type: StoredMessageType;
  text: string | null;
  caption: string | null;
  file_name: string | null;
  mimetype: string | null;
  status: MessageStatus | null;
  ts: number;
  quoted_id: string | null;
};

type ChatRow = {
  jid: string;
  name: string | null;
  contact_name: string | null;
  is_group: number;
  unread: number;
  updated_at: number;
  m_id: string | null;
  m_from_me: number | null;
  m_type: StoredMessageType | null;
  m_text: string | null;
  m_caption: string | null;
  m_file_name: string | null;
  m_status: MessageStatus | null;
  m_ts: number | null;
};

const toMessage = (row: MessageRow): StoredMessage => ({
  id: row.id,
  jid: row.jid,
  fromMe: row.from_me === 1,
  senderJid: row.sender_jid,
  pushName: row.push_name,
  type: row.type,
  text: row.text,
  caption: row.caption,
  fileName: row.file_name,
  mimetype: row.mimetype,
  status: row.status,
  timestamp: row.ts,
  quotedId: row.quoted_id,
});

const escapeLike = (value: string) => value.replace(/[\\%_]/g, (c) => `\\${c}`);

export class MessageStore {
  private readonly db: Database;

  constructor(
    path: string,
    private readonly maxMessagesPerChat: number,
  ) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });

    this.db = new Database(path, { create: true });
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS messages (
        jid TEXT NOT NULL,
        id TEXT NOT NULL,
        from_me INTEGER NOT NULL,
        sender_jid TEXT,
        push_name TEXT,
        type TEXT NOT NULL,
        text TEXT,
        caption TEXT,
        file_name TEXT,
        mimetype TEXT,
        status TEXT,
        ts INTEGER NOT NULL,
        quoted_id TEXT,
        PRIMARY KEY (jid, id)
      );
      CREATE INDEX IF NOT EXISTS messages_jid_ts ON messages (jid, ts DESC, id DESC);
      CREATE TABLE IF NOT EXISTS chats (
        jid TEXT PRIMARY KEY,
        name TEXT,
        is_group INTEGER NOT NULL DEFAULT 0,
        unread INTEGER NOT NULL DEFAULT 0,
        last_ts INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS chats_last_ts ON chats (last_ts DESC);
      CREATE TABLE IF NOT EXISTS contacts (
        jid TEXT PRIMARY KEY,
        name TEXT
      );
    `);
  }

  close() {
    this.db.close();
  }

  /** Insert or refresh messages; returns without touching an existing message's status unless it advances. */
  saveMessages(messages: StoredMessage[], opts: { countUnread?: boolean } = {}) {
    if (messages.length === 0) return;

    const upsert = this.db.prepare(`
      INSERT INTO messages (jid, id, from_me, sender_jid, push_name, type, text, caption, file_name, mimetype, status, ts, quoted_id)
      VALUES ($jid, $id, $from_me, $sender_jid, $push_name, $type, $text, $caption, $file_name, $mimetype, $status, $ts, $quoted_id)
      ON CONFLICT (jid, id) DO UPDATE SET
        sender_jid = excluded.sender_jid, push_name = COALESCE(excluded.push_name, push_name),
        type = excluded.type, text = excluded.text, caption = excluded.caption,
        file_name = excluded.file_name, mimetype = excluded.mimetype, ts = excluded.ts,
        quoted_id = excluded.quoted_id
    `);
    const existing = this.db.prepare("SELECT 1 FROM messages WHERE jid = ? AND id = ?");
    const touchChat = this.db.prepare(`
      INSERT INTO chats (jid, is_group, unread, last_ts) VALUES ($jid, $is_group, $unread, $ts)
      ON CONFLICT (jid) DO UPDATE SET last_ts = MAX(last_ts, $ts), unread = unread + $unread
    `);
    const jids = new Set<string>();

    this.db.transaction(() => {
      for (const m of messages) {
        const isNew = !existing.get(m.jid, m.id);

        upsert.run({
          $jid: m.jid,
          $id: m.id,
          $from_me: m.fromMe ? 1 : 0,
          $sender_jid: m.senderJid,
          $push_name: m.pushName,
          $type: m.type,
          $text: m.text,
          $caption: m.caption,
          $file_name: m.fileName,
          $mimetype: m.mimetype,
          $status: m.status,
          $ts: m.timestamp,
          $quoted_id: m.quotedId,
        });
        // Brand-new rows get their status; existing rows only ever move forward (see updateStatus).
        if (isNew === false && m.status) this.updateStatus(m.jid, m.id, m.status);

        touchChat.run({
          $jid: m.jid,
          $is_group: m.jid.endsWith("@g.us") ? 1 : 0,
          $unread: opts.countUnread && isNew && !m.fromMe ? 1 : 0,
          $ts: m.timestamp,
        });
        jids.add(m.jid);
      }

      for (const jid of jids) this.trim(jid);
    })();
  }

  private trim(jid: string) {
    this.db
      .prepare(
        `DELETE FROM messages WHERE jid = $jid AND (ts, id) NOT IN (
           SELECT ts, id FROM messages WHERE jid = $jid ORDER BY ts DESC, id DESC LIMIT $max)`,
      )
      .run({ $jid: jid, $max: this.maxMessagesPerChat });
  }

  /** Status only moves forward (sent -> delivered -> read); `failed` always applies. */
  updateStatus(jid: string, id: string, status: MessageStatus) {
    const row = this.db
      .prepare("SELECT status FROM messages WHERE jid = ? AND id = ? AND from_me = 1")
      .get(jid, id) as { status: MessageStatus | null } | null;

    if (!row) return;
    if (row.status && status !== "failed" && STATUS_RANK[status] <= STATUS_RANK[row.status]) return;

    this.db.prepare("UPDATE messages SET status = ? WHERE jid = ? AND id = ?").run(status, jid, id);
  }

  upsertChat(chat: { jid: string; name?: string | null; unread?: number | null; lastTs?: number | null }) {
    this.db
      .prepare(
        `INSERT INTO chats (jid, name, is_group, unread, last_ts)
         VALUES ($jid, $name, $is_group, COALESCE($unread, 0), COALESCE($last_ts, 0))
         ON CONFLICT (jid) DO UPDATE SET
           name = COALESCE($name, name),
           unread = COALESCE($unread, unread),
           last_ts = MAX(last_ts, COALESCE($last_ts, 0))`,
      )
      .run({
        $jid: chat.jid,
        $name: chat.name ?? null,
        $is_group: chat.jid.endsWith("@g.us") ? 1 : 0,
        $unread: chat.unread ?? null,
        $last_ts: chat.lastTs ?? null,
      });
  }

  deleteChat(jid: string) {
    this.db.transaction(() => {
      this.db.prepare("DELETE FROM messages WHERE jid = ?").run(jid);
      this.db.prepare("DELETE FROM chats WHERE jid = ?").run(jid);
    })();
  }

  markChatRead(jid: string) {
    this.db.prepare("UPDATE chats SET unread = 0 WHERE jid = ?").run(jid);
  }

  upsertContact(jid: string, name: string | null | undefined) {
    if (!name) return;

    this.db
      .prepare("INSERT INTO contacts (jid, name) VALUES (?, ?) ON CONFLICT (jid) DO UPDATE SET name = excluded.name")
      .run(jid, name);
  }

  listChats({ search, limit, page }: { search?: string; limit: number; page: number }) {
    const like = search ? `%${escapeLike(search.toLowerCase())}%` : null;
    const where = like
      ? `WHERE lower(COALESCE(c.name, ct.name, '')) LIKE $like ESCAPE '\\'
           OR lower(c.jid) LIKE $like ESCAPE '\\'
           OR lower(COALESCE(m.text, m.caption, '')) LIKE $like ESCAPE '\\'`
      : "";
    const from = `
      FROM chats c
      LEFT JOIN contacts ct ON ct.jid = c.jid
      LEFT JOIN messages m ON m.jid = c.jid AND m.rowid = (
        SELECT rowid FROM messages WHERE jid = c.jid ORDER BY ts DESC, id DESC LIMIT 1)
      ${where}`;
    const params: Record<string, string> = like ? { $like: like } : {};

    const total = (this.db.prepare(`SELECT COUNT(*) AS n ${from}`).get(params) as { n: number }).n;
    const rows = this.db
      .prepare(
        `SELECT c.jid, c.name, ct.name AS contact_name, c.is_group, c.unread,
                MAX(c.last_ts, COALESCE(m.ts, 0)) AS updated_at,
                m.id AS m_id, m.from_me AS m_from_me, m.type AS m_type, m.text AS m_text,
                m.caption AS m_caption, m.file_name AS m_file_name, m.status AS m_status, m.ts AS m_ts
         ${from}
         ORDER BY updated_at DESC, c.jid
         LIMIT $limit OFFSET $offset`,
      )
      .all({ ...params, $limit: limit, $offset: (page - 1) * limit }) as ChatRow[];

    const items: ChatSummary[] = rows.map((r) => ({
      jid: r.jid,
      name: r.name ?? r.contact_name ?? null,
      isGroup: r.is_group === 1,
      unreadCount: r.unread,
      lastMessage:
        r.m_id && r.m_ts != null
          ? {
              id: r.m_id,
              fromMe: r.m_from_me === 1,
              type: r.m_type ?? "other",
              text: r.m_text ?? r.m_caption,
              fileName: r.m_file_name,
              status: r.m_status,
              timestamp: r.m_ts,
            }
          : null,
      updatedAt: r.updated_at,
    }));

    return { items, total };
  }

  listMessages(jid: string, { limit, before }: { limit: number; before?: string }) {
    let cursor: { ts: number; id: string } | undefined;

    if (before) {
      const row = this.db.prepare("SELECT ts, id FROM messages WHERE jid = ? AND id = ?").get(jid, before) as
        | { ts: number; id: string }
        | null;

      // An unknown cursor (e.g. already trimmed) yields an empty page rather than restarting from the top.
      if (!row) return { items: [] as StoredMessage[], nextBefore: null };
      cursor = row;
    }

    const rows = this.db
      .prepare(
        `SELECT * FROM messages WHERE jid = $jid
           ${cursor ? "AND (ts < $ts OR (ts = $ts AND id < $id))" : ""}
         ORDER BY ts DESC, id DESC LIMIT $limit`,
      )
      .all({ $jid: jid, $limit: limit + 1, ...(cursor && { $ts: cursor.ts, $id: cursor.id }) }) as MessageRow[];

    const page = rows.slice(0, limit).map(toMessage);

    return { items: page, nextBefore: rows.length > limit ? (page.at(-1)?.id ?? null) : null };
  }
}
