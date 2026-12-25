import { z } from "@hono/zod-openapi";

import { createSuccessResponseSchema } from "@core/schemas/base.schema";

export const socketStatusSchema = z
  .object({
    connected: z.boolean().openapi({ example: true }),
  })
  .openapi("SocketStatus");

export const socketStatusSuccessResponse = createSuccessResponseSchema(socketStatusSchema);

export const connectionSchema = z
  .object({
    state: z.enum(["open", "connecting", "close"]).openapi({ example: "connecting" }),
    connected: z.boolean().openapi({ example: false }),
    qr: z.string().nullable().openapi({ description: "Raw QR payload, only while waiting for a scan" }),
    qrImage: z.string().nullable().openapi({ description: "PNG data URL of the QR code" }),
    qrExpiresAt: z.string().nullable().openapi({ example: "2026-12-25T10:00:20.000Z" }),
    pairingCode: z.string().nullable().openapi({ description: "Last requested pairing code", example: "ABCD-1234" }),
    pairingCodeExpiresAt: z.string().nullable(),
    me: z.object({ jid: z.string(), name: z.string().nullable() }).nullable(),
    lastDisconnect: z.object({ reason: z.string(), at: z.string() }).nullable(),
  })
  .openapi("Connection");

export const connectionSuccessResponse = createSuccessResponseSchema(connectionSchema);

export const pairingCodeBodySchema = z
  .object({
    phone: z
      .string()
      .regex(/^\d{8,15}$/, "Digits only, with country code (no +)")
      .openapi({ example: "6281234567890" }),
  })
  .openapi("PairingCodeRequest");

export const pairingCodeSuccessResponse = createSuccessResponseSchema(
  z
    .object({
      pairingCode: z.string().openapi({ example: "ABCD-1234" }),
      expiresAt: z.string().openapi({ example: "2026-12-25T10:01:00.000Z" }),
    })
    .openapi("PairingCode"),
);
