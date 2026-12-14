import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import type { MqttClient } from "mqtt";
import { parseTopic, SUBSCRIPTIONS, topics } from "./topics.js";

export interface Envelope {
  tid?: string;
  bid?: string;
  timestamp?: number;
  method?: string;
  gateway?: string;
  need_reply?: number;
  data?: Record<string, unknown>;
}

export interface SubDevice {
  sn: string;
  type?: number;
  sub_type?: number;
  index?: string;
}

export interface Telemetry {
  osd: Record<string, unknown>;
  state: Record<string, unknown>;
  osdAt: number | null;
  stateAt: number | null;
}

export interface Logger {
  info(obj: object, msg?: string): void;
  warn(obj: object, msg?: string): void;
  error(obj: object, msg?: string): void;
}

export class CommandError extends Error {
  constructor(
    readonly method: string,
    readonly result: number | "timeout" | "offline",
  ) {
    super(`${method} failed: ${result}`);
  }
}

interface Pending {
  method: string;
  resolve: (data: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

export interface DjiGatewayEvents {
  /** Controller reported the aircraft paired with it. Empty list means it went offline. */
  topology: [gatewaySn: string, subDevices: SubDevice[]];
  /** Any message from a device; used to track liveness. */
  seen: [sn: string];
  osd: [sn: string, data: Record<string, unknown>];
  state: [sn: string, data: Record<string, unknown>];
  event: [gatewaySn: string, method: string, data: Record<string, unknown>];
}

/**
 * Bridge between the MQTT broker and the rest of the API.
 *
 * Telemetry kept here is a cache of what devices last said. It is lost on
 * restart and rebuilt within seconds; nothing durable depends on it.
 */
export class DjiGateway extends EventEmitter<DjiGatewayEvents> {
  private readonly pending = new Map<string, Pending>();
  private readonly telemetry = new Map<string, Telemetry>();

  constructor(
    private readonly client: MqttClient,
    private readonly log: Logger,
  ) {
    super();
    client.on("connect", () => {
      client.subscribe([...SUBSCRIPTIONS], { qos: 1 }, (err) => {
        if (err) log.error({ err }, "mqtt subscribe failed");
        else log.info({}, "mqtt subscribed");
      });
    });
    client.on("message", (topic, payload) => this.onMessage(topic, payload));
    client.on("error", (err) => log.error({ err }, "mqtt error"));
  }

  get connected(): boolean {
    return this.client.connected;
  }

  getTelemetry(sn: string): Telemetry | undefined {
    return this.telemetry.get(sn);
  }

  /**
   * Sends a service call to a controller and waits for its reply, matched by
   * transaction id. Rejects with CommandError on a non-zero result or timeout.
   */
  command(
    gatewaySn: string,
    method: string,
    data: Record<string, unknown>,
    timeoutMs = 10_000,
  ): Promise<Record<string, unknown>> {
    if (!this.client.connected) return Promise.reject(new CommandError(method, "offline"));
    const tid = randomUUID();
    const message: Envelope = { tid, bid: randomUUID(), timestamp: Date.now(), method, data };

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(tid);
        reject(new CommandError(method, "timeout"));
      }, timeoutMs);
      this.pending.set(tid, { method, resolve, reject, timer });
      this.client.publish(
        topics.services(gatewaySn),
        JSON.stringify(message),
        { qos: 1 },
        (err) => {
          if (!err) return;
          clearTimeout(timer);
          this.pending.delete(tid);
          reject(err);
        },
      );
    });
  }

  close(): Promise<void> {
    for (const [tid, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(new CommandError(p.method, "offline"));
      this.pending.delete(tid);
    }
    return this.client.endAsync();
  }

  private onMessage(topic: string, payload: Buffer): void {
    const parsed = parseTopic(topic);
    if (!parsed) return;
    let msg: Envelope;
    try {
      msg = JSON.parse(payload.toString("utf8")) as Envelope;
    } catch {
      this.log.warn({ topic }, "mqtt payload is not JSON");
      return;
    }
    const data = msg.data ?? {};
    const { sn, channel } = parsed;
    this.emit("seen", sn);

    switch (channel) {
      case "osd": {
        const t = this.entry(sn);
        t.osd = data;
        t.osdAt = Date.now();
        this.emit("osd", sn, data);
        return;
      }
      case "state": {
        // State messages are partial: only the properties that changed.
        const t = this.entry(sn);
        t.state = { ...t.state, ...data };
        t.stateAt = Date.now();
        this.emit("state", sn, data);
        return;
      }
      case "services_reply":
        this.onServiceReply(msg);
        return;
      case "status":
        this.onStatus(sn, msg);
        return;
      case "events":
        if (msg.need_reply === 1) this.reply(topics.eventsReply(sn), msg);
        if (msg.method) this.emit("event", sn, msg.method, data);
        return;
      default:
        this.log.info({ topic, method: msg.method }, "mqtt message ignored");
    }
  }

  private onServiceReply(msg: Envelope): void {
    if (!msg.tid) return;
    const p = this.pending.get(msg.tid);
    if (!p) return;
    clearTimeout(p.timer);
    this.pending.delete(msg.tid);
    const data = msg.data ?? {};
    const result = typeof data.result === "number" ? data.result : 0;
    if (result === 0) p.resolve(data);
    else p.reject(new CommandError(p.method, result));
  }

  private onStatus(gatewaySn: string, msg: Envelope): void {
    if (msg.method !== "update_topo") return;
    const raw = msg.data?.sub_devices;
    const subDevices = Array.isArray(raw)
      ? raw.filter((d): d is SubDevice => typeof (d as SubDevice)?.sn === "string")
      : [];
    this.emit("topology", gatewaySn, subDevices);
    // The controller repeats update_topo until it is acknowledged.
    this.reply(topics.statusReply(gatewaySn), msg);
  }

  private reply(topic: string, msg: Envelope): void {
    const body: Envelope = {
      tid: msg.tid ?? randomUUID(),
      bid: msg.bid ?? randomUUID(),
      timestamp: Date.now(),
      data: { result: 0 },
    };
    if (msg.method) body.method = msg.method;
    this.client.publish(topic, JSON.stringify(body), { qos: 1 });
  }

  private entry(sn: string): Telemetry {
    let t = this.telemetry.get(sn);
    if (!t) {
      t = { osd: {}, state: {}, osdAt: null, stateAt: null };
      this.telemetry.set(sn, t);
    }
    return t;
  }
}
