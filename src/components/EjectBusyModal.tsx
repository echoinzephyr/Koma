import React, { useState } from "react";
import {
  AlertTriangle,
  AppWindow,
  FolderOpen,
  Loader2,
  RefreshCw,
  ShieldAlert,
  X,
} from "lucide-react";
import * as api from "../lib/api";
import { useI18n } from "../i18n/useI18n";
import { usePhotoStore } from "../store/usePhotoStore";
import { EjectIcon } from "./EjectIcon";

export const EjectBusyModal: React.FC = () => {
  const store = usePhotoStore();
  const { isEn, l } = useI18n();
  const busyState = store.ejectBusyState;
  const [closingExplorer, setClosingExplorer] = useState(false);
  const [closingPid, setClosingPid] = useState<number | null>(null);

  if (!busyState) return null;

  const { driveLabel, result } = busyState;
  const isRetrying = store.ejectingMounts.some(
    (m) => m.toUpperCase() === result.mountPath.toUpperCase(),
  );
  const hasExplorerWindows = result.blockers.some(
    (b) => b.isExplorer && b.explorerWindowCount > 0,
  );

  const handleCloseExplorerAndRetry = async () => {
    setClosingExplorer(true);
    try {
      const closed = await api.closeExplorerWindowsForDrive(result.mountPath);
      if (closed > 0) {
        store.pushToast(
          l(
            `已关闭 ${closed} 个打开该盘的资源管理器窗口`,
            `Closed ${closed} File Explorer window(s) using this drive`,
          ),
          "neutral",
        );
      }
      await store.ejectDrive(result.mountPath, true);
    } catch (err) {
      store.pushToast(
        l(
          `关闭资源管理器窗口失败：${String(err)}`,
          `Failed to close File Explorer windows: ${String(err)}`,
        ),
        "error",
      );
    } finally {
      setClosingExplorer(false);
    }
  };

  const handleCloseProcessGently = async (pid: number, name: string) => {
    setClosingPid(pid);
    try {
      const sent = await api.requestCloseBlockerProcess(pid);
      if (sent) {
        store.pushToast(
          l(
            `已向 ${name} 发送关闭请求（如有未保存内容请先保存），随后点重试即可`,
            `Sent close request to ${name} (save any unsaved work first), then click Retry`,
          ),
          "neutral",
        );
      } else {
        store.pushToast(
          l(
            `${name} 为后台进程无可见窗口，请手动停止后再重试`,
            `${name} is a background process with no visible window. Stop it manually and retry.`,
          ),
          "warn",
        );
      }
    } catch (err) {
      store.pushToast(String(err), "warn");
    } finally {
      setClosingPid(null);
    }
  };

  return (
    <div className="pv-backdrop-in fixed inset-0 z-[70] bg-black/75 flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="eject-busy-title"
        className="pv-modal-in w-full max-w-lg bg-[var(--pv-panel)] border border-white/[0.1] overflow-hidden flex flex-col"
      >
        {/* Header */}
        <div className="px-5 py-4 bg-[var(--pv-topbar)] border-b border-white/[0.07] flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-9 h-9 bg-amber-500/15 border border-amber-400/35 flex items-center justify-center text-amber-400 shrink-0 mt-0.5">
              <AlertTriangle className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <h2
                id="eject-busy-title"
                className="text-sm font-semibold text-zinc-100 leading-snug"
              >
                {l(`无法安全弹出 ${driveLabel}`, `Cannot Safely Eject ${driveLabel}`)}
              </h2>
              <p className="text-[11.5px] text-zinc-400 mt-0.5 leading-relaxed">
                {result.vetoReason ||
                  l(
                    "检测到该设备当前正被其他程序占用，为保护数据安全已中止卸载。",
                    "This device is currently in use by another program. Ejection was cancelled to protect your data.",
                  )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => store.dismissEjectBusy()}
            className="p-1.5 text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.07] transition shrink-0"
            title={l("关闭 (Esc)", "Close (Esc)")}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-3.5 max-h-[58vh] overflow-y-auto text-xs">
          {result.ejectedLetters.length > 1 && (
            <div className="bg-white/[0.03] border border-white/[0.07] px-3 py-2 text-[11px] text-zinc-400">
              {l("同一物理设备关联分区：", "Partitions on the same physical device:")}
              <span className="text-zinc-200 font-mono ml-1">
                {result.ejectedLetters.join(" / ")}
              </span>
            </div>
          )}

          {result.blockers.length > 0 ? (
            <div className="space-y-2">
              <div className="text-[11px] font-medium text-zinc-400">
                {l("检测到以下程序正在使用该设备：", "The following programs are using this device:")}
              </div>
              {result.blockers.map((blocker) => {
                const isClosing = closingPid === blocker.pid;
                return (
                  <div
                    key={`${blocker.pid}-${blocker.processName}`}
                    className="bg-white/[0.025] border border-white/[0.07] p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <div
                          className={`w-7 h-7 flex items-center justify-center shrink-0 border ${
                            blocker.isExplorer
                              ? "bg-amber-500/12 border-amber-400/30 text-amber-300"
                              : "bg-sky-500/12 border-sky-400/30 text-sky-300"
                          }`}
                        >
                          {blocker.isExplorer ? (
                            <FolderOpen className="w-3.5 h-3.5" />
                          ) : (
                            <AppWindow className="w-3.5 h-3.5" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="font-semibold text-zinc-100 truncate">
                            {blocker.isExplorer
                              ? isEn
                                ? `File Explorer${
                                    blocker.explorerWindowCount > 0
                                      ? ` (${blocker.explorerWindowCount} window${blocker.explorerWindowCount === 1 ? "" : "s"})`
                                      : ""
                                  }`
                                : `文件资源管理器${
                                    blocker.explorerWindowCount > 0
                                      ? `（${blocker.explorerWindowCount} 个窗口）`
                                      : ""
                                  }`
                              : blocker.processName}
                          </div>
                          {blocker.pid > 0 && (
                            <div className="text-[10px] text-zinc-500 font-mono">
                              PID {blocker.pid}
                            </div>
                          )}
                        </div>
                      </div>

                      {blocker.isExplorer && blocker.explorerWindowCount > 0 ? (
                        <button
                          type="button"
                          disabled={closingExplorer || isRetrying}
                          onClick={() => void handleCloseExplorerAndRetry()}
                          className="px-2.5 py-1 bg-amber-500/18 hover:bg-amber-500/28 border border-amber-400/40 text-amber-200 text-[11px] font-medium flex items-center gap-1.5 shrink-0 disabled:opacity-50 transition"
                        >
                          {closingExplorer ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <EjectIcon className="w-3 h-3" />
                          )}
                          {l("关闭窗口并重试", "Close Windows & Retry")}
                        </button>
                      ) : blocker.canCloseGently ? (
                        <button
                          type="button"
                          disabled={isClosing || isRetrying}
                          onClick={() =>
                            void handleCloseProcessGently(
                              blocker.pid,
                              blocker.processName,
                            )
                          }
                          className="px-2.5 py-1 bg-white/[0.07] hover:bg-white/[0.14] text-zinc-200 text-[11px] font-medium flex items-center gap-1.5 shrink-0 disabled:opacity-50 transition"
                          title={l(
                            "发送正常关闭请求（WM_CLOSE），保留未保存提示，不强制结束进程",
                            "Send a graceful close request (WM_CLOSE) without force-terminating the process",
                          )}
                        >
                          {isClosing && (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          )}
                          {l("请求关闭", "Request Close")}
                        </button>
                      ) : (
                        <span className="text-[10.5px] text-zinc-500 shrink-0">
                          {l("请手动关闭", "Close manually")}
                        </span>
                      )}
                    </div>

                    {blocker.samplePaths.length > 0 && (
                      <div className="bg-black/30 border border-white/[0.05] px-2.5 py-1.5 space-y-0.5">
                        {blocker.samplePaths.map((p) => (
                          <div
                            key={p}
                            title={p}
                            className="text-[10.5px] font-mono text-zinc-400 truncate"
                          >
                            {p}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="bg-white/[0.025] border border-white/[0.07] p-3.5 flex items-start gap-2.5">
              <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-1 text-[11.5px] text-zinc-300 leading-relaxed">
                <div className="font-medium text-zinc-100">
                  {l(
                    "未在当前用户桌面应用中发现直接文件句柄",
                    "No direct file handles found in user desktop apps",
                  )}
                </div>
                <p className="text-zinc-400">
                  {l(
                    "占用可能来自管理员权限窗口、杀毒软件实时扫描、或 Windows 搜索索引服务。请关闭相关程序或等待几秒让系统完成后台写入后重试。",
                    "The lock may come from an administrator window, antivirus real-time scanning, or Windows Search indexing. Close related programs or wait a few seconds for background writes to finish, then retry.",
                  )}
                </p>
              </div>
            </div>
          )}

          <p className="text-[10.5px] text-zinc-500 leading-relaxed">
            {l(
              "为避免存储卡或移动硬盘数据损坏，Koma 不会跳过系统锁卷强制卸载；关闭上述占用后点击「重试安全弹出」即可。",
              "To prevent data corruption on memory cards or external drives, Koma never forces a locked volume off. Close the apps above and click Retry Safe Eject.",
            )}
          </p>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-[var(--pv-panel)] border-t border-white/[0.07] flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => store.dismissEjectBusy()}
            className="px-3.5 py-1.5 bg-white/[0.06] hover:bg-white/[0.12] text-zinc-300 text-xs transition"
          >
            {l("稍后再试", "Try Later")}
          </button>
          {hasExplorerWindows && (
            <button
              type="button"
              disabled={closingExplorer || isRetrying}
              onClick={() => void handleCloseExplorerAndRetry()}
              className="px-3.5 py-1.5 bg-white/[0.09] hover:bg-white/[0.16] text-zinc-100 text-xs font-medium flex items-center gap-1.5 disabled:opacity-50 transition"
            >
              {closingExplorer && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {l("关闭文件夹窗口并重试", "Close Folder Windows & Retry")}
            </button>
          )}
          <button
            type="button"
            disabled={isRetrying || closingExplorer}
            onClick={() => void store.ejectDrive(result.mountPath, true)}
            className="px-4 py-1.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-[var(--pv-accent-fg)] text-xs font-semibold flex items-center gap-1.5 shadow shadow-amber-500/20 transition"
          >
            {isRetrying ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            {l("重试安全弹出", "Retry Safe Eject")}
          </button>
        </div>
      </div>
    </div>
  );
};
