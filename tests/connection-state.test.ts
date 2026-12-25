import { describe, expect, test } from "bun:test";
import { Boom } from "@hapi/boom";

import { ConnectionState, QR_TTL_MS, disconnectReason } from "../src/core/connection-state.core";

describe("ConnectionState", () => {
  test("starts closed and empty", () => {
    const s = new ConnectionState().snapshot();
    expect(s).toMatchObject({ state: "close", qr: null, pairingCode: null, me: null, lastDisconnect: null });
  });

  test("tracks qr and replaces it on rotation", () => {
    const st = new ConnectionState();
    st.reset();
    st.update({ connection: "connecting", qr: "qr-1" }, 1000);
    expect(st.snapshot()).toMatchObject({ state: "connecting", qr: "qr-1", qrExpiresAt: new Date(1000 + QR_TTL_MS).toISOString() });
    expect(st.isWaitingForScan()).toBe(true);

    st.update({ qr: "qr-2" }, 5000);
    expect(st.snapshot().qr).toBe("qr-2");
  });

  test("open clears qr and pairing code", () => {
    const st = new ConnectionState();
    st.update({ qr: "qr" });
    st.setPairingCode("ABCD-1234");
    st.update({ connection: "open" });
    expect(st.snapshot()).toMatchObject({ state: "open", qr: null, pairingCode: null });
    expect(st.isWaitingForScan()).toBe(false);
  });

  test("close records the reason and clears me and qr", () => {
    const st = new ConnectionState();
    st.setMe({ jid: "1@s.whatsapp.net", name: "Bot" });
    st.update({ qr: "qr" });
    st.update({ connection: "close", lastDisconnect: { error: new Boom("bye", { statusCode: 401 }) } }, 2000);
    expect(st.snapshot()).toMatchObject({
      state: "close",
      qr: null,
      me: null,
      lastDisconnect: { reason: "loggedOut", at: new Date(2000).toISOString() },
    });
  });

  test("reset keeps lastDisconnect but drops qr and pairing code", () => {
    const st = new ConnectionState();
    st.update({ connection: "close" }, 1);
    st.update({ qr: "qr" });
    st.setPairingCode("X");
    st.reset();
    expect(st.snapshot()).toMatchObject({ state: "connecting", qr: null, pairingCode: null });
    expect(st.snapshot().lastDisconnect).not.toBeNull();
  });

  test("disconnectReason falls back", () => {
    expect(disconnectReason(undefined)).toBe("unknown");
    expect(disconnectReason(new Error("boom"))).toBe("boom");
    expect(disconnectReason(new Boom("x", { statusCode: 999 }))).toBe("status 999");
  });
});
