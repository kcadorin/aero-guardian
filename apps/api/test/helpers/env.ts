import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { buildApp } from "../../src/app.js";
import { loadConfig } from "../../src/config.js";
import { createDb, type Db } from "../../src/db/client.js";
import { runMigrations } from "../../src/db/migrate.js";
import { companies, users } from "../../src/db/schema.js";
import { DjiGateway } from "../../src/dji/gateway.js";
import { hashPassword } from "../../src/modules/auth/service.js";
import { FakeMqtt, silentLog } from "./fake-mqtt.js";

const APP_PASSWORD = "app-test-password";

export interface TestEnv {
  db: Db;
  ownerUrl: string;
  stop(): Promise<void>;
}

/** Real Postgres with migrations applied; the returned db connects as aero_app. */
export async function startDb(): Promise<TestEnv> {
  const pg: StartedPostgreSqlContainer = await new PostgreSqlContainer(
    "postgres:17-alpine",
  ).start();
  const ownerUrl = pg.getConnectionUri();
  await runMigrations(ownerUrl, APP_PASSWORD);
  const appUrl = new URL(ownerUrl);
  appUrl.username = "aero_app";
  appUrl.password = APP_PASSWORD;
  const db = createDb(appUrl.toString(), { max: 4 });
  return {
    db,
    ownerUrl,
    async stop() {
      await db.close();
      await pg.stop();
    },
  };
}

export function testConfig(databaseUrl = "postgres://unused") {
  return loadConfig({
    NODE_ENV: "test",
    DATABASE_URL: databaseUrl,
    COOKIE_SECURE: "false",
    WEB_ORIGINS: "http://app.test",
    CPF_ENC_KEY: "11".repeat(32),
    TOKEN_HMAC_KEY: "22".repeat(32),
    MQTT_API_PASSWORD: "api-broker-password-123",
    MQTT_PUBLIC_URL: "tcp://mqtt.test:1883",
    MEDIA_WHIP_BASE_URL: "https://media.test",
    MEDIA_RTMP_BASE_URL: "rtmp://media.test:1935",
    MEDIA_VIEW_BASE_URL: "https://media.test",
    MEDIA_API_URL: "http://127.0.0.1:1",
    DJI_APP_ID: "123",
    DJI_APP_KEY: "key",
    DJI_APP_LICENSE: "license",
  });
}

export async function startApp(db: Db) {
  const mqtt = new FakeMqtt();
  const dji = new DjiGateway(mqtt.asClient(), silentLog);
  const built = await buildApp({ config: testConfig(), db, dji, logger: false });
  await built.publicApp.ready();
  await built.internalApp.ready();
  return { ...built, mqtt, dji };
}

let counter = 0;

/** Creates a company with an admin, a pilot and a client. All share one password. */
export async function seedCompany(db: Db, name: string, password = "correct-horse-battery") {
  const n = ++counter;
  const passwordHash = await hashPassword(password);
  return db.asSystem(async (tx) => {
    const [company] = await tx.insert(companies).values({ name }).returning();
    if (!company) throw new Error("no company");
    const mk = (role: "company_admin" | "pilot" | "client") => ({
      companyId: company.id,
      role,
      email: `${role}${n}@example.com`,
      passwordHash,
      name: `${role} ${n}`,
    });
    const rows = await tx
      .insert(users)
      .values([mk("company_admin"), mk("pilot"), mk("client")])
      .returning();
    const by = (role: string) => {
      const u = rows.find((r) => r.role === role);
      if (!u) throw new Error(`no ${role}`);
      return u;
    };
    return {
      company,
      admin: by("company_admin"),
      pilot: by("pilot"),
      client: by("client"),
      password,
    };
  });
}
