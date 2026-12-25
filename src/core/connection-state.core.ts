import { DisconnectReason } from "@whiskeysockets/baileys";

export type ConnectionStateName = "open" | "connecting" | "close";

export type ConnectionUpdate = {
  connection?: ConnectionStateName;
  qr?: string;
  lastDisconnect?: { error?: Error };
};

export type ConnectionSnapshot = {
  state: ConnectionStateName;
  qr: string | null;
  qrExpiresAt: string | null;
  pairingCode: string | null;
  pairingCodeExpiresAt: string | null;
  me: { jid: string; name: string | null } | null;
  lastDisconnect: { reason: string; at: string } | null;
};

// Baileys rotates the QR roughly every 20s (the first one lives ~60s).
export const QR_TTL_MS = 20_000;
export const PAIRING_CODE_TTL_MS = 60_000;

export function disconnectReason(error: Error | undefined): string {
  const statusCode = (error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
  if (statusCode && DisconnectReason[statusCode]) return DisconnectReason[statusCode];
  if (statusCode) return `status ${statusCode}`;
  return error?.message || "unknown";
}

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

export class ConnectionState {
  private state: ConnectionStateName = "close";
  private qr: string | null = null;
  private qrExpiresAt: number | null = null;
  private pairingCode: string | null = null;
  private pairingExpiresAt: number | null = null;
  private me: { jid: string; name: string | null } | null = null;
  private lastDisconnect: { reason: string; at: number } | null = null;

  /** A fresh socket was created: drop anything tied to the previous one. */
  reset() {
    this.state = "connecting";
    this.qr = null;
    this.qrExpiresAt = null;
    this.pairingCode = null;
    this.pairingExpiresAt = null;
  }

  update({ connection, qr, lastDisconnect }: ConnectionUpdate, now = Date.now()) {
    if (qr) {
      this.qr = qr;
      this.qrExpiresAt = now + QR_TTL_MS;
    }

    if (connection) this.state = connection;

    if (connection === "open") {
      this.qr = null;
      this.qrExpiresAt = null;
      this.pairingCode = null;
      this.pairingExpiresAt = null;
    }

    if (connection === "close") {
      this.qr = null;
      this.qrExpiresAt = null;
      this.me = null;
      this.lastDisconnect = { reason: disconnectReason(lastDisconnect?.error), at: now };
    }
  }

  setMe(me: { jid: string; name?: string | null } | null) {
    this.me = me ? { jid: me.jid, name: me.name ?? null } : null;
  }

  setPairingCode(code: string, now = Date.now()) {
    this.pairingCode = code;
    this.pairingExpiresAt = now + PAIRING_CODE_TTL_MS;
  }

  isWaitingForScan() {
    return this.state !== "open" && this.qr !== null;
  }

  snapshot(): ConnectionSnapshot {
    return {
      state: this.state,
      qr: this.qr,
      qrExpiresAt: iso(this.qrExpiresAt),
      pairingCode: this.pairingCode,
      pairingCodeExpiresAt: iso(this.pairingExpiresAt),
      me: this.me,
      lastDisconnect: this.lastDisconnect && { reason: this.lastDisconnect.reason, at: iso(this.lastDisconnect.at)! },
    };
  }
}

export const connectionState = new ConnectionState();
