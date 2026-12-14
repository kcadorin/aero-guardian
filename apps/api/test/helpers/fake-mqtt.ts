import { EventEmitter } from "node:events";
import type { MqttClient } from "mqtt";

/** In-memory stand-in for the broker connection. */
export class FakeMqtt extends EventEmitter {
  connected = true;
  published: { topic: string; body: Record<string, any> }[] = [];

  subscribe(_topics: unknown, _opts: unknown, cb?: (err: Error | null) => void) {
    cb?.(null);
    return this;
  }

  publish(topic: string, payload: string, _opts?: unknown, cb?: (err?: Error) => void) {
    this.published.push({ topic, body: JSON.parse(payload) });
    cb?.();
    return this;
  }

  async endAsync() {
    this.connected = false;
  }

  /** Simulates a message arriving from a device. */
  deliver(topic: string, body: object) {
    this.emit("message", topic, Buffer.from(JSON.stringify(body)));
  }

  asClient(): MqttClient {
    return this as unknown as MqttClient;
  }
}

export const silentLog = { info() {}, warn() {}, error() {} };
