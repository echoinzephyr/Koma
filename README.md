<div align="center">
  <img src="src-tauri/icons/128x128@2x.png" width="72" height="72" alt="" />
  <h1>Koma · 拾帧</h1>
  <p><strong>Review a shoot, compare the close calls and keep the frames you love.</strong></p>
  <p>Windows 10 / 11 · x64 · English &amp; 简体中文</p>
  <p>
    <strong>English</strong> · <a href="README.zh-CN.md">简体中文</a> ·
    <a href="https://github.com/echoinzephyr/Koma/releases">Releases</a> ·
    <a href="#build-from-source">Build from source</a>
  </p>
</div>

![Koma Loupe showing a bird over the sea at sunset, with the filmstrip, exposure settings and RGB histogram](docs/optical-archive.webp)

**Koma** is a photo culling and review app for Windows. Open a memory card or folder directly, pick the best shot from a burst, then send the RAW file to your editor or share a framed JPEG. Koma groups matching RAW and JPEG or HIF files so you can make one decision per shot.

## Get started

Choose a Windows x64 package on the [Releases page](https://github.com/echoinzephyr/Koma/releases). To run the latest code on `main`, [build from source](#build-from-source).

| Package | How to use it |
| --- | --- |
| `*-setup.exe` | Run the installer for a guided setup. |
| `*.msi` | Use Windows Installer for deployment. |
| `*-portable.zip` | Extract the entire archive to a writable folder. Keep `portable.flag` beside `koma.exe` and launch the app. |

Koma uses the WebView2 Runtime. For video and HIF previews, install FFmpeg and ffprobe or configure the tools in Settings.

### Your first pass

1. **Open a shoot.** Press `Ctrl+O` to choose a folder, or select a detected camera card. Browse by date and expand a burst to see its individual frames.
2. **Mark the keepers.** Press `Space` to open Loupe. Move with `←` and `→`. Press `P` to pick, `X` to reject or `U` to clear a flag. The swallow marks a pick. Rejecting a shot leaves the file in place.
3. **Compare a close pair.** Go back with `G`, select two to four photos and press `C`. Link pan and zoom to check the same detail across frames. Use `A` for focus peaking and `H` to highlight clipping.
4. **Save or share.** Filter to your picks and press `Ctrl+E` to export. Choose original files for editing, adjusted JPEGs for sharing, or both. You can also copy selected files with `Ctrl+C` or drag them into another app.

| Gallery · Browse by shooting date | Compare · Inspect two exposures |
| --- | --- |
| [![Gallery with a selected photo and its exposure data in the footer](docs/gallery-en.webp)](docs/gallery-en.webp) | [![Two photos of a bird in flight with synchronized zoom](docs/compare-en.webp)](docs/compare-en.webp) |

*The screenshots use AI-generated sample photos and simulated EXIF data.*

## Working with a selection

The gallery keeps the same shortcuts as the selection changes. With multiple photos selected, the black footer switches to batch actions.

| Key | One photo | Multiple items |
| --- | --- | --- |
| `Tab` or `B` | Locate the source files and check SHA-256 or BLAKE3 hashes. | Step through the selection, check for filename conflicts and copy the path list. |
| `I` | Inspect EXIF and the RGB histogram in a floating panel. | See total size, time range, cameras, lenses, ratings and picks. |
| `E` | Adjust exposure, contrast and warmth. | Preview on one photo, then confirm how many photos to update. |

Batch adjustments copy the **values of the sliders you touched**. For example, setting exposure to +0.5 EV gives every selected photo that value while preserving its own crop and contrast. Videos are skipped. Press `Esc` to discard the preview or `Ctrl+Z` to undo the whole batch.

Press `D` for inline details, `1`–`5` to rate a photo, `0` to clear its rating and `?` for the full shortcut list.

## After the first pass

- **Albums.** Add selected photos or all picks to a virtual album. Choose a cover and reopen the album from the Bookshelf welcome screen. Albums reference the originals, so archive files from a memory card before relying on an album for later access.
- **Editing.** Crop, straighten, rotate and adjust color in Loupe. Hold `\` to check the original. Koma stores edits separately and supports XMP sidecars for exchange with other editors.
- **Creative Studio.** Choose a layout, match a camera body and position your image. Sync the style across a set while keeping each crop. Save a draft or export the set together.
- **EXIF frames.** Choose a light, dark, instant-print or blurred border. Save as JPEG, PNG or WebP. A visible caption and the metadata embedded in a JPEG are separate choices.

## Cameras and files

| Built-in profile | RAW extensions | Video extensions recognized during scanning |
| --- | --- | --- |
| [Sony](src-tauri/src/profiles/sony.toml) | `.arw` | `.mp4`, `.mov`, `.mts`, `.m2ts` |
| [Nikon](src-tauri/src/profiles/nikon.toml) | `.nef`, `.nrw` | `.mov`, `.mp4`, `.nev` |

Koma can browse an embedded RAW preview even when full-resolution decoding is unavailable. Full-size rendering and video playback depend on camera and codec support.

<details>
<summary>Add a camera profile</summary>

In **Settings → Config & About**, export the [annotated TOML template](src-tauri/src/profiles/template.example.toml). Copy it to a new file such as `mycamera.toml` in the profiles folder. Set `enabled = true` and `template = false`, edit the detection rules and reload the profiles. Reuse a built-in brand ID to extend it, or give a new brand its own ID. A profile adds recognition rules and camera details. It cannot add a RAW decoder.

</details>

<details>
<summary>Appearance, local data and update checks</summary>

Under **Settings → Appearance**, choose **System** to follow Windows between paper white and graphite. In **Welcome**, choose a cover layout, use your own photo or display your albums on the Bookshelf.

Release builds use the `data` folder next to the executable when writable and fall back to `%LOCALAPPDATA%\Koma`. Set `KOMA_DATA_DIR` to choose a different location. The data folder holds the database, albums, profiles and caches.

Koma checks GitHub Releases about five seconds after launch and every 12 hours. Background downloads resume after interruption. Koma verifies the signed release manifest and checks package size and SHA-256. Optional mirrors only serve package downloads.

Portable and per-user EXE installations update on normal exit. Machine-wide EXE and MSI installations wait for your approval. In **Settings → Software Update**, restart now, postpone a version, opt into prereleases or disable automatic downloads and installation. Turning off automatic checks disables both automatic actions. Use Releases for unrecognized installations. Choose the standard installer or portable ZIP for a first install. The `*-user-update.exe` package is for in-app updates.

</details>

<details>
<summary>Connect a read-only MCP client</summary>

The portable build includes `koma-mcp.exe`. Use `directory` to inspect a folder independently or `gallery` to query the running app and its selection. Replace these example paths with your own.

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

## Build from source

On Windows x64, install Node.js 24, stable Rust with the MSVC toolchain, Visual Studio C++ Build Tools, the Windows SDK and WebView2. Run these commands from the repository root.

```powershell
npm ci
.\dev.ps1
```

To run the tests and build the portable app, use a second PowerShell window.

```powershell
npm test
npm run build
cargo test --locked --manifest-path src-tauri/Cargo.toml
.\build-portable.ps1
```

The build writes `koma.exe`, `koma-mcp.exe` and `portable.flag` to `src-tauri/target/release/`.

Koma uses Tauri 2, React and TypeScript for the desktop UI, Rust for image processing and SQLite for local state. Studio uses wgpu where supported. Set `KOMA_FORCE_CPU=1` to test the CPU path. See the [rendering and validation notes (Chinese)](docs/creative-studio-rust-migration.zh-CN.md).

## Project

[Contributing](CONTRIBUTING.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md)

Koma is licensed under [GPL-3.0-only](LICENSE). See the [third-party notices](THIRD-PARTY-STUDIO.txt) and [camera asset credits](public/CAMERA-ASSET-CREDITS.txt).
