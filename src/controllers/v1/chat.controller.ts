import type { RouteHandler } from "@hono/zod-openapi";
import type { WAMessageKey } from "@whiskeysockets/baileys";

import { fail, log, ok, toWhatsAppJid, withSocket } from "@core/helpers/index.helper";
import { getMessageStore } from "@core/store";
import type {
  ArchiveChatRoute,
  DeleteChatRoute,
  ListChatMessagesRoute,
  ListChatsRoute,
  MarkReadRoute,
  MuteChatRoute,
  PinChatRoute,
  SendPresenceRoute,
  SubscribePresenceRoute,
} from "@routes/v1/chat/chat.routes";
import {
  archiveChat,
  deleteChat,
  markChatRead,
  muteChat,
  pinChat,
} from "@services/whatsapp/chat/manage-chat.service";
import { subscribeToPresence, updatePresence } from "@services/whatsapp/chat/presence.service";

export const markRead: RouteHandler<MarkReadRoute> = withSocket(async (c, sock) => {
  const { keys } = c.req.valid("json");

  await markChatRead(sock, keys as WAMessageKey[]);

  return ok(c, null, "Chat marked as read");
});

export const archive: RouteHandler<ArchiveChatRoute> = withSocket(async (c, sock) => {
  const { jid, archive: shouldArchive } = c.req.valid("json");

  await archiveChat(sock, jid, shouldArchive);

  return ok(c, null, "Chat archive updated");
});

export const mute: RouteHandler<MuteChatRoute> = withSocket(async (c, sock) => {
  const { jid, durationMs } = c.req.valid("json");

  await muteChat(sock, jid, durationMs ?? null);

  return ok(c, null, "Chat mute updated");
});

export const pin: RouteHandler<PinChatRoute> = withSocket(async (c, sock) => {
  const { jid, pin: shouldPin } = c.req.valid("json");

  await pinChat(sock, jid, shouldPin);

  return ok(c, null, "Chat pin updated");
});

export const remove: RouteHandler<DeleteChatRoute> = withSocket(async (c, sock) => {
  const { jid, lastMessageTimestamp } = c.req.valid("json");

  await deleteChat(sock, jid, lastMessageTimestamp);

  return ok(c, null, "Chat deleted");
});

export const subscribePresence: RouteHandler<SubscribePresenceRoute> = withSocket(async (c, sock) => {
  const { jid } = c.req.valid("json");

  await subscribeToPresence(sock, jid);

  return ok(c, null, "Subscribed to presence");
});

export const sendPresence: RouteHandler<SendPresenceRoute> = withSocket(async (c, sock) => {
  const { jid, presence } = c.req.valid("json");

  await updatePresence(sock, jid, presence);

  return ok(c, null, "Presence updated");
});

const iso = (ms: number) => new Date(ms).toISOString();

export const list: RouteHandler<ListChatsRoute> = async (c) => {
  const store = getMessageStore();
  if (!store) return fail(c, "Chat store is unavailable", 503, "STORE_UNAVAILABLE");

  try {
    const { search, limit, page } = c.req.valid("query");
    const { items, total } = store.listChats({ search, limit, page });

    return c.json(
      {
        success: true as const,
        message: "Chats retrieved",
        data: items.map((chat) => ({
          ...chat,
          lastMessage: chat.lastMessage && { ...chat.lastMessage, timestamp: iso(chat.lastMessage.timestamp) },
          updatedAt: iso(chat.updatedAt),
        })),
        error: null,
        total,
        totalPages: Math.ceil(total / limit),
        page,
      },
      200,
    );
  } catch (error) {
    log.error("Store: failed to list chats", { err: error });

    return fail(c, "Failed to list chats", 500, "INTERNAL_ERROR");
  }
};

export const listMessages: RouteHandler<ListChatMessagesRoute> = async (c) => {
  const store = getMessageStore();
  if (!store) return fail(c, "Chat store is unavailable", 503, "STORE_UNAVAILABLE");

  try {
    const { jid } = c.req.valid("param");
    const { limit, before } = c.req.valid("query");
    const { items, nextBefore } = store.listMessages(toWhatsAppJid(jid), { limit, before });

    return c.json(
      {
        success: true as const,
        message: "Messages retrieved",
        data: items.map((message) => ({ ...message, timestamp: iso(message.timestamp) })),
        error: null,
        nextBefore,
      },
      200,
    );
  } catch (error) {
    log.error("Store: failed to list messages", { err: error });

    return fail(c, "Failed to list messages", 500, "INTERNAL_ERROR");
  }
};
