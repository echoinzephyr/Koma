<div align="center">
  <img src="src-tauri/icons/128x128@2x.png" width="84" height="84" alt="Koma" />
  <h1>Koma (拾帧)</h1>
  <p><strong>Ultra-fast photo culling, burst comparison, lightweight darkroom, and EXIF framing workstation for Sony cameras on Windows</strong></p>
  <p>
    <strong>English</strong> | <a href="README.zh-CN.md">简体中文</a>
  </p>
  <p>
    <code>ARW + JPG / HIF Grouping</code>
    <code>Instant Embedded Preview</code>
    <code>2-4x Burst Compare</code>
    <code>EXIF Frame Studio</code>
    <code>Read-Only MCP</code>
    <code>Portable / Installed Dual Mode</code>
  </p>
</div>

---

Coming back from a shoot with a card full of `ARW + JPG` files, Windows Photos is too slow and Lightroom catalog imports are too heavy when you just want to cull quickly, frame a few picks with EXIF borders to share, and send the keepers to PhotoCraft, Lightroom, darktable, or Capture One. **Koma** focuses on the fast culling and handoff stage between inserting your memory card and heavy retouching.

## Optical Archive

![Koma photo review with a dark viewing area, filmstrip and RGB histogram](docs/optical-archive.webp)

The welcome page opens like a photo annual. Browse by date, use the frame number to find your place, and look for the swallow beside each pick. Review and comparison keep the photographs on a neutral dark background.

New and upgraded profiles start with paper white and signal green. In **Settings → Appearance**, open **Interface & Colors** to restore your previous colors after upgrading. Open **Welcome** to preview either cover position, choose one of four images or import a local JPEG, PNG or WebP. Koma saves a separate cover copy in the profile, outside the settings backup.

Open [the interactive demo](preview/index.html) locally, or run `node preview/pack.mjs` to create a self-contained `.cache/koma-preview/Koma.html`. Press **4** for Optical Archive and **1–3** for the earlier designs. The demo uses AI-generated images, simulated camera data and a mock export screen.

## Key Features

### 1. Instant Memory Card Detection and Fast Browsing
- **Automatic Sony Card Recognition**: Detects inserted SD / CFexpress cards (`DCIM` and `PRIVATE/M4ROOT/CLIP`), shows capacity usage, and supports safe drive ejection with blocker process diagnostics.
- **Automatic Asset Grouping**: Pairs `.ARW` with `.JPG` / `.HIF` under the same stem into a single gallery card and quietly links Sony XAVC `.XML` sidecars for archival export.
- **Zero-Flicker On-Demand RAW Decoding**: Browses embedded high-resolution previews instantly and triggers full-resolution pure-Rust [`rawler`](https://crates.io/crates/rawler) decoding on demand when zooming to 100% or exporting adjusted JPEGs.

### 2. High-Speed Culling and Burst Comparison
- **Chronological Timeline Gallery**: Groups shots by date with per-day selection, year/month/day calendar and lens filters, marquee box selection, and automatic burst stacking (`1.5s`).
- **2–4 Shot Synchronized Compare** supports linked pan and zoom, native focus peaking (`A`), clipping overlays (`H`) and a 1:1 view for inspecting individual pixels.

With one photo selected, open floating info (`I`) or inline details (`D`) to rate and color-label the shot in the bottom bar. Click the same rating or label again to clear it. Selecting multiple photos brings up batch actions.

### 3. Creative Studio and EXIF Frames
- **Creative Studio** offers six layouts, camera matching and screen calibration, per-photo crops and undo, drafts and batch export. Sync styles across selected photos while keeping each composition. Cancel a batch and retry the unfinished photos.
- **EXIF Frames** offers a white gallery border, darkroom frame, instant print margin and blurred backdrop. Both editors use Rust for layout, color conversion, rendering and saving.
- **Windows GPU preview** uses Rust and wgpu on D3D12 for fully visible Studio pans and selected sliders. The CPU takes over when acceleration is unavailable. Set `KOMA_FORCE_CPU=1` before launching to disable native GPU processing. See the [test results and limits](docs/creative-studio-rust-migration.zh-CN.md).
- **Save or copy** in JPG, PNG or WebP. Original EXIF is opt-in for JPG and independent of visible captions. The editors reject output to camera cards.

### 4. Non-Destructive Adjustments, XMP Sync, and Batch Export
- **Native adjustments** include exposure, temperature, tint, contrast, highlights, shadows, saturation, rotation, straighten and free crop. Hold `\` for a before/after comparison.
- **Bidirectional XMP Sidecar Support**: Reads existing `.xmp` ratings/labels/edits on scan and merges updates safely without discarding third-party tags when exporting.
- **Smart Batch Archive Export**: Organizes outputs by date (`YYYY-MM-DD`, `YYYY/YYYY-MM-DD`, or flat), tracks export history to skip duplicates, and hands off originals to PhotoCraft, Lightroom, Photoshop, Capture One, darktable, or RawTherapee.

### 5. Read-Only MCP Companion and Storage-Aware I/O
- **`koma-mcp.exe`**: Read-only MCP server exposing `get_workspace_info`, `search_photos`, `get_photo_details`, `get_photo_preview`, and `get_gallery_selection` in either offline `directory` mode or live `gallery` mode via a user-scoped Windows named pipe.
- **Adaptive Storage Scheduler**: Detects NVMe/SATA SSD, CFexpress, SD, and mechanical HDDs to throttle concurrency and prefetch depth on spinning disks.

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

## Keyboard Shortcuts

Press `?` inside Koma for the full shortcut overlay (physical key codes work even while a CJK IME is active).

| Group | Keys | Action |
| :--- | :--- | :--- |
| **Culling** | `P` / `X` / `U` | Pick / Reject / Clear flag |
| | `1`–`5` / `0` | Rate 1–5 stars / Clear rating |
| | `F` | Cycle filter (All / Picked / Hide Rejected) |
| **Navigation** | `←` `→` / `J` `K` | Previous / Next item |
| | `Space` / `Enter` | Toggle Grid ↔ Loupe |
| | `G` / `Esc` | Return to Grid / Close modal or clear selection |
| | `Z` / Double-Click | Toggle quick zoom. Use the 1:1 button for actual pixels. |
| | `C` | Enter / Exit 2–4 shot Compare view |
| | `A` / `H` | Toggle Focus Peaking / Clipping zebra |
| | `Tab` | Toggle file audit in the gallery or focus mode in other views |
| **Gallery** | `I` / `E` | Floating EXIF panel (drag or pin) / quick adjustments (double-click a slider to reset) |
| | `D` / `B` | Inline details / file audit (source paths, filename conflicts and checksums). Press `Esc` to close and again to clear selection. |
| **Gallery selection** | `Tab` / `I` / `E` | Audit selected files / view totals / preview edits. Confirm to copy only the slider values you touched to the selected photos. Videos are skipped. `Esc` cancels the preview and `Ctrl+Z` undoes an entire batch. |
| **Loupe** | `I` / `E` | Toggle EXIF & Histogram / Adjustments panel |
| | `[` `]` / `\` | Rotate 90° CCW / CW / Hold for Before-After |
| | `Ctrl+C` | Copy selected files to OS clipboard (`CF_HDROP`) |
| | `Ctrl+Shift+C` / `V` | Copy / Paste edit recipe across selection |
| | `Ctrl+E` / `Ctrl+O` | Batch export / Open local folder |

## Tech Stack

- **Desktop Shell and Backend**: Tauri v2, Rust (`rayon`, `image`, `fast_image_resize`, `rawler`, `rusqlite`, `blake3`, `drag`, `rmcp`)
- **Frontend** uses React 19, TypeScript, Tailwind CSS v4, Zustand and `@tanstack/react-virtual` for input, navigation and display.
- **Image processing** runs in Rust using `image`, `fast_image_resize`, `tiny-skia`, `cosmic-text`, `moxcms` and `webp`. See the [migration and validation report](docs/creative-studio-rust-migration.zh-CN.md) and [third-party notices](THIRD-PARTY-STUDIO.txt).

## Building from Source

### Prerequisites
- Windows 10 / 11 (64-bit)
- Node.js 20+, Rust (MSVC toolchain), Visual Studio C++ Build Tools, WebView2 Runtime
- Optional: `ffmpeg` and `ffprobe` in `PATH` (or configured in Settings for `.HIF` and video decoding)

### Development and Testing

```powershell
npm ci
.\dev.ps1
```

```powershell
# Frontend typecheck, unit tests, and production bundle
npm run typecheck
npm test
npm run build

# Rust backend unit & integration tests
. .\dev-env.ps1
cargo test --manifest-path src-tauri\Cargo.toml
```

### Portable Release Build

```powershell
.\build-portable.ps1
```

Binaries are written to `src-tauri/target/release/koma.exe` and `koma-mcp.exe`. In portable mode (when `portable.flag` exists or the executable folder is writable), all data stays beside `koma.exe` in `data/`. When installed into a read-only location such as `C:\Program Files`, Koma automatically falls back to `%LOCALAPPDATA%\Koma`.

## Community and Governance

- Contributing Guide: [CONTRIBUTING.md](CONTRIBUTING.md)
- Code of Conduct: [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)
- Security Policy: [SECURITY.md](SECURITY.md)
- Changelog: [CHANGELOG.md](CHANGELOG.md)

## License

Koma's original source code is licensed under [GNU GPL v3.0](LICENSE) (`GPL-3.0-only`). Third-party dependencies retain their own licenses (for example, [`rawler 0.8.0`](https://crates.io/crates/rawler/0.8.0) is licensed under LGPL-2.1). See `Cargo.lock` and `package-lock.json` for complete dependency manifests.
