import React from "react";
import { ArrowLeftRight, ArrowRight, Keyboard, RefreshCw, X } from "lucide-react";
import { usePhotoStore } from "../store/usePhotoStore";
import { driveDeviceBadge, formatBytes, type DriveInfo } from "../types/media";
import { KomaWordmark, CoverPlate } from "./Archive";
import { EjectIcon } from "./EjectIcon";

interface WelcomeViewProps {
  isDragOver?: boolean;
}

interface RecentFolderMeta {
  title: string;
  subtitle: string;
  isDrive: boolean;
  isSonyCard: boolean;
  isRemovable: boolean;
}

function formatRecentFolder(
  rawPath: string,
  drives: DriveInfo[],
  isEn: boolean,
): RecentFolderMeta {
  const trimmed = rawPath.trim().replace(/[\\/]+$/, "");
  const driveMatch = /^([a-zA-Z]):$/.exec(trimmed);
  if (driveMatch) {
    const letter = `${driveMatch[1].toUpperCase()}:`;
    const matched = drives.find((d) => d.letter.toUpperCase() === letter);
    if (matched) {
      return {
        title: `${matched.label} (${matched.letter})`,
        subtitle: matched.mountPath,
        isDrive: true,
        isSonyCard: Boolean(matched.cameraBrand || matched.isSonyCard),
        isRemovable: matched.isRemovable || matched.hasDcim,
      };
    }
    return {
      title: isEn ? `Drive (${letter})` : `磁盘 (${letter})`,
      subtitle: `${letter}\\`,
      isDrive: true,
      isSonyCard: false,
      isRemovable: false,
    };
  }

  const parts = trimmed.split(/[\\/]/).filter(Boolean);
  const name = parts.pop() || rawPath;
  const parent = parts.join("\\");
  return {
    title: name,
    subtitle: parent || rawPath,
    isDrive: false,
    isSonyCard: false,
    isRemovable: false,
  };
}

export const WelcomeView: React.FC<WelcomeViewProps> = ({
  isDragOver = false,
}) => {
  const {
    drives,
    loadingDrives,
    ejectingMounts,
    refreshDrives,
    ejectDrive,
    openFolder,
    browseAndOpenFolder,
    settings,
    updateSettings,
    clearRecentFolders,
    setShortcutsModalOpen,
  } = usePhotoStore();

  const cardDrives = drives.filter(
    (d) =>
      Boolean(d.cameraBrand) ||
      d.isSonyCard ||
      d.isRemovable ||
      d.hasDcim ||
      Boolean(d.canEject) ||
      Boolean(d.ejectBlockReason),
  );
  const isProbing = loadingDrives || drives.some((d) => d.probing);
  const recentFolders = settings.recentFolders.slice(0, 6);

  const removeRecentFolder = (dir: string) => {
    const next = settings.recentFolders.filter((item) => item !== dir);
    void updateSettings({ recentFolders: next });
  };

  const en = settings.uiLanguage === "en";
  const coverLeft = settings.welcomeCoverSide === "left";
  const coverStyle = settings.welcomeCoverStyle || "original";
  return (
    <main
      className="oa-welcome"
      data-cover={coverLeft ? "left" : "right"}
      data-cover-style={coverStyle}
    >
      <section className="oa-opening">
        <div className="oa-edition">
          {en ? `PHOTO YEARBOOK / ${new Date().getFullYear()}` : `拾帧 / 影像年鉴 ${new Date().getFullYear()}`}
        </div>
        <KomaWordmark />
        <div className="oa-issue">Optical Archive</div>
        <button
          className="oa-primary"
          onClick={() => void browseAndOpenFolder()}
        >
          {en ? "Open folder" : "打开照片目录"} <kbd>Ctrl + O</kbd>
          <ArrowRight size={19} />
        </button>
        <div className="oa-library">
          <div className="oa-heading">
            {en ? "Connected media" : "连接设备"}
            <button onClick={() => void refreshDrives()}>
              <RefreshCw
                size={13}
                className={isProbing ? "animate-spin" : ""}
              />
              {en ? "Refresh" : "扫描存储卡"}
            </button>
          </div>
          {!cardDrives.length && (
            <p>
              {isProbing
                ? en
                  ? "Scanning…"
                  : "正在检测…"
                : en
                  ? "No removable media"
                  : "未检测到移动设备"}
            </p>
          )}
          {cardDrives.map((d) => {
            const ejecting = ejectingMounts.some(
              (m) => m.toUpperCase() === d.mountPath.toUpperCase(),
            );
            const pct =
              d.totalBytes > 0 ? 100 * (1 - d.freeBytes / d.totalBytes) : 0;
            return (
              <div className="oa-entry" key={d.mountPath}>
                <button
                  onClick={() => void openFolder(d.mountPath)}
                  title={d.mountPath}
                >
                  <strong>
                    {d.label} ({d.letter})
                  </strong>
                  <small>
                    {driveDeviceBadge(d).label} {d.hasDcim ? "DCIM" : ""}{" "}
                    {d.hasSonyVideo ? "VIDEO" : ""}
                  </small>
                  <small>
                    {d.probing
                      ? "…"
                      : d.probeTimedOut
                        ? en
                          ? "Timed out"
                          : "检测超时"
                        : d.totalBytes
                          ? (en ? "Free " : "可用 ") +
                            formatBytes(d.freeBytes) +
                            " / " +
                            formatBytes(d.totalBytes)
                          : "—"}
                  </small>
                  <span className="oa-capacity">
                    <i
                      style={{
                        width: pct + "%",
                        background: pct >= 90 ? "#ad3024" : undefined,
                      }}
                    />
                  </span>
                </button>
                {(d.canEject || d.ejectBlockReason) && (
                  <button
                    disabled={!d.canEject || ejecting}
                    title={
                      d.ejectBlockReason || (en ? "Safely eject" : "安全弹出")
                    }
                    onClick={() => void ejectDrive(d.mountPath)}
                  >
                    <EjectIcon className="w-4 h-4" />
                  </button>
                )}
              </div>
            );
          })}
          {recentFolders.length > 0 && (
            <>
              <div className="oa-heading">
                {en ? "Recently opened" : "最近打开"}
                <button onClick={() => void clearRecentFolders()}>
                  {en ? "Clear history" : "清空记录"}
                </button>
              </div>
              {recentFolders.map((path, i) => {
                const meta = formatRecentFolder(path, drives, en);
                return (
                  <div key={path} className="oa-entry">
                    <button title={path} onClick={() => void openFolder(path)}>
                      <small>{String(i + 1).padStart(2, "0")}</small>
                      <strong>{meta.title}</strong>
                      <small>{meta.subtitle}</small>
                    </button>
                    <button
                      title={en ? "Remove from history" : "移出记录"}
                      onClick={() => removeRecentFolder(path)}
                    >
                      <X size={14} />
                    </button>
                  </div>
                );
              })}
            </>
          )}
        </div>
      </section>
      <CoverPlate drag={!!isDragOver} />
      <footer>
        <div className="flex items-center gap-3">
          <button onClick={() => setShortcutsModalOpen(true)}>
            <Keyboard size={16} /> {en ? "Shortcuts" : "快捷键"}
          </button>
          <button
            onClick={() =>
              void updateSettings({
                welcomeCoverSide: coverLeft ? "right" : "left",
              })
            }
            title={
              en ? "Swap cover and sidebar sides" : "互换封面与操作栏左右位置"
            }
          >
            <ArrowLeftRight size={15} /> {en ? "Swap sides" : "左右互换"}
          </button>
        </div>
        <span>{en ? "Drop photos or a folder here" : "拖入照片或目录"}</span>
      </footer>
    </main>
  );
};
