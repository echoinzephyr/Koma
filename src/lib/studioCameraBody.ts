import type { CameraModelSpec, ScreenQuad } from "../types/media";

interface CameraBodyGeometry {
  aspectRatio: number;
  screenQuad: ScreenQuad;
}

interface BundledCameraBody extends CameraBodyGeometry {
  src: string;
  author: string;
  sourceUrl: string;
  licenseUrl: string;
  illustration: CameraBodyGeometry;
}

export interface StudioCameraBody extends CameraBodyGeometry {
  kind: "local" | "bundled";
  image: HTMLImageElement;
}

const SONY_A6700: BundledCameraBody = {
  src: new URL("../assets/camera-bodies/sony-a6700.png", import.meta.url).href,
  author: "Tsungam",
  sourceUrl: "https://commons.wikimedia.org/wiki/File:Sony_Alpha_6700_(DSC_7824).jpg",
  licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
  aspectRatio: 1600 / 1051,
  // Extend slightly past the transparent opening so the bezel covers its edges.
  screenQuad: [
    [0.176203, 0.554633],
    [0.653951, 0.55325],
    [0.637602, 0.948824],
    [0.176203, 0.948824],
  ],
  // The catalog returns local photo geometry when a user override exists.
  illustration: {
    aspectRatio: 1.78,
    screenQuad: [[0.09, 0.25], [0.65, 0.25], [0.65, 0.88], [0.09, 0.88]],
  },
};

export function getBundledCameraBody(cameraId: string): BundledCameraBody | undefined {
  return cameraId === "sony-a6700" ? SONY_A6700 : undefined;
}

export async function loadStudioCameraBody(
  camera: CameraModelSpec,
  readLocalPhoto: (cameraId: string) => Promise<Blob>,
  decodeImage: (src: string) => Promise<HTMLImageElement>,
): Promise<StudioCameraBody | null> {
  if (camera.customImagePath || camera.isCustom) {
    try {
      const url = URL.createObjectURL(await readLocalPhoto(camera.id));
      try {
        return {
          kind: "local",
          image: await decodeImage(url),
          aspectRatio: camera.aspectRatio,
          screenQuad: camera.screenQuad,
        };
      } finally {
        URL.revokeObjectURL(url);
      }
    } catch {
      // A missing or unreadable user photo can still use the bundled body.
    }
  }

  const bundled = getBundledCameraBody(camera.id);
  if (!bundled) return null;
  try {
    return {
      kind: "bundled",
      image: await decodeImage(bundled.src),
      aspectRatio: bundled.aspectRatio,
      screenQuad: bundled.screenQuad,
    };
  } catch {
    return null;
  }
}
