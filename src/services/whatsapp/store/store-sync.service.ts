import { jidNormalizedUser } from "@whiskeysockets/baileys";
import type { BaileysEventMap, WAMessage, WAMessageKey } from "@whiskeysockets/baileys";

import { log } from "@core/helpers/index.helper";
import { mapStatus, resolveChatJid, toNumber, toStoredMessage } from "@core/helpers/stored-message.helper";
import { getMessageStore } from "@core/store";

/** Store writes must never break a socket handler: log and carry on. */
function safely(label: string, fn: () => void) {
  try {
    fn();
  } catch (error) {
    log.error(`Store: ${label} failed`, { err: error });
  }
}

export function storeMessages(messages: WAMessage[], countUnread = false) {
  safely("save messages", () => {
    const store = getMessageStore();
    if (!store) return;

    const mapped = messages.flatMap((message) => toStoredMessage(message) ?? []);
    store.saveMessages(mapped, { countUnread });
  });
}

export function storeUpsert({ messages, type }: BaileysEventMap["messages.upsert"]) {
  storeMessages(messages, type === "notify");
}

export function storeMessageUpdates(updates: BaileysEventMap["messages.update"]) {
  safely("message update", () => {
    const store = getMessageStore();
    if (!store) return;

    for (const { key, update } of updates) {
      const status = mapStatus(update.status);
      const jid = resolveChatJid({ key } as WAMessage);

      if (key.id && jid && status && key.fromMe) store.updateStatus(jid, key.id, status);
    }
  });
}

export function storeChats(chats: BaileysEventMap["chats.upsert"] | BaileysEventMap["chats.update"]) {
  safely("chats", () => {
    const store = getMessageStore();
    if (!store) return;

    for (const chat of chats) {
      if (!chat.id) continue;

      const lastTs = toNumber(chat.conversationTimestamp);

      store.upsertChat({
        jid: jidNormalizedUser(chat.id),
        name: chat.name,
        unread: chat.unreadCount,
        lastTs: lastTs ? lastTs * 1000 : null,
      });
    }
  });
}

export function storeChatsDeleted(jids: string[]) {
  safely("delete chats", () => {
    const store = getMessageStore();

    for (const jid of jids) store?.deleteChat(jidNormalizedUser(jid));
  });
}

export function storeContacts(contacts: BaileysEventMap["contacts.upsert"]) {
  safely("contacts", () => {
    const store = getMessageStore();
    if (!store) return;

    for (const contact of contacts) {
      // `name` is the address-book name; `notify` is the name the contact chose for themselves.
      const name = contact.name ?? contact.verifiedName ?? contact.notify;

      for (const id of [contact.id, contact.phoneNumber, contact.lid]) {
        if (id) store.upsertContact(jidNormalizedUser(id), name);
      }
    }
  });
}

export function storeHistory(history: BaileysEventMap["messaging-history.set"]) {
  storeContacts(history.contacts);
  storeChats(history.chats);
  storeMessages(history.messages);
}

export function storeChatRead(keys: WAMessageKey[]) {
  safely("chat read", () => {
    const store = getMessageStore();

    for (const key of keys) {
      const jid = resolveChatJid({ key } as WAMessage);
      if (jid) store?.markChatRead(jid);
    }
  });
}
