$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path

# Keep ALL build caches, temp files, SQLite DB, image caches, and WebView2 UserDataFolder on D: inside the project
$env:CARGO_HOME = Join-Path $Root ".cache\cargo"
$env:TEMP = Join-Path $Root ".cache\tmp"
$env:TMP = Join-Path $Root ".cache\tmp"
$env:PHOTOVIEW_DATA_DIR = Join-Path $Root ".photoview-data"

New-Item -ItemType Directory -Force -Path $env:CARGO_HOME, $env:TEMP, $env:PHOTOVIEW_DATA_DIR | Out-Null

Push-Location $Root
try {
    npm run tauri dev
} finally {
    Pop-Location
}
