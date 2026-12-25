import type { ChatSummary, MessageStatus, StoredMessage } from "./store.types";

const STATUS_RANK: Record<MessageStatus, number> = { failed: 0, pending: 1, sent: 2, delivered: 3, read: 4 };

type ChatEntry = {
  jid: string;
  name: string | null;
  unread: number;
  lastTs: number;
  messages: Map<string, StoredMessage>;
};

const newest = (a: StoredMessage, b: StoredMessage) => b.timestamp - a.timestamp || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

/** Bounded, purely in-memory chat/message store. Nothing is persisted. */
export class MessageStore {
  private readonly chats = new Map<string, ChatEntry>();
  private readonly contacts = new Map<string, string>();

  constructor(
    private readonly maxMessagesPerChat: number,
    private readonly maxChats: number,
  ) {}

  clear() {
    this.chats.clear();
    this.contacts.clear();
  }

  private lastMessage(chat: ChatEntry): StoredMessage | undefined {
    let last: StoredMessage | undefined;

    for (const m of chat.messages.values()) if (!last || newest(m, last) < 0) last = m;

    return last;
  }

  private activity(chat: ChatEntry) {
    return Math.max(chat.lastTs, this.lastMessage(chat)?.timestamp ?? 0);
  }

  private ensureChat(jid: string): ChatEntry {
    let chat = this.chats.get(jid);

    if (!chat) {
      chat = { jid, name: null, unread: 0, lastTs: 0, messages: new Map() };
      this.chats.set(jid, chat);
    }

    return chat;
  }

  private evictChats() {
    while (this.chats.size > this.maxChats) {
      let oldest: ChatEntry | undefined;
      let oldestTs = Infinity;

      for (const chat of this.chats.values()) {
        const ts = this.activity(chat);

        if (ts < oldestTs) [oldest, oldestTs] = [chat, ts];
      }
      if (!oldest) return;
      this.chats.delete(oldest.jid);
    }
  }

  private trim(chat: ChatEntry) {
    const excess = chat.messages.size - this.maxMessagesPerChat;
    if (excess <= 0) return;

    const oldestFirst = [...chat.messages.values()].sort((a, b) => newest(b, a));

    for (const m of oldestFirst.slice(0, excess)) chat.messages.delete(m.id);
  }

  /** Insert or refresh messages; an existing message's status only changes if it advances. */
  saveMessages(messages: StoredMessage[], opts: { countUnread?: boolean } = {}) {
    const touched = new Set<ChatEntry>();

    for (const m of messages) {
      const chat = this.ensureChat(m.jid);
      const existing = chat.messages.get(m.id);

      chat.messages.set(m.id, {
        ...m,
        pushName: m.pushName ?? existing?.pushName ?? null,
        status: existing ? existing.status : m.status,
      });
      if (existing && m.status) this.updateStatus(m.jid, m.id, m.status);

      chat.lastTs = Math.max(chat.lastTs, m.timestamp);
      if (opts.countUnread && !existing && !m.fromMe) chat.unread += 1;
      touched.add(chat);
    }

    for (const chat of touched) this.trim(chat);
    this.evictChats();
  }

  /** Status only moves forward (sent -> delivered -> read); `failed` always applies. */
  updateStatus(jid: string, id: string, status: MessageStatus) {
    const message = this.chats.get(jid)?.messages.get(id);

    if (!message?.fromMe) return;
    if (message.status && status !== "failed" && STATUS_RANK[status] <= STATUS_RANK[message.status]) return;

    message.status = status;
  }

  upsertChat(chat: { jid: string; name?: string | null; unread?: number | null; lastTs?: number | null }) {
    const entry = this.ensureChat(chat.jid);

    if (chat.name) entry.name = chat.name;
    if (chat.unread != null) entry.unread = chat.unread;
    if (chat.lastTs != null) entry.lastTs = Math.max(entry.lastTs, chat.lastTs);
    this.evictChats();
  }

  deleteChat(jid: string) {
    this.chats.delete(jid);
  }

  markChatRead(jid: string) {
    const chat = this.chats.get(jid);

    if (chat) chat.unread = 0;
  }

  upsertContact(jid: string, name: string | null | undefined) {
    if (name) this.contacts.set(jid, name);
  }

  listChats({ search, limit, page }: { search?: string; limit: number; page: number }) {
    const needle = search?.toLowerCase();
    const rows: { chat: ChatEntry; last: StoredMessage | undefined; updatedAt: number }[] = [];

    for (const chat of this.chats.values()) {
      const last = this.lastMessage(chat);

      if (needle) {
        const haystacks = [chat.name ?? this.contacts.get(chat.jid) ?? "", chat.jid, last?.text ?? last?.caption ?? ""];

        if (!haystacks.some((h) => h.toLowerCase().includes(needle))) continue;
      }
      rows.push({ chat, last, updatedAt: Math.max(chat.lastTs, last?.timestamp ?? 0) });
    }

    rows.sort((a, b) => b.updatedAt - a.updatedAt || (a.chat.jid < b.chat.jid ? -1 : 1));

    const items: ChatSummary[] = rows.slice((page - 1) * limit, page * limit).map(({ chat, last, updatedAt }) => ({
      jid: chat.jid,
      name: chat.name ?? this.contacts.get(chat.jid) ?? null,
      isGroup: chat.jid.endsWith("@g.us"),
      unreadCount: chat.unread,
      lastMessage: last
        ? {
            id: last.id,
            fromMe: last.fromMe,
            type: last.type,
            text: last.text ?? last.caption,
            fileName: last.fileName,
            status: last.status,
            timestamp: last.timestamp,
          }
        : null,
      updatedAt,
    }));

    return { items, total: rows.length };
  }

  listMessages(jid: string, { limit, before }: { limit: number; before?: string }) {
    const chat = this.chats.get(jid);
    if (!chat) return { items: [] as StoredMessage[], nextBefore: null };

    const sorted = [...chat.messages.values()].sort(newest);
    let start = 0;

    if (before) {
      const index = sorted.findIndex((m) => m.id === before);

      // An unknown cursor (e.g. already trimmed) yields an empty page rather than restarting from the top.
      if (index < 0) return { items: [] as StoredMessage[], nextBefore: null };
      start = index + 1;
    }

    const page = sorted.slice(start, start + limit + 1);
    const items = page.slice(0, limit).map((m) => ({ ...m }));

    return { items, nextBefore: page.length > limit ? (items.at(-1)?.id ?? null) : null };
  }
}
