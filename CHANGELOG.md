# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added
- GitHub Actions CI (`ci.yml`) and Windows portable Release (`release.yml`) workflows.
- Open-source community governance files (`CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, `CHANGELOG.md`, issue templates, and PR template).
- English `README.md` alongside Chinese `README.zh-CN.md`.
- `npm run test` and `npm run typecheck` scripts in `package.json`.
- Dual portable / installed data directory resolution (`KOMA_DATA_DIR`, `portable.flag`, writable executable directory fallback to `%LOCALAPPDATA%\Koma`).
- Bidirectional XMP sidecar reading on folder scan and improved XMP merge preserving third-party tags while syncing `crs:*` edits and clearing removed labels.
- SQLite `PRAGMA user_version` schema tracking and stale `scan_metadata` retention cleanup.

### Security
- Tightened Tauri CSP by removing `'unsafe-inline'` from `script-src`.
- Restricted `photoview://` protocol `Access-Control-Allow-Origin` headers to trusted local webview origins instead of `*`.
- Restricted `request_close_blocker_process` to PIDs verified during the latest eject blocker inspection.

### Fixed
- Prevented startup crash when running from read-only installation directories such as `C:\Program Files`.
- Prevented ICC color profile mismatch when exporting sRGB-developed RAW-only assets by avoiding blind injection of embedded preview ICC segments.

## [0.1.0] - 2026-12-06

### Added
- Initial GPL-3.0-only release of Koma (`Koma 拾帧`): Sony ARW + JPG / HIF grouping, fast embedded preview extraction, on-demand `rawler` RAW decoding, 2-4 shot synchronized comparison with GPU focus peaking and clipping overlays, EXIF frame studio, WebGL2 lightweight non-destructive adjustments, batch archiving export, mechanical disk I/O scheduler, safe drive eject diagnostics, and read-only `koma-mcp` companion server.
