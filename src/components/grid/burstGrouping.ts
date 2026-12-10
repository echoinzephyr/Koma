import type { MediaAsset } from "../../types/media";

export interface BurstGroupInfo {
  representativeId: string;
  memberIds: string[];
  count: number;
}

export function parseCapturedTimestampMs(capturedAt: string): number {
  if (!capturedAt) return Number.NaN;
  const normalized = capturedAt.includes("T")
    ? capturedAt
    : capturedAt.replace(" ", "T");
  return Date.parse(normalized);
}

/**
 * Groups consecutive shots captured within `thresholdMs` (default 1500ms) into burst stacks.
 * Returns a map from representative asset ID -> full burst member list.
 */
export function computeBurstGroups(
  assets: readonly MediaAsset[],
  thresholdMs = 1500,
): Map<string, BurstGroupInfo> {
  const result = new Map<string, BurstGroupInfo>();
  if (assets.length < 2) return result;

  let run: MediaAsset[] = [assets[0]];
  let prevTime = parseCapturedTimestampMs(assets[0].capturedAt);

  const flush = () => {
    if (run.length >= 2) {
      const rep = run[0];
      result.set(rep.id, {
        representativeId: rep.id,
        memberIds: run.map((a) => a.id),
        count: run.length,
      });
    }
  };

  for (let i = 1; i < assets.length; i++) {
    const cur = assets[i];
    const curTime = parseCapturedTimestampMs(cur.capturedAt);
    const sameCamera =
      (cur.exif.cameraModel ?? "") === (run[0].exif.cameraModel ?? "");
    const closeInTime =
      Number.isFinite(prevTime) &&
      Number.isFinite(curTime) &&
      Math.abs(curTime - prevTime) <= thresholdMs;

    if (sameCamera && closeInTime && cur.kind !== "video" && run[0].kind !== "video") {
      run.push(cur);
    } else {
      flush();
      run = [cur];
    }
    prevTime = curTime;
  }
  flush();
  return result;
}
