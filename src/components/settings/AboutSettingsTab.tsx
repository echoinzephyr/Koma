import React from "react";
import { Download, FileJson, Keyboard, Loader2, Upload } from "lucide-react";
import { BrandIcon } from "../BrandIcon";
import { SettingRow, SettingsSection } from "./SettingsPrimitives";

interface AboutSettingsTabProps {
  busyBackup: "export" | "import" | null;
  onOpenShortcuts: () => void;
  onExportSettings: () => void;
  onImportSettings: () => void;
}

export const AboutSettingsTab: React.FC<AboutSettingsTabProps> = ({
  busyBackup,
  onOpenShortcuts,
  onExportSettings,
  onImportSettings,
}) => (
  <>
    <div className="rounded-2xl bg-gradient-to-br from-white/[0.045] to-white/[0.02] border border-white/[0.095] p-5 flex items-center justify-between gap-4 shadow-[0_2px_16px_rgba(0,0,0,0.22)]">
      <div className="flex items-center gap-4 min-w-0">
        <BrandIcon variant="large" className="w-16 h-16 shrink-0" />
        <div className="min-w-0 space-y-1.5">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-base font-bold text-zinc-100 tracking-tight">
              Koma 拾帧
            </span>
            <span className="px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/35 text-amber-300 text-[10.5px] font-mono font-semibold">
              v0.1.0
            </span>
            <span className="px-2 py-0.5 rounded-full bg-emerald-500/12 border border-emerald-500/30 text-emerald-300 text-[10px]">
              便携与安装双模式
            </span>
          </div>
          <p className="text-[11.5px] text-zinc-400 leading-relaxed">
            支持多品牌 RAW 与暗房工作流的极速看图、连拍拾帧、线性光无损调色、EXIF 相框与本地只读 MCP 协同工具。
          </p>
        </div>
      </div>

      <button
        type="button"
        onClick={onOpenShortcuts}
        className="px-3.5 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.09] text-zinc-200 flex items-center gap-1.5 shrink-0 transition"
      >
        <Keyboard className="w-3.5 h-3.5 text-amber-400" />
        快捷键一览
      </button>
    </div>

    <SettingsSection
      icon={FileJson}
      title="配置备份与迁移"
      subtitle="随时导出或恢复全套偏好设置，换机部署一步到位"
    >
      <SettingRow
        icon={Download}
        title="导出当前设置为 JSON 备份"
        desc="保存强调色、语言偏好、看图习惯、磁盘覆写、外部工具路径与相框默认参数"
      >
        <button
          type="button"
          disabled={busyBackup !== null}
          onClick={onExportSettings}
          className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-[var(--pv-accent-fg)] font-semibold flex items-center gap-1.5 transition"
        >
          {busyBackup === "export" ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Download className="w-3.5 h-3.5" />
          )}
          导出设置
        </button>
      </SettingRow>

      <SettingRow
        icon={Upload}
        title="从 JSON 备份导入设置"
        desc="读取此前导出的 koma-settings.json 并立即生效，不影响已有的星级与选片记录"
      >
        <button
          type="button"
          disabled={busyBackup !== null}
          onClick={onImportSettings}
          className="px-3 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.13] disabled:opacity-40 text-zinc-100 border border-white/[0.08] flex items-center gap-1.5 transition"
        >
          {busyBackup === "import" ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Upload className="w-3.5 h-3.5 text-amber-400" />
          )}
          导入设置
        </button>
      </SettingRow>
    </SettingsSection>
  </>
);
