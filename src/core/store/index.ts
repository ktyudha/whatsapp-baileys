import { join } from "node:path";

import env from "@/config/env.config";
import { log } from "@core/helpers/index.helper";
import { MessageStore } from "./message-store.core";

let store: MessageStore | null | undefined;

/** Opens the store on first use; returns null when disabled or the file cannot be opened. */
export function getMessageStore(): MessageStore | null {
  if (store !== undefined) return store;

  if (!env.WA_STORE_ENABLED) return (store = null);

  const path = env.WA_STORE_PATH || join(env.WA_AUTH_DIR, "store.sqlite");

  try {
    store = new MessageStore(path, env.WA_STORE_MAX_MESSAGES_PER_CHAT);
    log.info("Store: opened", { path, maxMessagesPerChat: env.WA_STORE_MAX_MESSAGES_PER_CHAT });
  } catch (error) {
    log.error("Store: failed to open, chat history disabled", { path, err: error });
    store = null;
  }

  return store;
}
