import { createRouter } from "@core/app.core";
import * as statusController from "@controllers/v1/status.controller";
import * as connectionController from "@controllers/v1/connection.controller";
import { StatusRoutes } from "./status.routes";

const routes = new StatusRoutes();

const router = createRouter()
  .openapi(routes.getStatus, statusController.getStatus)
  .openapi(routes.getConnection, connectionController.show)
  .openapi(routes.requestPairingCode, connectionController.pairingCode)
  .openapi(routes.logout, connectionController.logoutDevice)
  .openapi(routes.reconnect, connectionController.reconnectSocket);

export default router;
