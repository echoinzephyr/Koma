import type { AppSettings, DownloadedUpdateInfo, UpdateCheckResult } from "../types/media";

export function shouldDownload(settings: AppSettings, check: UpdateCheckResult, pending: DownloadedUpdateInfo | null) {
  return settings.autoCheckUpdates && settings.autoDownloadUpdates &&
    check.hasUpdate && !!check.recommendedAsset && !check.issue &&
    (!check.prerelease || settings.includePrereleaseUpdates) &&
    pending?.version !== check.latestVersion;
}

export function willInstallOnExit(settings: AppSettings, pending: DownloadedUpdateInfo) {
  return settings.autoCheckUpdates && settings.autoInstallOnExit &&
    pending.silent && !pending.deferred &&
    (!pending.prerelease || settings.includePrereleaseUpdates);
}
