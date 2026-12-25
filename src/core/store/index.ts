import env from "@/config/env.config";
import { MessageStore } from "./message-store.core";

let store: MessageStore | null | undefined;

/** Returns the in-memory store, or null when disabled via WA_STORE_ENABLED. */
export function getMessageStore(): MessageStore | null {
  if (store !== undefined) return store;

  store = env.WA_STORE_ENABLED ? new MessageStore(env.WA_STORE_MAX_MESSAGES_PER_CHAT, env.WA_STORE_MAX_CHATS) : null;

  return store;
}

/** Drops everything held in memory (logout / session reset: another account may pair next). */
export function clearMessageStore() {
  store?.clear();
}
