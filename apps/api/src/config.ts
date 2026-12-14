import { z } from "zod";

const hex32 = z.string().regex(/^[0-9a-f]{64}$/i, "expected 32 bytes as hex");

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z.string().default("info"),

  /** Public listener, proxied by Caddy. */
  PORT: z.coerce.number().default(3000),
  /** Internal listener for broker and media-server callbacks. Never proxied. */
  INTERNAL_PORT: z.coerce.number().default(3001),
  HOST: z.string().default("0.0.0.0"),

  /** Connection as the unprivileged "aero_app" role (subject to RLS). */
  DATABASE_URL: z.string().min(1),

  /** Comma-separated origins allowed to call the API with credentials. */
  WEB_ORIGINS: z
    .string()
    .default("http://localhost:5173,http://localhost:5174")
    .transform((v) =>
      v
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  COOKIE_SECURE: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
  SESSION_TTL_HOURS: z.coerce.number().default(24 * 14),

  /** 32-byte keys, hex. CPF_ENC_KEY encrypts CPFs; TOKEN_HMAC_KEY signs hashes and viewer tokens. */
  CPF_ENC_KEY: hex32,
  TOKEN_HMAC_KEY: hex32,

  /** Broker as seen by the API (inside the compose network). */
  MQTT_URL: z.string().default("mqtt://mosquitto:1883"),
  MQTT_API_USERNAME: z.string().default("aero-api"),
  MQTT_API_PASSWORD: z.string().min(16),
  /** Broker address handed to DJI Pilot 2. The docs only list tcp:// and ws://. */
  MQTT_PUBLIC_URL: z.string().min(1),
  MQTT_DEVICE_TOKEN_TTL_HOURS: z.coerce.number().default(24),

  /** Media server addresses handed to the controller and to viewers. */
  MEDIA_WHIP_BASE_URL: z.string().min(1),
  MEDIA_RTMP_BASE_URL: z.string().min(1),
  MEDIA_VIEW_BASE_URL: z.string().min(1),
  MEDIA_API_URL: z.string().default("http://mediamtx:9997"),
  VIEW_TOKEN_TTL_SECONDS: z.coerce.number().default(600),

  /** Issued at developer.dji.com for the Cloud API app. */
  DJI_APP_ID: z.string().default(""),
  DJI_APP_KEY: z.string().default(""),
  DJI_APP_LICENSE: z.string().default(""),
  PLATFORM_NAME: z.string().default("Aero Guardian"),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`);
    throw new Error(`Invalid environment:\n${issues.join("\n")}`);
  }
  return parsed.data;
}
