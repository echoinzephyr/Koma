import React, { useEffect, useState } from "react";
import {
  ArrowDownToLine,
  CheckCircle2,
  ExternalLink,
  FolderOpen,
  Globe,
  Loader2,
  Package,
  RefreshCw,
  Rocket,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { willInstallOnExit } from "../../lib/updatePolicy";
import * as api from "../../lib/api";
import { useI18n } from "../../i18n/useI18n";
import { usePhotoStore } from "../../store/usePhotoStore";
import { formatBytes, type UpdateAssetInfo } from "../../types/media";
import {
  SettingRow,
  SettingsSection,
  ToggleSwitch,
} from "./SettingsPrimitives";

export const UpdateSettingsTab: React.FC = () => {
  const store = usePhotoStore();
  const { l, isEn } = useI18n();
  const s = store.settings;
  const [mirrorDraft, setMirrorDraft] = useState(s.updateMirrorUrl || "");

  useEffect(() => {
    setMirrorDraft(s.updateMirrorUrl || "");
  }, [s.updateMirrorUrl]);

  useEffect(() => {
    if (!store.updateEnv) {
      void store.loadUpdateEnvironment();
    }
  }, [store.updateEnv]);

  const env = store.updateEnv;
  const check = store.updateCheck;
  const dlProgress = store.updateDownloadProgress;
  const pending = store.downloadedUpdate;
  const downloaded = check?.recommendedAsset && check.latestVersion !== pending?.version ? null : pending;
  const automatic = downloaded && willInstallOnExit(s, downloaded);

  const currentVersion = check?.currentVersion ?? env?.currentVersion ?? "0.1.0";
  const installMode = check?.installMode ?? env?.installMode ?? "installed";
  const repoUrl = check?.htmlUrl || env?.repoUrl || "https://github.com/echoinzephyr/Koma/releases";
  const recommendedAsset: UpdateAssetInfo | null = check?.recommendedAsset ?? null;

  const commitMirror = () => {
    const trimmed = mirrorDraft.trim();
    if (trimmed === (s.updateMirrorUrl || "")) return;
    void store.updateSettings({ updateMirrorUrl: trimmed });
  };

  const handleOpenReleasePage = () => {
    if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
      void openUrl(repoUrl).catch(() => {});
    } else {
      window.open(repoUrl, "_blank", "noopener,noreferrer");
    }
  };

  const progressPct =
    dlProgress && dlProgress.totalBytes > 0
      ? Math.min(100, Math.round((dlProgress.downloadedBytes / dlProgress.totalBytes) * 100))
      : 0;

  const assetKindLabel = (kind: UpdateAssetInfo["kind"]) => {
    switch (kind) {
      case "nsisUser":
        return l("当前用户更新包", "Per-user update");
      case "nsis":
        return l("Windows 安装程序 (.exe)", "Windows Setup (.exe)");
      case "msi":
        return l("Windows 安装包 (.msi)", "Windows Installer (.msi)");
      case "portable":
        return l("绿色便携包 (.zip)", "Portable Archive (.zip)");
      default:
        return l("发布附件", "Release Asset");
    }
  };

  const formatCheckedTime = (ts: number | null) => {
    if (!ts) return null;
    try {
      return new Date(ts).toLocaleTimeString(isEn ? "en-US" : "zh-CN", {
        hour: "2-digit",
        minute: "2-digit",
      });
    } catch {
      return null;
    }
  };

  const checkedAtText = formatCheckedTime(store.lastUpdateCheckedAt);

  return (
    <>
      {/* Version & Action Hero Card */}
      <div className="bg-gradient-to-br from-white/[0.045] to-white/[0.02] border border-white/[0.095] p-5 space-y-4">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div className="min-w-0 space-y-1.5">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-base font-bold text-zinc-100 tracking-tight">
                {l("Koma 拾帧", "Koma")}
              </span>
              <span className="px-2 py-0.5 bg-amber-500/15 border border-amber-400/35 text-amber-300 text-[10.5px] font-mono font-semibold">
                v{currentVersion}
              </span>
              <span className="px-2 py-0.5 bg-white/[0.06] border border-white/[0.1] text-zinc-300 text-[10.5px]">
                {installMode === "portable"
                  ? l("便携版", "Portable")
                  : l("安装版", "Installed")}
              </span>
              {check?.hasUpdate && (
                <span className="px-2 py-0.5 bg-emerald-500/16 border border-emerald-400/40 text-emerald-300 text-[10.5px] font-mono font-semibold">
                  {l(`新版本 v${check.latestVersion}`, `Update v${check.latestVersion}`)}
                </span>
              )}
              {check && !downloaded && !check.hasUpdate && !store.updateError && (
                <span className="inline-flex items-center gap-1 text-[11px] text-emerald-300">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {l("已是最新版本", "Up to date")}
                </span>
              )}
            </div>

            {checkedAtText && (
              <div className="text-[11px] font-mono text-zinc-400">
                {l(`上次检查 ${checkedAtText}`, `Last checked ${checkedAtText}`)}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {downloaded ? (
              <>
                <button
                  type="button"
                  disabled={store.downloadingUpdate}
                  onClick={() => void store.installUpdate()}
                  className="px-3.5 py-2 bg-amber-500 hover:bg-amber-400 text-[var(--pv-accent-fg)] font-semibold flex items-center gap-1.5 transition"
                >
                  <Rocket className="w-3.5 h-3.5" />
                  {downloaded.silent
                    ? l("立即重启更新", "Restart to Update")
                    : l("安装更新", "Install Update")}
                </button>
                <button
                  type="button"
                  onClick={() => void api.revealInExplorer(downloaded.filePath)}
                  className="px-3 py-2 bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.09] text-zinc-200 flex items-center gap-1.5 transition"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
                  {l("打开位置", "Show File")}
                </button>
              </>
            ) : check?.hasUpdate && recommendedAsset ? (
              <button
                type="button"
                disabled={store.downloadingUpdate}
                onClick={() => void store.downloadUpdate(recommendedAsset)}
                className="px-3.5 py-2 bg-amber-500 hover:bg-amber-400 disabled:opacity-45 text-[var(--pv-accent-fg)] font-semibold flex items-center gap-1.5 transition"
              >
                {store.downloadingUpdate ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ArrowDownToLine className="w-3.5 h-3.5" />
                )}
                {store.downloadingUpdate
                  ? l("正在下载…", "Downloading…")
                  : l("下载更新", "Download Update")}
              </button>
            ) : null}

            <button
              type="button"
              disabled={store.checkingUpdate || store.downloadingUpdate}
              onClick={() => void store.checkForUpdates(false)}
              className={`px-3.5 py-2 disabled:opacity-45 flex items-center gap-1.5 transition ${
                !check?.hasUpdate && !downloaded
                  ? "bg-amber-500 hover:bg-amber-400 text-[var(--pv-accent-fg)] font-semibold"
                  : "bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.09] text-zinc-200"
              }`}
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${store.checkingUpdate ? "animate-spin" : ""}`}
              />
              {store.checkingUpdate
                ? l("正在检查…", "Checking…")
                : l("检查更新", "Check for Updates")}
            </button>

            <button
              type="button"
              onClick={handleOpenReleasePage}
              className="px-2.5 py-2 bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.08] text-zinc-300 flex items-center gap-1.5 transition"
              title={l("在浏览器打开 GitHub Releases 发布页", "Open GitHub Releases in browser")}
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Releases</span>
            </button>
          </div>
        </div>

        {/* Live Download Progress */}
        {store.downloadingUpdate && dlProgress && (
          <div className="pt-3 border-t border-white/[0.08] space-y-2">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="font-mono text-zinc-200 truncate">
                {dlProgress.phase === "verifying"
                  ? l("正在校验 SHA-256 完整性…", "Verifying SHA-256 checksum…")
                  : dlProgress.fileName}
              </span>
              <div className="flex items-center gap-3 shrink-0 font-mono text-zinc-400 tabular-nums">
                <span>
                  {formatBytes(dlProgress.downloadedBytes)}
                  {dlProgress.totalBytes > 0
                    ? ` / ${formatBytes(dlProgress.totalBytes)}`
                    : ""}
                </span>
                {dlProgress.speedBps > 0 && (
                  <span>{formatBytes(dlProgress.speedBps)}/s</span>
                )}
                <button
                  type="button"
                  onClick={() => void store.cancelUpdateDownload()}
                  className="px-2 py-0.5 bg-white/[0.06] hover:bg-rose-500/20 text-zinc-300 hover:text-rose-200 border border-white/[0.08] inline-flex items-center gap-1 transition"
                >
                  <X className="w-3 h-3" />
                  {l("取消", "Cancel")}
                </button>
              </div>
            </div>
            <div className="h-1.5 bg-white/[0.08] overflow-hidden">
              <div
                className="h-full bg-amber-400 transition-all duration-150"
                style={{ width: `${dlProgress.phase === "verifying" ? 100 : progressPct}%` }}
              />
            </div>
          </div>
        )}

        {env?.lastInstall?.error && (
          <p className="text-rose-300 text-xs break-all">
            {l("上次安装未完成，可重试或前往 Releases 手动安装。", "Installation failed. Retry or install from Releases. ")}
            {env.lastInstall.error}
          </p>
        )}
        {/* Ready / Verified Notice */}
        {downloaded && (
          <div className="pt-3 border-t border-white/[0.08] flex items-center justify-between gap-3 flex-wrap text-[11px]">
            <div className="flex items-center gap-2 text-emerald-300 min-w-0">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <div className="space-y-1">
                <div>{l(`v${downloaded.version} 已就绪 · 签名和 SHA-256 已验证`, `v${downloaded.version} ready · Signature and SHA-256 verified`)}</div>
                <p className="text-zinc-400">
                  {!downloaded.silent
                    ? l("安装需要管理员授权，退出时不会自动安装。", "Administrator approval required. No installation on exit.")
                    : automatic ? l("正常退出后自动安装，下次打开即可使用新版。", "Installs on exit, ready for your next launch.")
                    : l("已暂停退出安装，点击立即重启更新即可安装。", "Automatic installation paused. Restart to Update when ready.")}
                </p>
              </div>
              {automatic && (
                <button type="button" className="shrink-0 px-2 py-1 text-zinc-300 hover:text-white bg-white/[0.06]" onClick={() => void store.deferUpdate()}>
                  {l("暂缓本次更新", "Postpone this version")}
                </button>
              )}
            </div>
          </div>
        )}

        {/* Error Box */}
        {store.updateError && (
          <div className="p-2.5 bg-rose-500/12 border border-rose-500/30 text-rose-200 text-[11px] break-all">
            {store.updateError}
          </div>
        )}
      </div>

      {/* Release Notes (shown only when an update is available) */}
      {check?.hasUpdate && (
        <SettingsSection
          icon={Package}
          title={check.releaseName || `v${check.latestVersion}`}
          subtitle={l(
            "来自 GitHub Releases 的更新说明与对应架构安装包信息",
            "Release notes and matched installer package from GitHub Releases",
          )}
          meta={
            recommendedAsset
              ? `${assetKindLabel(recommendedAsset.kind)} / ${formatBytes(recommendedAsset.sizeBytes)}`
              : undefined
          }
          bodyClassName="p-4 space-y-3"
        >
          {check.releaseNotes.trim() ? (
            <pre className="whitespace-pre-wrap font-sans text-[11.5px] leading-relaxed text-zinc-300 max-h-56 overflow-y-auto bg-[var(--pv-input)] border border-white/[0.08] p-3">
              {check.releaseNotes.trim()}
            </pre>
          ) : (
            <div className="text-[11.5px] text-zinc-400">
              {l("本次发布未附带详细更新说明。", "No release notes provided for this release.")}
            </div>
          )}

        </SettingsSection>
      )}

      {/* Update Preferences */}
      <SettingsSection
        icon={RefreshCw}
        title={l("更新策略与网络", "Update Policy & Network")}
        subtitle={l(
          "配置自动检测时机、预发布测试通道及可选 GitHub 下载镜像前缀",
          "Configure background update checks, pre-release channel, and optional GitHub mirror prefix",
        )}
      >
        <SettingRow
          icon={RefreshCw}
          title={l("启动时静默检查更新", "Check for updates silently on startup")}
          desc={l(
            "启动约 5 秒后检查，此后每 12 小时检查一次。关闭后也会停止自动下载和退出安装。",
            "Check after 5 seconds and every 12 hours. Turning this off also disables automatic downloads and installation.",
          )}
        >
          <ToggleSwitch
            checked={s.autoCheckUpdates}
            onChange={(v) => void store.updateSettings({ autoCheckUpdates: v })}
          />
        </SettingRow>

        <SettingRow
          icon={ArrowDownToLine}
          title={l("后台自动下载", "Download updates in the background")}
          desc={l("自动检查发现更新后，下载并验证适用的更新包。", "Download and verify matching releases after automatic checks.")}
        >
          <ToggleSwitch checked={s.autoDownloadUpdates} onChange={(v) => void store.updateSettings({ autoDownloadUpdates: v })} />
        </SettingRow>
        <SettingRow
          icon={Rocket}
          title={l("退出时自动安装", "Install on exit")}
          desc={l("仅在开启自动检查时生效。需要管理员授权的更新始终由你手动确认。", "Requires automatic checks. Updates needing administrator access always wait for your approval.")}
        >
          <ToggleSwitch checked={s.autoInstallOnExit} onChange={(v) => void store.updateSettings({ autoInstallOnExit: v })} />
        </SettingRow>
        <SettingRow
          icon={Sparkles}
          title={l("接收预发布版本（Beta / RC）", "Include pre-release builds (Beta / RC)")}
          desc={l(
            "开启后会检测 GitHub 上的测试版发布，提前体验新功能",
            "Checks GitHub pre-release tags to try upcoming features early",
          )}
        >
          <ToggleSwitch
            checked={s.includePrereleaseUpdates}
            onChange={(v) =>
              void store.updateSettings({ includePrereleaseUpdates: v })
            }
          />
        </SettingRow>

        <SettingRow
          icon={Globe}
          title={l("GitHub 下载镜像前缀", "GitHub Download Mirror Prefix")}
          desc={l(
            "留空则直连 GitHub 并自动遵循 Windows 系统代理；如需加速可填写 https:// 开头的镜像前缀（例如 https://gh-proxy.com/）",
            "Leave empty to connect directly using your Windows system proxy, or enter an https:// mirror prefix",
          )}
        >
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              data-settings-inline-input="true"
              value={mirrorDraft}
              onChange={(e) => setMirrorDraft(e.target.value)}
              onBlur={commitMirror}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  commitMirror();
                  e.currentTarget.blur();
                }
              }}
              placeholder={l("留空直连 / 走系统代理", "Direct / System Proxy")}
              className="w-56 px-2.5 py-1 bg-[var(--pv-input)] border border-white/[0.1] font-mono text-[11px] text-zinc-100 focus:outline-none focus:border-amber-400/60"
            />
            {mirrorDraft && (
              <button
                type="button"
                onClick={() => {
                  setMirrorDraft("");
                  void store.updateSettings({ updateMirrorUrl: "" });
                }}
                className="px-2 py-1 bg-white/[0.05] hover:bg-white/[0.12] border border-white/[0.08] text-zinc-400 hover:text-zinc-100 text-[11px] transition"
              >
                {l("清空", "Clear")}
              </button>
            )}
          </div>
        </SettingRow>
      </SettingsSection>
    </>
  );
};
