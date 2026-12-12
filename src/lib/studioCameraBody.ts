const SONY_A6700 = {
  author: "Tsungam",
  sourceUrl: "https://commons.wikimedia.org/wiki/File:Sony_Alpha_6700_(DSC_7824).jpg",
  licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
};

export function getBundledCameraBody(cameraId: string) {
  return cameraId === "sony-a6700" ? SONY_A6700 : undefined;
}
