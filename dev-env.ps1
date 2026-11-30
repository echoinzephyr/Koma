$env:CARGO_HOME = Join-Path $PSScriptRoot '.cache/cargo'
$env:CARGO_TARGET_DIR = Join-Path $PSScriptRoot 'src-tauri/target'
$env:TEMP = Join-Path $PSScriptRoot '.cache/tmp'
$env:TMP = $env:TEMP
$env:npm_config_cache = Join-Path $PSScriptRoot '.cache/npm'
New-Item -ItemType Directory -Force $env:TEMP | Out-Null
