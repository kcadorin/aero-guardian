import type { Telemetry } from "./gateway.js";

/** url_type values of live_start_push. */
export const URL_TYPE = { rtmp: 1, whip: 4 } as const;
export type LiveProtocol = keyof typeof URL_TYPE;

/** video_quality values. 0 lets the controller adapt to the uplink. */
export const QUALITY = { adaptive: 0, smooth: 1, sd: 2, hd: 3, uhd: 4 } as const;
export type LiveQuality = keyof typeof QUALITY;

export interface VideoSource {
  /** "{sn}/{camera_index}/{video_index}", as live_start_push expects. */
  videoId: string;
  sn: string;
  cameraIndex: string;
  videoIndex: string;
  videoType?: string;
}

/**
 * Lists the streams a controller says it can publish, from the live_capacity
 * property of its state. Field names follow the DJI thing model.
 */
export function listVideoSources(gateway: Telemetry | undefined): VideoSource[] {
  const capacity = gateway?.state.live_capacity as { device_list?: unknown[] } | undefined;
  const out: VideoSource[] = [];
  for (const device of asArray(capacity?.device_list)) {
    const sn = str(device.sn);
    if (!sn) continue;
    for (const camera of asArray(device.camera_list)) {
      const cameraIndex = str(camera.camera_index);
      if (!cameraIndex) continue;
      for (const video of asArray(camera.video_list)) {
        const videoIndex = str(video.video_index);
        if (!videoIndex) continue;
        const source: VideoSource = {
          videoId: `${sn}/${cameraIndex}/${videoIndex}`,
          sn,
          cameraIndex,
          videoIndex,
        };
        const videoType = str(video.video_type);
        if (videoType) source.videoType = videoType;
        out.push(source);
      }
    }
  }
  return out;
}

/** Prefers a stream from the aircraft over one from the controller itself. */
export function pickVideoSource(
  sources: VideoSource[],
  gatewaySn: string,
  wanted?: string,
): VideoSource | undefined {
  if (wanted) return sources.find((s) => s.videoId === wanted);
  return sources.find((s) => s.sn !== gatewaySn) ?? sources[0];
}

function asArray(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.filter((v): v is Record<string, unknown> => typeof v === "object" && v !== null)
    : [];
}

function str(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}
