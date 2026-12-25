import { jidNormalizedUser } from "@whiskeysockets/baileys";
import type { BaileysEventMap, WAMessage, WAMessageKey } from "@whiskeysockets/baileys";

import { log } from "@core/helpers/index.helper";
import { mapStatus, resolveChatJid, toMessageUpsert, toNumber } from "@core/helpers/webhook-payload.helper";
import { emitWebhook } from "@core/webhook";

/** Webhook emission must never break a socket handler: log and carry on. */
function safely(label: string, fn: () => void) {
  try {
    fn();
  } catch (error) {
    log.error(`Webhook: ${label} failed`, { err: error });
  }
}

// Address-book names, used to name chats that arrive without one. Rebuilt from contact events after a restart.
const contactNames = new Map<string, string>();

export function clearContactNames() {
  contactNames.clear();
}

export function emitMessages(messages: WAMessage[], isNew: boolean) {
  safely("message upsert", () => {
    for (const message of messages) {
      const data = toMessageUpsert(message, isNew);

      if (data) emitWebhook("message.upsert", data);
    }
  });
}

export function emitUpsert({ messages, type }: BaileysEventMap["messages.upsert"]) {
  emitMessages(messages, type === "notify");
}

export function emitMessageUpdates(updates: BaileysEventMap["messages.update"]) {
  safely("message status", () => {
    for (const { key, update } of updates) {
      const status = mapStatus(update.status);
      const jid = resolveChatJid({ key } as WAMessage);

      if (key.id && jid && status && key.fromMe) {
        emitWebhook("message.status", { id: key.id, jid, status, timestamp: new Date().toISOString() });
      }
    }
  });
}

/** `partial` updates without an unread count are skipped so they cannot reset it to 0. */
function emitChats(chats: BaileysEventMap["chats.upsert"], partial: boolean) {
  safely("chats", () => {
    for (const chat of chats) {
      if (!chat.id || (partial && chat.unreadCount == null)) continue;

      const jid = jidNormalizedUser(chat.id);
      const lastTs = toNumber(chat.conversationTimestamp);

      emitWebhook("chat.upsert", {
        jid,
        name: chat.name ?? contactNames.get(jid) ?? null,
        isGroup: jid.endsWith("@g.us"),
        unreadCount: chat.unreadCount ?? 0,
        updatedAt: new Date(lastTs ? lastTs * 1000 : Date.now()).toISOString(),
      });
    }
  });
}

export const emitChatsUpserted = (chats: BaileysEventMap["chats.upsert"]) => emitChats(chats, false);
export const emitChatsUpdated = (chats: BaileysEventMap["chats.update"]) => emitChats(chats as BaileysEventMap["chats.upsert"], true);

export function emitChatsDeleted(jids: string[]) {
  safely("chat delete", () => {
    for (const jid of jids) emitWebhook("chat.delete", { jid: jidNormalizedUser(jid) });
  });
}

export function emitContacts(contacts: BaileysEventMap["contacts.upsert"]) {
  safely("contacts", () => {
    for (const contact of contacts) {
      // `name` is the address-book name; `notify` is the name the contact chose for themselves.
      const name = contact.name ?? contact.verifiedName ?? contact.notify;
      if (!name) continue;

      for (const id of new Set([contact.id, contact.phoneNumber, contact.lid])) {
        if (!id) continue;

        const jid = jidNormalizedUser(id);

        contactNames.set(jid, name);
        emitWebhook("contact.update", { jid, name });
      }
    }
  });
}

export function emitHistory(history: BaileysEventMap["messaging-history.set"]) {
  emitContacts(history.contacts);
  emitChatsUpserted(history.chats);
  emitMessages(history.messages, false);
}

export function emitChatRead(keys: WAMessageKey[]) {
  safely("chat read", () => {
    const jids = new Set(keys.flatMap((key) => resolveChatJid({ key } as WAMessage) ?? []));

    for (const jid of jids) emitWebhook("chat.read", { jid });
  });
}
