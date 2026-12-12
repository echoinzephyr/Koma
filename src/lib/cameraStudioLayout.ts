import type {
  StudioAspectPreset,
  StudioExifWidgetId,
  StudioOrientation,
  StudioTemplateId,
} from "../types/media";

export interface StudioTemplateMeta {
  id: StudioTemplateId;
  thumbnail: { width: number; height: number; photo: StudioRect; camera?: StudioRect };
  name: string;
  subtitle: string;
  defaultOrientation: StudioOrientation;
  defaultAspect: StudioAspectPreset;
}

export interface StudioWidgetMeta {
  id: StudioExifWidgetId;
  name: string;
  category: "all" | "time" | "params" | "palette";
  hint: string;
}

export const STUDIO_EXIF_WIDGETS: StudioWidgetMeta[] = [
  {
    id: "none",
    name: "无附加组件",
    category: "all",
    hint: "保持模板原生纯净排版",
  },
  {
    id: "time_big",
    name: "纯时间大字",
    category: "time",
    hint: "粗体拍摄时刻数字视觉焦点",
  },
  {
    id: "editorial_date",
    name: "居中编辑日期",
    category: "time",
    hint: "英文月份与日期画报式排版",
  },
  {
    id: "vertical_date",
    name: "竖排时间签",
    category: "time",
    hint: "侧边细线竖排年月日印记",
  },
  {
    id: "retro_stamp",
    name: "复古电子日期章",
    category: "time",
    hint: "胶片机背琥珀色数字日期章",
  },
  {
    id: "param_stack",
    name: "双行参数矩阵",
    category: "params",
    hint: "焦段 / 光圈 / 快门 / ISO 整齐对齐",
  },
  {
    id: "color_palette",
    name: "画面五色卡",
    category: "palette",
    hint: "自动提取画面 5 个主色调色块",
  },
];

export interface CanvasBgSwatch {
  id: string;
  name: string;
  hex: string;
}

export const CANVAS_BG_SWATCHES: CanvasBgSwatch[] = [
  { id: "paper-white", name: "画廊暖白", hex: "#F7F6F2" },
  { id: "pure-white", name: "纯白", hex: "#FFFFFF" },
  { id: "ivory-linen", name: "宣纸米白", hex: "#F0EAE0" },
  { id: "mist-gray", name: "雾灰纸面", hex: "#E6E4DF" },
  { id: "darkroom-ink", name: "暗房炭黑", hex: "#141519" },
  { id: "obsidian", name: "胶片纯黑", hex: "#0A0B0E" },
  { id: "slate-blue", name: "暗青灰", hex: "#1B222C" },
  { id: "espresso", name: "深棕暗调", hex: "#231D19" },
];

export const STUDIO_ASPECT_PRESETS: { id: StudioAspectPreset; label: string }[] = [
  { id: "3:4", label: "3:4" },
  { id: "4:5", label: "4:5" },
  { id: "2:3", label: "2:3" },
  { id: "1:1", label: "1:1" },
  { id: "16:9", label: "16:9" },
  { id: "auto", label: "自适应" },
];

export function orientedAspectLabel(preset: StudioAspectPreset, orientation: StudioOrientation) {
  if (preset === "auto") return "自适应";
  const [a, b] = preset.split(":").map(Number);
  return a > b === (orientation === "landscape") ? preset : `${b}:${a}`;
}

export interface StudioRect {
  x: number;
  y: number;
  w: number;
  h: number;
}
