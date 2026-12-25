import { z } from "@hono/zod-openapi";

import { createSuccessResponseSchema } from "@core/schemas/base.schema";
import { jidSchema, messageKeySchema } from "@core/schemas/common.schema";

export const markReadSchema = z.object({
  keys: z.array(messageKeySchema).min(1),
});

export const archiveChatSchema = z.object({
  jid: jidSchema,
  archive: z.boolean().default(true),
});

export const muteChatSchema = z.object({
  jid: jidSchema,
  durationMs: z.number().nullable().optional().openapi({
    description: "Mute duration in ms, or null to unmute",
    example: 28800000,
  }),
});

export const pinChatSchema = z.object({
  jid: jidSchema,
  pin: z.boolean().default(true),
});

export const deleteChatSchema = z.object({
  jid: jidSchema,
  lastMessageTimestamp: z.number().openapi({ description: "Unix timestamp (seconds)" }),
});

export const subscribePresenceSchema = z.object({
  jid: jidSchema,
});

export const presenceSchema = z.enum(["unavailable", "available", "composing", "recording", "paused"]);

export const sendPresenceSchema = z.object({
  jid: jidSchema,
  presence: presenceSchema,
});

const messageTypeSchema = z.enum(["text", "image", "video", "audio", "document", "sticker", "location", "other"]);
const messageStatusSchema = z.enum(["pending", "sent", "delivered", "read", "failed"]);

export const listChatsQuerySchema = z.object({
  search: z.string().trim().min(1).optional().openapi({ description: "Matches name, jid or last message text" }),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  page: z.coerce.number().int().min(1).default(1),
});

export const chatJidParamsSchema = z.object({
  jid: jidSchema,
});

export const listChatMessagesQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
  before: z.string().min(1).optional().openapi({
    description: "Message id to load older messages from (use `nextBefore` of the previous page)",
  }),
});

const chatItemSchema = z.object({
  jid: z.string(),
  name: z.string().nullable(),
  isGroup: z.boolean(),
  unreadCount: z.number().int(),
  lastMessage: z
    .object({
      id: z.string(),
      fromMe: z.boolean(),
      type: messageTypeSchema,
      text: z.string().nullable(),
      fileName: z.string().nullable(),
      status: messageStatusSchema.nullable().openapi({ description: "null for incoming messages" }),
      timestamp: z.string().openapi({ description: "ISO 8601" }),
    })
    .nullable(),
  updatedAt: z.string().openapi({ description: "ISO 8601" }),
});

const chatMessageItemSchema = z.object({
  id: z.string(),
  jid: z.string(),
  fromMe: z.boolean(),
  senderJid: z.string().nullable().openapi({ description: "Author of the message (relevant in groups)" }),
  pushName: z.string().nullable(),
  type: messageTypeSchema,
  text: z.string().nullable(),
  caption: z.string().nullable(),
  fileName: z.string().nullable(),
  mimetype: z.string().nullable(),
  status: messageStatusSchema.nullable().openapi({ description: "null for incoming messages" }),
  timestamp: z.string().openapi({ description: "ISO 8601" }),
  quotedId: z.string().nullable(),
});

export const listChatsSuccessResponse = createSuccessResponseSchema(z.array(chatItemSchema));

export const listChatMessagesSuccessResponse = createSuccessResponseSchema(z.array(chatMessageItemSchema)).extend({
  nextBefore: z.string().nullable().openapi({ description: "Pass as `before` to load older messages; null when no more" }),
});
