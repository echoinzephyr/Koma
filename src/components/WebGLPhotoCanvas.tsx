import React, { useEffect, useRef, useState } from "react";
import {
  DEFAULT_EDIT_RECIPE,
  type CropRect,
  type EditRecipe,
} from "../types/media";

export interface HistogramData {
  r: number[];
  g: number[];
  b: number[];
  max: number;
}

interface WebGLPhotoCanvasProps {
  src: string;
  fallbackSrc?: string;
  recipe?: EditRecipe | null;
  bypassEdits?: boolean;
  focusPeaking?: boolean;
  peakingColor?: [number, number, number];
  showClipping?: boolean;
  cropMode?: boolean;
  onCropChange?: (crop: CropRect | null) => void;
  onImageLoad?: (naturalWidth: number, naturalHeight: number) => void;
  onHistogram?: (hist: HistogramData) => void;
  className?: string;
  style?: React.CSSProperties;
}

const VERT_SRC = `#version 300 es
in vec2 a_pos;
in vec2 a_uv;
out vec2 v_uv;
void main() {
  v_uv = a_uv;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const FRAG_SRC = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_tex;
uniform float u_exposure;
uniform float u_temperature;
uniform float u_tint;
uniform float u_contrast;
uniform float u_highlights;
uniform float u_shadows;
uniform float u_saturation;
uniform float u_straightenRad;
uniform float u_zoom;
uniform float u_aspect;
uniform vec4 u_crop;
uniform vec2 u_texel;
uniform float u_peaking;
uniform vec3 u_peakingColor;
uniform float u_clipping;

vec3 srgbToLinear(vec3 c) {
  vec3 low = c / 12.92;
  vec3 high = pow((c + 0.055) / 1.055, vec3(2.4));
  return mix(high, low, lessThanEqual(c, vec3(0.04045)));
}

vec3 linearToSrgb(vec3 c) {
  vec3 clamped = clamp(c, 0.0, 1.0);
  vec3 low = clamped * 12.92;
  vec3 high = 1.055 * pow(clamped, vec3(1.0 / 2.4)) - 0.055;
  return mix(high, low, lessThanEqual(clamped, vec3(0.0031308)));
}

void main() {
  vec2 uv = vec2(u_crop.x + v_uv.x * u_crop.z, u_crop.y + v_uv.y * u_crop.w);

  if (abs(u_straightenRad) > 0.0005) {
    vec2 centered = (uv - 0.5) / u_zoom;
    centered.x *= u_aspect;
    float c = cos(u_straightenRad);
    float s = sin(u_straightenRad);
    vec2 rot = vec2(centered.x * c + centered.y * s, -centered.x * s + centered.y * c);
    rot.x /= u_aspect;
    uv = rot + 0.5;
  }

  vec3 col = texture(u_tex, clamp(uv, 0.0, 1.0)).rgb;

  // Physical linear-light exposure, white balance, and highlight/shadow tone mapping (matches Rust CPU export)
  vec3 lin = srgbToLinear(col);
  float expMult = pow(2.0, u_exposure);
  float t = u_temperature / 100.0;
  float ti = u_tint / 100.0;
  vec3 wb = vec3(1.0 + t * 0.22 + ti * 0.08, 1.0 - ti * 0.14, 1.0 - t * 0.22 + ti * 0.08);
  lin = lin * expMult * wb;

  float linLum = max(dot(lin, vec3(0.2126, 0.7152, 0.0722)), 0.0);
  float hiMask = smoothstep(0.22, 1.0, linLum);
  float shMask = 1.0 - smoothstep(0.0, 0.28, linLum);
  float toneMult = max(1.0 + (u_highlights / 100.0) * 0.35 * hiMask + (u_shadows / 100.0) * 0.35 * shMask, 0.0);
  lin *= toneMult;

  col = linearToSrgb(lin);

  float cFactor = 1.0 + (u_contrast / 100.0) * 0.6;
  col = (col - 0.5) * cFactor + 0.5;

  float lum2 = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float sat = 1.0 + u_saturation / 100.0;
  col = clamp(mix(vec3(lum2), col, sat), 0.0, 1.0);

  // Highlight / Shadow clipping zebra overlay (red = blown highlights, blue = crushed shadows)
  if (u_clipping > 0.5) {
    float maxC = max(col.r, max(col.g, col.b));
    float minC = min(col.r, min(col.g, col.b));
    if (maxC >= 0.985) {
      col = mix(col, vec3(0.96, 0.22, 0.26), 0.78);
    } else if (minC <= 0.012) {
      col = mix(col, vec3(0.22, 0.52, 0.98), 0.75);
    }
  }

  // GPU Sobel Focus Peaking overlay in Electric Lime (#D5ED65)
  if (u_peaking > 0.5) {
    vec2 px = u_texel;
    float tl = dot(texture(u_tex, clamp(uv + vec2(-px.x, -px.y), 0.0, 1.0)).rgb, vec3(0.299, 0.587, 0.114));
    float tc = dot(texture(u_tex, clamp(uv + vec2(  0.0, -px.y), 0.0, 1.0)).rgb, vec3(0.299, 0.587, 0.114));
    float tr = dot(texture(u_tex, clamp(uv + vec2( px.x, -px.y), 0.0, 1.0)).rgb, vec3(0.299, 0.587, 0.114));
    float ml = dot(texture(u_tex, clamp(uv + vec2(-px.x,   0.0), 0.0, 1.0)).rgb, vec3(0.299, 0.587, 0.114));
    float mr = dot(texture(u_tex, clamp(uv + vec2( px.x,   0.0), 0.0, 1.0)).rgb, vec3(0.299, 0.587, 0.114));
    float bl = dot(texture(u_tex, clamp(uv + vec2(-px.x,  px.y), 0.0, 1.0)).rgb, vec3(0.299, 0.587, 0.114));
    float bc = dot(texture(u_tex, clamp(uv + vec2(  0.0,  px.y), 0.0, 1.0)).rgb, vec3(0.299, 0.587, 0.114));
    float br = dot(texture(u_tex, clamp(uv + vec2( px.x,  px.y), 0.0, 1.0)).rgb, vec3(0.299, 0.587, 0.114));
    float gx = -tl - 2.0 * ml - bl + tr + 2.0 * mr + br;
    float gy = -tl - 2.0 * tc - tr + bl + 2.0 * bc + br;
    float edge = sqrt(gx * gx + gy * gy);
    float peak = smoothstep(0.32, 0.72, edge);
    col = mix(col, u_peakingColor, peak * 0.92);
  }

  outColor = vec4(col, 1.0);
}
`;

interface GlUniforms {
  tex: WebGLUniformLocation | null;
  exposure: WebGLUniformLocation | null;
  temperature: WebGLUniformLocation | null;
  tint: WebGLUniformLocation | null;
  contrast: WebGLUniformLocation | null;
  highlights: WebGLUniformLocation | null;
  shadows: WebGLUniformLocation | null;
  saturation: WebGLUniformLocation | null;
  straightenRad: WebGLUniformLocation | null;
  zoom: WebGLUniformLocation | null;
  aspect: WebGLUniformLocation | null;
  crop: WebGLUniformLocation | null;
  texel: WebGLUniformLocation | null;
  peaking: WebGLUniformLocation | null;
  peakingColor: WebGLUniformLocation | null;
  clipping: WebGLUniformLocation | null;
}

interface GlContextState {
  gl: WebGL2RenderingContext;
  program: WebGLProgram;
  texture: WebGLTexture;
  vao: WebGLVertexArrayObject;
  uniforms: GlUniforms;
}

function compileShader(
  gl: WebGL2RenderingContext,
  type: number,
  src: string
): WebGLShader | null {
  const sh = gl.createShader(type);
  if (!sh) return null;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    gl.deleteShader(sh);
    return null;
  }
  return sh;
}

function initWebGL(canvas: HTMLCanvasElement): GlContextState | null {
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: true,
    preserveDrawingBuffer: true,
    powerPreference: "high-performance",
  });
  if (!gl) return null;

  const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
  if (!vs || !fs) return null;

  const program = gl.createProgram();
  if (!program) return null;
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  gl.deleteShader(vs);
  gl.deleteShader(fs);

  const vao = gl.createVertexArray();
  if (!vao) return null;
  gl.bindVertexArray(vao);

  const verts = new Float32Array([
    -1, -1, 0, 1,
     1, -1, 1, 1,
    -1,  1, 0, 0,
     1,  1, 1, 0,
  ]);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);

  const posLoc = gl.getAttribLocation(program, "a_pos");
  const uvLoc = gl.getAttribLocation(program, "a_uv");
  gl.enableVertexAttribArray(posLoc);
  gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 16, 0);
  gl.enableVertexAttribArray(uvLoc);
  gl.vertexAttribPointer(uvLoc, 2, gl.FLOAT, false, 16, 8);

  const texture = gl.createTexture();
  if (!texture) return null;
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

  // Cache uniform locations once (zero string lookups during 60fps slider dragging!)
  const uniforms: GlUniforms = {
    tex: gl.getUniformLocation(program, "u_tex"),
    exposure: gl.getUniformLocation(program, "u_exposure"),
    temperature: gl.getUniformLocation(program, "u_temperature"),
    tint: gl.getUniformLocation(program, "u_tint"),
    contrast: gl.getUniformLocation(program, "u_contrast"),
    highlights: gl.getUniformLocation(program, "u_highlights"),
    shadows: gl.getUniformLocation(program, "u_shadows"),
    saturation: gl.getUniformLocation(program, "u_saturation"),
    straightenRad: gl.getUniformLocation(program, "u_straightenRad"),
    zoom: gl.getUniformLocation(program, "u_zoom"),
    aspect: gl.getUniformLocation(program, "u_aspect"),
    crop: gl.getUniformLocation(program, "u_crop"),
    texel: gl.getUniformLocation(program, "u_texel"),
    peaking: gl.getUniformLocation(program, "u_peaking"),
    peakingColor: gl.getUniformLocation(program, "u_peakingColor"),
    clipping: gl.getUniformLocation(program, "u_clipping"),
  };

  return { gl, program, texture, vao, uniforms };
}

function buildRotatedSourceCanvas(
  img: HTMLImageElement,
  rotate90: number
): HTMLCanvasElement {
  const normRot = ((rotate90 % 360) + 360) % 360;
  const swap = normRot === 90 || normRot === 270;
  const w = swap ? img.naturalHeight : img.naturalWidth;
  const h = swap ? img.naturalWidth : img.naturalHeight;

  const off = document.createElement("canvas");
  off.width = Math.max(1, w);
  off.height = Math.max(1, h);
  const ctx = off.getContext("2d");
  if (!ctx) return off;

  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.rotate((normRot * Math.PI) / 180);
  ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
  ctx.restore();
  return off;
}

export const WebGLPhotoCanvas: React.FC<WebGLPhotoCanvasProps> = ({
  src,
  fallbackSrc,
  recipe,
  bypassEdits = false,
  focusPeaking = false,
  peakingColor = [0.835, 0.929, 0.396],
  showClipping = false,
  cropMode = false,
  onCropChange,
  onImageLoad,
  onHistogram,
  className = "",
  style,
}) => {
  const outerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const glRef = useRef<GlContextState | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const sourceElRef = useRef<HTMLImageElement | HTMLCanvasElement | null>(null);
  const sourceDimsRef = useRef<{ w: number; h: number }>({ w: 1, h: 1 });
  const histCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const histTimerRef = useRef<number | null>(null);
  const onHistogramRef = useRef(onHistogram);
  onHistogramRef.current = onHistogram;

  const [webglLost, setWebglLost] = useState(false);
  const [imgVersion, setImgVersion] = useState(0);
  const [loadedSrc, setLoadedSrc] = useState<string>("");
  const [canvasDims, setCanvasDims] = useState<{ w: number; h: number }>({
    w: 1,
    h: 1,
  });
  const [boxDims, setBoxDims] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [texReadyVersion, setTexReadyVersion] = useState(0);

  // Measure available viewport container so the photo ALWAYS fits 100% completely with zero clipping
  useEffect(() => {
    const el = outerRef.current;
    if (!el) return;
    const update = () => {
      setBoxDims({ w: el.clientWidth, h: el.clientHeight });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const dragRef = useRef<{
    handle: string;
    startX: number;
    startY: number;
    orig: CropRect;
    rect: DOMRect;
  } | null>(null);

  const effectiveRecipe: EditRecipe = bypassEdits
    ? DEFAULT_EDIT_RECIPE
    : recipe ?? DEFAULT_EDIT_RECIPE;

  const normRot = ((effectiveRecipe.rotate90 % 360) + 360) % 360;

  // 1. Load image into memory
  useEffect(() => {
    let cancelled = false;
    const loadUrl = (url: string, allowFallback: boolean) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.decoding = "async";
      img.onload = () => {
        if (cancelled) return;
        imgRef.current = img;
        setLoadedSrc(url);
        setImgVersion((v) => v + 1);
        onImageLoad?.(img.naturalWidth, img.naturalHeight);
      };
      img.onerror = () => {
        if (cancelled) return;
        if (allowFallback && fallbackSrc && fallbackSrc !== url) {
          loadUrl(fallbackSrc, false);
        }
      };
      img.src = url;
    };

    loadUrl(src, true);
    return () => {
      cancelled = true;
    };
  }, [src, fallbackSrc]);

  // Listen for WebGL context loss
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const handleLost = (e: Event) => {
      e.preventDefault();
      glRef.current = null;
      setWebglLost(true);
    };
    canvas.addEventListener("webglcontextlost", handleLost);
    return () => canvas.removeEventListener("webglcontextlost", handleLost);
  }, []);

  // 2. Upload texture to GPU ONLY when image or 90-deg rotation changes!
  // Never re-uploads 25MB textures when dragging Exposure/WB/Contrast sliders!
  useEffect(() => {
    const canvas = canvasRef.current;
    const img = imgRef.current;
    if (!canvas || !img || !img.complete || img.naturalWidth === 0) return;

    let sourceEl: HTMLImageElement | HTMLCanvasElement = img;
    let srcW = img.naturalWidth;
    let srcH = img.naturalHeight;

    if (normRot !== 0) {
      sourceEl = buildRotatedSourceCanvas(img, normRot);
      srcW = sourceEl.width;
      srcH = sourceEl.height;
    }

    sourceElRef.current = sourceEl;
    sourceDimsRef.current = { w: srcW, h: srcH };

    if (!webglLost && !glRef.current) {
      glRef.current = initWebGL(canvas);
      if (!glRef.current) {
        setWebglLost(true);
      }
    }

    if (glRef.current && !webglLost) {
      const { gl, texture } = glRef.current;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        sourceEl
      );
    }

    setTexReadyVersion((v) => v + 1);
  }, [imgVersion, loadedSrc, normRot, webglLost]);

  // 3. Ultra-fast uniform-only GPU draw (< 0.2ms per slider tick, 120fps smooth!)
  useEffect(() => {
    const canvas = canvasRef.current;
    const sourceEl = sourceElRef.current;
    if (!canvas || !sourceEl || texReadyVersion === 0) return;

    const { w: srcW, h: srcH } = sourceDimsRef.current;
    const activeCrop: CropRect =
      !cropMode && effectiveRecipe.crop
        ? effectiveRecipe.crop
        : { x: 0, y: 0, w: 1, h: 1 };

    const outW = Math.max(1, Math.round(srcW * activeCrop.w));
    const outH = Math.max(1, Math.round(srcH * activeCrop.h));

    const maxDim = 2560;
    const scale = Math.max(outW, outH) > maxDim ? maxDim / Math.max(outW, outH) : 1;
    const cw = Math.max(1, Math.round(outW * scale));
    const ch = Math.max(1, Math.round(outH * scale));

    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
      setCanvasDims({ w: cw, h: ch });
    }

    if (glRef.current && !webglLost) {
      const { gl, program, texture, vao, uniforms } = glRef.current;
      gl.viewport(0, 0, cw, ch);
      gl.useProgram(program);
      gl.bindVertexArray(vao);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);

      const rad = (effectiveRecipe.straighten * Math.PI) / 180;
      const absC = Math.abs(Math.cos(rad));
      const absS = Math.abs(Math.sin(rad));
      const aspect = srcW / Math.max(1, srcH);
      const zoom = Math.max(absC + absS * aspect, absC + absS / aspect, 1.0);

      gl.uniform1i(uniforms.tex, 0);
      gl.uniform1f(uniforms.exposure, effectiveRecipe.exposure);
      gl.uniform1f(uniforms.temperature, effectiveRecipe.temperature);
      gl.uniform1f(uniforms.tint, effectiveRecipe.tint);
      gl.uniform1f(uniforms.contrast, effectiveRecipe.contrast);
      gl.uniform1f(uniforms.highlights, effectiveRecipe.highlights);
      gl.uniform1f(uniforms.shadows, effectiveRecipe.shadows);
      gl.uniform1f(uniforms.saturation, effectiveRecipe.saturation);
      gl.uniform1f(uniforms.straightenRad, rad);
      gl.uniform1f(uniforms.zoom, zoom);
      gl.uniform1f(uniforms.aspect, aspect);
      gl.uniform4f(
        uniforms.crop,
        activeCrop.x,
        activeCrop.y,
        activeCrop.w,
        activeCrop.h
      );
      gl.uniform2f(
        uniforms.texel,
        1.0 / Math.max(1, srcW),
        1.0 / Math.max(1, srcH)
      );
      gl.uniform1f(uniforms.peaking, focusPeaking ? 1.0 : 0.0);
      gl.uniform3f(
        uniforms.peakingColor,
        peakingColor[0],
        peakingColor[1],
        peakingColor[2],
      );
      gl.uniform1f(uniforms.clipping, showClipping ? 1.0 : 0.0);

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    } else {
      const ctx = canvas.getContext("2d");
      if (ctx) {
        const bright = Math.pow(2, effectiveRecipe.exposure) * 100;
        const cont = 100 + effectiveRecipe.contrast * 0.6;
        const sat = 100 + effectiveRecipe.saturation;
        ctx.filter = `brightness(${bright.toFixed(1)}%) contrast(${cont.toFixed(1)}%) saturate(${sat.toFixed(1)}%)`;
        ctx.drawImage(
          sourceEl,
          activeCrop.x * srcW,
          activeCrop.y * srcH,
          activeCrop.w * srcW,
          activeCrop.h * srcH,
          0,
          0,
          cw,
          ch
        );
        ctx.filter = "none";
      }
    }

    // Debounced RGB histogram update (never stalls GPU pipeline during active slider dragging!)
    if (onHistogramRef.current) {
      if (histTimerRef.current !== null) {
        window.clearTimeout(histTimerRef.current);
      }
      histTimerRef.current = window.setTimeout(() => {
        histTimerRef.current = null;
        const c = canvasRef.current;
        if (!c || c.width === 0 || c.height === 0 || !onHistogramRef.current) return;
        let sample = histCanvasRef.current;
        if (!sample) {
          sample = document.createElement("canvas");
          histCanvasRef.current = sample;
        }
        const sw = 128;
        const sh = Math.max(1, Math.round((c.height / c.width) * sw));
        if (sample.width !== sw || sample.height !== sh) {
          sample.width = sw;
          sample.height = sh;
        }
        const ctx = sample.getContext("2d", { willReadFrequently: true });
        if (!ctx) return;
        ctx.drawImage(c, 0, 0, sw, sh);
        const data = ctx.getImageData(0, 0, sw, sh).data;
        const r = new Array<number>(64).fill(0);
        const g = new Array<number>(64).fill(0);
        const b = new Array<number>(64).fill(0);
        for (let i = 0; i < data.length; i += 4) {
          r[data[i] >> 2] += 1;
          g[data[i + 1] >> 2] += 1;
          b[data[i + 2] >> 2] += 1;
        }
        let max = 1;
        for (let i = 1; i < 63; i++) {
          max = Math.max(max, r[i], g[i], b[i]);
        }
        onHistogramRef.current({ r, g, b, max });
      }, 110);
    }
  }, [
    texReadyVersion,
    effectiveRecipe.straighten,
    effectiveRecipe.crop?.x,
    effectiveRecipe.crop?.y,
    effectiveRecipe.crop?.w,
    effectiveRecipe.crop?.h,
    effectiveRecipe.exposure,
    effectiveRecipe.temperature,
    effectiveRecipe.tint,
    effectiveRecipe.contrast,
    effectiveRecipe.highlights,
    effectiveRecipe.shadows,
    effectiveRecipe.saturation,
    focusPeaking,
    peakingColor[0],
    peakingColor[1],
    peakingColor[2],
    showClipping,
    cropMode,
    webglLost,
  ]);

  useEffect(() => {
    return () => {
      if (histTimerRef.current !== null) {
        window.clearTimeout(histTimerRef.current);
      }
    };
  }, []);

  const activeCropBox: CropRect = effectiveRecipe.crop ?? {
    x: 0.05,
    y: 0.05,
    w: 0.9,
    h: 0.9,
  };

  const startCropDrag = (handle: string, e: React.MouseEvent) => {
    if (!cropMode || !onCropChange || !canvasRef.current) return;
    e.stopPropagation();
    e.preventDefault();
    const rect = canvasRef.current.getBoundingClientRect();
    dragRef.current = {
      handle,
      startX: e.clientX,
      startY: e.clientY,
      orig: { ...activeCropBox },
      rect,
    };

    const onMove = (ev: MouseEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const dx = (ev.clientX - d.startX) / Math.max(1, d.rect.width);
      const dy = (ev.clientY - d.startY) / Math.max(1, d.rect.height);
      const o = d.orig;
      let x = o.x;
      let y = o.y;
      let w = o.w;
      let h = o.h;
      const minSize = 0.08;

      if (d.handle === "move") {
        x = Math.max(0, Math.min(1 - o.w, o.x + dx));
        y = Math.max(0, Math.min(1 - o.h, o.y + dy));
      } else {
        if (d.handle.includes("w")) {
          const nx = Math.max(0, Math.min(o.x + o.w - minSize, o.x + dx));
          w = o.x + o.w - nx;
          x = nx;
        }
        if (d.handle.includes("e")) {
          w = Math.max(minSize, Math.min(1 - o.x, o.w + dx));
        }
        if (d.handle.includes("n")) {
          const ny = Math.max(0, Math.min(o.y + o.h - minSize, o.y + dy));
          h = o.y + o.h - ny;
          y = ny;
        }
        if (d.handle.includes("s")) {
          h = Math.max(minSize, Math.min(1 - o.y, o.h + dy));
        }
      }

      onCropChange({ x, y, w, h });
    };

    const onUp = () => {
      dragRef.current = null;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  // Exact contain-fit pixel size inside available container (never overflows or clips!)
  const fitScale =
    boxDims.w > 0 && boxDims.h > 0 && canvasDims.w > 0 && canvasDims.h > 0
      ? Math.min(boxDims.w / canvasDims.w, boxDims.h / canvasDims.h)
      : 0;
  const displayW = fitScale > 0 ? Math.max(1, Math.floor(canvasDims.w * fitScale)) : undefined;
  const displayH = fitScale > 0 ? Math.max(1, Math.floor(canvasDims.h * fitScale)) : undefined;

  return (
    <div
      ref={outerRef}
      className={`w-full h-full flex items-center justify-center overflow-hidden ${className}`}
      style={style}
    >
      <div
        className="relative shrink-0"
        style={{
          width: displayW ? `${displayW}px` : "100%",
          height: displayH ? `${displayH}px` : "100%",
        }}
      >
        <canvas
          ref={canvasRef}
          className="block w-full h-full shadow-2xl"
        />

        {cropMode && (
          <div className="absolute inset-0 pointer-events-auto">
            <div
              className="absolute bg-black/60 left-0 right-0 top-0"
              style={{ height: `${activeCropBox.y * 100}%` }}
            />
            <div
              className="absolute bg-black/60 left-0 right-0 bottom-0"
              style={{
                height: `${(1 - activeCropBox.y - activeCropBox.h) * 100}%`,
              }}
            />
            <div
              className="absolute bg-black/60 left-0"
              style={{
                top: `${activeCropBox.y * 100}%`,
                height: `${activeCropBox.h * 100}%`,
                width: `${activeCropBox.x * 100}%`,
              }}
            />
            <div
              className="absolute bg-black/60 right-0"
              style={{
                top: `${activeCropBox.y * 100}%`,
                height: `${activeCropBox.h * 100}%`,
                width: `${(1 - activeCropBox.x - activeCropBox.w) * 100}%`,
              }}
            />

            <div
              onMouseDown={(e) => startCropDrag("move", e)}
              className="absolute border-2 border-amber-400 cursor-move shadow-[0_0_0_1px_rgba(0,0,0,0.6)]"
              style={{
                left: `${activeCropBox.x * 100}%`,
                top: `${activeCropBox.y * 100}%`,
                width: `${activeCropBox.w * 100}%`,
                height: `${activeCropBox.h * 100}%`,
              }}
            >
              <div className="absolute inset-0 pointer-events-none">
                <div className="absolute left-1/3 top-0 bottom-0 w-px bg-white/30" />
                <div className="absolute left-2/3 top-0 bottom-0 w-px bg-white/30" />
                <div className="absolute top-1/3 left-0 right-0 h-px bg-white/30" />
                <div className="absolute top-2/3 left-0 right-0 h-px bg-white/30" />
              </div>

              {[
                { id: "nw", cls: "-top-1.5 -left-1.5 cursor-nwse-resize" },
                { id: "ne", cls: "-top-1.5 -right-1.5 cursor-nesw-resize" },
                { id: "sw", cls: "-bottom-1.5 -left-1.5 cursor-nesw-resize" },
                { id: "se", cls: "-bottom-1.5 -right-1.5 cursor-nwse-resize" },
                { id: "n", cls: "-top-1 left-1/2 -translate-x-1/2 cursor-ns-resize" },
                { id: "s", cls: "-bottom-1 left-1/2 -translate-x-1/2 cursor-ns-resize" },
                { id: "w", cls: "top-1/2 -left-1 -translate-y-1/2 cursor-ew-resize" },
                { id: "e", cls: "top-1/2 -right-1 -translate-y-1/2 cursor-ew-resize" },
              ].map((h) => (
                <div
                  key={h.id}
                  onMouseDown={(e) => startCropDrag(h.id, e)}
                  className={`absolute w-3.5 h-3.5 rounded-sm bg-amber-400 border border-zinc-950 shadow ${h.cls}`}
                />
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
