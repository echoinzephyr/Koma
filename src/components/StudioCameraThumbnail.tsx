import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Camera } from "lucide-react";
import type { CameraModelSpec } from "../types/media";
import { splitBinaryResponse } from "../lib/api";
import { bodyLabels } from "../lib/studioCameraBody";

type Thumbnail = { kind: keyof typeof bodyLabels; blob: Blob };
// An imported/recalibrated model gets a new object, invalidating its thumbnails.
const cache = new WeakMap<CameraModelSpec, Map<string, Promise<Thumbnail>>>();

function thumbnail(camera: CameraModelSpec, colorwayId: string) {
  let variants = cache.get(camera);
  if (!variants) cache.set(camera, (variants = new Map()));
  const hit = variants.get(colorwayId);
  if (hit) return hit;
  const request = invoke<ArrayBuffer>("studio_camera_thumbnail", { cameraId: camera.id, colorwayId })
    .then((bytes) => {
      const { metadata, payload } = splitBinaryResponse<Pick<Thumbnail, "kind">>(bytes);
      return { ...metadata, blob: new Blob([payload], { type: "image/jpeg" }) };
    })
    .catch((error) => {
      variants.delete(colorwayId);
      throw error;
    });
  variants.set(colorwayId, request);
  return request;
}

export function StudioCameraThumbnail({ camera, finish }: { camera: CameraModelSpec; finish: string }) {
  const element = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<{ src: string; label: string }>();
  useEffect(() => {
    let closed = false;
    let src: string | undefined;
    setPreview(undefined);
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting || closed) return;
      observer.disconnect();
      void thumbnail(camera, finish).then(({ blob, kind }) => {
        if (closed) return;
        src = URL.createObjectURL(blob);
        setPreview({ src, label: bodyLabels[kind] });
      }).catch(() => {
        if (!closed) setPreview({ src: "", label: "预览不可用" });
      });
    }, { rootMargin: "100px" });
    observer.observe(element.current!);
    return () => {
      closed = true;
      observer.disconnect();
      if (src) URL.revokeObjectURL(src);
    };
  }, [camera, finish]);

  return (
    <div ref={element} className="mb-2 relative flex items-center gap-2">
      <div className="h-[64px] w-[97px] rounded-md bg-white/5 grid place-items-center overflow-hidden">
        {preview?.src ? <img src={preview.src} alt={camera.displayName + " 背面"} /> :
          <Camera className="w-5 h-5 text-zinc-500" />}
      </div>
      <div className="min-w-0 text-[10px] text-zinc-400">
        <div className="truncate">{camera.series}</div>
        <div className="mt-1 text-zinc-200">{preview?.label ?? "载入中…"}</div>
      </div>
    </div>
  );
}
