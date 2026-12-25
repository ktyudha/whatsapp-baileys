import { createRoute } from "@hono/zod-openapi";

import jsonContentRequired from "@core/helpers/json-content-required.helper";
import {
  connectionSuccessResponse,
  pairingCodeBodySchema,
  pairingCodeSuccessResponse,
  socketStatusSuccessResponse,
} from "@core/schemas/status.schema";
import { BaseRoutes } from "@routes/base.route";

export class StatusRoutes extends BaseRoutes {
  getStatus = createRoute({
    tags: ["Status"],
    description: "Get the WhatsApp socket connection status",
    path: "/status",
    method: "get",
    responses: {
      200: this.successResponse(socketStatusSuccessResponse, "Status retrieved"),
    },
  });

  getConnection = createRoute({
    tags: ["Connection"],
    description: "Get the link state, plus the QR code while waiting for a scan",
    path: "/connection",
    method: "get",
    responses: {
      200: this.successResponse(connectionSuccessResponse, "Connection retrieved"),
      500: this.errorResponse("Internal error"),
    },
  });

  requestPairingCode = createRoute({
    tags: ["Connection"],
    description: "Request a pairing code to link a phone number instead of scanning the QR",
    path: "/connection/pairing-code",
    method: "post",
    request: { body: jsonContentRequired(pairingCodeBodySchema, "Phone number to pair") },
    responses: {
      200: this.successResponse(pairingCodeSuccessResponse, "Pairing code issued"),
      409: this.errorResponse("Already connected"),
      422: this.errorResponse("Validation error"),
      500: this.errorResponse("Internal error"),
      503: this.errorResponse("Socket not ready for pairing"),
    },
  });

  logout = createRoute({
    tags: ["Connection"],
    description: "Log the device out of WhatsApp, clear the session and restart for a fresh QR",
    path: "/connection/logout",
    method: "post",
    responses: {
      200: this.successResponse(connectionSuccessResponse, "Logged out"),
      500: this.errorResponse("Internal error"),
    },
  });

  reconnect = createRoute({
    tags: ["Connection"],
    description: "Restart the socket without logging out",
    path: "/connection/reconnect",
    method: "post",
    responses: {
      200: this.successResponse(connectionSuccessResponse, "Reconnecting"),
      500: this.errorResponse("Internal error"),
    },
  });
}

export type GetStatusRoute = typeof StatusRoutes.prototype.getStatus;
export type GetConnectionRoute = typeof StatusRoutes.prototype.getConnection;
export type RequestPairingCodeRoute = typeof StatusRoutes.prototype.requestPairingCode;
export type LogoutRoute = typeof StatusRoutes.prototype.logout;
export type ReconnectRoute = typeof StatusRoutes.prototype.reconnect;
