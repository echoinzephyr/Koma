import React, { useMemo } from "react";
import { Keyboard, X } from "lucide-react";
import { useI18n } from "../i18n/useI18n";
import { usePhotoStore } from "../store/usePhotoStore";

interface ShortcutGroup {
  title: string;
  items: { keys: string[]; desc: string }[];
}

function buildShortcutGroups(isEn: boolean): ShortcutGroup[] {
  const l = (zh: string, en: string) => (isEn ? en : zh);
  return [
    {
      title: l("选片与评级（极速键盘流）", "Culling & Rating (Fast Keyboard Flow)"),
      items: [
        { keys: ["P"], desc: l("标为入选 (Pick)", "Flag as Pick") },
        { keys: ["X"], desc: l("标为淘汰 (Reject)", "Flag as Reject") },
        { keys: ["U"], desc: l("清除标记", "Clear Flag") },
        {
          keys: ["1", "-", "5"],
          desc: l("评 1 ~ 5 星（0 清除星级）", "Rate 1–5 stars (0 to clear)"),
        },
        {
          keys: ["6", "7", "8", "9"],
          desc: l(
            "颜色标签（红 / 黄 / 绿 / 蓝，Shift+9 紫色）",
            "Color label (Red / Yellow / Green / Blue, Shift+9 Purple)",
          ),
        },
        {
          keys: ["Ctrl+Z", "Ctrl+Shift+Z"],
          desc: l("撤销 / 重做选片与调色操作", "Undo / Redo culling & edit actions"),
        },
        {
          keys: ["Delete"],
          desc: l(
            "将选中本地照片移入回收站（相机存储卡只读保护）",
            "Move selected local photos to Trash (camera cards are read-only)",
          ),
        },
        {
          keys: ["F"],
          desc: l(
            "快速循环筛选（全部 / 仅入选 / 隐藏淘汰）",
            "Cycle quick filter (All / Picked / Hide Rejected)",
          ),
        },
      ],
    },
    {
      title: l("浏览、缩放与连拍对比", "Navigation, Zoom & Burst Compare"),
      items: [
        {
          keys: ["←", "→", "J", "K"],
          desc: l("切换上一张 / 下一张", "Previous / Next photo"),
        },
        {
          keys: ["Space", "Enter"],
          desc: l("网格视图 ↔ 大图检视", "Toggle Gallery Grid / Loupe View"),
        },
        {
          keys: isEn ? ["Z", "Double-click"] : ["Z", "双击"],
          desc: l(
            "100% 查对焦放大（纯 ARW 自动真解码）",
            "100% focus zoom (auto full decode for RAW-only)",
          ),
        },
        {
          keys: ["A"],
          desc: l(
            "大图 / 对比模式开关实时峰值对焦轮廓",
            "Toggle live focus peaking in Loupe / Compare",
          ),
        },
        {
          keys: ["H"],
          desc: l(
            "大图 / 对比模式开关高光过曝 / 暗部死黑提示",
            "Toggle highlight / shadow clipping warning in Loupe / Compare",
          ),
        },
        {
          keys: ["C"],
          desc: l("进入/退出 连拍并排对比模式", "Enter / Exit Burst Side-by-Side Compare"),
        },
        {
          keys: ["Tab"],
          desc: l(
            "画廊切换文件核对 / 大图切换沉浸模式",
            "Toggle File Audit in Gallery / Immersive Mode in Loupe",
          ),
        },
      ],
    },
    {
      title: l("轻量无损调整与导出", "Non-Destructive Adjustments & Export"),
      items: [
        {
          keys: ["E"],
          desc: l(
            "画廊快速调整 / 大图轻量调整",
            "Quick Adjust in Gallery / Lightweight Darkroom in Loupe",
          ),
        },
        {
          keys: ["I"],
          desc: l(
            "画廊悬浮信息 / 大图 EXIF 与直方图",
            "Hover Info in Gallery / EXIF & Histogram in Loupe",
          ),
        },
        { keys: ["D"], desc: l("画廊行内参数", "Inline EXIF in Gallery") },
        { keys: ["B"], desc: l("画廊文件核对", "File Audit in Gallery") },
        { keys: ["[", "]"], desc: l("逆时针 / 顺时针旋转 90°", "Rotate 90° CCW / CW") },
        {
          keys: ["\\"],
          desc: l("按住对比原图 (Before / After)", "Hold to compare original (Before / After)"),
        },
        {
          keys: ["Ctrl+C"],
          desc: l(
            "复制选中照片文件到系统剪贴板（直接 Ctrl+V 发微信/贴文件夹）",
            "Copy selected photo files to clipboard (Ctrl+V into chat or folder)",
          ),
        },
        {
          keys: isEn ? ["Drag Card"] : ["拖拽卡片"],
          desc: l(
            "按住照片直接拖出窗口，扔进微信 / QQ / 桌面 / Lightroom",
            "Drag photos out of the window into chat apps, Desktop, or Lightroom",
          ),
        },
        {
          keys: isEn ? ["Marquee Drag"] : ["空白处拖框"],
          desc: l(
            "在网格空白处按住拖动，像资源管理器一样框选多张照片",
            "Drag on empty grid space to box-select multiple photos",
          ),
        },
        {
          keys: ["Ctrl+Shift+C / V"],
          desc: l("复制 / 粘贴调色配方到多张照片", "Copy / Paste edit recipe across photos"),
        },
        { keys: ["Ctrl+E"], desc: l("打开批量归档导出窗口", "Open Batch Export dialog") },
        { keys: ["Ctrl+O"], desc: l("打开文件夹或存储卡", "Open folder or memory card") },
      ],
    },
  ];
}

export const ShortcutsModal: React.FC = () => {
  const store = usePhotoStore();
  const { isEn, l } = useI18n();
  const groups = useMemo(() => buildShortcutGroups(isEn), [isEn]);

  if (!store.shortcutsModalOpen) return null;

  return (
    <div
      onClick={() => store.setShortcutsModalOpen(false)}
      className="pv-backdrop-in fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={l("摄影师键盘流快捷键速查", "Keyboard Shortcuts")}
        onClick={(e) => e.stopPropagation()}
        className="oa-keys pv-modal-in w-full max-w-xl bg-[var(--pv-panel)] border border-white/[0.11] overflow-hidden"
      >
        <div className="px-5 py-3.5 border-b border-white/[0.07] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Keyboard className="w-4 h-4 text-amber-400" />
            <h2 className="text-sm font-semibold text-zinc-100">
              {l("摄影师键盘流快捷键速查", "Keyboard Shortcuts")}
            </h2>
          </div>
          <button
            onClick={() => store.setShortcutsModalOpen(false)}
            aria-label={l("关闭", "Close")}
            className="p-1 text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.07]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5 max-h-[75vh] overflow-y-auto">
          {groups.map((group) => (
            <div key={group.title}>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-amber-400/90 mb-2">
                {group.title}
              </div>
              <div className="space-y-1.5">
                {group.items.map((item) => (
                  <div
                    key={item.desc}
                    className="flex items-center justify-between py-1.5 px-2.5 bg-white/[0.025] border border-white/[0.04]"
                  >
                    <span className="text-xs text-zinc-300">{item.desc}</span>
                    <div className="flex items-center gap-1 shrink-0 ml-3">
                      {item.keys.map((k) => (
                        <kbd
                          key={k}
                          className="px-2 py-0.5 rounded bg-[var(--pv-input)] border border-white/15 text-[11px] font-mono text-zinc-200 "
                        >
                          {k}
                        </kbd>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
