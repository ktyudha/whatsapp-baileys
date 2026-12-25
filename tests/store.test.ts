import { describe, expect, test } from "bun:test";
import type { WAMessage } from "@whiskeysockets/baileys";

import { toStoredMessage } from "../src/core/helpers/stored-message.helper";
import { MessageStore } from "../src/core/store/message-store.core";

const GROUP = "120363000000000000@g.us";
const PN = "6281234567890@s.whatsapp.net";

const msg = (over: Partial<WAMessage> & { id: string; jid?: string; fromMe?: boolean; ts?: number; participant?: string }): WAMessage =>
  ({
    key: { remoteJid: over.jid ?? PN, id: over.id, fromMe: over.fromMe ?? false, participant: over.participant },
    messageTimestamp: over.ts ?? 1_700_000_000,
    message: over.message ?? { conversation: `hello ${over.id}` },
    pushName: over.pushName,
    status: over.status,
  }) as WAMessage;

describe("toStoredMessage", () => {
  test("maps text, quoted, and incoming sender", () => {
    const m = toStoredMessage(
      msg({ id: "A", pushName: "Budi", message: { extendedTextMessage: { text: "hi", contextInfo: { stanzaId: "Q1" } } } }),
    );
    expect(m).toMatchObject({ type: "text", text: "hi", quotedId: "Q1", fromMe: false, senderJid: PN, pushName: "Budi", status: null, timestamp: 1_700_000_000_000 });
  });

  test("group sender comes from participant; own messages default to pending", () => {
    expect(toStoredMessage(msg({ id: "B", jid: GROUP, participant: PN }))?.senderJid).toBe(PN);
    expect(toStoredMessage(msg({ id: "C", fromMe: true }))).toMatchObject({ status: "pending", senderJid: null });
    expect(toStoredMessage(msg({ id: "D", fromMe: true, status: 4 }))?.status).toBe("read");
  });

  test("media metadata, no bytes", () => {
    const m = toStoredMessage(
      msg({ id: "E", message: { documentMessage: { fileName: "a.pdf", mimetype: "application/pdf", caption: "cap", mediaKey: new Uint8Array(3) } } }),
    );
    expect(m).toMatchObject({ type: "document", fileName: "a.pdf", mimetype: "application/pdf", caption: "cap", text: null });
  });

  test("ignores reactions, protocol messages and status broadcasts", () => {
    expect(toStoredMessage(msg({ id: "F", message: { reactionMessage: { text: "x" } } }))).toBeUndefined();
    expect(toStoredMessage(msg({ id: "G", message: { protocolMessage: {} } }))).toBeUndefined();
    expect(toStoredMessage(msg({ id: "H", jid: "status@broadcast" }))).toBeUndefined();
  });
});

describe("MessageStore", () => {
  const save = (store: MessageStore, ...messages: WAMessage[]) =>
    store.saveMessages(messages.flatMap((m) => toStoredMessage(m) ?? []));

  test("lists messages newest first and pages with before", () => {
    const store = new MessageStore(500, 500);
    save(store, ...[1, 2, 3, 4, 5].map((n) => msg({ id: `m${n}`, ts: 1000 + n })));

    const first = store.listMessages(PN, { limit: 2 });
    expect(first.items.map((m) => m.id)).toEqual(["m5", "m4"]);
    expect(first.nextBefore).toBe("m4");

    const second = store.listMessages(PN, { limit: 2, before: first.nextBefore! });
    expect(second.items.map((m) => m.id)).toEqual(["m3", "m2"]);

    const last = store.listMessages(PN, { limit: 2, before: "m2" });
    expect(last.items.map((m) => m.id)).toEqual(["m1"]);
    expect(last.nextBefore).toBeNull();

    expect(store.listMessages("nobody@s.whatsapp.net", { limit: 5 }).items).toEqual([]);
  });

  test("trims the oldest messages per chat", () => {
    const store = new MessageStore(3, 500);
    save(store, ...[1, 2, 3, 4, 5].map((n) => msg({ id: `m${n}`, ts: 1000 + n })));
    expect(store.listMessages(PN, { limit: 10 }).items.map((m) => m.id)).toEqual(["m5", "m4", "m3"]);
  });

  test("status only moves forward, except failed", () => {
    const store = new MessageStore(500, 500);
    save(store, msg({ id: "o1", fromMe: true }));
    store.updateStatus(PN, "o1", "read");
    store.updateStatus(PN, "o1", "delivered");
    expect(store.listMessages(PN, { limit: 1 }).items[0]!.status).toBe("read");
    store.updateStatus(PN, "o1", "failed");
    expect(store.listMessages(PN, { limit: 1 }).items[0]!.status).toBe("failed");
  });

  test("lists chats by recent activity with names, unread, search and pages", () => {
    const store = new MessageStore(500, 500);
    store.upsertContact(PN, "Budi");
    store.upsertChat({ jid: GROUP, name: "Team", unread: 2 });
    store.saveMessages(toStoredMessage(msg({ id: "a", ts: 1000, message: { conversation: "lunch?" } })) ? [toStoredMessage(msg({ id: "a", ts: 1000, message: { conversation: "lunch?" } }))!] : [], { countUnread: true });
    save(store, msg({ id: "b", jid: GROUP, ts: 2000, fromMe: true, message: { imageMessage: { caption: "photo" } } }));

    const all = store.listChats({ limit: 20, page: 1 });
    expect(all.total).toBe(2);
    expect(all.items.map((c) => c.jid)).toEqual([GROUP, PN]);
    expect(all.items[0]).toMatchObject({ name: "Team", isGroup: true, unreadCount: 2, lastMessage: { id: "b", type: "image", text: "photo", fromMe: true, status: "pending" } });
    expect(all.items[1]).toMatchObject({ name: "Budi", isGroup: false, unreadCount: 1, lastMessage: { text: "lunch?", status: null } });

    expect(store.listChats({ search: "LUNCH", limit: 20, page: 1 }).items.map((c) => c.jid)).toEqual([PN]);
    expect(store.listChats({ search: "team", limit: 20, page: 1 }).total).toBe(1);
    expect(store.listChats({ search: "100%", limit: 20, page: 1 }).total).toBe(0);
    expect(store.listChats({ limit: 1, page: 2 }).items.map((c) => c.jid)).toEqual([PN]);

    store.markChatRead(PN);
    store.deleteChat(GROUP);
    expect(store.listChats({ limit: 20, page: 1 }).items.map((c) => [c.jid, c.unreadCount])).toEqual([[PN, 0]]);
  });

  test("evicts the least recently active chat beyond maxChats", () => {
    const store = new MessageStore(10, 2);
    const jids = ["1@s.whatsapp.net", "2@s.whatsapp.net", "3@s.whatsapp.net"];
    jids.forEach((jid, i) => save(store, msg({ id: `x${i}`, jid, ts: 1000 + i })));

    expect(store.listChats({ limit: 20, page: 1 }).items.map((c) => c.jid)).toEqual([jids[2], jids[1]]);
    expect(store.listMessages(jids[0]!, { limit: 5 }).items).toEqual([]);
  });

  test("clear empties chats and contacts", () => {
    const store = new MessageStore(10, 10);
    store.upsertContact(PN, "Budi");
    save(store, msg({ id: "z" }));
    store.clear();
    expect(store.listChats({ limit: 20, page: 1 }).total).toBe(0);
  });
});
