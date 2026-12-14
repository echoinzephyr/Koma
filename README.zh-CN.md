<div align="center">
  <img src="src-tauri/icons/128x128@2x.png" width="84" height="84" alt="Koma 拾帧" />
  <h1>Koma 拾帧</h1>
  <p><strong>专为索尼相机打造的 Windows 极速看图、选片、轻量暗房与 EXIF 发图工具</strong></p>
  <p>
    <a href="README.md">English</a> | <strong>简体中文</strong>
  </p>
  <p>
    <code>ARW + JPG / HIF 自动成组</code>
    <code>毫秒级翻图</code>
    <code>100% 连拍对比</code>
    <code>EXIF 参数相框</code>
    <code>衔接 PhotoCraft / LR</code>
    <code>绿色便携与安装版双模式</code>
  </p>
</div>

---

拍完一卡 `ARW + JPG` 回来，只是想先飞快翻一遍、挑几张加个 EXIF 边框直接发微信，再把挑好的底片一键送进 PhotoCraft / Lightroom 精修或批量归档——Windows 自带照片太慢，Lightroom 每次都要导入建目录又太重。**Koma 拾帧** 专注做好「插卡到精修之间」的极速选片与流转工作台。

## 光学档案

![拾帧大图检阅界面，暗色观察区、底片带和 RGB 直方图](docs/optical-archive.webp)

欢迎页像一本摄影年鉴。进入画廊后，按日期浏览，用帧号定位，挑中的照片旁会留下一只飞燕。大图与对比使用中性暗色背景，右侧保留拍摄参数。

在本地打开[交互预览](preview/index.html)，或运行 `node preview/pack.mjs` 生成单文件离线版 `.cache/koma-preview/Koma.html`。按 **4** 查看融合版，按 **1–3** 切换前三版设计。预览使用 AI 生成的样片和模拟拍摄参数，导出页只展示效果。

## 核心功能

### 1. 索尼存储卡即插即用 / 毫秒级看图
- **智能识卡与拖放打开**：自动检测已插入的索尼 SD / CFexpress 卡（识别 `DCIM` 与 `PRIVATE/M4ROOT/CLIP` 视频结构），实时展示容量占用；支持直接将存储卡或本地照片目录拖入窗口打开。
- **同名文件自动成组去重**：同目录下的 `.ARW` 与 `.JPG` / `.HIF` 自动合并为单条卡片，不重复刷屏；视频伴随的 `.XML` 元数据文件静默关联，归档导出时可一并带走。
- **零黑闪按需解码**：画廊与大图默认直读内嵌高画质预览，翻图顺滑流畅；仅在放大 100% 查对焦或直出调色 JPG 时按需调用 [`rawler`](https://crates.io/crates/rawler) 做全尺寸 RAW 解码，并在后台解码完成后无缝叠层切换，消除缩放黑屏闪烁。

### 2. 高效画廊选片与连拍对比
- **自然时间轴浏览**：画廊按拍摄日期自动分段，每日附带「全选当天」，顶部支持按年 / 月 / 日三层日历与镜头型号筛选；右侧配有极简暗房月份刻度尺（默认收起保证画廊左右对称，指针靠近或跨月滚动时展开跳转）。
- **丝滑多选与位置记忆**：支持资源管理器式空白处框选、单手连选模式、连拍自动折叠堆叠（`1.5s` 内连拍一键收起或送入对比）；从画廊任意位置双击进入大图再按 `Esc` 返回时，精准回到原来的像素位置。
- **2–4 张连拍同步对比**：支持锁定联动缩放与平移，在大图与对比视图中一键开启 GPU **实时峰值对焦轮廓 (`A`)** 与 **高光过曝 / 暗部死黑提示 (`H`)**，快速挑出合焦最锐的一张。

### 3. 创意工坊与 EXIF 相框

**创意工坊**提供六种版式、机身匹配与屏幕校准。可逐张调整构图、撤销、保存草稿，也可以同步风格、批量导出和重试未完成的照片。

Windows 下，Rust 通过 wgpu 和 D3D12 加速完整可见画布的拖动、取景缩放、圆角、阴影与颗粒调整。硬件不可用时自动回退到 CPU。启动前设置 `KOMA_FORCE_CPU=1` 可关闭原生 GPU 加速。详见[测试结果与适用范围](docs/creative-studio-rust-migration.zh-CN.md)。

单选时，按 `I` 打开悬浮信息或按 `D` 展开行内参数，底栏会显示星级和色标。再次点击相同的星级或色标即可清除。

在画廊单选时从底栏 **「已选」** 打开 **「EXIF 相框」**，多选时直接点击黑色底栏里的 **「EXIF 相框」**。大图底栏也保留了相框入口。
- **4 套策展模板**：内置极简画廊白边 / 暗房黑胶边框 / 拍立得留白 / 柔焦毛玻璃画框，自动读取真实机身、镜头、焦段、光圈、快门、ISO 与拍摄日期，并继承 Koma 内的无损调色与裁剪效果。
- **所见即所得微调与一键发图**：支持边距比例、字号、署名垂直拖动与自定义文字；输出 JPG / PNG / WebP（JPG 可选保留原始 EXIF），支持「保存到本地」与「保存并复制（直接 `Ctrl+V` 发微信）」，**绝不向相机存储卡写入任何文件**。

### 4. 轻量无损调色、直出发图、PhotoCraft 衔接与批量归档
- **Rust 原生无损调整**：支持曝光、色温、色调、对比度、高光、阴影、饱和度、旋转与自由裁剪，按住 `\` 实时对比原图；所有配方保存在本地 SQLite，不修改原始底片，支持批量复制/粘贴调色参数以及双向读取/导出 Adobe `.XMP` 伴随文件。
- **零摩擦发图与外部专业软件衔接**：选中照片后按 `Ctrl+C` 或按住卡片/「拖出」把手即可直接粘贴或拖进微信、QQ、桌面、文件夹，支持切换 **JPG 发图 / ARW+JPG / 仅 ARW**；支持自动识别本机安装的 **PhotoCraft / LightCraft / Lightroom / Photoshop / Capture One / darktable / RawTherapee**，并可在画廊多选照片一键送入外部编辑器做精修。
- **智能批量归档导出**：支持按日期自动建目录（`YYYY-MM-DD` / `YYYY/YYYY-MM-DD` / 平铺），自动记录历史导出指纹并跳过已导底片，支持导出原片、调色直出 JPG 或 `ARW + 调色 JPG`。

### 5. 外观定制与绿色便携双模式
- **配色**　新装和首次升级默认采用相纸白与信号绿。已保存过设置的用户可在「设置 → 浏览与外观 → 界面与配色」点击「恢复升级前配色」。升级保留字体、缩放和动效设置，之后启动沿用你的选择。
- **欢迎页封面**　在「设置 → 浏览与外观 → 欢迎页」预览左右布局。可从四张内置作品中选择，也可导入本地 JPEG、PNG 或 WebP。应用在数据目录保存独立封面副本，移除存储卡后仍可显示。封面不随设置备份导出。
- **绿色便携与安装版自适应**：在便携目录（含 `portable.flag` 或程序目录可写）下，SQLite 数据库、多级图像缓存与 WebView2 数据全部保存在程序目录内实现零 C 盘足迹；若安装到受 UAC 保护的只读目录（如 `Program Files`），自动安全回退到 `%LOCALAPPDATA%\Koma` 避免启动崩溃。

---

## 只读 MCP（配合 PhotoCraft）与机械盘优化

便携构建同时生成 `koma.exe` 和 `koma-mcp.exe`。将两个文件放在同一目录即可接入支持 `mcpServers` 的 AI 客户端。`koma-mcp` 为**纯只读摄影库与画廊上下文服务**（内置 `get_workspace_info`、`search_photos`、`get_photo_details`、`get_photo_preview`、`get_gallery_selection` 5 项工具），绝不改写原始底片，并返回规范化文件路径，方便与 `photocraft-cli mcp` 组合实现「Koma 选片筛图 → PhotoCraft 图层精修」。

- **指定目录模式**：适合主窗口关闭时离线检索照片、读取 EXIF 与 640px 预览。
- **画廊联动模式**：通过受当前用户保护的命名管道实时跟随 Koma 当前打开的来源与选中照片（在「设置 → 工具与 MCP」开启画廊联动）。
- **机械盘优化**：自动识别 NVMe/SATA SSD、CFexpress、SD 卡与机械盘，对机械盘自动采用低并发读写与短预取；可在「设置 → 缓存与存储」按盘四档覆写。

```json
{
  "mcpServers": {
    "koma-folder": {
      "command": "D:\\Koma\\koma-mcp.exe",
      "args": ["--mode", "directory", "--root", "E:\\Photos"]
    },
    "koma-gallery": {
      "command": "D:\\Koma\\koma-mcp.exe",
      "args": ["--mode", "gallery"]
    }
  }
}
```

如果桌面端使用自定义数据目录（`KOMA_DATA_DIR`），可将同一目录通过 `--data-dir` 传给 `koma-mcp.exe`。开启 `KOMA_IO_METRICS=1` 可用桌面命令 `get_io_metrics` 记录读请求、队列等待和导出让位。

## 常用快捷键

在应用内随时按 `?` 可打开完整快捷键速查表（支持中文输入法下直接响应物理按键）。

| 分类 | 按键 | 说明 |
| :--- | :--- | :--- |
| **选片评级** | `P` / `X` / `U` | 标为入选 / 标为淘汰 / 清除标记 |
| | `1`–`5` / `0` | 评 1–5 星 / 清除星级 |
| | `F` | 快速循环筛选（全部 / 仅入选 / 隐藏淘汰） |
| **浏览对比** | `←` `→` / `J` `K` | 上一张 / 下一张（画廊支持 `↑` `↓` `Home` `End`） |
| | `Space` / `Enter` | 画廊网格 ↔ 大图检视 |
| | `G` / `Esc` | 返回画廊 / 关闭弹窗或取消选中 |
| | `Z` / 双击 | 切换放大查对焦（纯 ARW 自动触发全尺寸真解码） |
| | `C` | 进入 / 退出 2–4 张连拍并排对比 |
| | `A` / `H` | 大图/对比中开关峰值对焦轮廓 / 高光过曝与暗部溢出提示 |
| | `Tab` | 画廊中打开或关闭文件核对，其他视图切换沉浸模式 |
| **画廊** | `I` / `E` | 悬浮照片信息（可拖动、固定） / 底部快速调整（双击滑杆归零） |
| | `D` / `B` | 行内参数 / 文件核对（源文件定位、同名检查与哈希校验）。按 `Esc` 收起，再按取消选择 |
| **画廊多选** | `Tab` / `I` / `E` | 在选区内逐项核对文件 / 查看选区汇总 / 预览调整。确认后仅将动过的滑杆数值同步给选中照片，跳过视频。`Esc` 放弃预览，`Ctrl+Z` 一次撤销整组调整。 |
| **大图** | `I` / `E` | EXIF 与直方图 / 轻量调整 |
| | `[` `]` / `\` | 逆时针 / 顺时针旋转 90° / 按住对比原图 |
| | `Ctrl+C` | 复制选中照片文件到系统剪贴板（直接 `Ctrl+V` 发微信/贴文件夹） |
| | `Ctrl+Shift+C` / `V` | 复制 / 粘贴调色与裁剪配方到选中照片 |
| | `Ctrl+E` / `Ctrl+O` | 打开批量归档导出 / 打开本地文件夹 |

---

## 技术栈

- **桌面壳与后端**：Tauri v2 / Rust（`rayon` 多核并行、`wgpu`、`image`、`fast_image_resize`、`rawler`、`rusqlite`、`blake3`、`drag`）
- **前端界面**：React 19 / TypeScript / Tailwind CSS v4 / Zustand / `@tanstack/react-virtual`

---

## 从源码构建与测试

### 环境要求
- Windows 10 / 11（64 位）
- Node.js 20+、Rust（MSVC 工具链）、Visual Studio C++ Build Tools、WebView2 Runtime
- 可选：`ffmpeg` 与 `ffprobe`（用于 `.HIF` 解码及视频封面与参数读取；放入系统 `PATH` 或在「设置 → 外部工具」中手动指定路径即可）

### 开发运行
`dev.ps1` 会自动把 Cargo 缓存、临时文件与运行数据隔离在项目目录内（`.cache/` 与 `.photoview-data/`），不占用 C 盘空间：

```powershell
npm ci
.\dev.ps1
```

### 运行测试
```powershell
# 前端类型检查、单元测试与构建检查
npm run typecheck
npm test
npm run build

# Rust 后端单元测试（含 RAW 提取、扫描分组、批量导出、SQLite、EXIF 相框与只读 MCP）
. .\dev-env.ps1
cargo test --manifest-path src-tauri\Cargo.toml
```

### 打包绿色便携版
```powershell
.\build-portable.ps1
```

编译产物位于 `src-tauri/target/release/koma.exe`。便携版运行时会自动在 `koma.exe` 同级创建 `data/` 目录存放数据库、缓存与 WebView2 数据，可直接拷贝到移动硬盘或 U 盘随身携带。

---

## 参与贡献与安全反馈

- 贡献指南：[CONTRIBUTING.md](CONTRIBUTING.md)
- 行为准则：[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)
- 安全漏洞报告：[SECURITY.md](SECURITY.md)
- 变更日志：[CHANGELOG.md](CHANGELOG.md)

## 许可证

Koma 拾帧自有代码采用 [GNU GPL v3.0](LICENSE)（`GPL-3.0-only`）开源许可。第三方依赖保留各自原始许可协议（例如 [`rawler 0.8.0`](https://crates.io/crates/rawler/0.8.0) 采用 LGPL-2.1），完整依赖与版本信息见 `Cargo.lock` 和 `package-lock.json`。
