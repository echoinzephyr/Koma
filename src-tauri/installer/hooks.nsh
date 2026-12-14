; Koma 拾帧 NSIS MUI2 visual styling hooks
; Applied before MUI page definitions so every wizard step matches Koma's warm paper & optical archive look.

!define MUI_BGCOLOR "F4F3EE"
!define MUI_TEXTCOLOR "171919"

!define MUI_HEADERIMAGE_RIGHT
!define MUI_HEADERIMAGE_BITMAP_STRETCH AspectFitHeight
!define MUI_HEADERIMAGE_UNBITMAP_STRETCH AspectFitHeight

!define MUI_WELCOMEFINISHPAGE_BITMAP_STRETCH AspectFitHeight
!define MUI_UNWELCOMEFINISHPAGE_BITMAP "${TAURIDIR}\installer\nsis-sidebar.bmp"
!define MUI_UNWELCOMEFINISHPAGE_BITMAP_STRETCH AspectFitHeight

!define MUI_FINISHPAGE_LINK "Koma 拾帧 项目主页"
!define MUI_FINISHPAGE_LINK_LOCATION "https://github.com/echoinzephyr/Koma"
!define MUI_FINISHPAGE_LINK_COLOR "2B5B3F"
