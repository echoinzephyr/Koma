import React, { useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  BookOpen,
  ChevronDown,
  Clock,
  Columns2,
  Download,
  FolderOpen,
  Grid3X3,
  HardDrive,
  HelpCircle,
  Info,
  PanelRight,
  Loader2,
  Maximize2,
  MemoryStick,
  Minus,
  RefreshCw,
  Search,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import {
  selectFilteredAssets,
  assetCounts,
  usePhotoStore,
} from "../store/usePhotoStore";
import {
  driveDeviceBadge,
  formatBytes,
  isPathOnMount,
} from "../types/media";
import { KomaWordmark, PickMark } from "./Archive";
import { EjectIcon } from "./EjectIcon";
import { useI18n } from "../i18n/useI18n";

export const TitleBar: React.FC = () => {
  const store = usePhotoStore();
  const { l, isEn } = useI18n();
  const { pickedCount } = assetCounts(store.assets);
  const filtered = selectFilteredAssets(store);
  const [sourceMenuOpen, setSourceMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const exportBadgeCount =
    pickedCount > 0 ? pickedCount : store.selectedIds.length;
  const hasSelectedPhoto = Boolean(
    store.activeAssetId &&
    (store.viewMode !== "grid" || store.selectedIds.length > 0),
  );

  useEffect(() => {
    if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
      return;
    }
    const win = getCurrentWindow();
    void win
      .isMaximized()
      .then(setIsMaximized)
      .catch(() => {});
    const onResize = () => {
      void win
        .isMaximized()
        .then(setIsMaximized)
        .catch(() => {});
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    if (!sourceMenuOpen) return;
    const onClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setSourceMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onClickOutside);
    return () => window.removeEventListener("mousedown", onClickOutside);
  }, [sourceMenuOpen]);

  useEffect(() => {
    if (searchOpen) {
      searchInputRef.current?.focus();
    }
  }, [searchOpen]);

  const handleMinimize = () => {
    void getCurrentWindow()
      .minimize()
      .catch(() => {});
  };

  const handleToggleMaximize = () => {
    void getCurrentWindow()
      .toggleMaximize()
      .then(() => getCurrentWindow().isMaximized().then(setIsMaximized))
      .catch(() => {});
  };

  const handleClose = () => {
    void getCurrentWindow()
      .close()
      .catch(() => {});
  };

  const folderDisplay = store.activeAlbum
    ? store.activeAlbum.title
    : store.rootPath
      ? store.rootPath.split(/[\\/]/).filter(Boolean).pop() || store.rootPath
      : l("选择存储卡 / 目录", "Select Card / Folder");
  const installFailed = Boolean(store.updateEnv?.lastInstall?.error);
  const ready = store.downloadedUpdate;
  const hasAvailableUpdate = Boolean(store.updateCheck?.hasUpdate || ready || installFailed);

  return (
    <header
      data-tauri-drag-region
      onDoubleClick={(e) => {
        if (
          (e.target as HTMLElement).closest(
            "button, input, summary, details, [role='button'], [data-no-drag]",
          )
        ) {
          return;
        }
        handleToggleMaximize();
      }}
      className="oa-title h-11 shrink-0 bg-[var(--pv-topbar)] border-b border-white/[0.07] pl-3.5 pr-1 flex items-center justify-between gap-3 relative z-40"
    >
      {/* Left: Brand mark + Source Switcher Popover */}
      <div
        data-tauri-drag-region
        className="flex items-center gap-2.5 min-w-0"
        ref={menuRef}
      >
        {store.rootPath ? (
          <button
            type="button"
            onClick={() => {
              setSourceMenuOpen(false);
              store.closeFolder();
            }}
            title={l("返回主页", "Return Home")}
            className="flex shrink-0 items-center gap-2 px-1.5 py-1 -ml-1.5 hover:bg-white/[0.06] text-zinc-100 transition active:scale-[0.98]"
          >
            <PickMark className="gallery-logo" />
            <KomaWordmark/>
          </button>
        ) : (
          <div className="flex shrink-0 items-center gap-2 pointer-events-none">
            <PickMark className="gallery-logo" />
            <KomaWordmark/>
          </div>
        )}

        <div data-tauri-drag-region className="relative flex items-center gap-1">
          <button
            onClick={() => {
              setSourceMenuOpen((v) => !v);
              if (!sourceMenuOpen) {
                void store.refreshDrives();
                void store.refreshAlbums();
              }
            }}
            className="flex items-center gap-1.5 px-2.5 py-1 bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.06] text-xs text-zinc-100 transition max-w-[240px]"
          >
            {store.activeAlbum ? (
              <BookOpen className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            ) : store.isSonyCard || store.cameraBrand ? (
              <MemoryStick className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            ) : (
              <FolderOpen className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
            )}
            <span className="font-medium truncate">{folderDisplay}</span>
            {store.activeAlbum ? (
              <span className="text-[9px] font-bold px-1 py-0.2 rounded bg-amber-500/20 text-amber-300 shrink-0">
                {l("影集", "ALBUM")}
              </span>
            ) : (
              (store.cameraBadge || store.isSonyCard) && (
                <span className="text-[9px] font-bold px-1 py-0.2 rounded bg-amber-500/20 text-amber-300 shrink-0">
                  {store.cameraBadge || "SONY"}
                </span>
              )
            )}
            <ChevronDown
              className={`w-3.5 h-3.5 text-zinc-500 shrink-0 transition-transform duration-150 ${
                sourceMenuOpen ? "rotate-180 text-amber-400" : ""
              }`}
            />
          </button>

          {(() => {
            const activeDrive =
              store.rootPath && !store.activeAlbum
                ? store.drives.find(
                    (d) =>
                      d.canEject && isPathOnMount(store.rootPath, d.mountPath),
                  )
                : undefined;
            if (!activeDrive) return null;
            const ejecting = store.ejectingMounts.some(
              (m) => m.toUpperCase() === activeDrive.mountPath.toUpperCase(),
            );
            return (
              <button
                type="button"
                disabled={ejecting}
                onClick={() => {
                  setSourceMenuOpen(false);
                  void store.ejectDrive(activeDrive.mountPath);
                }}
                title={l(
                  `安全弹出 ${activeDrive.label} (${activeDrive.letter})（会自动关闭当前浏览视图）`,
                  `Safely eject ${activeDrive.label} (${activeDrive.letter}) (closes current view)`,
                )}
                aria-label={l(
                  `安全弹出 ${activeDrive.label} (${activeDrive.letter})`,
                  `Safely eject ${activeDrive.label} (${activeDrive.letter})`,
                )}
                className="p-1.5 bg-white/[0.04] hover:bg-amber-500/18 border border-white/[0.06] hover:border-amber-400/40 text-zinc-300 hover:text-amber-300 disabled:opacity-50 transition active:scale-95"
              >
                {ejecting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
                ) : (
                  <EjectIcon className="w-3.5 h-3.5" />
                )}
              </button>
            );
          })()}

          {/* Source Switcher Popover (replaces clunky permanent left sidebar) */}
          {sourceMenuOpen && (
            <div data-no-drag className="pv-popover-in absolute left-0 top-full mt-2 w-80 bg-[var(--pv-panel)] border border-white/[0.1] p-3 space-y-3 z-50">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-zinc-400">
                  {l("存储卡、移动设备与本地磁盘", "Cards, Removable Media & Disks")}
                </span>
                <button
                  onClick={() => void store.refreshDrives()}
                  className="p-1 text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.07]"
                  title={l("刷新磁盘与存储卡", "Refresh drives and cards")}
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${store.loadingDrives ? "animate-spin text-amber-400" : ""}`}
                  />
                </button>
              </div>

              <div className="space-y-1.5 max-h-56 overflow-y-auto pr-0.5">
                {store.drives.map((d) => {
                  const usedPct =
                    d.totalBytes > 0
                      ? Math.min(
                          100,
                          Math.round(
                            ((d.totalBytes - d.freeBytes) / d.totalBytes) * 100,
                          ),
                        )
                      : 0;
                  const badge = driveDeviceBadge(d);
                  const isEjecting = store.ejectingMounts.some(
                    (m) => m.toUpperCase() === d.mountPath.toUpperCase(),
                  );
                  const showEject = Boolean(d.canEject || d.ejectBlockReason);

                  return (
                    <div
                      key={d.mountPath}
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        setSourceMenuOpen(false);
                        void store.openFolder(d.mountPath);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setSourceMenuOpen(false);
                          void store.openFolder(d.mountPath);
                        }
                      }}
                      className={`w-full text-left px-3 py-2 border transition cursor-pointer ${
                        d.cameraBrand || d.isSonyCard
                          ? "bg-amber-500/[0.07] border-amber-500/25 hover:border-amber-400/60"
                          : "bg-white/[0.02] border-white/[0.05] hover:bg-white/[0.06]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          {badge.isCard ? (
                            <MemoryStick
                              className={`w-3.5 h-3.5 shrink-0 ${
                                d.cameraBrand || d.isSonyCard ? "text-amber-400" : "text-sky-400"
                              }`}
                            />
                          ) : (
                            <HardDrive
                              className={`w-3.5 h-3.5 shrink-0 ${
                                d.canEject ? "text-sky-400" : "text-zinc-500"
                              }`}
                            />
                          )}
                          <span className="text-xs font-medium text-zinc-100 truncate">
                            {d.label} ({d.letter})
                            {d.probing
                              ? l(" 检测中…", " Scanning…")
                              : d.probeTimedOut
                                ? l(" 检测超时", " Timed out")
                                : ""}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {(d.cameraBrand || d.isSonyCard || d.canEject) && (
                            <span
                              className={`text-[9px] font-bold px-1.5 py-0.5 ${
                                d.cameraBrand || d.isSonyCard
                                  ? "bg-amber-500/20 text-amber-300"
                                  : "bg-sky-500/15 text-sky-300"
                              }`}
                            >
                              {badge.label}
                            </span>
                          )}
                          {showEject && (
                            <button
                              type="button"
                              disabled={!d.canEject || isEjecting}
                              onClick={(e) => {
                                e.stopPropagation();
                                setSourceMenuOpen(false);
                                void store.ejectDrive(d.mountPath);
                              }}
                              title={
                                d.canEject
                                  ? l(
                                      `安全弹出 ${d.label} (${d.letter})`,
                                      `Safely eject ${d.label} (${d.letter})`,
                                    )
                                  : (d.ejectBlockReason ?? l("当前不可弹出", "Cannot eject right now"))
                              }
                              aria-label={l(
                                `安全弹出 ${d.label} (${d.letter})`,
                                `Safely eject ${d.label} (${d.letter})`,
                              )}
                              className={`p-1 transition ${
                                d.canEject
                                  ? "text-zinc-400 hover:text-amber-300 hover:bg-amber-500/18"
                                  : "text-zinc-600 cursor-not-allowed"
                              }`}
                            >
                              {isEjecting ? (
                                <Loader2 className="w-3 h-3 animate-spin text-amber-400" />
                              ) : (
                                <EjectIcon className="w-3 h-3" />
                              )}
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="mt-1.5 h-1 bg-white/[0.07] overflow-hidden">
                        <div
                          className={`h-full ${
                            d.cameraBrand || d.isSonyCard
                              ? "bg-amber-400"
                              : d.canEject
                                ? "bg-sky-400"
                                : "bg-zinc-500"
                          }`}
                          style={{ width: `${usedPct}%` }}
                        />
                      </div>
                      <div className="mt-1 flex justify-between text-[10px] text-zinc-500 tabular-nums">
                        <span>
                          {l("可用 ", "Free ")}
                          {formatBytes(d.freeBytes)}
                        </span>
                        <span>
                          {d.hasDcim ? "DCIM" : ""}
                          {d.hasSonyVideo
                            ? d.hasDcim
                              ? l(" / 视频", " / VIDEO")
                              : l("视频", "VIDEO")
                            : ""}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              {store.albums.length > 0 && (
                <div className="pt-2 border-t border-white/[0.06]">
                  <div className="text-[10px] font-medium text-zinc-500 mb-1.5 flex items-center gap-1">
                    <BookOpen className="w-3 h-3" />
                    {l("我的影集", "My Albums")}
                  </div>
                  <div className="space-y-0.5 max-h-32 overflow-y-auto">
                    {store.albums.map((alb) => (
                      <button
                        key={alb.id}
                        onClick={() => {
                          setSourceMenuOpen(false);
                          void store.openAlbum(alb.id);
                        }}
                        className="w-full text-left px-2.5 py-1.5 text-xs text-zinc-300 hover:text-zinc-100 hover:bg-white/[0.06] flex items-center justify-between gap-2 transition"
                      >
                        <span className="truncate">{alb.title}</span>
                        <span className="text-[10px] font-mono text-zinc-500 shrink-0 tabular-nums">
                          {alb.itemCount} {l("张", "frames")}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {store.settings.recentFolders.length > 0 && (
                <div className="pt-2 border-t border-white/[0.06]">
                  <div className="text-[10px] font-medium text-zinc-500 mb-1.5 flex items-center gap-1">
                    <Clock className="w-3 h-3" />
                    {l("最近打开", "Recently Opened")}
                  </div>
                  <div className="space-y-0.5">
                    {store.settings.recentFolders.slice(0, 4).map((folder) => (
                      <button
                        key={folder}
                        onClick={() => {
                          setSourceMenuOpen(false);
                          void store.openFolder(folder);
                        }}
                        title={folder}
                        className="w-full text-left px-2.5 py-1.5 text-xs text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] truncate transition"
                      >
                        {folder}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <button
                  onClick={() => {
                    setSourceMenuOpen(false);
                    void store.browseAndOpenFolder();
                  }}
                  className="w-full py-2 bg-amber-500 hover:bg-amber-400 text-[var(--pv-accent-fg)] font-semibold text-xs flex items-center justify-center gap-1.5 transition"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  {l("浏览本地文件夹 (Ctrl+O)", "Browse Local Folder (Ctrl+O)")}
                </button>
              </div>
            </div>
          )}
        </div>

        {store.scanStats && (
          <span
            data-tauri-drag-region
            className="hidden md:inline text-[11px] text-zinc-500 tabular-nums truncate"
          >
            {filtered.length} / {store.scanStats.totalGroups} {l("张", "frames")}
          </span>
        )}
      </div>

      {/* Center: Workspace navigation */}
      {store.assets.length > 0 && (
        <div className="oa-nav" role="group" aria-label={l("浏览视图", "Workspace Views")} data-no-drag>
          {([
            ["grid", Grid3X3, l("画廊", "Gallery"), l("画廊网格 (G)", "Gallery Grid (G)")],
            ["loupe", Maximize2, l("大图", "Loupe"), l("大图查对焦 (Space)", "Loupe View (Space)")],
            ["compare", Columns2, l("对比", "Compare"), l("连拍并排对比 (C)", "Side-by-Side Compare (C)")],
            ...(store.settings.showPhotobookTab !== false || store.activeAlbum
              ? ([
                  [
                    "photobook",
                    BookOpen,
                    l("相簿", "Book"),
                    l("摄影相簿阅读与编排 (Shift+B)", "Photobook Reader & Editor (Shift+B)"),
                  ],
                ] as const)
              : []),
          ] as const).map(([mode, Icon, label, title]) => (
            <button
              key={mode}
              title={title}
              aria-current={store.viewMode === mode}
              onClick={() => store.setViewMode(mode)}
            >
              <Icon size={15} />
              {label}
            </button>
          ))}
        </div>
      )}

      {/* Right: Actions + Native-style Frameless Window Controls */}
      <div data-tauri-drag-region className="flex items-center gap-1 shrink-0">
        {store.assets.length > 0 && (
          <>
            {searchOpen || store.searchQuery ? (
              <div data-no-drag className="flex items-center bg-white/[0.05] border border-white/[0.09] px-2.5 py-0.5 w-40 transition-all">
                <Search className="w-3 h-3 text-zinc-500 shrink-0 mr-1.5" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={store.searchQuery}
                  onChange={(e) => store.setSearchQuery(e.target.value)}
                  onBlur={() => {
                    if (!store.searchQuery) setSearchOpen(false);
                  }}
                  placeholder={l("搜索文件名/镜头...", "Search filename / lens...")}
                  className="bg-transparent text-[11px] text-zinc-100 placeholder:text-zinc-500 focus:outline-none w-full"
                />
                {store.searchQuery && (
                  <button
                    onClick={() => {
                      store.setSearchQuery("");
                      setSearchOpen(false);
                    }}
                    className="text-zinc-500 hover:text-zinc-200"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            ) : (
              <button
                onClick={() => setSearchOpen(true)}
                title={l("搜索文件名、镜头或日期", "Search filename, lens, or date")}
                className="p-1.5 text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition"
              >
                <Search className="w-3.5 h-3.5" />
              </button>
            )}

            {store.viewMode === "grid" ? (
              <button
                className="gallery-side-toggle p-1.5"
                title={isEn ? "File audit (B)" : "文件核对 (B)"}
                aria-label={isEn ? "File audit" : "文件核对"}
                aria-controls="gallery-files"
                aria-pressed={store.galleryPanel === "side"}
                onClick={() => store.toggleGalleryPanel("side")}
              >
                <PanelRight size={15} />
              </button>
            ) : (
              <>
                <button
                  onClick={() => {
                    if (store.rightPanelOpen && store.rightPanelTab === "exif") {
                      store.setRightPanelOpen(false);
                    } else {
                      store.setRightPanelTab("exif");
                    }
                  }}
                  title={l("EXIF 参数与直方图 (I)", "EXIF & Histogram (I)")}
                  className={`p-1.5 transition ${
                    store.rightPanelOpen && store.rightPanelTab === "exif"
                      ? "bg-white/[0.1] text-zinc-100"
                      : "text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06]"
                  }`}
                >
                  <Info className="w-3.5 h-3.5" />
                </button>

                <button
                  onClick={() => {
                    if (store.rightPanelOpen && store.rightPanelTab === "edit") {
                      store.setRightPanelOpen(false);
                    } else if (!hasSelectedPhoto) {
                      store.pushToast(
                        l("请先点击选中一张照片再进行轻量调整", "Select a photo before opening quick adjustments"),
                        "warn",
                      );
                    } else {
                      store.setRightPanelTab("edit");
                    }
                  }}
                  title={
                    hasSelectedPhoto
                      ? l("轻量调整面板 (E)", "Quick Adjustments (E)")
                      : l("请先选中一张照片再打开轻量调整 (E)", "Select a photo to open adjustments (E)")
                  }
                  className={`p-1.5 transition ${
                    store.rightPanelOpen && store.rightPanelTab === "edit"
                      ? "bg-amber-500/20 text-amber-300"
                      : hasSelectedPhoto
                        ? "text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06]"
                        : "text-zinc-600 hover:text-zinc-400 hover:bg-white/[0.04]"
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                </button>
              </>
            )}

            <button
              onClick={() => store.openCreativeStudio()}
              title={l("创意工坊 智能相机排版", "Creative Studio Camera Frame")}
              className="flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium bg-white/[0.06] hover:bg-amber-500/20 border border-white/[0.08] hover:border-amber-400/40 text-zinc-200 hover:text-amber-200 transition"
            >
              <Sparkles className="w-3 h-3 text-amber-400" />
              <span className="hidden lg:inline">{l("创意工坊", "Studio")}</span>
            </button>

            <button
              onClick={() => store.setExportModalOpen(true)}
              title={l("批量导出 (Ctrl+E)", "Batch Export (Ctrl+E)")}
              className="ml-1 flex items-center gap-1.5 px-3 py-1 text-[11px] font-semibold bg-amber-500 hover:bg-amber-400 text-[var(--pv-accent-fg)] transition"
            >
              <Download className="w-3 h-3" />
              {l("导出", "Export")}
              {exportBadgeCount > 0 && (
                <span className="tabular-nums opacity-80">
                  {exportBadgeCount}
                </span>
              )}
            </button>
          </>
        )}

        <details data-no-drag className="oa-more" onBlur={e=>{
          if(!e.currentTarget.contains(e.relatedTarget as Node|null)) e.currentTarget.open=false;
        }} onKeyDown={e=>{if(e.key==="Escape")e.currentTarget.open=false;}}>
          <summary>{l("更多", "More")} ▾</summary>
          <div onClick={e=>e.currentTarget.closest("details")?.removeAttribute("open")}>
            <button onClick={()=>store.setShortcutsModalOpen(true)}>{l("快捷键", "Shortcuts")}</button>
            <button onClick={()=>store.setSettingsModalOpen(true)}>{l("设置", "Settings")}</button>
          </div>
        </details>
        <button
          onClick={() => store.setShortcutsModalOpen(true)}
          title={l("快捷键速查 (?)", "Keyboard Shortcuts (?)")}
          className="p-1.5 text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition"
        >
          <HelpCircle className="w-3.5 h-3.5" />
        </button>

        <button
          onClick={() => store.setSettingsModalOpen(true)}
          title={
            installFailed ? l("更新未完成，点击设置查看", "Update failed. Open settings for details.")
              : ready ? l(`更新 v${ready.version} 已就绪`, `Update v${ready.version} ready`)
              : hasAvailableUpdate
              ? l(
                  `设置与缓存（发现新版本 v${store.updateCheck?.latestVersion}）`,
                  `Settings (Update available: v${store.updateCheck?.latestVersion})`,
                )
              : l("设置与缓存", "Settings & Cache")
          }
          className="relative p-1.5 text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition"
        >
          <Settings className="w-3.5 h-3.5" />
          {hasAvailableUpdate && (
            <span
              aria-hidden="true"
              className={`absolute top-1 right-1 w-1.5 h-1.5 rounded-full ${installFailed ? "bg-rose-400" : ready ? "bg-emerald-400" : "bg-[var(--pv-accent)]"}`}
            />
          )}
        </button>

        <div className="h-4 w-px bg-white/[0.08] mx-1.5 pointer-events-none" />

        {/* Frameless Windows controls */}
        <button
          onClick={handleMinimize}
          title={l("最小化", "Minimize")}
          className="w-9 h-8 flex items-center justify-center text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.07] transition"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={handleToggleMaximize}
          title={isMaximized ? l("还原", "Restore") : l("最大化", "Maximize")}
          className="w-9 h-8 flex items-center justify-center text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.07] transition"
        >
          <Square className="w-3 h-3" />
        </button>
        <button
          onClick={handleClose}
          title={l("关闭", "Close")}
          className="w-9 h-8 flex items-center justify-center text-zinc-400 hover:text-white hover:bg-rose-600/90 transition"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </header>
  );
};
