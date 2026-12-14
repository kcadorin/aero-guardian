import "@fontsource-variable/bricolage-grotesque/wdth.css";
import "@fontsource/b612/400.css";
import "@fontsource/b612/700.css";
import "./style.css";
import { type Bridge, getBridge } from "./bridge";

const API = import.meta.env.VITE_API_URL ?? "/api";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const logEl = $<HTMLPreElement>("log");

function log(message: string, detail?: unknown): void {
  const time = new Date().toLocaleTimeString("pt-BR");
  const extra =
    detail === undefined ? "" : ` ${typeof detail === "string" ? detail : JSON.stringify(detail)}`;
  logEl.textContent = `${time} ${message}${extra}\n${logEl.textContent ?? ""}`.slice(0, 20_000);
}

function setStatus(id: string, text: string, ok?: boolean): void {
  const el = $(id);
  el.textContent = text;
  el.className = ok === undefined ? "" : ok ? "ok" : "bad";
}

class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function api<T>(path: string, body?: unknown): Promise<T> {
  const init: RequestInit = { credentials: "include" };
  if (body !== undefined) {
    init.method = "POST";
    init.headers = { "content-type": "application/json" };
    init.body = JSON.stringify(body);
  }
  const res = await fetch(`${API}${path}`, init);
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new ApiError(
      res.status,
      String(data.error ?? res.status),
      String(data.message ?? data.error ?? res.statusText),
    );
  }
  return data as T;
}

interface PilotConfig {
  dji: { appId: string; appKey: string; license: string };
  platform: { name: string; workspaceId: string; workspaceName: string };
}
interface Bootstrap {
  mqtt: { host: string; username: string; password: string };
}
interface VideoSource {
  videoId: string;
  sn: string;
  videoType?: string;
}
interface TelemetryView {
  brokerConnected: boolean;
  gateway: { stateAt: number | null } | null;
  aircraft: { osd: Record<string, unknown>; osdAt: number | null } | null;
  videoSources: VideoSource[];
}

let gatewaySn = "";
let activeVideoId: string | null = null;

// Pilot 2 calls these by name with a status argument.
Object.assign(window, {
  agOnCloud(connected: unknown) {
    const ok = connected === true || connected === "true";
    setStatus("s-mqtt", ok ? "conectado" : "desconectado", ok);
    log("nuvem (MQTT)", String(connected));
  },
  agOnLive(status: unknown) {
    setStatus("s-live", typeof status === "string" ? status : JSON.stringify(status));
  },
});

async function attach(bridge: Bridge): Promise<void> {
  const config = await api<PilotConfig>("/pilot/config");
  const verified = bridge.verifyLicense(config.dji.appId, config.dji.appKey, config.dji.license);
  setStatus("s-license", verified ? "verificada" : "recusada", verified);
  if (!verified) throw new Error("A licença DJI foi recusada. Confira App ID, App Key e License.");

  bridge.setWorkspace(
    config.platform.workspaceId,
    config.platform.name,
    config.platform.workspaceName,
  );
  gatewaySn = bridge.gatewaySn();
  const aircraftSn = bridge.aircraftSn();
  setStatus("s-gateway", gatewaySn);
  setStatus("s-aircraft", aircraftSn ?? "não conectada");

  const boot = await api<Bootstrap>(
    "/pilot/bootstrap",
    aircraftSn ? { gatewaySn, aircraftSn } : { gatewaySn },
  );
  bridge.connectCloud(boot.mqtt.host, boot.mqtt.username, boot.mqtt.password, "agOnCloud");
  bridge.enableLiveOnDemand("agOnLive");
  setStatus("s-mqtt", bridge.mock ? "simulado" : "conectando…");
  log("controle registrado", { gatewaySn, aircraftSn, broker: boot.mqtt.host });
}

async function refreshTelemetry(): Promise<void> {
  if (!gatewaySn) return;
  try {
    const t = await api<TelemetryView>(`/devices/${gatewaySn}/telemetry`);
    const mode = t.aircraft?.osd.mode_code;
    const age = t.aircraft?.osdAt ? Math.round((Date.now() - t.aircraft.osdAt) / 1000) : null;
    setStatus(
      "s-mode",
      mode === undefined ? "sem telemetria" : `mode_code ${String(mode)} (há ${age}s)`,
    );

    const select = $<HTMLSelectElement>("source");
    const current = [...select.options].map((o) => o.value).join("|");
    const next = t.videoSources.map((s) => s.videoId).join("|");
    if (current !== next) {
      select.replaceChildren(
        ...t.videoSources.map(
          (s) => new Option(`${s.videoType ?? "vídeo"} (${s.videoId})`, s.videoId),
        ),
      );
    }
  } catch (err) {
    setStatus("s-mode", `erro: ${(err as Error).message}`, false);
  }
}

async function startLive(protocol: "whip" | "rtmp"): Promise<void> {
  const videoId = $<HTMLSelectElement>("source").value || undefined;
  try {
    const res = await api<{ videoId: string; viewUrl: string }>(
      `/devices/${gatewaySn}/live/start`,
      {
        protocol,
        ...(videoId ? { videoId } : {}),
      },
    );
    activeVideoId = res.videoId;
    const link = Object.assign(document.createElement("a"), {
      href: res.viewUrl,
      textContent: "Abrir visualização",
      target: "_blank",
    });
    $("view").replaceChildren(link);
    log(`transmissão ${protocol} iniciada`, res.videoId);
  } catch (err) {
    log(`falha ao iniciar ${protocol}`, (err as Error).message);
  }
}

async function stopLive(): Promise<void> {
  const videoId = activeVideoId ?? $<HTMLSelectElement>("source").value;
  if (!videoId) return;
  try {
    await api(`/devices/${gatewaySn}/live/stop`, { videoId });
    activeVideoId = null;
    $("view").replaceChildren();
    log("transmissão parada");
  } catch (err) {
    log("falha ao parar", (err as Error).message);
  }
}

async function showPanel(): Promise<void> {
  $("login").hidden = true;
  $("panel").hidden = false;
  const bridge = getBridge();
  if (!bridge) {
    log("Esta página deve ser aberta dentro do DJI Pilot 2 (ou com ?mock= no navegador).");
    return;
  }
  try {
    await attach(bridge);
  } catch (err) {
    log("falha ao registrar o controle", (err as Error).message);
    return;
  }
  void refreshTelemetry();
  setInterval(() => void refreshTelemetry(), 2000);
}

async function init(): Promise<void> {
  $("start-whip").addEventListener("click", () => void startLive("whip"));
  $("start-rtmp").addEventListener("click", () => void startLive("rtmp"));
  $("stop").addEventListener("click", () => void stopLive());
  $("logout").addEventListener("click", async () => {
    await api("/auth/logout", {}).catch(() => {});
    location.reload();
  });

  const form = $<HTMLFormElement>("login");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    try {
      await api("/auth/login", { email: data.get("email"), password: data.get("password") });
      await showPanel();
    } catch (err) {
      const e = err as ApiError;
      $("login-error").textContent =
        e.status === 401
          ? "E-mail ou senha incorretos."
          : e.status === 429
            ? "Muitas tentativas. Aguarde um minuto."
            : e.message;
    }
  });

  try {
    await api("/auth/me");
    await showPanel();
  } catch {
    form.hidden = false;
  }
}

void init();
