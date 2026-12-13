import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { splitBinaryResponse } from "../lib/api";
import type { StudioTemplateMeta } from "../lib/cameraStudioLayout";
import type {
  CameraMatchResult,
  CameraModelSpec,
  ExifFrameSaveResult,
  StudioCanvasState,
  StudioDraft,
  StudioTemplateId,
} from "../types/media";

interface View {
  sessionId: string;
  revision: number;
  active: string;
  ids: string[];
  document: StudioCanvasState;
  canUndo: boolean;
  canRedo: boolean;
}
interface Opened {
  view: View;
  templates: StudioTemplateMeta[];
  cameras: CameraModelSpec[];
}
interface Frame {
  surfaceReady: boolean;
  adapter?: string;
  active: string;
  revision: number;
  url: string;
  camera: CameraModelSpec | null;
  matchResult: CameraMatchResult;
  credit: import("../lib/studioCameraBody").PhotoCredit | null;
  photographic: boolean;
  bundled: boolean;
  layout: { width: number; height: number; photo: { x: number; y: number; w: number; h: number } };
  exportDims: [number, number];
  warnings: string[];
}
interface Job {
  id: string;
  total: number;
  current: string | null;
  done: boolean;
  cancelled: boolean;
  remaining: string[];
  results: {
    id: string;
    saved: ExifFrameSaveResult | null;
    error: string | null;
    warning: string | null;
  }[];
}
type Edit =
  | { op: "select" | "draft"; id: string }
  | { op: "sync"; ids: string[] }
  | { op: "template"; id: StudioTemplateId }
  | { op: "reset" | "undo" | "redo" }
  | { op: "pan"; gesture: number; dx: number; dy: number }
  | { op: "patch"; gesture?: number; fields: Partial<StudioCanvasState> };
const versionOf = ({ sessionId, revision }: View) => ({ sessionId, revision });
export function useNativeStudio(
  open: boolean,
  active: string | undefined,
  ids: string[],
  exportEdge: number,
  keyboard: boolean,
  notify: (s: string, t: "success" | "warn" | "error") => void,
) {
  const [view, setView] = useState<View>();
  const [cameras, setCameras] = useState<CameraModelSpec[]>([]);
  const [templates, setTemplates] = useState<StudioTemplateMeta[]>([]);
  const [frame, setFrame] = useState<Frame>();
  const imageRef = useRef<HTMLImageElement>(null);
  const presented = useRef<{ sessionId: string; through: number } | undefined>(undefined);
  const hideSurface = (release = false) => {
    const last = presented.current;
    if (!last) return;
    if (release) presented.current = undefined;
    void invoke("studio_hide_surface", { ...last, release }).catch(() => {});
  };
  const [job, setJob] = useState<Job>();
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");
  const [proof, setProof] = useState(false);
  const [retry, setRetry] = useState(0);
  const previewSeq = useRef(0);
  const fastView = useRef<View | undefined>(undefined);
  const [openRetry, setOpenRetry] = useState(0);
  const [optimistic, setOptimistic] = useState<Partial<StudioCanvasState>>({});
  const current = useRef<View | undefined>(undefined);
  const queue = useRef(Promise.resolve());
  const gesture = useRef<number | undefined>(undefined);
  const counter = useRef(0);
  const generation = useRef(0);
  const pending = useRef<{ edit: Edit; refresh: boolean } | undefined>(undefined);
  const saving = starting || !!(job && !job.done);

  useEffect(() => {
    setView(undefined);
    setFrame(undefined);
    setError("");
    setJob(undefined);
    setProof(false);
    setOptimistic({});
    fastView.current = undefined;
    if (!open || !active) return;
    let closed = false;
    const close = (sessionId: string) =>
      void invoke("studio_close_session", { sessionId }).catch(() => {});
    void invoke<Opened>("studio_open_session", { ids, active })
      .then((res) => {
        if (closed) {
          close(res.view.sessionId);
          return;
        }
        current.current = res.view;
        setView(res.view);
        setTemplates(res.templates);
        setCameras(res.cameras);
      })
      .catch((e) => {
        if (!closed) setError(String(e));
      });
    void invoke<Job | null>("studio_job_status")
      .then((j) => {
        if (closed || !j) return;
        const selection = new Set(ids);
        if (
          !j.done ||
          j.results.some((r) => selection.has(r.id)) ||
          j.remaining.some((id) => selection.has(id))
        ) {
          setJob(j);
        }
      })
      .catch((e) => {
        if (!closed) notify(String(e), "error");
      });
    return () => {
      closed = true;
      hideSurface(true);
      if (current.current) close(current.current.sessionId);
      current.current = undefined;
      gesture.current = undefined;
      generation.current++;
      pending.current = undefined;
    };
  }, [open, active, openRetry]);

  // Only cover a fully visible image during an active photo or slider gesture.
  // Keep the last decoded image underneath for immediate recovery.
  const present = async (v: View) => {
    const img = imageRef.current;
    if (!img || img.dataset.surfaceReady !== "true" || img.dataset.asset !== v.active) return false;
    const box = img.getBoundingClientRect();
    const clip = img.parentElement?.parentElement?.getBoundingClientRect();
    if (
      !clip ||
      box.width < 16 ||
      box.height < 16 ||
      box.left < clip.left ||
      box.top < clip.top ||
      box.right > clip.right ||
      box.bottom > clip.bottom
    )
      return false;
    const px = (n: number) => Math.round(n * window.devicePixelRatio);
    const viewport = { x: px(box.x), y: px(box.y), width: px(box.width), height: px(box.height) };
    const sessionId = v.sessionId;
    const through = v.revision;
    presented.current = { sessionId, through };
    const adapter = await invoke<string | null>("studio_present", {
      version: versionOf(v),
      viewport,
    }).catch(() => null);
    if (!adapter || current.current !== v || !gesture.current) {
      void invoke("studio_hide_surface", { sessionId, through, release: !current.current }).catch(
        () => {},
      );
      return false;
    }
    setFrame((prev) =>
      prev?.active === v.active ? { ...prev, adapter, revision: through } : prev,
    );
    return true;
  };
  const request = async (v: View, fast: boolean) => {
    if (current.current !== v) return;
    const seq = ++previewSeq.current;
    setError("");
    try {
      const options = { edge: proof ? 2048 : 1200, exportEdge, fast, proof, prepareSurface: !fast };
      const bytes = await invoke<ArrayBuffer>("studio_preview", { version: versionOf(v), options });
      if (current.current !== v || seq !== previewSeq.current) return;
      const { metadata, payload } = splitBinaryResponse<Frame>(bytes);
      const url = URL.createObjectURL(new Blob([payload], { type: "image/jpeg" }));
      setFrame({ ...metadata, url, active: v.active, revision: v.revision });
    } catch (e) {
      if (current.current === v && seq === previewSeq.current) {
        hideSurface();
        setError(String(e));
      }
    }
  };

  const send = (edit: Edit, refresh = false) => {
    const session = current.current?.sessionId;
    if (!session) return;
    const seq = ++generation.current;
    const previous = pending.current;
    if (
      previous &&
      "gesture" in previous.edit &&
      "gesture" in edit &&
      edit.gesture &&
      previous.edit.gesture === edit.gesture &&
      previous.edit.op === edit.op
    ) {
      previous.edit = edit;
      generation.current--;
      return;
    }
    const next = { edit, refresh };
    pending.current = next;
    queue.current = queue.current.then(async () => {
      if (pending.current === next) pending.current = undefined;
      const v = current.current;
      if (v?.sessionId !== session) return;
      try {
        const result = await invoke<View>("studio_apply_edit", {
          version: versionOf(v),
          edit: next.edit,
          refresh: next.refresh,
        });
        if (current.current?.sessionId !== session) return;
        current.current = result;
        const fast =
          "gesture" in next.edit && !!next.edit.gesture && next.edit.gesture === gesture.current;
        fastView.current = fast ? result : undefined;
        setView(result);
        // One render in flight. While waiting, replace the pending cumulative gesture.
        if (fast) {
          const supportsSurface =
            next.edit.op === "pan" ||
            (next.edit.op === "patch" &&
              Object.keys(next.edit.fields).every((k) =>
                ["photoZoom", "photoRadius", "photoShadow", "paperGrain"].includes(k),
              ));
          if (supportsSurface && (await present(result))) return;
          if ("gesture" in next.edit && gesture.current === next.edit.gesture)
            await request(result, true);
        }
      } catch (e) {
        if (current.current?.sessionId === session) notify(String(e), "error");
      } finally {
        if (seq === generation.current) setOptimistic({});
      }
    });
  };
  const update = (fields: Partial<StudioCanvasState>, refresh = false) => {
    if (fields.cameraId) fields = { manualCamera: true, ...fields };
    setOptimistic((v) => ({ ...v, ...fields }));
    send({ op: "patch", fields, gesture: gesture.current }, refresh);
  };
  const undo = () => send({ op: "undo" });
  const redo = () => send({ op: "redo" });
  useEffect(() => {
    if (!open || !keyboard || saving) return;
    const key = (e: KeyboardEvent) => {
      if (
        !(e.metaKey || e.ctrlKey) ||
        e.altKey ||
        e.code !== "KeyZ" ||
        (e.target instanceof HTMLElement &&
          e.target.closest("input:not([type=range]), textarea, [contenteditable=true]"))
      )
        return;
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    };
    const start = (e: PointerEvent) => {
      if (
        e.target instanceof HTMLElement &&
        e.target.matches("input[type=range], [data-studio-photo]") &&
        e.isPrimary &&
        e.button === 0
      ) {
        gesture.current = ++counter.current;
      }
    };
    const end = () => {
      gesture.current = undefined;
      if (fastView.current) {
        fastView.current = undefined;
        setRetry((n) => n + 1);
      }
    };
    const interrupt = () => {
      hideSurface();
      end();
    };
    const lost = (e: PointerEvent) => {
      if (e.target === imageRef.current) end();
    };
    window.addEventListener("lostpointercapture", lost);
    window.addEventListener("resize", interrupt);
    const scroll = (event: Event) => {
      if (
        event.target instanceof HTMLElement &&
        imageRef.current &&
        event.target.contains(imageRef.current)
      )
        interrupt();
    };
    window.addEventListener("scroll", scroll, true);
    window.addEventListener("keydown", key);
    window.addEventListener("pointerdown", start, true);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    window.addEventListener("blur", interrupt);
    return () => {
      end();
      window.removeEventListener("keydown", key);
      window.removeEventListener("pointerdown", start, true);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      window.removeEventListener("blur", interrupt);
      window.removeEventListener("lostpointercapture", lost);
      window.removeEventListener("resize", interrupt);
      window.removeEventListener("scroll", scroll, true);
    };
  }, [open, keyboard, saving]);

  useEffect(() => {
    if (!open || !view || fastView.current === view) return;
    const raf = requestAnimationFrame(() => void request(view, false));
    return () => cancelAnimationFrame(raf);
  }, [open, view, proof, retry, exportEdge]);
  useEffect(
    () => () => {
      if (frame) URL.revokeObjectURL(frame.url);
    },
    [frame?.url],
  );

  useEffect(() => {
    if (!open || !job || job.done) return;
    let closed = false;
    let timer: number;
    const poll = async () => {
      try {
        const status = await invoke<Job>("studio_job_status");
        if (closed) return;
        setJob(status);
        if (status.done) {
          const saved = status.results.filter((r) => r.saved);
          const problem = status.results.find(
            (r) => r.error || r.saved?.clipboardError || r.warning,
          );
          const message = problem?.error || problem?.saved?.clipboardError || problem?.warning;
          notify(
            (status.cancelled ? "已取消，" : "") +
              "已保存 " +
              saved.length +
              " / " +
              status.total +
              " 张" +
              (message ? " · " + message : saved[0]?.saved?.copiedToClipboard ? " · 已复制" : ""),
            message || status.cancelled ? "warn" : "success",
          );
        }
      } catch (e) {
        if (!closed) {
          notify(String(e), "error");
          timer = window.setTimeout(poll, 1000);
        }
      }
    };
    timer = window.setTimeout(poll, 180);
    return () => {
      closed = true;
      clearTimeout(timer);
    };
  }, [open, job]);
  const version = async () => {
    await queue.current;
    if (!current.current) throw new Error("工坊已关闭");
    return versionOf(current.current);
  };
  const startExport = async (options: Record<string, unknown>) => {
    setStarting(true);
    try {
      setJob(await invoke<Job>("studio_start_export", { version: await version(), options }));
    } catch (e) {
      notify(String(e), "error");
    } finally {
      setStarting(false);
    }
  };
  return {
    view,
    cameras,
    setCameras,
    templates,
    imageRef,
    imageError: () => {
      hideSurface(true);
      setError("预览显示失败，请重试");
    },
    loaded: () => {
      if (
        !frame?.adapter &&
        presented.current &&
        frame &&
        frame.revision >= presented.current.through
      )
        hideSurface();
    },
    frame: frame?.active === view?.active ? frame : undefined,
    job,
    saving,
    error,
    proof,
    setProof,
    update,
    undo,
    redo,
    send,
    studio: view ? { ...view.document, ...optimistic } : undefined,
    pan: (dx: number, dy: number) => {
      if (gesture.current) {
        send({ op: "pan", gesture: gesture.current, dx, dy });
      }
    },
    retry: () => (view ? setRetry((n) => n + 1) : setOpenRetry((n) => n + 1)),
    saveDraft: async () => invoke<StudioDraft>("studio_write_draft", { version: await version() }),
    startExport,
    cancel: () =>
      void invoke("studio_cancel_job", { id: job?.id }).catch((e) => notify(String(e), "error")),
  };
}
