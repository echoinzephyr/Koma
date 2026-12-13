import type { CameraModelSpec } from "../types/media";

export interface PhotoCredit {
  author: string;
  sourceUrl: string;
  license: string;
  licenseUrl: string;
}

export const bodyLabels = {
  photo: "实机图",
  detailed: "精细插画",
  illustration: "插画",
  custom: "自定义",
};

export function cameraMatches(camera: CameraModelSpec, search: string) {
  const normalize = (s: string) => s.toLowerCase().replace(/α/g, "a").replace(/[\s_-]/g, "");
  const query = normalize(search);
  return !query || [camera.displayName, camera.brand, camera.series, ...camera.exifAliases]
    .some((value) => normalize(value).includes(query));
}
