import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Config } from "../../config.js";
import { CommandError, type DjiGateway } from "../../dji/gateway.js";
import { listVideoSources, pickVideoSource, QUALITY, URL_TYPE } from "../../dji/live.js";
import { HttpError, notFound } from "../../lib/errors.js";
import { requireAuth, tenantUser } from "../auth/routes.js";
import type { DeviceService } from "../devices/service.js";
import type { MediaTokens } from "./tokens.js";

const startBody = z.object({
  protocol: z.enum(["whip", "rtmp"]).default("whip"),
  quality: z.enum(["adaptive", "smooth", "sd", "hd", "uhd"]).default("adaptive"),
  videoId: z.string().optional(),
});
const stopBody = z.object({ videoId: z.string() });
const params = z.object({ sn: z.string() });

/** Path of a controller's transmission test on the media server. */
export const testPath = (gatewaySn: string) => `test/${gatewaySn}`;

/**
 * Transmission test for one controller, independent of any ronda. It is the
 * tool for the hardware spike and stays as the "test this controller" action
 * for pilots and company admins.
 */
export function registerLive(
  app: FastifyInstance,
  deps: { config: Config; dji: DjiGateway; devices: DeviceService; mediaTokens: MediaTokens },
): void {
  const { config, dji, devices, mediaTokens } = deps;
  const guard = { preHandler: requireAuth("pilot", "company_admin") };

  async function ownedGateway(companyId: string, sn: string) {
    const gateway = await devices.findGateway(companyId, sn);
    if (!gateway) throw notFound("gateway");
    return gateway;
  }

  app.get("/devices", guard, async (req) => ({
    devices: await devices.listForCompany(tenantUser(req).companyId),
  }));

  app.get("/devices/:sn/telemetry", guard, async (req) => {
    const { sn } = params.parse(req.params);
    await ownedGateway(tenantUser(req).companyId, sn);
    const gateway = dji.getTelemetry(sn);
    const sources = listVideoSources(gateway);
    const aircraftSn = sources.find((s) => s.sn !== sn)?.sn;
    return {
      brokerConnected: dji.connected,
      gateway: gateway ?? null,
      aircraft: aircraftSn ? (dji.getTelemetry(aircraftSn) ?? null) : null,
      videoSources: sources,
    };
  });

  app.post("/devices/:sn/live/start", guard, async (req) => {
    const { sn } = params.parse(req.params);
    const user = tenantUser(req);
    await ownedGateway(user.companyId, sn);
    const body = startBody.parse(req.body ?? {});

    const source = pickVideoSource(listVideoSources(dji.getTelemetry(sn)), sn, body.videoId);
    if (!source) throw new HttpError(409, "no_video_source", "Controller reported no video source");

    const path = testPath(sn);
    const publishToken = mediaTokens.issue(path, "publish", 12 * 3600);
    const url =
      body.protocol === "whip"
        ? `${config.MEDIA_WHIP_BASE_URL}/${path}/whip?token=${publishToken}`
        : `${config.MEDIA_RTMP_BASE_URL}/${path}?token=${publishToken}`;

    try {
      await dji.command(sn, "live_start_push", {
        url_type: URL_TYPE[body.protocol],
        url,
        video_id: source.videoId,
        video_quality: QUALITY[body.quality],
      });
    } catch (err) {
      if (err instanceof CommandError) {
        throw new HttpError(502, "live_start_failed", `Controller answered: ${err.result}`);
      }
      throw err;
    }

    const viewToken = mediaTokens.issue(path, "read", config.VIEW_TOKEN_TTL_SECONDS, user.id);
    return {
      videoId: source.videoId,
      protocol: body.protocol,
      viewUrl: `${config.MEDIA_VIEW_BASE_URL}/${path}/?token=${viewToken}`,
    };
  });

  app.post("/devices/:sn/live/stop", guard, async (req) => {
    const { sn } = params.parse(req.params);
    await ownedGateway(tenantUser(req).companyId, sn);
    const { videoId } = stopBody.parse(req.body);
    try {
      await dji.command(sn, "live_stop_push", { video_id: videoId });
    } catch (err) {
      if (err instanceof CommandError) {
        throw new HttpError(502, "live_stop_failed", `Controller answered: ${err.result}`);
      }
      throw err;
    }
    return { ok: true };
  });
}
