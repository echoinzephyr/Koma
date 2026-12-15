import {
  BookMarked,
  BookX,
  CheckSquare,
  ClipboardCopy,
  Columns2,
  ExternalLink,
  Frame,
  GripVertical,
  Image as ImageIcon,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import { usePhotoStore } from "../store/usePhotoStore";
import { externalEditorLabel } from "../types/media";
import { PickMark } from "./Archive";
import { useI18n } from "../i18n/useI18n";

export function SelectionActions() {
  const store = usePhotoStore();
  const count = store.selectedIds.length;
  const multi = count > 1;
  const { isEn: en, l } = useI18n();
  const editor = externalEditorLabel(store.settings.externalEditorPath);
  return (
    <div
      className={
        multi
          ? "gallery-actions gallery-batch"
          : "gallery-actions gallery-popup"
      }
      id={multi ? "gallery-batch" : "gallery-actions"}
    >
      {multi && (
        <div className="gallery-count">
          <strong>{String(count).padStart(2, "0")}</strong>
          {l("已选", "Selected")}
        </div>
      )}
      <button
        onClick={store.toggleMultiSelectMode}
        title={l(
          "开启后直接点任意整张照片卡片即可累加/取消选中，不会清空已选",
          "Click any photo card to add or toggle selection without clearing",
        )}
        aria-pressed={store.multiSelectMode}
      >
        <CheckSquare />{" "}
        <span>{en ? "Multi" : store.multiSelectMode ? "连选中" : "连选"}</span>
      </button>
      <button
        className="gallery-copy"
        onClick={() => void store.copySelectionToOsClipboard()}
        title={l(
          "复制到系统剪贴板，去微信/QQ/文件夹直接 Ctrl+V (Ctrl+C)",
          "Copy files to clipboard to paste into apps or folders (Ctrl+C)",
        )}
      >
        <ClipboardCopy /> <span>{l("复制文件", "Copy")}</span>
      </button>
      <button
        data-drag-handle
        onMouseDown={(e) => {
          if (e.button !== 0) return;
          e.stopPropagation();
          void store.dragSelectionOut();
        }}
        title={l(
          "按住直接拖出窗口，扔进微信、QQ、桌面或文件夹",
          "Press and drag out to drop directly into apps, desktop, or folders",
        )}
      >
        <GripVertical /> <span>{l("按住拖出", "Drag out")}</span>
      </button>
      {multi && (
        <button title={l("对比 (C)", "Compare (C)")} onClick={store.openCompareWithSelection}>
          <Columns2 /> <span>{l("对比", "Compare")}</span>
        </button>
      )}
      <i />
      <button
        title={l(
          "在创意工坊中自动匹配相机机身排版",
          "Open in Creative Studio with automatic camera frame layout",
        )}
        onClick={() => store.openCreativeStudio()}
      >
        <Sparkles /> <span>{l("创意工坊", "Studio")}</span>
      </button>
      <button
        title={l(
          "为选中照片添加 EXIF 参数相框并保存或复制发微信",
          "Add an EXIF frame to selected photos to save or copy",
        )}
        onClick={() => store.openExifFrame()}
      >
        <Frame /> <span>{l("EXIF 相框", "EXIF Frame")}</span>
      </button>
      <button
        title={l(
          `将选中的 ${count} 张照片送入 ${editor} 打开`,
          `Open ${count} selected ${count === 1 ? "photo" : "photos"} in ${editor}`,
        )}
        onClick={() => void store.openSelectionInExternalEditor()}
      >
        <ExternalLink /> <span>{editor}</span>
      </button>
      <button
        title={l("将选中照片编入虚拟影集（零拷贝）", "Add selected photos to an album")}
        onClick={() => store.openAlbumPicker()}
      >
        <BookMarked /> <span>{l("加入影集", "Album")}</span>
      </button>
      {store.activeAlbum && count === 1 && (
        <button
          title={l("将当前照片设为本影集书封", "Use this photo as album cover")}
          onClick={() => void store.setActiveAlbumCover(store.selectedIds[0])}
        >
          <ImageIcon /> <span>{l("设为封面", "Set cover")}</span>
        </button>
      )}
      {store.activeAlbum && (
        <button
          title={l("仅从当前影集移出，不动硬盘原片", "Remove from album (keeps original files)")}
          onClick={() => void store.removeAssetsFromActiveAlbum()}
        >
          <BookX /> <span>{l("移出影集", "Remove")}</span>
        </button>
      )}
      <i />
      <button
        title={l("入选 (P)", "Pick (P)")}
        onClick={() => void store.flagTargetAssets("picked")}
      >
        <PickMark /> <span>{l("入选", "Pick")}</span>
      </button>
      <button
        title={l("淘汰 (X)", "Reject (X)")}
        onClick={() => void store.flagTargetAssets("rejected")}
      >
        <X /> <span>{l("淘汰", "Reject")}</span>
      </button>
      {store.copiedRecipe && (
        <button
          title={l("粘贴调色 (Ctrl+Shift+V)", "Paste edits (Ctrl+Shift+V)")}
          onClick={() => void store.pasteRecipeToSelection()}
        >
          <SlidersHorizontal /> <span>{l("粘贴调色", "Paste")}</span>
        </button>
      )}
      <button title={l("取消选中 (Esc)", "Clear selection (Esc)")} onClick={store.clearSelection}>
        <X />
      </button>
    </div>
  );
}
