/** Topic layout of the DJI Cloud API thing model. */

export type Channel =
  | "osd"
  | "state"
  | "services"
  | "services_reply"
  | "events"
  | "events_reply"
  | "requests"
  | "requests_reply"
  | "status"
  | "status_reply";

export interface ParsedTopic {
  scope: "thing" | "sys";
  sn: string;
  channel: string;
}

const SN = /^[A-Za-z0-9_-]{4,64}$/;

export function parseTopic(topic: string): ParsedTopic | null {
  const parts = topic.split("/");
  const [scope, product, sn, ...rest] = parts;
  if ((scope !== "thing" && scope !== "sys") || product !== "product") return null;
  if (!sn || !SN.test(sn) || rest.length === 0) return null;
  return { scope, sn, channel: rest.join("/") };
}

export const topics = {
  services: (gatewaySn: string) => `thing/product/${gatewaySn}/services`,
  eventsReply: (gatewaySn: string) => `thing/product/${gatewaySn}/events_reply`,
  statusReply: (gatewaySn: string) => `sys/product/${gatewaySn}/status_reply`,
};

/** What the API itself listens to. Shared subscriptions are not needed with one instance. */
export const SUBSCRIPTIONS = [
  "thing/product/+/osd",
  "thing/product/+/state",
  "thing/product/+/services_reply",
  "thing/product/+/events",
  "thing/product/+/requests",
  "sys/product/+/status",
] as const;

/**
 * Broker ACL for a controller. It may use any topic under its own serial
 * number and under the serial numbers of aircraft currently paired with it,
 * and nothing else. Wildcards in the serial position are refused.
 */
export function isTopicAllowed(allowedSns: ReadonlySet<string>, topic: string): boolean {
  const parsed = parseTopic(topic);
  return parsed !== null && allowedSns.has(parsed.sn);
}
