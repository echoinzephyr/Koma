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

export function SelectionActions() {
  const store = usePhotoStore();
  const count = store.selectedIds.length;
  const multi = count > 1;
  const en = store.settings.uiLanguage === "en";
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
          {en ? "Selected" : "已选"}
        </div>
      )}
      <button
        onClick={store.toggleMultiSelectMode}
        title="开启后直接点任意整张照片卡片即可累加/取消选中，不会清空已选"
        aria-pressed={store.multiSelectMode}
      >
        <CheckSquare />{" "}
        <span>{en ? "Multi" : store.multiSelectMode ? "连选中" : "连选"}</span>
      </button>
      <button
        className="gallery-copy"
        onClick={() => void store.copySelectionToOsClipboard()}
        title="复制到系统剪贴板，去微信/QQ/文件夹直接 Ctrl+V (Ctrl+C)"
      >
        <ClipboardCopy /> <span>{en ? "Copy" : "复制文件"}</span>
      </button>
      <button
        data-drag-handle
        onMouseDown={(e) => {
          if (e.button !== 0) return;
          e.stopPropagation();
          void store.dragSelectionOut();
        }}
        title="按住直接拖出窗口，扔进微信、QQ、桌面或文件夹"
      >
        <GripVertical /> <span>{en ? "Drag out" : "按住拖出"}</span>
      </button>
      {multi && (
        <button title="对比 (C)" onClick={store.openCompareWithSelection}>
          <Columns2 /> <span>{en ? "Compare" : "对比"}</span>
        </button>
      )}
      <i />
      <button
        title="在创意工坊中自动匹配相机机身排版"
        onClick={() => store.openCreativeStudio()}
      >
        <Sparkles /> <span>{en ? "Studio" : "创意工坊"}</span>
      </button>
      <button
        title="为选中照片添加 EXIF 参数相框并保存或复制发微信"
        onClick={() => store.openExifFrame()}
      >
        <Frame /> <span>{en ? "EXIF Frame" : "EXIF 相框"}</span>
      </button>
      <button
        title={`将选中的 ${count} 张照片送入 ${editor} 打开`}
        onClick={() => void store.openSelectionInExternalEditor()}
      >
        <ExternalLink /> <span>{editor}</span>
      </button>
      <button
        title={en ? "Add selected photos to an album" : "将选中照片编入虚拟影集（零拷贝）"}
        onClick={() => store.openAlbumPicker()}
      >
        <BookMarked /> <span>{en ? "Album" : "加入影集"}</span>
      </button>
      {store.activeAlbum && count === 1 && (
        <button
          title={en ? "Use this photo as album cover" : "将当前照片设为本影集书封"}
          onClick={() => void store.setActiveAlbumCover(store.selectedIds[0])}
        >
          <ImageIcon /> <span>{en ? "Set cover" : "设为封面"}</span>
        </button>
      )}
      {store.activeAlbum && (
        <button
          title={en ? "Remove from album (keeps original files)" : "仅从当前影集移出，不动硬盘原片"}
          onClick={() => void store.removeAssetsFromActiveAlbum()}
        >
          <BookX /> <span>{en ? "Remove" : "移出影集"}</span>
        </button>
      )}
      <i />
      <button
        title="入选 (P)"
        onClick={() => void store.flagTargetAssets("picked")}
      >
        <PickMark /> <span>{en ? "Pick" : "入选"}</span>
      </button>
      <button
        title="淘汰 (X)"
        onClick={() => void store.flagTargetAssets("rejected")}
      >
        <X /> <span>{en ? "Reject" : "淘汰"}</span>
      </button>
      {store.copiedRecipe && (
        <button
          title="粘贴调色 (Ctrl+Shift+V)"
          onClick={() => void store.pasteRecipeToSelection()}
        >
          <SlidersHorizontal /> <span>{en ? "Paste" : "粘贴调色"}</span>
        </button>
      )}
      <button title="取消选中 (Esc)" onClick={store.clearSelection}>
        <X />
      </button>
    </div>
  );
}
