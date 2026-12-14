/**
 * Stand-in for a DJI RC Plus 2 running Pilot 2, for exercising the platform
 * without hardware. It does what the webview page and the controller do:
 * logs in as a pilot, registers the controller, connects to the broker with
 * the issued credentials, reports topology, live capacity and telemetry, and
 * answers live_start_push / live_stop_push by publishing a test pattern with
 * ffmpeg to the URL the cloud sent.
 *
 * It mirrors the documented protocol, not the real firmware. Passing against
 * the simulator does not replace the hardware spike.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import mqtt, { type MqttClient } from "mqtt";

export interface SimOptions {
  /** Base URL of the API as the webview sees it, e.g. http://pilot.localhost/api */
  apiUrl: string;
  email: string;
  password: string;
  gatewaySn: string;
  aircraftSn: string;
  /** Overrides the broker address returned by the API. */
  mqttUrl?: string;
  log?: (msg: string, detail?: unknown) => void;
}

export interface Sim {
  client: MqttClient;
  cookie: string;
  /** Flight mode reported in the aircraft OSD. 0 = standby. */
  setModeCode(code: number): void;
  streaming(): boolean;
  stop(): Promise<void>;
}

export async function startSim(opts: SimOptions): Promise<Sim> {
  const log = opts.log ?? (() => {});
  const { gatewaySn, aircraftSn } = opts;

  const login = await fetch(`${opts.apiUrl}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: opts.email, password: opts.password }),
  });
  if (!login.ok) throw new Error(`login failed: ${login.status} ${await login.text()}`);
  const cookie = (login.headers.getSetCookie()[0] ?? "").split(";")[0] ?? "";

  const call = async (path: string, body?: unknown) => {
    const res = await fetch(`${opts.apiUrl}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { cookie, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
    return (await res.json()) as any;
  };

  const config = await call("/pilot/config");
  log("license received", { appId: config.dji.appId, workspace: config.platform.workspaceName });
  const boot = await call("/pilot/bootstrap", { gatewaySn, aircraftSn });

  const brokerUrl = (opts.mqttUrl ?? boot.mqtt.host).replace(/^tcp:/, "mqtt:");
  const client = await mqtt.connectAsync(brokerUrl, {
    username: boot.mqtt.username,
    password: boot.mqtt.password,
    clientId: `sim-${gatewaySn}`,
    reconnectPeriod: 1000,
  });
  log("broker connected", brokerUrl);

  const envelope = (method: string | undefined, data: object) => ({
    tid: randomUUID(),
    bid: randomUUID(),
    timestamp: Date.now(),
    gateway: gatewaySn,
    ...(method ? { method } : {}),
    data,
  });
  const publish = (topic: string, body: object) =>
    client.publishAsync(topic, JSON.stringify(body), { qos: 1 });

  await client.subscribeAsync([
    `thing/product/${gatewaySn}/services`,
    `sys/product/${gatewaySn}/status_reply`,
  ]);

  await publish(
    `sys/product/${gatewaySn}/status`,
    envelope("update_topo", {
      type: 174,
      sub_type: 0,
      sub_devices: [{ sn: aircraftSn, type: 100, sub_type: 1, index: "A" }],
    }),
  );

  const cameraIndex = "99-0-0";
  await publish(
    `thing/product/${gatewaySn}/state`,
    envelope(undefined, {
      live_capacity: {
        available_video_number: 2,
        device_list: [
          {
            sn: aircraftSn,
            available_video_number: 2,
            camera_list: [
              {
                camera_index: cameraIndex,
                video_list: [
                  { video_index: "normal-0", video_type: "wide" },
                  { video_index: "normal-1", video_type: "ir" },
                ],
              },
            ],
          },
        ],
      },
    }),
  );

  let modeCode = 0;
  const osd = setInterval(() => {
    void publish(
      `thing/product/${aircraftSn}/osd`,
      envelope(undefined, {
        mode_code: modeCode,
        latitude: -23.5613,
        longitude: -46.6565,
        height: 60,
      }),
    ).catch(() => {});
  }, 1000);

  let ffmpeg: ChildProcess | null = null;
  const stopFfmpeg = () => {
    ffmpeg?.kill("SIGTERM");
    ffmpeg = null;
  };

  client.on("message", (topic, payload) => {
    if (!topic.endsWith("/services")) return;
    const msg = JSON.parse(payload.toString()) as {
      tid: string;
      bid: string;
      method: string;
      data: any;
    };
    let result = 0;
    if (msg.method === "live_start_push") {
      stopFfmpeg();
      log("live_start_push", { url_type: msg.data.url_type, video_id: msg.data.video_id });
      ffmpeg = startFfmpeg(msg.data.url_type, msg.data.url, log);
      if (!ffmpeg) result = 513003;
    } else if (msg.method === "live_stop_push") {
      log("live_stop_push", msg.data.video_id);
      stopFfmpeg();
    } else {
      result = 314000;
    }
    void publish(`thing/product/${gatewaySn}/services_reply`, {
      tid: msg.tid,
      bid: msg.bid,
      timestamp: Date.now(),
      method: msg.method,
      data: { result },
    });
  });

  return {
    client,
    cookie,
    setModeCode(code) {
      modeCode = code;
    },
    streaming: () => ffmpeg !== null && ffmpeg.exitCode === null,
    async stop() {
      clearInterval(osd);
      stopFfmpeg();
      await client.endAsync();
    },
  };
}

function startFfmpeg(
  urlType: number,
  url: string,
  log: (msg: string, detail?: unknown) => void,
): ChildProcess | null {
  const source = [
    "-hide_banner",
    "-loglevel",
    "warning",
    "-re",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=1280x720:rate=30",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:sample_rate=48000",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-tune",
    "zerolatency",
    "-profile:v",
    "baseline",
    "-pix_fmt",
    "yuv420p",
    "-g",
    "30",
    "-b:v",
    "1500k",
  ];
  let sink: string[];
  if (urlType === 4) sink = ["-c:a", "libopus", "-ac", "2", "-b:a", "64k", "-f", "whip", url];
  else if (urlType === 1) sink = ["-c:a", "aac", "-b:a", "64k", "-f", "flv", url];
  else return null;

  const child = spawn("ffmpeg", [...source, ...sink], { stdio: ["ignore", "ignore", "pipe"] });
  child.stderr?.on("data", (d: Buffer) => log("ffmpeg", d.toString().trim()));
  child.on("exit", (code) => log("ffmpeg exited", code));
  return child;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const env = (name: string, fallback?: string) => {
    const value = process.env[name] ?? fallback;
    if (!value) {
      console.error(`${name} is required`);
      process.exit(1);
    }
    return value;
  };
  const sim = await startSim({
    apiUrl: env("SIM_API_URL", "http://pilot.localhost/api"),
    email: env("SIM_EMAIL"),
    password: env("SIM_PASSWORD"),
    gatewaySn: env("SIM_GATEWAY_SN", "SIMRC0000001"),
    aircraftSn: env("SIM_AIRCRAFT_SN", "SIMAC0000001"),
    log: (msg, detail) => console.log(new Date().toISOString(), msg, detail ?? ""),
  });
  console.log("simulator running; Ctrl+C to stop");
  process.on("SIGINT", () => void sim.stop().then(() => process.exit(0)));
}
