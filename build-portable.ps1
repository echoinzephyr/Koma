$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path

# Zero C-drive build script: produces portable release exe alongside its own data/ folder
$env:CARGO_HOME = Join-Path $Root ".cache\cargo"
$env:TEMP = Join-Path $Root ".cache\tmp"
$env:TMP = Join-Path $Root ".cache\tmp"

New-Item -ItemType Directory -Force -Path $env:CARGO_HOME, $env:TEMP | Out-Null

Push-Location $Root
try {
    npm run build
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    cargo build --release --bins --features custom-protocol --manifest-path (Join-Path $Root "src-tauri\Cargo.toml")
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    Copy-Item -LiteralPath (Join-Path $Root "public\CAMERA-ASSET-CREDITS.txt") -Destination (Join-Path $Root "src-tauri\target\release")
    Copy-Item -LiteralPath (Join-Path $Root "THIRD-PARTY-STUDIO.txt") -Destination (Join-Path $Root "src-tauri\target\release")
    Set-Content -Path (Join-Path $Root "src-tauri\target\release\portable.flag") -Value "Keep runtime data beside koma.exe" -Encoding UTF8
    Write-Host "`nPortable executable ready at: $Root\src-tauri\target\release\koma.exe" -ForegroundColor Green
    Write-Host "MCP companion: $Root\src-tauri\target\release\koma-mcp.exe" -ForegroundColor Green
    Write-Host "Runtime data & WebView2 cache will live beside the exe in a local 'data\' directory (zero C-drive footprint)." -ForegroundColor Cyan
} finally {
    Pop-Location
}
