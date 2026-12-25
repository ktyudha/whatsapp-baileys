import { randomUUID } from "node:crypto";

import { signWebhook } from "./signature";
import type { WebhookEnvelope, WebhookEventMap, WebhookEventName } from "./webhook.types";

export type WebhookQueueOptions = {
  url: string;
  secret: string;
  timeoutMs: number;
  maxRetries: number;
  queueMax: number;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  /** unix milliseconds */
  now?: () => number;
  random?: () => number;
  warn?: (msg: string, meta?: Record<string, unknown>) => void;
  debug?: (msg: string, meta?: Record<string, unknown>) => void;
};

type Item = { id: string; event: WebhookEventName; status?: string; body: string };

const BASE_DELAY_MS = 1000;
const MAX_DELAY_MS = 60_000;

/** Exponential backoff (1s, 2s, 4s ... capped at 60s) with "equal jitter": half fixed, half random. */
export function backoffMs(retry: number, random: () => number = Math.random): number {
  const ceiling = Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** (retry - 1));

  return Math.round(ceiling / 2 + (random() * ceiling) / 2);
}

/**
 * In-memory, bounded (waiting events) FIFO with one sequential worker. Pending events are lost on restart.
 * `emit` never throws.
 */
export class WebhookQueue {
  private readonly items: Item[] = [];
  private running = false;
  private readonly fetchFn: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly warn: NonNullable<WebhookQueueOptions["warn"]>;
  private readonly debug: NonNullable<WebhookQueueOptions["debug"]>;

  constructor(private readonly opts: WebhookQueueOptions) {
    this.fetchFn = opts.fetch ?? fetch;
    this.sleep = opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.now = opts.now ?? Date.now;
    this.random = opts.random ?? Math.random;
    this.warn = opts.warn ?? (() => {});
    this.debug = opts.debug ?? (() => {});
  }

  get size() {
    return this.items.length;
  }

  emit<E extends WebhookEventName>(event: E, data: WebhookEventMap[E]) {
    try {
      const id = randomUUID();
      const envelope: WebhookEnvelope<E> = { id, event, occurredAt: new Date(this.now()).toISOString(), data };
      const status = (data as { status?: string }).status;

      if (this.items.length >= this.opts.queueMax) {
        const dropped = this.items.shift();

        this.warn("Webhook: queue full, dropped oldest event", { id: dropped?.id, event: dropped?.event, max: this.opts.queueMax });
      }
      this.items.push({ id, event, status, body: JSON.stringify(envelope) });
      void this.run();
    } catch (error) {
      this.warn("Webhook: failed to enqueue event", { event, err: error });
    }
  }

  /** Resolves when the queue has drained (used by tests and shutdown). */
  async idle() {
    while (this.running || this.items.length) await new Promise((resolve) => setTimeout(resolve, 0));
  }

  private async run() {
    if (this.running) return;
    this.running = true;

    try {
      while (this.items.length) {
        // The in-flight event is held outside `items`, so overflow only ever drops waiting events.
        await this.deliver(this.items.shift()!);
      }
    } finally {
      this.running = false;
    }
  }

  private async deliver(item: Item) {
    const meta = { id: item.id, event: item.event, status: item.status };
    const attempts = this.opts.maxRetries + 1;

    for (let attempt = 1; attempt <= attempts; attempt++) {
      let retryable = true;
      let reason: string;

      try {
        const timestamp = Math.floor(this.now() / 1000);
        const response = await this.fetchFn(this.opts.url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Webhook-Id": item.id,
            "X-Webhook-Timestamp": String(timestamp),
            "X-Webhook-Signature": signWebhook(this.opts.secret, timestamp, item.body),
          },
          body: item.body,
          // A redirect would turn the POST into a GET and surface as a misleading 405, so report it instead.
          redirect: "manual",
          signal: AbortSignal.timeout(this.opts.timeoutMs),
        });

        if (response.status >= 200 && response.status < 300) {
          this.debug("Webhook: delivered", { ...meta, attempt });
          return;
        }
        retryable = response.status === 408 || response.status === 429 || response.status >= 500;
        reason = `HTTP ${response.status}`;

        if (response.status >= 300 && response.status < 400) {
          reason += `, redirected to ${response.headers.get("location") ?? "?"}: point WEBHOOK_URL at the final URL (e.g. https://)`;
        }
      } catch (error) {
        reason = error instanceof Error ? error.name : "network error";
      }

      if (!retryable) {
        this.warn("Webhook: rejected, dropping event", { ...meta, reason });
        return;
      }
      if (attempt === attempts) {
        this.warn("Webhook: retries exhausted, dropping event", { ...meta, reason, attempts });
        return;
      }
      await this.sleep(backoffMs(attempt, this.random));
    }
  }
}
