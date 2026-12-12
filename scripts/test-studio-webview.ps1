param(
 [Parameter(Mandatory)][int]$Port,
 [ValidatePattern('^(accept|surface|legacy|[1-9][0-9]*)$')][string]$Mode = "accept",
 [switch]$ForceCpu
)
$ErrorActionPreference = "Stop"
if ($Port -lt 1024 -or $Port -gt 65535 -or [System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners().Port -contains $Port) {
    throw "Choose an unused local TCP port for the test instance."
}
$root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
Set-Location -LiteralPath $root
$bench = (Resolve-Path ".cache/studio-tests").Path
$folder = New-Item -ItemType Directory -Path (Join-Path $bench ("instance-" + $Port))
$binary = Copy-Item -LiteralPath src-tauri/target/release/koma.exe -Destination $folder.FullName -PassThru
Copy-Item -LiteralPath src-tauri/target/release/koma-mcp.exe,public/CAMERA-ASSET-CREDITS.txt,THIRD-PARTY-STUDIO.txt -Destination $folder.FullName
Set-Content -LiteralPath (Join-Path $folder.FullName "portable.flag") -Value "Synthetic fixture test"
$env:KOMA_DATA_DIR = ""
$env:PHOTOVIEW_DATA_DIR = ""
if ($ForceCpu) { $env:KOMA_FORCE_CPU = "1" }
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=$Port --remote-debugging-address=127.0.0.1 --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows"
$proc = Start-Process -FilePath $binary.FullName -WindowStyle Hidden -PassThru
try {
 $client = Start-Process -FilePath node.exe -ArgumentList @("scripts/studio-bench.mjs",$Port,$Mode) -PassThru -WindowStyle Hidden -RedirectStandardOutput (Join-Path $folder.FullName "output.txt") -RedirectStandardError (Join-Path $folder.FullName "error.txt")
 $peak = 0
 $gpu = 0
 $count = 0
 $ids = @($proc.Id)
 while (!$client.WaitForExit(300)) {
    if ($count % 6 -eq 0) {
       $children = @(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" -ErrorAction SilentlyContinue | Select-Object ProcessId,ParentProcessId)
       $ids = @($proc.Id)
       for ($i=0; $i -lt 3; $i++) {
           $ids = @($proc.Id)+@($children | Where-Object { $ids -contains $_.ParentProcessId } | Select-Object -ExpandProperty ProcessId)
       }
       $mem = Get-CimInstance -ClassName Win32_PerfFormattedData_GPUPerformanceCounters_GPUProcessMemory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '^pid_(\d+)_' -and $ids -contains [int]$Matches[1] } | Measure-Object -Property TotalCommitted -Sum
       $gpu = [Math]::Max([long]$gpu,[long]$mem.Sum)
    }
    $current = Get-Process -Id $ids -ErrorAction SilentlyContinue | Measure-Object -Property WorkingSet64 -Sum
    $peak = [Math]::Max([long]$peak,[long]$current.Sum)
    $count++
 }
 $proc.Refresh()
 $stats = @{AppPeak=$proc.PeakWorkingSet64;AppAndWebView2SamplePeak=$peak;GpuCommittedSamplePeak=$gpu;Processes=$ids.Count;Samples=$count;Portable=(Test-Path -LiteralPath (Join-Path $folder.FullName "data/db"))}
 $stats | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $folder.FullName "resources.json")
 $stats
 Get-Content -Encoding utf8 -LiteralPath (Join-Path $folder.FullName "output.txt")
 Get-Content -Encoding utf8 -LiteralPath (Join-Path $folder.FullName "error.txt")
 exit $client.ExitCode
} finally {
 if (!$proc.HasExited) {Stop-Process -Id $proc.Id}
}
