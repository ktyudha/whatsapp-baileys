import env from "@/config/env.config";
import { log } from "@core/helpers/logger.helper";
import { WebhookQueue } from "./webhook-queue.core";
import type { WebhookEventMap, WebhookEventName } from "./webhook.types";

let queue: WebhookQueue | null | undefined;

function getQueue(): WebhookQueue | null {
  if (queue !== undefined) return queue;

  queue =
    env.WEBHOOK_URL && env.WEBHOOK_SECRET
      ? new WebhookQueue({
          url: env.WEBHOOK_URL,
          secret: env.WEBHOOK_SECRET,
          timeoutMs: env.WEBHOOK_TIMEOUT_MS,
          maxRetries: env.WEBHOOK_MAX_RETRIES,
          queueMax: env.WEBHOOK_QUEUE_MAX,
          warn: log.warn,
          debug: log.debug,
        })
      : null;

  return queue;
}

export const webhookEnabled = () => getQueue() !== null;

/** Fire-and-forget; a no-op when WEBHOOK_URL is unset. Never throws. */
export function emitWebhook<E extends WebhookEventName>(event: E, data: WebhookEventMap[E]) {
  getQueue()?.emit(event, data);
}
