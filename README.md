# Koma 拾帧

面向索尼相机的 Windows 选片工具。自动成组同名 ARW 与 JPG/HIF，从机内预览快速浏览照片，支持连拍对比、非破坏性调整和批量导出。

## 从源码运行

准备 Node.js、Rust MSVC 工具链、Visual Studio C++ Build Tools 和 WebView2 Runtime。在仓库根目录运行：

```powershell
npm ci
.\dev.ps1
```

FFmpeg 和 ffprobe 用于 HIF 解码与视频缩略图及参数读取，可通过 PATH 或应用设置指定。

运行 `.\build-portable.ps1` 可在本机生成 `src-tauri/target/release/koma.exe`。开发数据位于项目内的 `.photoview-data`，便携版默认使用可执行文件旁的 `data`。

## 许可证

Koma 自有代码采用 [GNU GPL v3.0](LICENSE)（`GPL-3.0-only`）。第三方依赖保留各自的许可，例如 [rawler 0.8.0](https://crates.io/crates/rawler/0.8.0) 使用 LGPL 2.1。依赖版本记录在 `Cargo.lock` 和 `package-lock.json` 中。
