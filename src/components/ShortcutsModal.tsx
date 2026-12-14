import React from "react";
import { Keyboard, X } from "lucide-react";
import { usePhotoStore } from "../store/usePhotoStore";

const SHORTCUT_GROUPS = [
  {
    title: "选片与评级（极速键盘流）",
    items: [
      { keys: ["P"], desc: "标为入选 (Pick)" },
      { keys: ["X"], desc: "标为淘汰 (Reject)" },
      { keys: ["U"], desc: "清除标记" },
      { keys: ["1", "-", "5"], desc: "评 1 ~ 5 星（0 清除星级）" },
      { keys: ["6", "7", "8", "9"], desc: "颜色标签（红 / 黄 / 绿 / 蓝，Shift+9 紫色）" },
      { keys: ["Ctrl+Z", "Ctrl+Shift+Z"], desc: "撤销 / 重做选片与调色操作" },
      { keys: ["Delete"], desc: "将选中本地照片移入回收站（相机存储卡只读保护）" },
      { keys: ["F"], desc: "快速循环筛选（全部 / 仅入选 / 隐藏淘汰）" },
    ],
  },
  {
    title: "浏览、缩放与连拍对比",
    items: [
      { keys: ["←", "→", "J", "K"], desc: "切换上一张 / 下一张" },
      { keys: ["Space", "Enter"], desc: "网格视图 ↔ 大图检视" },
      { keys: ["Z", "双击"], desc: "100% 查对焦放大（纯 ARW 自动真解码）" },
      { keys: ["A"], desc: "大图 / 对比模式开关实时峰值对焦轮廓" },
      { keys: ["H"], desc: "大图 / 对比模式开关高光过曝 / 暗部死黑提示" },
      { keys: ["C"], desc: "进入/退出 连拍并排对比模式" },
      { keys: ["Tab"], desc: "画廊切换文件核对 / 大图切换沉浸模式" },
    ],
  },
  {
    title: "轻量无损调整与导出",
    items: [
      { keys: ["E"], desc: "画廊快速调整 / 大图轻量调整" },
      { keys: ["I"], desc: "画廊悬浮信息 / 大图 EXIF 与直方图" },
      { keys: ["D"], desc: "画廊行内参数" },
      { keys: ["B"], desc: "画廊文件核对" },
      { keys: ["[", "]"], desc: "逆时针 / 顺时针旋转 90°" },
      { keys: ["\\"], desc: "按住对比原图 (Before / After)" },
      { keys: ["Ctrl+C"], desc: "复制选中照片文件到系统剪贴板（直接 Ctrl+V 发微信/贴文件夹）" },
      { keys: ["拖拽卡片"], desc: "按住照片直接拖出窗口，扔进微信 / QQ / 桌面 / Lightroom" },
      { keys: ["空白处拖框"], desc: "在网格空白处按住拖动，像资源管理器一样框选多张照片" },
      { keys: ["Ctrl+Shift+C / V"], desc: "复制 / 粘贴调色配方到多张照片" },
      { keys: ["Ctrl+E"], desc: "打开批量归档导出窗口" },
      { keys: ["Ctrl+O"], desc: "打开文件夹或存储卡" },
    ],
  },
];

export const ShortcutsModal: React.FC = () => {
  const store = usePhotoStore();
  if (!store.shortcutsModalOpen) return null;

  return (
    <div
      onClick={() => store.setShortcutsModalOpen(false)}
      className="pv-backdrop-in fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="摄影师键盘流快捷键速查"
        onClick={(e) => e.stopPropagation()}
        className="oa-keys pv-modal-in w-full max-w-xl bg-[var(--pv-panel)] border border-white/[0.11] overflow-hidden"
      >
        <div className="px-5 py-3.5 border-b border-white/[0.07] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Keyboard className="w-4 h-4 text-amber-400" />
            <h2 className="text-sm font-semibold text-zinc-100">
              摄影师键盘流快捷键速查
            </h2>
          </div>
          <button
            onClick={() => store.setShortcutsModalOpen(false)}
            className="p-1 text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.07]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5 max-h-[75vh] overflow-y-auto">
          {SHORTCUT_GROUPS.map((group) => (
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
                    <div className="flex items-center gap-1">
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
