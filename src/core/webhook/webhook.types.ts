export type MessageType = "text" | "image" | "video" | "audio" | "document" | "sticker" | "location" | "other";

export type MessageStatus = "pending" | "sent" | "delivered" | "read" | "failed";

export type MessageUpsertData = {
  id: string;
  jid: string;
  fromMe: boolean;
  senderJid: string | null;
  pushName: string | null;
  type: MessageType;
  text: string | null;
  caption: string | null;
  fileName: string | null;
  mimetype: string | null;
  status: MessageStatus | null;
  /** ISO 8601 of the message itself (stable across emissions) */
  timestamp: string;
  quotedId: string | null;
  /** true for a fresh live message, false for history sync */
  isNew: boolean;
};

export type WebhookEventMap = {
  "message.upsert": MessageUpsertData;
  "message.status": { id: string; jid: string; status: MessageStatus; timestamp: string };
  "chat.upsert": { jid: string; name: string | null; isGroup: boolean; unreadCount: number; updatedAt: string };
  "chat.delete": { jid: string };
  "chat.read": { jid: string };
  "contact.update": { jid: string; name: string };
};

export type WebhookEventName = keyof WebhookEventMap;

export type WebhookEnvelope<E extends WebhookEventName = WebhookEventName> = {
  id: string;
  event: E;
  occurredAt: string;
  data: WebhookEventMap[E];
};
