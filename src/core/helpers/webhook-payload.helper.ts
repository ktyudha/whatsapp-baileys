import { jidNormalizedUser, normalizeMessageContent, proto } from "@whiskeysockets/baileys";
import type { WAMessage } from "@whiskeysockets/baileys";

import { getJidType } from "./jid.helper";
import type { MessageStatus, MessageType, MessageUpsertData } from "@core/webhook/webhook.types";

type LongLike = number | { toNumber(): number } | null | undefined;

export function toNumber(value: LongLike): number | undefined {
  if (value == null) return undefined;

  const n = typeof value === "number" ? value : value.toNumber();

  return Number.isFinite(n) ? n : undefined;
}

// WhatsApp is moving contacts to LIDs (`...@lid`). The same person can show up under a LID or a phone-number
// JID depending on the event, so every JID we emit is mapped to the phone-number one when we know it.
const lidToPn = new Map<string, string>();

export function clearLidMap() {
  lidToPn.clear();
}

/** Remembers a LID/phone-number pair, given in either order. */
export function learnLid(a: string | null | undefined, b: string | null | undefined) {
  if (!a || !b) return;

  const [lid, pn] = a.endsWith("@lid") ? [a, b] : [b, a];

  if (lid.endsWith("@lid") && pn.endsWith("@s.whatsapp.net")) lidToPn.set(jidNormalizedUser(lid), jidNormalizedUser(pn));
}

export const isUnmappedLid = (jid: string | null | undefined): jid is string => Boolean(jid?.endsWith("@lid") && !lidToPn.has(jidNormalizedUser(jid)));

/** The phone-number JID for a LID when known, otherwise the (normalized) JID unchanged. */
export function toPnJid(jid: string): string {
  const normalized = jidNormalizedUser(jid);

  return lidToPn.get(normalized) ?? normalized;
}

export function resolveChatJid(message: WAMessage): string | undefined {
  const { remoteJid, remoteJidAlt } = message.key;

  learnLid(remoteJid, remoteJidAlt);

  return remoteJid ? toPnJid(remoteJid) : undefined;
}

export function mapStatus(status: number | null | undefined): MessageStatus | null {
  switch (status) {
    case proto.WebMessageInfo.Status.ERROR:
      return "failed";
    case proto.WebMessageInfo.Status.PENDING:
      return "pending";
    case proto.WebMessageInfo.Status.SERVER_ACK:
      return "sent";
    case proto.WebMessageInfo.Status.DELIVERY_ACK:
      return "delivered";
    case proto.WebMessageInfo.Status.READ:
    case proto.WebMessageInfo.Status.PLAYED:
      return "read";
    default:
      return null;
  }
}

const IGNORED = ["protocolMessage", "reactionMessage", "senderKeyDistributionMessage", "pollUpdateMessage"] as const;

/** Returns undefined for messages that are not conversation content (reactions, protocol, empty stubs). */
export function toMessageUpsert(message: WAMessage, isNew: boolean): MessageUpsertData | undefined {
  const id = message.key.id;
  const jid = resolveChatJid(message);
  const content = normalizeMessageContent(message.message);

  if (!id || !jid || !content) return undefined;
  if (jid === "status@broadcast") return undefined;
  if (IGNORED.some((key) => content[key])) return undefined;

  let type: MessageType = "other";
  let text: string | null = null;
  let caption: string | null = null;
  let fileName: string | null = null;
  let mimetype: string | null = null;
  let contextInfo: proto.IContextInfo | null | undefined;

  if (content.conversation != null) {
    type = "text";
    text = content.conversation;
  } else if (content.extendedTextMessage) {
    type = "text";
    text = content.extendedTextMessage.text ?? null;
    contextInfo = content.extendedTextMessage.contextInfo;
  } else if (content.imageMessage) {
    type = "image";
    caption = content.imageMessage.caption ?? null;
    mimetype = content.imageMessage.mimetype ?? null;
    contextInfo = content.imageMessage.contextInfo;
  } else if (content.videoMessage) {
    type = "video";
    caption = content.videoMessage.caption ?? null;
    mimetype = content.videoMessage.mimetype ?? null;
    contextInfo = content.videoMessage.contextInfo;
  } else if (content.audioMessage) {
    type = "audio";
    mimetype = content.audioMessage.mimetype ?? null;
    contextInfo = content.audioMessage.contextInfo;
  } else if (content.documentMessage) {
    type = "document";
    caption = content.documentMessage.caption ?? null;
    fileName = content.documentMessage.fileName ?? null;
    mimetype = content.documentMessage.mimetype ?? null;
    contextInfo = content.documentMessage.contextInfo;
  } else if (content.stickerMessage) {
    type = "sticker";
    mimetype = content.stickerMessage.mimetype ?? null;
    contextInfo = content.stickerMessage.contextInfo;
  } else if (content.locationMessage || content.liveLocationMessage) {
    type = "location";
    const location = content.locationMessage;
    text = location?.name ?? location?.address ?? null;
  }

  const fromMe = Boolean(message.key.fromMe);
  const isGroup = getJidType(jid) === "group";
  learnLid(message.key.participant, message.key.participantAlt);

  const participant = message.key.participant ?? message.participant;
  const sender = fromMe ? null : isGroup ? participant : jid;

  return {
    id,
    jid,
    fromMe,
    senderJid: sender ? toPnJid(sender) : null,
    pushName: fromMe ? null : (message.pushName ?? null),
    type,
    text,
    caption,
    fileName,
    mimetype,
    status: fromMe ? (mapStatus(message.status) ?? "pending") : null,
    timestamp: new Date((toNumber(message.messageTimestamp) ?? Math.floor(Date.now() / 1000)) * 1000).toISOString(),
    quotedId: contextInfo?.stanzaId ?? null,
    isNew,
  };
}
