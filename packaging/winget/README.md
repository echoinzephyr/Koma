# Package Manager Distribution (Scoop & WinGet)

## Scoop

After publishing a GitHub Release (`vX.Y.Z`), update `version` and `hash` in `packaging/scoop/koma.json` from the release `SHA256SUMS.txt` and submit or host it in a Scoop bucket:

```powershell
scoop install ./packaging/scoop/koma.json
```

## WinGet

Once a signed portable ZIP or NSIS installer is published on GitHub Releases, generate and submit the WinGet manifest via `wingetcreate`:

```powershell
wingetcreate new https://github.com/echoinzephyr/Koma/releases/download/v0.1.0/koma-v0.1.0-windows-x64-portable.zip
```
