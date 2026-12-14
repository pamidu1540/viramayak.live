// SPDX-License-Identifier: MPL-2.0
import { handleReportRequest, SECURITY_HEADERS } from "./access.mjs";
import { collectSummary } from "./summary.mjs";
import { maintenanceResponse } from "./maintenance-page.mjs";

export default {
  async fetch(request, env) {
    if (env.MAINTENANCE_MODE === "true") return maintenanceResponse(request);
    const response = await handleReportRequest(request, env, () => collectSummary(env));
    if (response) return response;
    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response("Not found", { status: 404, headers: SECURITY_HEADERS });
  },
};
