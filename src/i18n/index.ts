export type UiLanguage = "zh-CN" | "en";

const ZH_CN = {
  "app.name": "Koma 拾帧",
  "app.subtitle": "极速看图 / 选片 / 轻量暗房工作台",
  "nav.grid": "画廊",
  "nav.loupe": "大图",
  "nav.compare": "连拍对比",
  "nav.openFolder": "打开目录",
  "nav.export": "批量导出",
  "nav.exifFrame": "EXIF 相框",
  "nav.settings": "设置",
  "nav.shortcuts": "快捷键",
  "action.undo": "撤销",
  "action.redo": "重做",
  "action.trash": "移入回收站",
  "action.rename": "批量重命名",
  "action.refresh": "刷新目录",
  "action.cancel": "取消",
  "action.confirm": "确认",
  "action.close": "关闭",
  "toast.undone": "已撤销：{label}",
  "toast.redone": "已重做：{label}",
  "toast.nothingToUndo": "没有可撤销的操作",
  "toast.nothingToRedo": "没有可重做的操作",
  "toast.trashed": "已将 {count} 组照片（{files} 个文件）移入回收站",
  "toast.trashBlockedCard": "禁止删除相机存储卡上的原片",
  "toast.renamed": "已重命名 {count} 组照片（{files} 个文件）",
  "toast.folderChanged": "检测到目录文件变化，正在自动同步",
  "toast.colorLabelSet": "已标记颜色标签：{label}",
  "toast.colorLabelCleared": "已清除颜色标签",
  "color.none": "无标签",
  "color.red": "红色",
  "color.yellow": "黄色",
  "color.green": "绿色",
  "color.blue": "蓝色",
  "color.purple": "紫色",
  "settings.language": "界面语言",
  "settings.languageDesc": "切换简体中文或英文界面（即时生效）",
  "settings.surfaceLight": "浅色画廊",
  "settings.surfaceLightDesc": "高对比度明亮画廊界面，适合日间检视",
  "settings.tab.appearance": "浏览与外观",
  "settings.tab.culling": "选片与交互",
  "settings.tab.transfer": "发图与归档",
  "settings.tab.tools": "工具与 MCP",
  "settings.tab.storage": "缓存与存储",
  "settings.tab.update": "软件更新",
  "settings.tab.about": "配置与关于",
} as const;

export type I18nKey = keyof typeof ZH_CN;

const EN: Record<I18nKey, string> = {
  "app.name": "Koma",
  "app.subtitle": "Fast Photo Culling / Burst Compare / Lightweight Darkroom",
  "nav.grid": "Gallery",
  "nav.loupe": "Loupe",
  "nav.compare": "Compare",
  "nav.openFolder": "Open Folder",
  "nav.export": "Batch Export",
  "nav.exifFrame": "EXIF Frame",
  "nav.settings": "Settings",
  "nav.shortcuts": "Shortcuts",
  "action.undo": "Undo",
  "action.redo": "Redo",
  "action.trash": "Move to Trash",
  "action.rename": "Batch Rename",
  "action.refresh": "Refresh",
  "action.cancel": "Cancel",
  "action.confirm": "Confirm",
  "action.close": "Close",
  "toast.undone": "Undone: {label}",
  "toast.redone": "Redone: {label}",
  "toast.nothingToUndo": "Nothing to undo",
  "toast.nothingToRedo": "Nothing to redo",
  "toast.trashed": "Moved {count} group(s) ({files} file(s)) to Trash",
  "toast.trashBlockedCard": "Camera memory cards are strictly read-only",
  "toast.renamed": "Renamed {count} group(s) ({files} file(s))",
  "toast.folderChanged": "External folder change detected, syncing",
  "toast.colorLabelSet": "Color label set: {label}",
  "toast.colorLabelCleared": "Color label cleared",
  "color.none": "None",
  "color.red": "Red",
  "color.yellow": "Yellow",
  "color.green": "Green",
  "color.blue": "Blue",
  "color.purple": "Purple",
  "settings.language": "Interface Language",
  "settings.languageDesc": "Switch between Simplified Chinese and English immediately",
  "settings.surfaceLight": "Light Gallery",
  "settings.surfaceLightDesc": "High-contrast bright gallery palette for daylight review",
  "settings.tab.appearance": "Appearance",
  "settings.tab.culling": "Culling & Controls",
  "settings.tab.transfer": "Share & Archive",
  "settings.tab.tools": "Tools & MCP",
  "settings.tab.storage": "Cache & Storage",
  "settings.tab.update": "Software Update",
  "settings.tab.about": "Config & About",
};

const DICTIONARIES: Record<UiLanguage, Record<I18nKey, string>> = {
  "zh-CN": ZH_CN,
  en: EN,
};

export function normalizeUiLanguage(lang?: string | null): UiLanguage {
  return lang === "en" ? "en" : "zh-CN";
}

export function translate(
  lang: UiLanguage,
  key: I18nKey,
  params?: Record<string, string | number>,
): string {
  const dict = DICTIONARIES[normalizeUiLanguage(lang)];
  let text = dict[key] ?? ZH_CN[key] ?? key;
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      text = text.replaceAll(`{${k}}`, String(v));
    }
  }
  return text;
}

export function pickText(lang: UiLanguage | string | undefined, zh: string, en: string): string {
  return normalizeUiLanguage(lang) === "en" ? en : zh;
}
