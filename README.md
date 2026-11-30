<div align="center">

<img src="src-tauri/icons/128x128@2x.png" width="96" height="96" alt="Koma 拾帧 Logo" />

# Koma 拾帧

**面向索尼相机生态的 Windows 极速选片、连拍对比、轻量调色与归档工作台**

[![Platform](https://img.shields.io/badge/Platform-Windows%2010%2F11-18191C?style=flat-square&logo=windows&logoColor=D5ED65)](https://github.com/echoinzephyr/Koma)
[![Tauri v2](https://img.shields.io/badge/Tauri-v2-18191C?style=flat-square&logo=tauri&logoColor=D5ED65)](https://v2.tauri.app/)
[![Rust](https://img.shields.io/badge/Backend-Rust-18191C?style=flat-square&logo=rust&logoColor=D5ED65)](https://www.rust-lang.org/)
[![React 19](https://img.shields.io/badge/Frontend-React%2019%20%2B%20TS-18191C?style=flat-square&logo=react&logoColor=D5ED65)](https://react.dev/)
[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0--only-D5ED65?style=flat-square&labelColor=18191C)](LICENSE)

[核心特性](#-核心特性) · [快捷键速查](#-快捷键速查) · [架构概览](#-架构概览) · [从源码运行](#-从源码运行与便携打包) · [目录结构](#-项目结构) · [许可证](#-许可证)

</div>

---

## ✨ 简介

**Koma 拾帧** 专为索尼相机拍摄工作流（`.ARW` + `.JPG` / `.HIF` + 索尼卡内视频与伴随 `.XML`）打造。  
插上 SD 卡即可在毫秒级完成扫描成组与极速浏览，兼顾 **专业暗房级选片效率**、**微信 / QQ / Lightroom 原生复制拖出** 与 **绿色便携零 C 盘占用**。

---

## 🚀 核心特性

### 1. 索尼相机生态原生支持
- **插卡即识别**：自动探测可移动存储卡及索尼目录结构（`DCIM/*MSDCF`、`PRIVATE/M4ROOT/CLIP`），直观展示磁盘容量与媒体概况。
- **同名自动成组**：自动合并同一张快门产生的 `.ARW` + `.JPG` / `.HIF`，静默关联索尼视频伴随元数据 `.XML`（如 `C0001M01.XML`），告别双份重复刷图。
- **按需全尺寸真解码**：缩略图与选片大图通过字节级 `seek` 直接提取 ARW 内嵌预览（PreviewIFD）与 JPG APP2 MPF 预览，配合 SIMD 缩放与 LIFO 优先工作池，900+ 张图库滚动依然丝滑；100% 放大查对焦或直出 JPG 时，后台按需调用纯 Rust [`rawler`](https://crates.io/crates/rawler) 完成全分辨率去马赛克显影。

### 2. 极速选片、时间轴画廊与三层日历
- **画廊日期时间轴分隔**：按时间排序时自动按拍摄日期分组，附带星期、当日张数、已入选计数与一键 **「全选当天」**；滚入长日期段自动浮现粘性日期胶囊，跨多月自动出现右侧月份快速跳转刻度条。
- **年 / 月 / 日三层下钻日历**：顶部日期筛选支持直达年份宫格与 12 月份宫格（实时标注张数），支持按 **全年 / 整月 / 单日** 三级过滤。
- **顺手的多选体验**：支持任意位置左键拖拽橡皮筋框选、单手 **「多选 / 连选」** 模式（点击整张卡片累加/取消，误点间隙不清空）、`Ctrl` / `Shift` 组合选图，以及默认 **完整比例（不裁切竖图）** / `3:2` 铺满一键切换。
- **沉浸大图与连拍对比**：大图模式支持方向感知滑入动画（极速连按方向键自动降级为 0ms 瞬切）、首尾边界弹性回弹、双缓冲防黑屏、平滑追焦与拖拽胶片带，以及 2–4 张连拍同步缩放平移对比查对焦。

### 3. 原生剪贴板、跨应用拖出与智能批量归档
- **像系统一样发图**：实现 Windows 原生 `CF_HDROP` 文件剪贴板与系统级拖出，按 `Ctrl+C` 或按住拖出即可直接扔进 **微信 / QQ / 桌面 / 资源管理器 / Lightroom**。
- **格式随心切换**：支持随时切换附带 **`JPG 发图`** / **`ARW + JPG`** / **`仅 ARW`**，遇到纯 ARW 或带非破坏性调色的照片发 JPG 时自动按设定画质与长边渲染临时成品。
- **智能批量归档**：支持 5 种导出策略（`RAW+JPG` / `仅 RAW` / `仅 JPG` / `直出调整后 JPG` / `RAW + 直出调整 JPG`）、按拍摄日期自动建目录、SQLite 指纹增量防重复导出、视频独立子目录与实时进度中断。

### 4. 非破坏性轻量调整与外部工具联动
- **WebGL2 实时调色引擎**：支持旋转、水平矫正、交互式三分线比例裁剪、曝光、色温、色调、高光、阴影、对比度与饱和度调整，搭配实时联动 RGB 直方图与 `\` 键按住对比原图；所有配方写入 SQLite，绝不改写 SD 卡原片。
- **一键联动专业修图软件**：内置一键扫描本机 Lightroom / Photoshop / Bridge / Capture One / DxO / Affinity / darktable / RawTherapee，并支持自定义 FFmpeg 路径与实时状态检测。

### 5. 护眼暗房定制与绿色便携（零 C 盘占用）
- **护眼显示优化**：内置 **柔和石墨灰 / 专业中灰影棚 / 经典纯黑** 3 套暗房底色、**索尼暖橙 / 荧光青柠 `#D5ED65`** 双强调色、现代可变字重字体切换（思源黑体 / 鸿蒙·MiSans / 霞鹜文楷 / 系统默认）以及 Tauri 2 原生引擎级界面缩放（`100%–125%`）。
- **彻底不占 C 盘**：SQLite 选片数据库、图片缓存与 **WebView2 UserDataFolder** 全部锁定在便携数据目录内，支持自定义缓存盘符（误选 `C:\` 自动警示）、按类别精细清理（缩略图 / 大图预览 / 全尺寸 ARW / 临时发图）以及真实生效的 LRU 容量自动上限裁剪。

---

## ⌨️ 快捷键速查

| 类别 | 快捷键 | 功能说明 |
| :--- | :--- | :--- |
| **选片评级** | `P` / `X` / `U` | 标为入选 / 标为淘汰 / 清除标记（支持标记后自动下一张） |
| | `1` – `5` / `0` | 评 1–5 星 / 清除星级 |
| | `F` | 快速循环筛选（全部 → 仅入选 → 隐藏淘汰） |
| **浏览缩放** | `←` `→` / `J` `K` / `PageUp` `PageDown` | 切换上一张 / 下一张（兼容中文输入法） |
| | `Space` / `Enter` / `G` | 网格视图 ↔ 大图检视 / 返回画廊 |
| | `Z` / 双击画面 | 切换 100% 查对焦放大（倍率可在设置中自定义） |
| | `C` | 进入 / 退出 2–4 张连拍并排对比 |
| **调整与传输** | `I` / `E` / `Tab` | 展开右侧 EXIF 信息 / 轻量调整面板 / 沉浸专注模式 |
| | `[` / `]` / `\` | 左旋 90° / 右旋 90° / 按住对比原图（Before / After） |
| | `Ctrl+C` | 复制选中照片文件到系统剪贴板（直接 `Ctrl+V` 发微信/粘贴） |
| | `Ctrl+Shift+C` / `Ctrl+Shift+V` | 复制 / 批量粘贴调色与裁剪配方 |
| | `Ctrl+E` / `Ctrl+O` / `Esc` / `?` | 批量归档导出 / 打开目录 / 退出或清空选中 / 快捷键面板 |

---

## 🏗️ 架构概览

```mermaid
flowchart LR
  subgraph UI["Frontend · React 19 + TypeScript + Tailwind CSS v4"]
    Grid["虚拟化时间轴画廊 / 框选 / 多选"]
    Loupe["大图双缓冲切图 / 胶片带 / 连拍对比"]
    WebGL["WebGL2 非破坏性调色 & 实时直方图"]
    Settings["五分类设置中心 & 日历筛选"]
  end

  subgraph Core["Backend · Tauri v2 + Rust"]
    Scan["索尼 SD 卡探测 & 并行成组扫描"]
    Proto["photoview:// 异步自定义协议 (LIFO 优先池 + HTTP 206 视频流)"]
    Decode["ARW/MPF 字节级极速预览 + rawler 全尺寸真解码 + FFmpeg"]
    Transfer["Windows 原生 CF_HDROP 剪贴板 / 跨应用拖出 / 批量归档"]
    Store["SQLite 持久化 + LRU 磁盘缓存 + 便携 WebView2 目录"]
  end

  UI <-->|"Tauri IPC / Event"| Core
  UI -->|"http://photoview.localhost/{thumb,preview,full,video}/{id}"| Proto
  Proto --> Decode --> Store
```

| 层级 | 核心技术栈 |
| :--- | :--- |
| **桌面框架** | Tauri v2（Windows 无边框原生窗口 + 异步自定义协议 + 便携 WebView2 `data_directory`） |
| **后端引擎** | Rust 2021、`tokio`、`rayon`、`rusqlite`（bundled）、`rawler`、`fast_image_resize`、`kamadak-exif`、`drag`、`windows-sys` |
| **前端界面** | React 19、TypeScript、Vite 7、Tailwind CSS v4、Zustand、@tanstack/react-virtual、WebGL2、Lucide Icons |

---

## 🛠️ 从源码运行与便携打包

### 环境准备
- **操作系统**：Windows 10 / 11（64 位）
- **开发工具链**：Node.js 20+、Rust（`x86_64-pc-windows-msvc`）、Visual Studio C++ Build Tools、Microsoft Edge WebView2 Runtime
- **可选依赖**：`ffmpeg` / `ffprobe`（用于索尼 `.HIF` 解码及视频封面与元信息提取，可配置在系统 `PATH` 或应用内 **设置 → 外部工具** 中指定路径）

### 开发模式运行

在仓库根目录打开 PowerShell：

```powershell
npm ci
.\dev.ps1
```

> [!TIP]
> `dev.ps1` 与 `build-portable.ps1` 会自动将 `CARGO_HOME`、npm/Vite 缓存及构建临时目录锁定在项目内的 `.cache/` 中，开发与打包过程均不污染 C 盘。

### 构建绿色便携版

```powershell
.\build-portable.ps1
```

构建完成后将在本机产出 `src-tauri/target/release/koma.exe`。

### 数据与缓存目录说明

| 运行模式 | 默认数据目录（SQLite / 设置 / 缓存 / WebView2） |
| :--- | :--- |
| 开发模式（`.\dev.ps1`） | `<项目根目录>\.photoview-data\` |
| 绿色便携版（`koma.exe`） | `<koma.exe 同级目录>\data\` |

> 图片缓存路径可在 **设置 → 缓存与存储** 中自由更改到任意高速 SSD 分区，并支持按类别清理与自动 LRU 容量上限控制。

---

## 📁 项目结构

```text
.
├── src/                        # React + TypeScript 前端界面
│   ├── components/             # 画廊、大图、胶片带、连拍对比、WebGL2、设置中心、三层日历等
│   ├── hooks/                  # 全局捕获阶段摄影师快捷键引擎
│   ├── lib/                    # Tauri IPC 强类型封装
│   ├── store/                  # Zustand 全局状态、方向导航与设置同步
│   └── types/                  # 前后端共享媒体/设置类型定义
├── src-tauri/                  # Rust + Tauri v2 后端核心
│   ├── src/                    # 磁盘探测、成组扫描、ARW 极速提取、rawler 解码、自定义协议、导出、剪贴板/拖出
│   └── icons/                  # 全套多分辨率品牌图标与 6 档 ICO
├── scripts/                    # 品牌矢量/多尺寸图标生成脚本
├── dev.ps1                     # 零 C 盘占用开发启动脚本
└── build-portable.ps1          # 绿色便携 Release 构建脚本
```

---

## 📄 许可证

Koma 自有代码采用 [GNU GPL v3.0](LICENSE)（`GPL-3.0-only`）。  
第三方依赖保留各自的许可，例如 [rawler 0.8.0](https://crates.io/crates/rawler/0.8.0) 使用 LGPL 2.1。完整依赖版本记录在 `Cargo.lock` 和 `package-lock.json` 中。
