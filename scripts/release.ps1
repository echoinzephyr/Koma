param(
  [string]$Tag,
  [Parameter(Mandatory)][string]$Output,
  [switch]$CheckOnly
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
$cargo = (Select-String src-tauri/Cargo.toml -Pattern '^version = "([^"]+)"' | Select-Object -First 1).Matches[0].Groups[1].Value
$config = Get-Content src-tauri/tauri.conf.json -Raw | ConvertFrom-Json
if (!$Tag) { $Tag = "v$version" }
if ($Tag -cne "v$version" -or $version -cne $config.version -or $version -cne $cargo -or $version -notmatch '^\d+\.\d+\.\d+(-[a-zA-Z0-9.-]+)?$') {
  throw "Release versions disagree: $Tag / $version / $cargo / $($config.version)"
}
if ($CheckOnly) { return }
$bin = Join-Path $root 'src-tauri/target/release'
$stage = Join-Path $Output 'portable'
if (Test-Path $stage) { throw 'Choose a fresh output directory' }
New-Item -ItemType Directory -Path $stage -Force | Out-Null
$setup = "Koma_$($version)_x64-setup.exe"
$user = "Koma_$($version)_x64-user-update.exe"
$msi = "Koma_$($version)_x64_zh-CN.msi"
$zip = "koma-$Tag-windows-x64-portable.zip"

# Both NSIS builds share Tauri's output filename. Preserve each before rebuilding.
node node_modules/@tauri-apps/cli/tauri.js bundle --bundles nsis,msi --no-binary-patching --ci
if ($LASTEXITCODE) { throw 'Installer build failed' }
Copy-Item "$bin/bundle/nsis/$setup", "$bin/bundle/msi/$msi" $Output
node node_modules/@tauri-apps/cli/tauri.js bundle --bundles nsis --config "$root/src-tauri/installer/current-user.json" --no-binary-patching --ci
if ($LASTEXITCODE) { throw 'User update build failed' }
Copy-Item "$bin/bundle/nsis/$setup" (Join-Path $Output $user)
Copy-Item (Join-Path $Output $setup) "$bin/bundle/nsis/$setup" -Force
if (!(Select-String -LiteralPath "$bin/nsis/x64/installer.nsi" -SimpleMatch -Pattern '!define INSTALLMODE "currentUser"')) { throw 'Unexpected installer scope' }

Copy-Item "$bin/koma.exe", "$bin/koma-mcp.exe", LICENSE, "public/CAMERA-ASSET-CREDITS.txt", "THIRD-PARTY-STUDIO.txt", README.md, README.zh-CN.md $stage
New-Item -ItemType Directory -Force "$stage/docs", "$stage/src-tauri/icons" | Out-Null
Copy-Item "docs/*.webp" "$stage/docs"
Copy-Item "src-tauri/icons/128x128@2x.png" "$stage/src-tauri/icons"
Set-Content -Path "$stage/portable.flag" -Value 'Keep runtime data beside koma.exe' -Encoding UTF8
Compress-Archive -Path "$stage/*" -DestinationPath (Join-Path $Output $zip)
$files = [ordered]@{ portable=$zip; nsis=$setup; nsisUser=$user; msi=$msi }
$assets = foreach ($entry in $files.GetEnumerator()) {
  $file = Get-Item -LiteralPath (Join-Path $Output $entry.Value)
  [ordered]@{ name=$file.Name; kind=$entry.Key; sizeBytes=$file.Length; sha256=(Get-FileHash $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant() }
}
$manifest = [ordered]@{version=$version; arch='windows-x64'; prerelease=$version.Contains('-'); assets=@($assets)}
$utf8 = [System.Text.UTF8Encoding]::new($false)
[IO.File]::WriteAllText((Join-Path $Output 'update.json'), ($manifest | ConvertTo-Json -Depth 5), $utf8)
[IO.File]::WriteAllLines((Join-Path $Output 'SHA256SUMS.txt'), [string[]]($assets | ForEach-Object { "$($_.sha256)  $($_.name)" }), $utf8)
