import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Config } from "../../config.js";
import { isTopicAllowed } from "../../dji/topics.js";
import { safeEqual } from "../../lib/crypto.js";
import type { DeviceService } from "../devices/service.js";
import type { MediaTokens } from "../live/tokens.js";

const mqttUser = z.object({ username: z.string(), password: z.string().default("") });
const mqttAcl = z.object({ username: z.string(), topic: z.string() });
const mediaAuth = z.object({
  action: z.string(),
  path: z.string().default(""),
  query: z.string().default(""),
});

/**
 * Callbacks from the broker (mosquitto-go-auth, HTTP backend) and the media
 * server (MediaMTX, authMethod http). Registered only on the internal
 * listener, which is reachable from the compose network and never proxied.
 * Both callers treat a 2xx status as "allow" and anything else as "deny".
 */
export function registerInternal(
  app: FastifyInstance,
  deps: { config: Config; devices: DeviceService; mediaTokens: MediaTokens },
): void {
  const { config, devices, mediaTokens } = deps;
  const isApi = (username: string) => safeEqual(username, config.MQTT_API_USERNAME);

  app.post("/internal/mqtt/user", async (req, reply) => {
    const { username, password } = mqttUser.parse(req.body);
    const ok = isApi(username)
      ? safeEqual(password, config.MQTT_API_PASSWORD)
      : await devices.verifyMqttLogin(username, password);
    return reply.code(ok ? 200 : 401).send({ ok });
  });

  app.post("/internal/mqtt/superuser", async (req, reply) => {
    const { username } = mqttAcl.pick({ username: true }).parse(req.body);
    const ok = isApi(username);
    return reply.code(ok ? 200 : 403).send({ ok });
  });

  app.post("/internal/mqtt/acl", async (req, reply) => {
    const { username, topic } = mqttAcl.parse(req.body);
    const ok = isApi(username) || isTopicAllowed(await devices.allowedSns(username), topic);
    return reply.code(ok ? 200 : 403).send({ ok });
  });

  app.post("/internal/media/auth", async (req, reply) => {
    const { action, path, query } = mediaAuth.parse(req.body);
    const token = new URLSearchParams(query).get("token") ?? "";
    const ok =
      (action === "publish" || action === "read") && mediaTokens.check(token, path, action);
    if (!ok) req.log.warn({ action, path }, "media auth denied");
    return reply.code(ok ? 200 : 401).send({});
  });
}
