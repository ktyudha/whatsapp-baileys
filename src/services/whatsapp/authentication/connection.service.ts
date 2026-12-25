import QRCode from "qrcode";

import { connectionState } from "@core/connection-state.core";
import { log } from "@core/helpers/index.helper";
import { peekActiveSocket, reconnectSocket } from "@core/whatsapp-socket.core";
import { requestPairingCodeFor } from "./pairing-code.service";
import { clearSession } from "./session-management.service";

export class ConnectionError extends Error {
  constructor(
    message: string,
    readonly status: 409 | 503,
    readonly code: string,
  ) {
    super(message);
  }
}

export async function getConnection() {
  const snap = connectionState.snapshot();
  const qrImage = snap.qr ? await QRCode.toDataURL(snap.qr, { margin: 2, width: 320 }) : null;

  return {
    ...snap,
    connected: snap.state === "open",
    qrImage,
  };
}

export async function requestPairingCode(phone: string) {
  const snap = connectionState.snapshot();
  const sock = peekActiveSocket();

  if (snap.state === "open") {
    throw new ConnectionError("WhatsApp is already connected; log out first", 409, "ALREADY_CONNECTED");
  }
  if (!sock || !connectionState.isWaitingForScan()) {
    throw new ConnectionError("WhatsApp socket is not ready for pairing yet, try again shortly", 503, "SOCKET_NOT_READY");
  }

  const pairingCode = await requestPairingCodeFor(sock, phone);

  return { pairingCode, expiresAt: connectionState.snapshot().pairingCodeExpiresAt! };
}

async function waitForQr(timeoutMs = 8_000) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline && !connectionState.snapshot().qr) await Bun.sleep(250);
}

export async function reconnect() {
  await reconnectSocket();
  await waitForQr();

  return getConnection();
}

export async function logout() {
  const sock = peekActiveSocket();

  if (sock) {
    // Detach first so the automatic loggedOut handling does not race this flow.
    sock.ev.removeAllListeners("connection.update");

    try {
      await sock.logout();
    } catch (err) {
      // Device may stay linked on the phone; the local session is still dropped below.
      log.warn("WhatsApp: logout request failed, clearing local session anyway", { err });
    }
  }

  await clearSession();
  connectionState.setMe(null);

  return reconnect();
}
