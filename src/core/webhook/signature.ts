import { createHmac } from "node:crypto";

/** Lowercase hex HMAC-SHA256 over `${timestamp}.${rawBody}`. */
export function signWebhook(secret: string, timestamp: number | string, rawBody: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
}
