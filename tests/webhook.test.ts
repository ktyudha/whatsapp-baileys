import { describe, expect, test } from "bun:test";
import type { WAMessage } from "@whiskeysockets/baileys";

import { clearLidMap, isUnmappedLid, learnLid, toMessageUpsert, toPnJid } from "../src/core/helpers/webhook-payload.helper";
import { signWebhook } from "../src/core/webhook/signature";
import { WebhookQueue, backoffMs, type WebhookQueueOptions } from "../src/core/webhook/webhook-queue.core";

const PN = "6281234567890@s.whatsapp.net";
const GROUP = "120363000000000000@g.us";

const msg = (over: Partial<WAMessage> & { id: string; jid?: string; fromMe?: boolean; participant?: string }): WAMessage =>
  ({
    key: { remoteJid: over.jid ?? PN, id: over.id, fromMe: over.fromMe ?? false, participant: over.participant },
    messageTimestamp: 1_700_000_000,
    message: over.message ?? { conversation: `hello ${over.id}` },
    pushName: over.pushName,
    status: over.status,
  }) as WAMessage;

describe("signWebhook", () => {
  test("matches a known HMAC-SHA256 vector over `${timestamp}.${body}`", () => {
    // python: hmac.new(b"secret", b"1700000000.{\"a\":1}", sha256).hexdigest()
    expect(signWebhook("secret", 1_700_000_000, '{"a":1}')).toBe(
      "49f24e537407743fa4a0242bb63b94b9a47ee99cbbe071ccd8a22550ae411686",
    );
  });
});

describe("backoffMs", () => {
  test("doubles from 1s, caps at 60s, jitter keeps it within [ceiling/2, ceiling]", () => {
    expect(backoffMs(1, () => 1)).toBe(1000);
    expect(backoffMs(1, () => 0)).toBe(500);
    expect(backoffMs(3, () => 1)).toBe(4000);
    expect(backoffMs(10, () => 1)).toBe(60_000);
    expect(backoffMs(10, () => 0)).toBe(30_000);
  });
});

function setup(responses: Array<number | Error>, over: Partial<WebhookQueueOptions> = {}) {
  const calls: { headers: Record<string, string>; body: string }[] = [];
  const sleeps: number[] = [];
  const warns: { msg: string; meta?: Record<string, unknown> }[] = [];
  let i = 0;
  let clock = 1_700_000_000_000;

  const queue = new WebhookQueue({
    url: "http://hub.test/hook",
    secret: "s3cret",
    timeoutMs: 100,
    maxRetries: 3,
    queueMax: 10,
    now: () => (clock += 1000),
    random: () => 1,
    sleep: async (ms) => void sleeps.push(ms),
    warn: (msg, meta) => void warns.push({ msg, meta }),
    fetch: (async (_url: string, init: RequestInit) => {
      calls.push({ headers: init.headers as Record<string, string>, body: init.body as string });
      const r = responses[Math.min(i++, responses.length - 1)]!;
      if (r instanceof Error) throw r;
      return new Response(null, { status: r });
    }) as unknown as typeof fetch,
    ...over,
  });

  return { queue, calls, sleeps, warns };
}

const data = { jid: PN };

describe("WebhookQueue", () => {
  test("sends envelope with id/timestamp/signature headers", async () => {
    const { queue, calls } = setup([200]);
    queue.emit("chat.read", data);
    await queue.idle();

    expect(calls).toHaveLength(1);
    const { headers, body } = calls[0]!;
    const parsed = JSON.parse(body);

    expect(parsed).toMatchObject({ event: "chat.read", data });
    expect(parsed.id).toBe(headers["X-Webhook-Id"]);
    expect(new Date(parsed.occurredAt).toISOString()).toBe(parsed.occurredAt);
    expect(headers["X-Webhook-Signature"]).toBe(signWebhook("s3cret", headers["X-Webhook-Timestamp"]!, body));
    expect(headers["Content-Type"]).toBe("application/json");
  });

  test("retries 5xx/network with backoff, same id/body, refreshed timestamp", async () => {
    const { queue, calls, sleeps, warns } = setup([500, new Error("boom"), 429, 204]);
    queue.emit("chat.read", data);
    await queue.idle();

    expect(calls).toHaveLength(4);
    expect(sleeps).toEqual([1000, 2000, 4000]);
    expect(new Set(calls.map((c) => c.headers["X-Webhook-Id"])).size).toBe(1);
    expect(new Set(calls.map((c) => c.headers["X-Webhook-Timestamp"])).size).toBe(4);
    expect(new Set(calls.map((c) => c.body)).size).toBe(1);
    expect(warns).toHaveLength(0);
  });

  test("drops after max retries with a warn that carries no body", async () => {
    const { queue, calls, warns } = setup([503]);
    queue.emit("chat.read", data);
    await queue.idle();

    expect(calls).toHaveLength(4);
    expect(warns).toHaveLength(1);
    expect(JSON.stringify(warns[0])).not.toContain(PN);
  });

  test("4xx (except 408/429) is dropped without retry, then the next event still goes out", async () => {
    const { queue, calls, warns } = setup([400, 200]);
    queue.emit("chat.read", data);
    queue.emit("chat.delete", data);
    await queue.idle();

    expect(calls).toHaveLength(2);
    expect(JSON.parse(calls[1]!.body).event).toBe("chat.delete");
    expect(warns).toHaveLength(1);
  });

  test("a redirect is not followed and is reported with its target", async () => {
    const seen: (RequestRedirect | undefined)[] = [];
    const { queue, calls, warns } = setup([200], {
      fetch: (async (_url: string, init: RequestInit) => {
        seen.push(init.redirect);

        return new Response(null, { status: 301, headers: { location: "https://hub.test/hook" } });
      }) as unknown as typeof fetch,
    });
    queue.emit("chat.read", data);
    await queue.idle();

    expect(seen).toEqual(["manual"]);
    expect(calls).toHaveLength(0);
    expect(warns).toHaveLength(1);
    expect(String(warns[0]!.meta?.reason)).toContain("redirected to https://hub.test/hook");
  });

  test("408 is retried", async () => {
    const { queue, calls } = setup([408, 200]);
    queue.emit("chat.read", data);
    await queue.idle();
    expect(calls).toHaveLength(2);
  });

  test("overflow drops the oldest waiting event, keeps order", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const seen: string[] = [];
    const { queue, warns } = setup([200], {
      queueMax: 2,
      fetch: (async (_u: string, init: RequestInit) => {
        await gate;
        seen.push(JSON.parse(init.body as string).data.jid);
        return new Response(null, { status: 200 });
      }) as unknown as typeof fetch,
    });

    queue.emit("chat.read", { jid: "1" }); // in flight
    queue.emit("chat.read", { jid: "2" });
    queue.emit("chat.read", { jid: "3" });
    queue.emit("chat.read", { jid: "4" }); // 2 waiting is the max: drops "2"
    release();
    await queue.idle();

    expect(warns.some((w) => w.msg.includes("queue full"))).toBe(true);
    expect(seen).toEqual(["1", "3", "4"]);
  });
});

describe("toMessageUpsert", () => {
  test("text, quoted, incoming sender, ISO timestamp, isNew", () => {
    const m = toMessageUpsert(
      msg({ id: "A", pushName: "Budi", message: { extendedTextMessage: { text: "hi", contextInfo: { stanzaId: "Q1" } } } }),
      true,
    );
    expect(m).toEqual({
      id: "A", jid: PN, fromMe: false, senderJid: PN, pushName: "Budi", type: "text", text: "hi", caption: null,
      fileName: null, mimetype: null, status: null, timestamp: "2023-11-14T22:13:20.000Z", quotedId: "Q1", isNew: true,
    });
  });

  test("group sender from participant; own messages map status", () => {
    expect(toMessageUpsert(msg({ id: "B", jid: GROUP, participant: PN }), false)).toMatchObject({ senderJid: PN, isNew: false });
    expect(toMessageUpsert(msg({ id: "C", fromMe: true }), true)).toMatchObject({ status: "pending", senderJid: null });
    expect(toMessageUpsert(msg({ id: "D", fromMe: true, status: 4 }), true)?.status).toBe("read");
  });

  test("media metadata only", () => {
    expect(
      toMessageUpsert(msg({ id: "E", message: { documentMessage: { fileName: "a.pdf", mimetype: "application/pdf", caption: "cap" } } }), true),
    ).toMatchObject({ type: "document", fileName: "a.pdf", mimetype: "application/pdf", caption: "cap", text: null });
  });

  test("maps LID chats to phone jid", () => {
    const m = msg({ id: "F" });
    m.key.remoteJid = "123@lid";
    m.key.remoteJidAlt = PN;
    expect(toMessageUpsert(m, true)?.jid).toBe(PN);
  });

  test("ignores reactions, protocol messages and status broadcasts", () => {
    expect(toMessageUpsert(msg({ id: "G", message: { reactionMessage: { text: "x" } } }), true)).toBeUndefined();
    expect(toMessageUpsert(msg({ id: "H", message: { protocolMessage: {} } }), true)).toBeUndefined();
    expect(toMessageUpsert(msg({ id: "I", jid: "status@broadcast" }), true)).toBeUndefined();
  });
});

describe("LID normalization", () => {
  const LID = "98765432100@lid";

  test("a LID learned from a message maps later events to the phone-number jid", () => {
    clearLidMap();
    const first = toMessageUpsert({ key: { id: "A1", remoteJid: LID, remoteJidAlt: PN, fromMe: false }, message: { conversation: "hi" }, messageTimestamp: 1 } as WAMessage, true);
    expect(first?.jid).toBe(PN);

    const later = toMessageUpsert({ key: { id: "A2", remoteJid: LID, fromMe: false }, message: { conversation: "again" }, messageTimestamp: 2 } as WAMessage, true);
    expect(later?.jid).toBe(PN);
    expect(toPnJid(LID)).toBe(PN);
  });

  test("an unknown LID is left as is and reported as unmapped", () => {
    clearLidMap();
    expect(toPnJid(LID)).toBe(LID);
    expect(isUnmappedLid(LID)).toBe(true);
    learnLid(PN, LID);
    expect(toPnJid(LID)).toBe(PN);
    expect(isUnmappedLid(LID)).toBe(false);
  });
});
