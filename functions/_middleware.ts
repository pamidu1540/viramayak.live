// SPDX-License-Identifier: MPL-2.0
import { maintenanceResponse } from "../src/lib/maintenance-page";

interface MaintenanceContext {
  request: Request;
  env: { MAINTENANCE_MODE?: string };
  next: () => Promise<Response>;
}

export async function onRequest(context: MaintenanceContext): Promise<Response> {
  const pathname = new URL(context.request.url).pathname;
  const ticketPage = /^\/tickets(?:\/|$)/.test(pathname) || /^\/ticket\/?$/.test(pathname);
  if (context.env.MAINTENANCE_MODE === "true" && ticketPage) {
    return maintenanceResponse(context.request);
  }
  return context.next();
}
