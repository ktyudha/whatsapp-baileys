export type StoredMessageType =
  | "text"
  | "image"
  | "video"
  | "audio"
  | "document"
  | "sticker"
  | "location"
  | "other";

export type MessageStatus = "pending" | "sent" | "delivered" | "read" | "failed";

export type StoredMessage = {
  id: string;
  jid: string;
  fromMe: boolean;
  senderJid: string | null;
  pushName: string | null;
  type: StoredMessageType;
  text: string | null;
  caption: string | null;
  fileName: string | null;
  mimetype: string | null;
  status: MessageStatus | null;
  /** epoch milliseconds */
  timestamp: number;
  quotedId: string | null;
};

export type ChatSummary = {
  jid: string;
  name: string | null;
  isGroup: boolean;
  unreadCount: number;
  lastMessage: {
    id: string;
    fromMe: boolean;
    type: StoredMessageType;
    text: string | null;
    fileName: string | null;
    status: MessageStatus | null;
    timestamp: number;
  } | null;
  updatedAt: number;
};
