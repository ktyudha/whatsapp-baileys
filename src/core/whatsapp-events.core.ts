import type { WASocket } from "@whiskeysockets/baileys";

import type { WhatsAppContext } from "@core/whatsapp.core";
import { cacheMessages, refreshGroupMetadata } from "@core/whatsapp-cache.core";
import {
  emitChatsDeleted,
  emitChatsUpdated,
  emitChatsUpserted,
  emitContacts,
  emitHistory,
  emitMessageUpdates,
  emitUpsert,
} from "@services/whatsapp/webhook/webhook-events.service";
import env from "@/config/env.config";
import { handleDisconnect, resetReconnectAttempts } from "@services/whatsapp/authentication/disconnect.service";
import { connectionState } from "@core/connection-state.core";
import { setReconnect } from "@core/whatsapp-socket.core";
import { handlePairingCode } from "@services/whatsapp/authentication/pairing-code.service";
import { handleQrCode } from "@services/whatsapp/authentication/qrcode.service";
import { handleConnectionOpen } from "@services/whatsapp/authentication/session-management.service";
import { handleIncomingMessages } from "@services/whatsapp/message/incoming-message.service";
import { handlePresenceUpdate } from "@services/whatsapp/chat/presence.service";
import { handleIncomingCalls } from "@services/whatsapp/call/call.service";
import { handlePollVoteUpdates } from "@services/whatsapp/message/poll-message.service";

export default function whatsappEvents(sock: WASocket, ctx: WhatsAppContext) {
  sock.ev.on("creds.update", ctx.saveCreds);

  setReconnect(ctx.reconnect);
  connectionState.reset();

  sock.ev.on("connection.update", ({ connection, lastDisconnect, qr }) => {
    connectionState.update({ connection, lastDisconnect, qr });
    if (connection === "open" && sock.user) connectionState.setMe({ jid: sock.user.id, name: sock.user.name });

    if (qr) {
      if (env.WA_PAIRING_NUMBER) {
        handlePairingCode(sock, env.WA_PAIRING_NUMBER);
      } else {
        handleQrCode(qr);
      }
    }

    if (connection === "open") {
      resetReconnectAttempts();
      handleConnectionOpen(sock);
    }
    if (connection === "close") handleDisconnect(lastDisconnect?.error, ctx.reconnect);
  });

  sock.ev.on("messages.upsert", (event) => {
    cacheMessages(event);
    emitUpsert(event);
    handleIncomingMessages(sock, event);
  });

  sock.ev.on("groups.update", (updates) => {
    for (const { id } of updates) if (id) refreshGroupMetadata(sock, id);
  });

  sock.ev.on("group-participants.update", ({ id }) => refreshGroupMetadata(sock, id));

  sock.ev.on("presence.update", handlePresenceUpdate);

  sock.ev.on("call", (calls) => handleIncomingCalls(sock, calls));

  sock.ev.on("messages.update", (updates) => {
    emitMessageUpdates(updates);
    handlePollVoteUpdates(sock, updates);
  });

  sock.ev.on("chats.upsert", emitChatsUpserted);
  sock.ev.on("chats.update", emitChatsUpdated);
  sock.ev.on("chats.delete", emitChatsDeleted);
  sock.ev.on("contacts.upsert", emitContacts);
  sock.ev.on("contacts.update", (updates) => emitContacts(updates as Parameters<typeof emitContacts>[0]));
  sock.ev.on("messaging-history.set", emitHistory);
}
