import mqtt from "mqtt";
import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createDb } from "./db/client.js";
import { DjiGateway } from "./dji/gateway.js";

const config = loadConfig();
const db = createDb(config.DATABASE_URL);

const client = mqtt.connect(config.MQTT_URL, {
  username: config.MQTT_API_USERNAME,
  password: config.MQTT_API_PASSWORD,
  clientId: `aero-api-${process.pid}`,
  // A fresh session each time: telemetry is a cache and replies to commands
  // issued before a restart have nobody waiting for them.
  clean: true,
  reconnectPeriod: 2000,
});

const bootLog = {
  info: (o: object, m?: string) => console.log(JSON.stringify({ level: "info", msg: m, ...o })),
  warn: (o: object, m?: string) => console.warn(JSON.stringify({ level: "warn", msg: m, ...o })),
  error: (o: object, m?: string) => console.error(JSON.stringify({ level: "error", msg: m, ...o })),
};
const dji = new DjiGateway(client, bootLog);

const { publicApp, internalApp, auth } = await buildApp({ config, db, dji });

// The internal listener must be up before the broker accepts our own login,
// because the broker validates it by calling back into this process.
await internalApp.listen({ port: config.INTERNAL_PORT, host: config.HOST });
await publicApp.listen({ port: config.PORT, host: config.HOST });

const purge = setInterval(() => {
  auth.purgeExpired().catch((err) => publicApp.log.error({ err }, "session purge failed"));
}, 3_600_000);

let stopping = false;
async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  publicApp.log.info({ signal }, "shutting down");
  clearInterval(purge);
  await publicApp.close();
  await internalApp.close();
  await dji.close();
  await db.close();
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
