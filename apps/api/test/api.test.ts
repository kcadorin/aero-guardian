import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedCompany, startApp, startDb, type TestEnv } from "./helpers/env.js";

let env: TestEnv;
let app: Awaited<ReturnType<typeof startApp>>;
let a: Awaited<ReturnType<typeof seedCompany>>;
let b: Awaited<ReturnType<typeof seedCompany>>;

const GW_A = "RCAAAA000001";
const AC_A = "ACAAAA000001";
const GW_B = "RCBBBB000001";

async function login(email: string, password: string) {
  const res = await app.publicApp.inject({
    method: "POST",
    url: "/auth/login",
    payload: { email, password },
  });
  const cookie = res.cookies.find((c) => c.name === "ag_session");
  return { res, cookies: cookie ? { ag_session: cookie.value } : {} };
}

const sessionCache = new Map<string, Record<string, string>>();

/** Logs in once per user; login itself is rate limited. */
async function session(user: { email: string }, password: string) {
  let cookies = sessionCache.get(user.email);
  if (!cookies) {
    cookies = (await login(user.email, password)).cookies;
    sessionCache.set(user.email, cookies);
  }
  return { cookies };
}

function internal(url: string, payload: object) {
  return app.internalApp.inject({ method: "POST", url, payload });
}

beforeAll(async () => {
  env = await startDb();
  app = await startApp(env.db);
  a = await seedCompany(env.db, "Alfa");
  b = await seedCompany(env.db, "Beta");
});

afterAll(async () => {
  await app?.publicApp.close();
  await app?.internalApp.close();
  await env?.stop();
});

describe("auth", () => {
  it("logs in, reads the session and logs out", async () => {
    const { res, cookies } = await login(a.pilot.email, a.password);
    expect(res.statusCode).toBe(200);
    expect(res.json().user).toMatchObject({ role: "pilot", companyId: a.company.id });
    expect(res.json().user.passwordHash).toBeUndefined();

    const me = await app.publicApp.inject({ url: "/auth/me", cookies });
    expect(me.json().user.email).toBe(a.pilot.email);

    await app.publicApp.inject({ method: "POST", url: "/auth/logout", cookies });
    const after = await app.publicApp.inject({ url: "/auth/me", cookies });
    expect(after.statusCode).toBe(401);
  });

  it("rejects a wrong password and an unknown e-mail the same way", async () => {
    const wrong = await login(a.pilot.email, "nope-nope-nope");
    const unknown = await login("ghost@example.com", "nope-nope-nope");
    expect(wrong.res.statusCode).toBe(401);
    expect(unknown.res.statusCode).toBe(401);
    expect(wrong.res.json()).toEqual(unknown.res.json());
  });

  it("sets an httpOnly SameSite=Lax cookie", async () => {
    const { res } = await login(a.pilot.email, a.password);
    const cookie = res.cookies.find((c) => c.name === "ag_session");
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: "Lax", path: "/" });
  });

  it("refuses state changes from a foreign origin", async () => {
    const res = await app.publicApp.inject({
      method: "POST",
      url: "/auth/login",
      headers: { origin: "https://evil.example" },
      payload: { email: a.pilot.email, password: a.password },
    });
    expect(res.statusCode).toBe(403);
  });

  it("does not expose internal callbacks on the public listener", async () => {
    const res = await app.publicApp.inject({
      method: "POST",
      url: "/internal/mqtt/user",
      payload: { username: "aero-api", password: "api-broker-password-123" },
    });
    expect(res.statusCode).toBe(404);
  });
});

describe("pilot bootstrap and broker access", () => {
  let mqttPassword: string;

  it("requires a pilot or company admin", async () => {
    const anon = await app.publicApp.inject({
      method: "POST",
      url: "/pilot/bootstrap",
      payload: { gatewaySn: GW_A },
    });
    expect(anon.statusCode).toBe(401);
    const { cookies } = await session(a.client, a.password);
    const client = await app.publicApp.inject({
      method: "POST",
      url: "/pilot/bootstrap",
      cookies,
      payload: { gatewaySn: GW_A },
    });
    expect(client.statusCode).toBe(403);
  });

  it("returns the DJI license and broker credentials for the controller", async () => {
    const { cookies } = await session(a.pilot, a.password);
    const res = await app.publicApp.inject({
      method: "POST",
      url: "/pilot/bootstrap",
      cookies,
      payload: { gatewaySn: GW_A, aircraftSn: AC_A },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    const cfg = await app.publicApp.inject({ url: "/pilot/config", cookies });
    expect(cfg.json().dji).toEqual({ appId: "123", appKey: "key", license: "license" });
    expect(cfg.json().platform).toMatchObject({ workspaceId: a.company.id, workspaceName: "Alfa" });
    expect((await app.publicApp.inject({ url: "/pilot/config" })).statusCode).toBe(401);
    expect(body.mqtt).toMatchObject({ host: "tcp://mqtt.test:1883", username: GW_A });
    mqttPassword = body.mqtt.password;
    expect(mqttPassword.length).toBeGreaterThan(30);
  });

  it("lets the controller into the broker only with the issued password", async () => {
    const ok = await internal("/internal/mqtt/user", { username: GW_A, password: mqttPassword });
    const bad = await internal("/internal/mqtt/user", { username: GW_A, password: "guess" });
    const aircraft = await internal("/internal/mqtt/user", {
      username: AC_A,
      password: mqttPassword,
    });
    expect([ok.statusCode, bad.statusCode, aircraft.statusCode]).toEqual([200, 401, 401]);
  });

  it("invalidates the previous password when bootstrap runs again", async () => {
    const { cookies } = await session(a.pilot, a.password);
    const res = await app.publicApp.inject({
      method: "POST",
      url: "/pilot/bootstrap",
      cookies,
      payload: { gatewaySn: GW_A, aircraftSn: AC_A },
    });
    const old = await internal("/internal/mqtt/user", { username: GW_A, password: mqttPassword });
    expect(old.statusCode).toBe(401);
    mqttPassword = res.json().mqtt.password;
    const fresh = await internal("/internal/mqtt/user", { username: GW_A, password: mqttPassword });
    expect(fresh.statusCode).toBe(200);
  });

  it("scopes broker topics to the controller and its aircraft", async () => {
    const acl = (username: string, topic: string) =>
      internal("/internal/mqtt/acl", { username, topic, acc: 2, clientid: "c" }).then(
        (r) => r.statusCode,
      );
    expect(await acl(GW_A, `thing/product/${GW_A}/state`)).toBe(200);
    expect(await acl(GW_A, `thing/product/${AC_A}/osd`)).toBe(200);
    expect(await acl(GW_A, `thing/product/${GW_B}/services`)).toBe(403);
    expect(await acl(GW_A, "thing/product/+/osd")).toBe(403);
    expect(await acl("aero-api", "thing/product/+/osd")).toBe(200);
  });

  it("treats only the API account as broker superuser", async () => {
    const api = await internal("/internal/mqtt/superuser", { username: "aero-api" });
    const dev = await internal("/internal/mqtt/superuser", { username: GW_A });
    expect([api.statusCode, dev.statusCode]).toEqual([200, 403]);
    const login = await internal("/internal/mqtt/user", {
      username: "aero-api",
      password: "api-broker-password-123",
    });
    const wrong = await internal("/internal/mqtt/user", { username: "aero-api", password: "x" });
    expect([login.statusCode, wrong.statusCode]).toEqual([200, 401]);
  });

  it("refuses hardware that belongs to another company", async () => {
    const { cookies } = await session(b.pilot, b.password);
    const stolen = await app.publicApp.inject({
      method: "POST",
      url: "/pilot/bootstrap",
      cookies,
      payload: { gatewaySn: GW_A },
    });
    expect(stolen.statusCode).toBe(409);
    const stolenAircraft = await app.publicApp.inject({
      method: "POST",
      url: "/pilot/bootstrap",
      cookies,
      payload: { gatewaySn: GW_B, aircraftSn: AC_A },
    });
    expect(stolenAircraft.statusCode).toBe(409);
    // The rightful owner's password still works.
    const ok = await internal("/internal/mqtt/user", { username: GW_A, password: mqttPassword });
    expect(ok.statusCode).toBe(200);
  });

  it("pairs and unpairs aircraft from update_topo, never across companies", async () => {
    const { cookies } = await session(b.pilot, b.password);
    await app.publicApp.inject({
      method: "POST",
      url: "/pilot/bootstrap",
      cookies,
      payload: { gatewaySn: GW_B },
    });
    // Beta's controller claims Alfa's aircraft plus a new one of its own.
    await app.devices.applyTopology(GW_B, [{ sn: AC_A }, { sn: "ACBBBB000001" }]);
    expect([...(await app.devices.allowedSns(GW_B))].sort()).toEqual(["ACBBBB000001", GW_B]);
    expect(await app.devices.allowedSns(GW_A)).toContain(AC_A);

    await app.devices.applyTopology(GW_B, []);
    expect([...(await app.devices.allowedSns(GW_B))]).toEqual([GW_B]);
  });
});

describe("transmission test", () => {
  const capacity = {
    live_capacity: {
      device_list: [
        {
          sn: AC_A,
          camera_list: [{ camera_index: "99-0-0", video_list: [{ video_index: "normal-0" }] }],
        },
      ],
    },
  };

  it("hides another company's controller", async () => {
    const { cookies } = await session(b.pilot, b.password);
    const res = await app.publicApp.inject({ url: `/devices/${GW_A}/telemetry`, cookies });
    expect(res.statusCode).toBe(404);
    const start = await app.publicApp.inject({
      method: "POST",
      url: `/devices/${GW_A}/live/start`,
      cookies,
      payload: {},
    });
    expect(start.statusCode).toBe(404);
    expect(app.mqtt.published.filter((p) => p.body.method === "live_start_push")).toEqual([]);
  });

  it("answers 409 when the controller has reported no video source", async () => {
    const { cookies } = await session(a.pilot, a.password);
    const res = await app.publicApp.inject({
      method: "POST",
      url: `/devices/${GW_A}/live/start`,
      cookies,
      payload: {},
    });
    expect(res.statusCode).toBe(409);
  });

  it("sends live_start_push with a WHIP url the media server will accept", async () => {
    const { cookies } = await session(a.pilot, a.password);
    app.mqtt.deliver(`thing/product/${GW_A}/state`, { data: capacity });

    const pending = app.publicApp
      .inject({
        method: "POST",
        url: `/devices/${GW_A}/live/start`,
        cookies,
        payload: { protocol: "whip", quality: "hd" },
      })
      .then((r) => r);
    const sent = await waitFor(() =>
      app.mqtt.published.find((p) => p.body.method === "live_start_push"),
    );
    expect(sent.topic).toBe(`thing/product/${GW_A}/services`);
    expect(sent.body.data).toMatchObject({
      url_type: 4,
      video_id: `${AC_A}/99-0-0/normal-0`,
      video_quality: 3,
    });
    app.mqtt.deliver(`thing/product/${GW_A}/services_reply`, {
      tid: sent.body.tid,
      data: { result: 0 },
    });

    const res = await pending;
    expect(res.statusCode).toBe(200);

    const publishUrl = new URL(sent.body.data.url);
    expect(publishUrl.pathname).toBe(`/test/${GW_A}/whip`);
    const mediaAuth = (action: string, path: string, query: string) =>
      internal("/internal/media/auth", { action, path, query, protocol: "webrtc" }).then(
        (r) => r.statusCode,
      );

    const pubQuery = publishUrl.search.slice(1);
    expect(await mediaAuth("publish", `test/${GW_A}`, pubQuery)).toBe(200);
    expect(await mediaAuth("publish", `test/${GW_B}`, pubQuery)).toBe(401);
    expect(await mediaAuth("read", `test/${GW_A}`, pubQuery)).toBe(401);

    const viewQuery = new URL(res.json().viewUrl).search.slice(1);
    expect(await mediaAuth("read", `test/${GW_A}`, viewQuery)).toBe(200);
    expect(await mediaAuth("publish", `test/${GW_A}`, viewQuery)).toBe(401);
    expect(await mediaAuth("read", `test/${GW_A}`, "token=forged.deadbeef")).toBe(401);
    expect(await mediaAuth("read", `test/${GW_A}`, "")).toBe(401);
    expect(await mediaAuth("api", "", "")).toBe(401);
  });

  it("uses url_type 1 for RTMP and reports a controller error as 502", async () => {
    const { cookies } = await session(a.pilot, a.password);
    const before = app.mqtt.published.length;
    const pending = app.publicApp
      .inject({
        method: "POST",
        url: `/devices/${GW_A}/live/start`,
        cookies,
        payload: { protocol: "rtmp" },
      })
      .then((r) => r);
    const sent = await waitFor(() =>
      app.mqtt.published.slice(before).find((p) => p.body.method === "live_start_push"),
    );
    expect(sent.body.data.url_type).toBe(1);
    expect(sent.body.data.url).toMatch(
      new RegExp(`^rtmp://media\\.test:1935/test/${GW_A}\\?token=`),
    );
    app.mqtt.deliver(`thing/product/${GW_A}/services_reply`, {
      tid: sent.body.tid,
      data: { result: 513003 },
    });
    const res = await pending;
    expect(res.statusCode).toBe(502);
    expect(res.json().error).toBe("live_start_failed");
  });
});

describe("login rate limit", () => {
  it("answers 429 after too many attempts from one address", async () => {
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) {
      codes.push((await login("ghost@example.com", "nope-nope-nope")).res.statusCode);
    }
    expect(codes.at(-1)).toBe(429);
    expect(codes).toContain(401);
  });
});

async function waitFor<T>(probe: () => T | undefined, timeoutMs = 3000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = probe();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error("waitFor timed out");
    await new Promise((r) => setTimeout(r, 10));
  }
}
