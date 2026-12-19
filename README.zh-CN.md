<div align="center">
  <img src="src-tauri/icons/128x128@2x.png" width="72" height="72" alt="" />
  <h1>Koma · 拾帧</h1>
  <p><strong>从一张存储卡里，挑出值得留下的那几帧。</strong></p>
  <p>Windows 10 / 11 · x64 · 简体中文与英文界面</p>
  <p>
    <a href="README.md">English</a> · <strong>简体中文</strong> ·
    <a href="https://github.com/echoinzephyr/Koma/releases">下载版本</a> ·
    <a href="#从源码构建">从源码构建</a>
  </p>
</div>

![拾帧大图检阅，夕阳下的海面上有一只飞鸟，右侧显示曝光参数和 RGB 直方图，下方是底片带](docs/loupe-zh-CN.webp)

**拾帧**是一款 Windows 选片工具。插入存储卡或打开照片目录，就能按日期浏览、展开连拍、放大检查焦点。同名的 RAW 和 JPG 或 HIF 会合并成一张缩略图。选好后，可以把原片送去精修，也可以直接做一张带拍摄参数的相框图。

## 安装与使用

在 [GitHub Releases](https://github.com/echoinzephyr/Koma/releases) 查看可用的 Windows x64 安装包。想试用 `main` 分支的最新改动，可以[从源码构建](#从源码构建)。

| 文件 | 使用方式 |
| --- | --- |
| `*-setup.exe` | 运行安装向导，适合日常使用。 |
| `*.msi` | 通过 Windows Installer 安装或部署。 |
| `*-portable.zip` | 将整个压缩包解压到可写目录，保留同目录的 `portable.flag`，运行 `koma.exe`。 |

界面需要 WebView2 运行时。要预览视频和 HIF，可将 FFmpeg 和 ffprobe 加入系统路径，或在设置中指定 FFmpeg 的位置。

### 第一次选片

1. **打开照片。** 按 `Ctrl+O` 选择目录，或直接打开已识别的相机存储卡。按日期找到当天的照片，展开连拍查看每一帧。
2. **标记去留。** 按 `Space` 进入大图，用 `←` 和 `→` 翻片。按 `P` 入选，照片旁会出现一只飞燕。按 `X` 标记淘汰，原文件仍保留在原处。按 `U` 清除标记。
3. **比较相近的画面。** 按 `G` 回到画廊，选中 2 到 4 张照片，按 `C` 并排对比。联动缩放和平移后，就能检查同一位置的细节。按 `A` 看峰值对焦，按 `H` 检查高光和暗部溢出。
4. **交付或归档。** 筛出入选照片，按 `Ctrl+E` 导出原片、调色后的 JPG，或同时保留两者。临时发图也可以直接按 `Ctrl+C` 复制文件，或拖进其他应用。

| 画廊 · 按拍摄日期浏览 | 对比 · 检查飞鸟的两种姿态 |
| --- | --- |
| [![画廊中选中一张照片，底栏显示帧号和曝光参数](docs/gallery-zh-CN.webp)](docs/gallery-zh-CN.webp) | [![两张飞鸟照片并排显示，联动缩放已开启](docs/compare-zh-CN.webp)](docs/compare-zh-CN.webp) |

*截图使用项目中的 AI 生成样片和模拟 EXIF 数据。*

## 单选与多选

选中多张照片时，画廊底部的黑色栏会切换为批量操作。三个常用快捷键会跟随选区变化。

| 快捷键 | 选中一张 | 选中多张 |
| --- | --- | --- |
| `Tab` 或 `B` | 定位原文件，计算和校验 SHA-256 或 BLAKE3 哈希值。 | 在选区内逐项核对文件，检查同名冲突，复制路径清单。 |
| `I` | 在悬浮窗查看 EXIF 和 RGB 直方图。 | 汇总容量、拍摄时间范围、机身、镜头、评级和入选情况。 |
| `E` | 调整曝光、对比度和冷暖。 | 先在一张照片上预览，核对张数后再确认应用。 |

批量调整**只同步动过的滑杆数值**。例如，只把曝光设为 +0.5 EV，每张选中的照片都会采用这个曝光值，各自的裁剪和对比度保持原样。混选时会跳过视频。按 `Esc` 放弃预览，应用后按 `Ctrl+Z` 可一次撤销整组调整。

按 `D` 展开行内信息，按 `1` 到 `5` 评星，按 `0` 清除星级。按 `?` 查看完整快捷键表。

## 选好之后

- **虚拟影集**可以收录当前选区或全部入选照片。挑一张做书封，在欢迎页的「立体书架」上随时翻阅。影集只记录原片位置，存储卡上的照片建议先归档到硬盘，再编入影集。
- **大图调整**支持裁剪、拉直、旋转与调色。按住 `\` 查看原图。调整记录与原片分开保存，也可通过 XMP 边车文件与其他编辑器交换信息。
- **创意工坊**可以选择版式、匹配相机机身、调整画面位置。把样式同步给整组选片时，可以保留每张照片各自的构图。未完成的作品可以保存为草稿。
- **EXIF 相框**提供白边、暗房、拍立得和模糊背景四种样式，可保存为 JPG、PNG 或 WebP。画面上印哪些文字、JPG 文件里是否保留原始 EXIF，可以分别设置。

## 相机与文件

| 内置配置 | RAW 后缀 | 扫描时识别的视频后缀 |
| --- | --- | --- |
| [索尼 Sony](src-tauri/src/profiles/sony.toml) | `.arw` | `.mp4`、`.mov`、`.mts`、`.m2ts` |
| [尼康 Nikon](src-tauri/src/profiles/nikon.toml) | `.nef`、`.nrw` | `.mov`、`.mp4`、`.nev` |

部分 RAW 文件只能读取内嵌预览。全分辨率解码和视频播放能力取决于具体机型与编码格式。

<details>
<summary>添加相机配置</summary>

在「设置 → 配置与关于」导出[带注释的 TOML 模板](src-tauri/src/profiles/template.example.toml)，在配置目录中复制一份并改名，例如 `mycamera.toml`。将 `enabled` 设为 `true`、`template` 设为 `false`，填写识别规则后点击「重新加载配置」。沿用内置品牌 ID 可以扩展已有配置，使用新 ID 可以添加品牌。配置文件负责识别规则和机型信息，新增 RAW 解码能力需要解码器支持。

</details>

<details>
<summary>外观、本地数据与更新检查</summary>

在「设置 → 浏览与外观」选择「跟随系统」，拾帧会随 Windows 的浅色和深色模式切换相纸白与石墨灰。进入「欢迎页」可更换封面版式、导入自己的照片，或用立体书架展示影集。

正式版优先将数据库、影集、配置和缓存保存在程序旁的 `data` 目录。目录不可写时会使用 `%LOCALAPPDATA%\Koma`。如需指定其他数据位置，可设置环境变量 `KOMA_DATA_DIR`。

拾帧默认在启动约 5 秒后检查 GitHub Releases，之后每 12 小时检查一次。后台下载支持断点续传。客户端先验证发布清单的签名，再核对更新包的大小和 SHA-256。镜像仅用于下载更新包。

便携版和仅当前用户安装的 EXE 在正常退出后自动安装，下次打开生效。整机安装的 EXE 和 MSI 等待用户点击安装并授权。可在「设置 → 软件更新」选择立即重启、暂缓本次更新、关闭自动下载或退出安装。关闭自动检查会同时停用两项自动操作。测试版默认关闭。无法识别安装方式时，请从 Releases 手动下载。首次安装请选择标准安装包或便携 ZIP，`*-user-update.exe` 供应用内升级使用。

</details>

<details>
<summary>连接只读 MCP 客户端</summary>

便携版附带 `koma-mcp.exe`。`directory` 模式可以独立读取指定目录，`gallery` 模式可以查询正在运行的拾帧及当前选区。将下面示例中的路径替换为本机路径。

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

</details>

## 从源码构建

在 Windows x64 上准备 Node.js 24、Rust 稳定版（MSVC 工具链）、Visual Studio C++ 生成工具、Windows SDK 和 WebView2。在项目根目录运行以下命令。

```powershell
npm ci
.\dev.ps1
```

另开一个 PowerShell 窗口即可运行测试、检查前端构建并打包便携版。

```powershell
npm test
npm run build
cargo test --locked --manifest-path src-tauri/Cargo.toml
.\build-portable.ps1
```

构建产物位于 `src-tauri/target/release/`，包括 `koma.exe`、`koma-mcp.exe` 和 `portable.flag`。

桌面端使用 Tauri 2、React 和 TypeScript，图像处理由 Rust 完成，本地状态保存在 SQLite。创意工坊在支持的设备上使用 wgpu 加速，可设置 `KOMA_FORCE_CPU=1` 测试 CPU 路径。详见[渲染与验证记录](docs/creative-studio-rust-migration.zh-CN.md)。

## 项目与许可

[参与贡献](CONTRIBUTING.md) · [行为准则](CODE_OF_CONDUCT.md) · [安全反馈](SECURITY.md) · [更新日志](CHANGELOG.md)

拾帧采用 [GPL-3.0-only](LICENSE) 许可。另请参阅[第三方声明](THIRD-PARTY-STUDIO.txt)和[相机素材来源](public/CAMERA-ASSET-CREDITS.txt)。
