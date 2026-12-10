# Contributing to Koma

Thank you for your interest in contributing to **Koma** (`Koma 拾帧`).

## Development Environment

- **OS**: Windows 10 / 11 (64-bit)
- **Node.js**: 20+
- **Rust**: Stable MSVC toolchain (`rustup`, `cargo`, `clippy`, `rustfmt`)
- **C++ Build Tools**: Visual Studio Build Tools (Desktop development with C++)
- **Runtime**: Microsoft Edge WebView2 Runtime
- **Optional**: `ffmpeg` and `ffprobe` in `PATH` (for `.HIF` decoding and video metadata/thumbnails)

## Quick Start

```powershell
npm ci
.\dev.ps1
```

`dev.ps1` isolates Cargo, temporary files, and runtime data inside `.cache/` and `.photoview-data/` in the repository directory so your `C:` drive stays clean.

## Verification Checklist

Run these checks before opening a pull request:

```powershell
# Frontend checks
npm run typecheck
npm test
npm run build

# Backend checks
. .\dev-env.ps1
cargo test --manifest-path src-tauri\Cargo.toml
cargo clippy --manifest-path src-tauri\Cargo.toml --all-targets
```

## Architecture Notes

- `src/`: React 19 + TypeScript + Tailwind CSS v4 + Zustand + WebGL2 frontend.
- `src-tauri/src/`: Tauri v2 Rust backend covering card/folder scanning, fast ARW embedded preview parsing, on-demand `rawler` RAW decoding, multi-tier LRU disk/memory cache, I/O scheduler, SQLite state, XMP sidecar sync, batch export, safe disk eject, and the read-only `koma-mcp` companion binary.
- **Safety invariant**: Koma must **never** write to or mutate files on a camera SD / CFexpress card. Any export, EXIF frame, or cache operation must target local storage only.

## Pull Request Guidelines

1. Keep PRs focused on a single feature, bug fix, or refactor.
2. Add or update unit tests for Rust logic (`#[cfg(test)]`) and frontend utilities (`tests/*.test.mjs`).
3. Never commit personal photos (`.ARW`, `.JPG`, `.HIF`, `.MP4`), databases, or local caches.
4. All contributions are licensed under `GPL-3.0-only` (see [LICENSE](LICENSE)).
