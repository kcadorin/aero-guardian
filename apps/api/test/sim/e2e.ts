/**
 * End-to-end check against a running compose stack (see infra/compose).
 * Drives the simulated controller through the real broker, API, media server
 * and proxy, for both WHIP and RTMP.
 *
 *   SIM_EMAIL=... SIM_PASSWORD=... pnpm --filter @aero/api e2e
 */
import assert from "node:assert/strict";
import { startSim } from "./pilot-sim.js";

const domain = process.env.E2E_DOMAIN ?? "localhost";
const scheme = process.env.E2E_SCHEME ?? "http";
const apiUrl = `${scheme}://pilot.${domain}/api`;
const hlsUrl = `${scheme}://hls.${domain}`;
const gatewaySn = process.env.SIM_GATEWAY_SN ?? "SIMRC0000001";
const aircraftSn = process.env.SIM_AIRCRAFT_SN ?? "SIMAC0000001";
const email = process.env.SIM_EMAIL;
const password = process.env.SIM_PASSWORD;
if (!email || !password) throw new Error("SIM_EMAIL and SIM_PASSWORD are required");

const step = (msg: string) => console.log(`\n== ${msg}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until<T>(
  what: string,
  probe: () => Promise<T | undefined>,
  timeoutMs = 30_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe().catch(() => undefined);
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(500);
  }
}

step("health");
const health = await fetch(`${apiUrl}/healthz`);
console.log(await health.json());
assert.equal(health.status, 200, "stack is not healthy");

step("controller attaches");
const sim = await startSim({
  apiUrl,
  email,
  password,
  gatewaySn,
  aircraftSn,
  log: (m, d) => console.log("  sim:", m, d ?? ""),
});
const api = async (path: string, body?: unknown) => {
  const res = await fetch(`${apiUrl}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { cookie: sim.cookie, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as any };
};

try {
  sim.setModeCode(3);
  const telemetry = await until("telemetry and video sources", async () => {
    const t = await api(`/devices/${gatewaySn}/telemetry`);
    return t.body.videoSources?.length === 2 && t.body.aircraft?.osd?.mode_code === 3
      ? t.body
      : undefined;
  });
  console.log(
    "  video sources:",
    telemetry.videoSources.map((s: any) => s.videoId),
  );
  const devices = await api("/devices");
  const aircraft = devices.body.devices.find((d: any) => d.sn === aircraftSn);
  assert.equal(aircraft?.gatewaySn, gatewaySn, "aircraft was not paired from update_topo");

  step("broker refuses the controller a foreign topic");
  // mqtt.js rejects when the broker answers a subscription with 0x80 (refused).
  const refusal = await sim.client.subscribeAsync("thing/product/OTHERRC00001/services").then(
    () => null,
    (err: { packet?: { granted?: number[] } }) => err.packet?.granted ?? [],
  );
  assert.deepEqual(refusal, [128], "subscription to a foreign SN should be refused");
  console.log("  refused");

  for (const protocol of ["whip", "rtmp"] as const) {
    step(`live over ${protocol}`);
    const start = await api(`/devices/${gatewaySn}/live/start`, { protocol, quality: "hd" });
    assert.equal(start.status, 200, JSON.stringify(start.body));
    const token = new URL(start.body.viewUrl).searchParams.get("token");
    const path = `test/${gatewaySn}`;

    const playlist = await until(
      `${protocol} stream readable over HLS`,
      async () => {
        const res = await fetch(`${hlsUrl}/${path}/index.m3u8?token=${token}`);
        return res.ok ? await res.text() : undefined;
      },
      45_000,
    );
    assert.match(playlist, /#EXTM3U/);
    console.log("  playlist ok,", playlist.split("\n").length, "lines");
    assert.equal(sim.streaming(), true);

    const noToken = await fetch(`${hlsUrl}/${path}/index.m3u8`);
    assert.equal(noToken.status, 401, "reading without a token must be refused");
    const forged = await fetch(`${hlsUrl}/${path}/index.m3u8?token=forged.00`);
    assert.equal(forged.status, 401, "reading with a forged token must be refused");
    console.log("  unauthenticated readers refused");

    const stop = await api(`/devices/${gatewaySn}/live/stop`, { videoId: start.body.videoId });
    assert.equal(stop.status, 200, JSON.stringify(stop.body));
    await until("publisher to stop", async () => (sim.streaming() ? undefined : true), 10_000);
    console.log("  stopped");
    await sleep(1500);
  }

  step("all checks passed");
} finally {
  await sim.stop();
}
