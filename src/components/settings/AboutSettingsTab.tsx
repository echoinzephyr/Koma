import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  Camera,
  Download,
  FileCode2,
  FileJson,
  FolderOpen,
  Keyboard,
  Loader2,
  RefreshCw,
  Upload,
} from "lucide-react";
import * as api from "../../lib/api";
import { usePhotoStore } from "../../store/usePhotoStore";
import type { ProfilesSummary } from "../../types/media";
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
}) => {
  const pushToast = usePhotoStore((s) => s.pushToast);
  const [profiles, setProfiles] = useState<ProfilesSummary | null>(null);
  const [loadingProfiles, setLoadingProfiles] = useState(false);
  const [exportingTemplate, setExportingTemplate] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoadingProfiles(true);
    void api
      .getCameraProfilesSummary()
      .then((res) => {
        if (!cancelled) setProfiles(res);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingProfiles(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleReloadProfiles = async () => {
    setLoadingProfiles(true);
    try {
      const res = await api.reloadCameraProfiles();
      setProfiles(res);
      const warnSuffix =
        res.warnings.length > 0 ? `（${res.warnings.length} 条解析警告）` : "";
      pushToast(
        `已重载 ${res.brands.length} 个相机品牌配置${warnSuffix}`,
        res.warnings.length > 0 ? "warn" : "success",
      );
    } catch (err) {
      pushToast(`重载品牌配置失败: ${String(err)}`, "error");
    } finally {
      setLoadingProfiles(false);
    }
  };

  const handleOpenProfilesDir = async () => {
    try {
      await api.openProfilesDir();
    } catch (err) {
      pushToast(`打开配置目录失败: ${String(err)}`, "error");
    }
  };

  const handleExportTemplate = async (brandId: "nikon" | "sony") => {
    setExportingTemplate(brandId);
    try {
      const path = await api.exportSampleProfile(brandId);
      pushToast(`已导出模板至 ${path}`, "success");
      const refreshed = await api.getCameraProfilesSummary();
      setProfiles(refreshed);
    } catch (err) {
      pushToast(`导出模板失败: ${String(err)}`, "error");
    } finally {
      setExportingTemplate(null);
    }
  };

  return (
    <>
      <div className="bg-gradient-to-br from-white/[0.045] to-white/[0.02] border border-white/[0.095] p-5 flex items-center justify-between gap-4 shadow-[0_2px_16px_rgba(0,0,0,0.22)]">
        <div className="flex items-center gap-4 min-w-0">
          <BrandIcon variant="large" className="w-16 h-16 shrink-0" />
          <div className="min-w-0 space-y-1.5">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-base font-bold text-zinc-100 tracking-tight">
                Koma 拾帧
              </span>
              <span className="px-2 py-0.5 bg-amber-500/15 border border-amber-400/35 text-amber-300 text-[10.5px] font-mono font-semibold">
                v0.1.0
              </span>
              <span className="px-2 py-0.5 bg-emerald-500/12 border border-emerald-500/30 text-emerald-300 text-[10px]">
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
          className="px-3.5 py-2 bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.09] text-zinc-200 flex items-center gap-1.5 shrink-0 transition"
        >
          <Keyboard className="w-3.5 h-3.5 text-amber-400" />
          快捷键一览
        </button>
      </div>

      <SettingsSection
        icon={Camera}
        title="品牌与机型配置（data/profiles/）"
        subtitle="无需重新编译：向配置目录放入 .toml 即可新增或覆盖相机品牌、存储卡识别规则、RAW 格式与创意工坊机型"
        headerRight={
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleOpenProfilesDir()}
              className="px-2.5 py-1.5 bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-zinc-200 text-[11px] flex items-center gap-1.5 transition"
            >
              <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
              打开配置目录
            </button>
            <button
              type="button"
              disabled={loadingProfiles}
              onClick={() => void handleReloadProfiles()}
              className="px-2.5 py-1.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-45 text-[var(--pv-accent-fg)] font-semibold text-[11px] flex items-center gap-1.5 transition"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loadingProfiles ? "animate-spin" : ""}`}
              />
              重新加载配置
            </button>
          </div>
        }
        bodyClassName="p-4 space-y-3"
      >
        {profiles ? (
          <>
            <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400 flex-wrap">
              <span className="font-mono text-[10.5px] text-zinc-400 truncate max-w-full">
                目录：{profiles.profilesDir}
              </span>
              <span className="text-zinc-500 tabular-nums shrink-0">
                外部覆盖文件 {profiles.externalFileCount} 个
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {profiles.brands.map((brand) => (
                <div
                  key={brand.id}
                  className="bg-[var(--pv-input)] border border-white/[0.08] px-3 py-2.5 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 shrink-0 border border-white/25"
                        style={{ backgroundColor: brand.accent }}
                      />
                      <span className="text-xs font-semibold text-zinc-100 truncate">
                        {brand.name}
                      </span>
                      <span className="px-1.5 py-0.5 bg-white/[0.06] border border-white/[0.08] text-[9.5px] font-mono text-zinc-300">
                        {brand.badge}
                      </span>
                    </div>
                    <span
                      className={`px-1.5 py-0.5 text-[9.5px] border shrink-0 ${
                        brand.fromExternal
                          ? "bg-amber-500/15 border-amber-400/35 text-amber-300"
                          : "bg-white/[0.04] border-white/[0.08] text-zinc-400"
                      }`}
                    >
                      {brand.fromExternal ? "外部覆盖" : "内置"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[10.5px] text-zinc-400">
                    <span className="font-mono uppercase truncate">
                      RAW：{brand.rawExts.length > 0 ? brand.rawExts.join(" / ") : "无"}
                    </span>
                    <span className="tabular-nums shrink-0">
                      扩展机型 {brand.cameraCount} 款
                    </span>
                  </div>
                </div>
              ))}
            </div>

            {profiles.warnings.length > 0 && (
              <div className="bg-amber-500/10 border border-amber-500/30 p-3 space-y-1">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-300">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  检测到 {profiles.warnings.length} 条配置解析警告（已自动跳过异常文件）
                </div>
                <div className="space-y-0.5 text-[10.5px] font-mono text-amber-200/90 max-h-24 overflow-y-auto">
                  {profiles.warnings.map((w, idx) => (
                    <div key={`${w.file}-${idx}`} className="break-all">
                      [{w.file}] {w.message}
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="pt-1 border-t border-white/[0.06] flex items-center justify-between gap-2 flex-wrap">
              <span className="text-[11px] text-zinc-400">
                导出内置模板作为参考，修改后点击“重新加载配置”即时生效
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={exportingTemplate !== null}
                  onClick={() => void handleExportTemplate("nikon")}
                  className="px-2.5 py-1 bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-45 border border-white/[0.08] text-zinc-200 text-[11px] flex items-center gap-1.5 transition"
                >
                  {exportingTemplate === "nikon" ? (
                    <Loader2 className="w-3 h-3 animate-spin text-amber-400" />
                  ) : (
                    <FileCode2 className="w-3 h-3 text-amber-400" />
                  )}
                  导出 nikon.toml 模板
                </button>
                <button
                  type="button"
                  disabled={exportingTemplate !== null}
                  onClick={() => void handleExportTemplate("sony")}
                  className="px-2.5 py-1 bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-45 border border-white/[0.08] text-zinc-200 text-[11px] flex items-center gap-1.5 transition"
                >
                  {exportingTemplate === "sony" ? (
                    <Loader2 className="w-3 h-3 animate-spin text-amber-400" />
                  ) : (
                    <FileCode2 className="w-3 h-3 text-amber-400" />
                  )}
                  导出 sony.toml 模板
                </button>
              </div>
            </div>
          </>
        ) : (
          <div className="py-4 flex items-center justify-center gap-2 text-zinc-400 text-xs">
            <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
            <span>正在读取相机品牌配置…</span>
          </div>
        )}
      </SettingsSection>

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
            className="px-3 py-1.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-[var(--pv-accent-fg)] font-semibold flex items-center gap-1.5 transition"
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
            className="px-3 py-1.5 bg-white/[0.07] hover:bg-white/[0.13] disabled:opacity-40 text-zinc-100 border border-white/[0.08] flex items-center gap-1.5 transition"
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
};
