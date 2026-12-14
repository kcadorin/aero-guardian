import { describe, expect, it } from "vitest";
import { CommandError, DjiGateway } from "../src/dji/gateway.js";
import { listVideoSources, pickVideoSource } from "../src/dji/live.js";
import { isTopicAllowed, parseTopic } from "../src/dji/topics.js";
import { FakeMqtt, silentLog } from "./helpers/fake-mqtt.js";

const GW = "RC0000000001";
const AC = "AC0000000001";

describe("topics", () => {
  it("parses thing and sys topics", () => {
    expect(parseTopic(`thing/product/${GW}/osd`)).toEqual({
      scope: "thing",
      sn: GW,
      channel: "osd",
    });
    expect(parseTopic(`sys/product/${GW}/status`)?.scope).toBe("sys");
    expect(parseTopic(`thing/product/${GW}/property/set`)?.channel).toBe("property/set");
  });

  it("rejects malformed topics and wildcards in the SN position", () => {
    expect(parseTopic("thing/product/+/osd")).toBeNull();
    expect(parseTopic("thing/product/#")).toBeNull();
    expect(parseTopic(`other/product/${GW}/osd`)).toBeNull();
    expect(parseTopic(`thing/product/${GW}`)).toBeNull();
  });

  it("allows a controller only its own and its paired aircraft's topics", () => {
    const allowed = new Set([GW, AC]);
    expect(isTopicAllowed(allowed, `thing/product/${GW}/services_reply`)).toBe(true);
    expect(isTopicAllowed(allowed, `thing/product/${AC}/osd`)).toBe(true);
    expect(isTopicAllowed(allowed, `sys/product/${GW}/status`)).toBe(true);
    expect(isTopicAllowed(allowed, "thing/product/RC9999999999/services")).toBe(false);
    expect(isTopicAllowed(allowed, "thing/product/+/osd")).toBe(false);
    expect(isTopicAllowed(allowed, "#")).toBe(false);
  });
});

describe("DjiGateway", () => {
  it("resolves a command when the matching reply arrives", async () => {
    const mqtt = new FakeMqtt();
    const gw = new DjiGateway(mqtt.asClient(), silentLog);
    const pending = gw.command(GW, "live_start_push", { url: "x" });
    const sent = mqtt.published[0];
    expect(sent?.topic).toBe(`thing/product/${GW}/services`);
    expect(sent?.body.method).toBe("live_start_push");

    mqtt.deliver(`thing/product/${GW}/services_reply`, {
      tid: "someone-else",
      data: { result: 0 },
    });
    mqtt.deliver(`thing/product/${GW}/services_reply`, {
      tid: sent?.body.tid,
      data: { result: 0 },
    });
    await expect(pending).resolves.toEqual({ result: 0 });
  });

  it("rejects on a non-zero result", async () => {
    const mqtt = new FakeMqtt();
    const gw = new DjiGateway(mqtt.asClient(), silentLog);
    const pending = gw.command(GW, "live_start_push", {});
    mqtt.deliver(`thing/product/${GW}/services_reply`, {
      tid: mqtt.published[0]?.body.tid,
      data: { result: 513003 },
    });
    await expect(pending).rejects.toMatchObject({ result: 513003 });
  });

  it("rejects on timeout and when the broker is offline", async () => {
    const mqtt = new FakeMqtt();
    const gw = new DjiGateway(mqtt.asClient(), silentLog);
    await expect(gw.command(GW, "live_stop_push", {}, 20)).rejects.toMatchObject({
      result: "timeout",
    });
    mqtt.connected = false;
    await expect(gw.command(GW, "live_stop_push", {})).rejects.toBeInstanceOf(CommandError);
  });

  it("acknowledges update_topo and emits the reported aircraft", () => {
    const mqtt = new FakeMqtt();
    const gw = new DjiGateway(mqtt.asClient(), silentLog);
    const seen: unknown[] = [];
    gw.on("topology", (sn, subs) => seen.push([sn, subs.map((s) => s.sn)]));
    mqtt.deliver(`sys/product/${GW}/status`, {
      tid: "t1",
      bid: "b1",
      method: "update_topo",
      data: { sub_devices: [{ sn: AC, type: 99 }, { nope: true }] },
    });
    expect(seen).toEqual([[GW, [AC]]]);
    const reply = mqtt.published[0];
    expect(reply?.topic).toBe(`sys/product/${GW}/status_reply`);
    expect(reply?.body).toMatchObject({
      tid: "t1",
      bid: "b1",
      method: "update_topo",
      data: { result: 0 },
    });
  });

  it("merges partial state and replaces osd", () => {
    const mqtt = new FakeMqtt();
    const gw = new DjiGateway(mqtt.asClient(), silentLog);
    mqtt.deliver(`thing/product/${GW}/state`, { data: { a: 1 } });
    mqtt.deliver(`thing/product/${GW}/state`, { data: { b: 2 } });
    mqtt.deliver(`thing/product/${AC}/osd`, { data: { mode_code: 0 } });
    mqtt.deliver(`thing/product/${AC}/osd`, { data: { mode_code: 3 } });
    expect(gw.getTelemetry(GW)?.state).toEqual({ a: 1, b: 2 });
    expect(gw.getTelemetry(AC)?.osd).toEqual({ mode_code: 3 });
  });

  it("survives non-JSON payloads", () => {
    const mqtt = new FakeMqtt();
    const gw = new DjiGateway(mqtt.asClient(), silentLog);
    mqtt.emit("message", `thing/product/${GW}/osd`, Buffer.from("not json"));
    expect(gw.getTelemetry(GW)).toBeUndefined();
  });
});

describe("live capacity", () => {
  const telemetry = {
    osd: {},
    osdAt: null,
    stateAt: 1,
    state: {
      live_capacity: {
        device_list: [
          {
            sn: GW,
            camera_list: [{ camera_index: "rc-0-0", video_list: [{ video_index: "normal-0" }] }],
          },
          {
            sn: AC,
            camera_list: [
              {
                camera_index: "99-0-0",
                video_list: [
                  { video_index: "normal-0", video_type: "wide" },
                  { video_index: "normal-1", video_type: "ir" },
                ],
              },
            ],
          },
        ],
      },
    },
  };

  it("lists every stream as a video id", () => {
    expect(listVideoSources(telemetry).map((s) => s.videoId)).toEqual([
      `${GW}/rc-0-0/normal-0`,
      `${AC}/99-0-0/normal-0`,
      `${AC}/99-0-0/normal-1`,
    ]);
    expect(listVideoSources(undefined)).toEqual([]);
  });

  it("prefers the aircraft, and honours an explicit choice", () => {
    const sources = listVideoSources(telemetry);
    expect(pickVideoSource(sources, GW)?.videoId).toBe(`${AC}/99-0-0/normal-0`);
    expect(pickVideoSource(sources, GW, `${AC}/99-0-0/normal-1`)?.videoType).toBe("ir");
    expect(pickVideoSource(sources, GW, "nope")).toBeUndefined();
  });
});
