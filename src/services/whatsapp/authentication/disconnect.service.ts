import { DisconnectReason } from "@whiskeysockets/baileys";
import type { Boom } from "@hapi/boom";

import { log } from "@core/helpers/index.helper";
import env from "@/config/env.config";
import { setActiveSocket } from "@core/whatsapp-socket.core";
import { clearSession } from "./session-management.service";

const MAX_BACKOFF_MS = 60_000;
const MAX_BAD_SESSION_RETRIES = 3;

let attempts = 0;
let badSessionCount = 0;

export function resetReconnectAttempts() {
  attempts = 0;
  badSessionCount = 0;
}

function backoffDelay() {
  const delay = env.WA_RECONNECT_DELAY_MS * 2 ** Math.min(attempts, 6);
  attempts++;
  return Math.min(delay, MAX_BACKOFF_MS);
}

async function reconnectAfter(delayMs: number, reconnect: () => Promise<unknown>) {
  await Bun.sleep(delayMs);
  return reconnect();
}

export async function handleDisconnect(
  error: Error | undefined,
  reconnect: () => Promise<unknown>,
) {
  const statusCode = (error as Boom | undefined)?.output?.statusCode;
  const reason = statusCode ? DisconnectReason[statusCode] : undefined;
  const meta = { statusCode, reason, err: error };

  setActiveSocket(undefined);

  // Pairing code/QR was never completed. Baileys has already stored half-paired creds
  // (`me` set, not registered); reconnecting with them makes WhatsApp answer 401, which
  // looks like a logout. Discard them and start a fresh pairing, with backoff so we
  // do not hammer WhatsApp with pairing-code requests.
  if (statusCode === DisconnectReason.timedOut && /QR refs attempts ended/i.test(error?.message ?? "")) {
    const delay = backoffDelay();
    log.warn(`WhatsApp: pairing not completed in time, new pairing in ${delay}ms`, meta);
    await clearSession();
    return reconnectAfter(delay, reconnect);
  }

  switch (statusCode) {
    case DisconnectReason.loggedOut:
      // Only a real logout invalidates the session (backed up, not deleted)
      log.warn("WhatsApp: logged out, backing up session and requesting new login", meta);
      await clearSession();
      return reconnectAfter(env.WA_RECONNECT_DELAY_MS, reconnect);

    case DisconnectReason.badSession:
      // Often transient (partial write on crash): retry before giving up on the session
      badSessionCount++;
      if (badSessionCount > MAX_BAD_SESSION_RETRIES) {
        log.warn("WhatsApp: session still bad after retries, backing up and clearing", meta);
        resetReconnectAttempts();
        await clearSession();
        return reconnectAfter(env.WA_RECONNECT_DELAY_MS, reconnect);
      }
      log.warn(`WhatsApp: bad session (${badSessionCount}/${MAX_BAD_SESSION_RETRIES}), retrying`, meta);
      return reconnectAfter(backoffDelay(), reconnect);

    case DisconnectReason.restartRequired:
      log.info("WhatsApp: restart required, reconnecting", meta);
      return reconnect();

    case DisconnectReason.connectionReplaced:
      // Another instance uses this session. Retry slowly instead of dying forever,
      // so the bot recovers once the duplicate instance is stopped.
      log.error("WhatsApp: connection replaced (another instance uses this session), retrying in 60s", meta);
      return reconnectAfter(MAX_BACKOFF_MS, reconnect);

    case DisconnectReason.multideviceMismatch:
    case DisconnectReason.forbidden:
      log.error("WhatsApp: connection closed permanently, not reconnecting", meta);
      return;

    default: {
      const delay = backoffDelay();
      log.warn(`WhatsApp: connection closed, reconnecting in ${delay}ms`, meta);
      return reconnectAfter(delay, reconnect);
    }
  }
}
