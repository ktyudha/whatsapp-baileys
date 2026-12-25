import type { RouteHandler } from "@hono/zod-openapi";
import type { Context } from "hono";

import { fail, ok } from "@core/helpers/index.helper";
import type {
  GetConnectionRoute,
  LogoutRoute,
  ReconnectRoute,
  RequestPairingCodeRoute,
} from "@routes/v1/status/status.routes";
import {
  ConnectionError,
  getConnection,
  logout,
  reconnect,
  requestPairingCode,
} from "@services/whatsapp/authentication/connection.service";

async function guard<C extends Context>(c: C, run: () => Promise<Response>) {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ConnectionError) return fail(c, error.message, error.status, error.code);

    return fail(c, error instanceof Error ? error.message : "Unknown error", 500, "INTERNAL_ERROR");
  }
}

export const show: RouteHandler<GetConnectionRoute> = (c) =>
  guard(c, async () => ok(c, await getConnection())) as never;

export const pairingCode: RouteHandler<RequestPairingCodeRoute> = (c) =>
  guard(c, async () => ok(c, await requestPairingCode(c.req.valid("json").phone), "Pairing code issued")) as never;

export const logoutDevice: RouteHandler<LogoutRoute> = (c) =>
  guard(c, async () => ok(c, await logout(), "Logged out")) as never;

export const reconnectSocket: RouteHandler<ReconnectRoute> = (c) =>
  guard(c, async () => ok(c, await reconnect(), "Reconnecting")) as never;
