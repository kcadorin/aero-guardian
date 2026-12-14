import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Config } from "../../config.js";
import type { Db } from "../../db/client.js";
import { companies } from "../../db/schema.js";
import { notFound } from "../../lib/errors.js";
import { requireAuth, tenantUser } from "../auth/routes.js";
import type { DeviceService } from "../devices/service.js";

const sn = z.string().regex(/^[A-Za-z0-9_-]{4,64}$/);
const bootstrapBody = z.object({ gatewaySn: sn, aircraftSn: sn.optional() });

/** Endpoints called by the page that runs inside the DJI Pilot 2 webview. */
export function registerPilot(
  app: FastifyInstance,
  deps: { config: Config; db: Db; devices: DeviceService },
): void {
  const { config, db, devices } = deps;
  const guard = { preHandler: requireAuth("pilot", "company_admin") };

  async function companyOf(companyId: string) {
    const [company] = await db.withTenant(companyId, (tx) =>
      tx.select().from(companies).where(eq(companies.id, companyId)).limit(1),
    );
    if (!company) throw notFound("company");
    return company;
  }

  /**
   * First call from the webview: the DJI license that unlocks JSBridge. The
   * page cannot read the controller's serial number before verifying it.
   */
  app.get("/pilot/config", guard, async (req) => {
    const company = await companyOf(tenantUser(req).companyId);
    return {
      dji: {
        appId: config.DJI_APP_ID,
        appKey: config.DJI_APP_KEY,
        license: config.DJI_APP_LICENSE,
      },
      platform: {
        name: config.PLATFORM_NAME,
        workspaceId: company.id,
        workspaceName: company.name,
      },
    };
  });

  /**
   * Second call, once the serial numbers are known: registers the controller
   * to the pilot's company and returns broker credentials for it. Called on
   * every page load; each call rotates the MQTT password.
   */
  app.post("/pilot/bootstrap", guard, async (req) => {
    const user = tenantUser(req);
    const body = bootstrapBody.parse(req.body);
    const { mqttPassword } = await devices.bootstrapGateway(
      user.companyId,
      body.gatewaySn,
      body.aircraftSn,
    );
    return {
      mqtt: { host: config.MQTT_PUBLIC_URL, username: body.gatewaySn, password: mqttPassword },
    };
  });
}
