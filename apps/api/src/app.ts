import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import Fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";
import { ZodError } from "zod";
import type { Config } from "./config.js";
import type { Db } from "./db/client.js";
import type { DjiGateway } from "./dji/gateway.js";
import { HttpError } from "./lib/errors.js";
import { registerAuth } from "./modules/auth/routes.js";
import { createAuthService } from "./modules/auth/service.js";
import { createDeviceService } from "./modules/devices/service.js";
import { registerInternal } from "./modules/internal/routes.js";
import { registerLive } from "./modules/live/routes.js";
import { createMediaTokens } from "./modules/live/tokens.js";
import { registerPilot } from "./modules/pilot/routes.js";

export interface AppDeps {
  config: Config;
  db: Db;
  dji: DjiGateway;
  logger?: FastifyServerOptions["logger"];
}

function withErrorHandler(app: FastifyInstance): FastifyInstance {
  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({ error: "invalid_input", issues: err.issues });
    }
    if (err instanceof HttpError) {
      return reply.code(err.statusCode).send({ error: err.code, message: err.message });
    }
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) {
      return reply.code(status).send({ error: "bad_request", message: (err as Error).message });
    }
    req.log.error({ err }, "unhandled error");
    return reply.code(500).send({ error: "internal" });
  });
  return app;
}

/**
 * Builds the two HTTP servers: the public API, proxied by Caddy, and the
 * internal one that only the broker and the media server can reach.
 */
export async function buildApp(deps: AppDeps) {
  const { config, db, dji } = deps;
  const logger = deps.logger ?? { level: config.LOG_LEVEL };

  const auth = createAuthService(db, config.SESSION_TTL_HOURS);
  const mediaTokens = createMediaTokens(config.TOKEN_HMAC_KEY);

  const publicApp = withErrorHandler(Fastify({ logger, trustProxy: true }));
  const devices = createDeviceService(db, publicApp.log, config.MQTT_DEVICE_TOKEN_TTL_HOURS);

  await publicApp.register(cookie);
  await publicApp.register(cors, { origin: config.WEB_ORIGINS, credentials: true });
  await publicApp.register(rateLimit, { max: 300, timeWindow: "1 minute" });

  publicApp.get("/healthz", async (_req, reply) => {
    const checks = {
      db: await db.ping().then(
        () => true,
        () => false,
      ),
      mqtt: dji.connected,
      media: await fetch(`${config.MEDIA_API_URL}/v3/paths/list`, {
        signal: AbortSignal.timeout(2000),
      }).then(
        (r) => r.ok,
        () => false,
      ),
    };
    const ok = Object.values(checks).every(Boolean);
    return reply.code(ok ? 200 : 503).send({ ok, checks });
  });

  registerAuth(publicApp, auth, config);
  registerPilot(publicApp, { config, db, devices });
  registerLive(publicApp, { config, dji, devices, mediaTokens });

  const internalApp = withErrorHandler(Fastify({ logger }));
  internalApp.get("/internal/ready", async (_req, reply) => {
    const ok = await db.ping().then(
      () => true,
      () => false,
    );
    return reply.code(ok ? 200 : 503).send({ ok });
  });
  registerInternal(internalApp, { config, devices, mediaTokens });

  // Device traffic drives pairing and liveness.
  dji.on("topology", (gatewaySn, subDevices) => {
    devices.applyTopology(gatewaySn, subDevices).catch((err) => {
      publicApp.log.error({ err, gatewaySn }, "applyTopology failed");
    });
  });
  dji.on("seen", (sn) => {
    devices.touch(sn).catch((err) => publicApp.log.error({ err, sn }, "touch failed"));
  });

  return { publicApp, internalApp, auth, devices, mediaTokens };
}
