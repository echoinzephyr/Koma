import { useEffect, useState } from "react";
import {
  Check,
  CheckCircle2,
  Copy,
  Hash,
  Loader2,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import * as api from "../lib/api";
import { usePhotoStore } from "../store/usePhotoStore";
import type { AssetHashResult, MediaAsset } from "../types/media";
import { useI18n } from "../i18n/useI18n";

export function FileHashCheck({ asset }: { asset: MediaAsset }) {
  const { l } = useI18n();
  const pushToast = usePhotoStore((s) => s.pushToast);
  // On-demand file hash verification state (cached by asset id and file version)
  const [hashAlgo, setHashAlgo] = useState<"sha256" | "blake3">("sha256");
  const [hashCache, setHashCache] = useState<Record<string, AssetHashResult>>(
    {},
  );
  const [hashingAssetId, setHashingAssetId] = useState<string | null>(null);
  const [copiedHashKey, setCopiedHashKey] = useState<string | null>(null);
  const [verifyInput, setVerifyInput] = useState("");

  useEffect(() => {
    setVerifyInput("");
    setCopiedHashKey(null);
  }, [asset.id]);

  const cacheKey = asset.id + ":" + asset.fingerprint;
  const currentHashResult = hashCache[cacheKey];
  const isHashingCurrent = hashingAssetId === asset.id;

  const handleComputeHashes = async () => {
    if (isHashingCurrent) return;
    const targetId = asset.id;
    setHashingAssetId(targetId);
    try {
      const res = await api.computeAssetHashes(targetId);
      setHashCache((prev) => {
        const keys = Object.keys(prev);
        const next = { ...prev, [cacheKey]: res };
        if (keys.length >= 40 && !prev[cacheKey]) {
          delete next[keys[0]];
        }
        return next;
      });
    } catch (err) {
      pushToast(l(`计算哈希失败: ${String(err)}`, `Failed to compute hashes: ${String(err)}`), "error");
    } finally {
      setHashingAssetId((cur) => (cur === targetId ? null : cur));
    }
  };

  const handleCopyHash = async (key: string, label: string, digest: string) => {
    try {
      await navigator.clipboard.writeText(digest);
      setCopiedHashKey(key);
      pushToast(
        l(`已复制 ${label} (${hashAlgo.toUpperCase()})`, `Copied ${label} (${hashAlgo.toUpperCase()})`),
        "success",
      );
      window.setTimeout(() => {
        setCopiedHashKey((cur) => (cur === key ? null : cur));
      }, 1600);
    } catch (err) {
      pushToast(l(`复制失败: ${String(err)}`, `Copy failed: ${String(err)}`), "error");
    }
  };

  const verifyQuery = verifyInput.trim().toLowerCase();
  const verifyMatch =
    verifyQuery.length === 64 && currentHashResult
      ? (currentHashResult.files
          .map((f) => {
            if (f.sha256.toLowerCase() === verifyQuery) {
              return { label: f.label, algo: "SHA-256" };
            }
            if (f.blake3.toLowerCase() === verifyQuery) {
              return { label: f.label, algo: "BLAKE3" };
            }
            return null;
          })
          .find(Boolean) ?? null)
      : null;

  return (
    <div className="file-hash space-y-2.5 bg-[var(--pv-panel)] p-3 border border-white/[0.06]">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-zinc-300">
          <Hash className="w-3.5 h-3.5 text-amber-400" />
          {l("文件哈希校验", "File Hash Check")}
        </div>
        <div className="inline-flex items-center p-0.5 bg-[var(--pv-input)] border border-white/[0.08] text-[9.5px]">
          {(
            [
              ["sha256", "SHA-256"],
              ["blake3", "BLAKE3"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setHashAlgo(id)}
              className={`px-1.5 py-0.5 rounded transition ${
                hashAlgo === id
                  ? "bg-amber-500 text-[var(--pv-accent-fg)] font-semibold"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {!currentHashResult ? (
        <div className="space-y-2">
          <p className="text-[10.5px] text-zinc-500 leading-relaxed">
            {l("一次读取同时计算 SHA-256 与 BLAKE3。", "Computes SHA-256 and BLAKE3 in a single streaming pass.")}
          </p>
          <button
            type="button"
            disabled={isHashingCurrent}
            onClick={() => void handleComputeHashes()}
            className="w-full flex items-center justify-center gap-1.5 py-1.5 bg-white/[0.06] hover:bg-white/[0.11] disabled:opacity-50 text-zinc-200 text-[11px] font-medium transition"
          >
            {isHashingCurrent ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
            ) : (
              <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />
            )}
            {isHashingCurrent ? l("正在流式计算哈希…", "Computing hashes…") : l("计算文件哈希", "Compute File Hashes")}
          </button>
        </div>
      ) : (
        <div className="space-y-2">
          {currentHashResult.files.map((entry) => {
            const digest = hashAlgo === "sha256" ? entry.sha256 : entry.blake3;
            const copyKey = `${entry.role}-${hashAlgo}`;
            const copied = copiedHashKey === copyKey;
            const badgeClass =
              entry.role === "raw"
                ? "bg-sky-500/15 text-sky-300 border-sky-500/25"
                : entry.role === "jpg"
                  ? "bg-amber-500/15 text-amber-300 border-amber-500/25"
                  : entry.role === "hif"
                    ? "bg-purple-500/15 text-purple-300 border-purple-500/25"
                    : entry.role === "video"
                      ? "bg-rose-500/15 text-rose-300 border-rose-500/25"
                      : "bg-white/[0.06] text-zinc-300 border-white/[0.1]";
            return (
              <div
                key={entry.role}
                className="bg-[var(--pv-input)] border border-white/[0.06] p-2 space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`px-1.5 py-0.5 rounded border text-[9.5px] font-semibold ${badgeClass}`}
                  >
                    {entry.label}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopyHash(copyKey, entry.label, digest)
                    }
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white/[0.05] hover:bg-white/[0.12] text-[10px] text-zinc-300 transition"
                    title={l(`复制完整 ${hashAlgo.toUpperCase()}`, `Copy full ${hashAlgo.toUpperCase()}`)}
                  >
                    {copied ? (
                      <Check className="w-3 h-3 text-emerald-400" />
                    ) : (
                      <Copy className="w-3 h-3 text-zinc-400" />
                    )}
                    {copied ? l("已复制", "Copied") : l("复制", "Copy")}
                  </button>
                </div>
                <div
                  title={digest}
                  className="font-mono text-[10px] text-zinc-300 break-all leading-snug select-all bg-black/25 rounded px-1.5 py-1 border border-white/[0.04]"
                >
                  {digest}
                </div>
              </div>
            );
          })}

          {/* Quick Hash Verification Input */}
          <div className="pt-1 border-t border-white/[0.06] space-y-1.5">
            <input
              type="text"
              value={verifyInput}
              onChange={(e) => setVerifyInput(e.target.value)}
              onKeyDown={(e) => e.stopPropagation()}
              placeholder={l("粘贴哈希值自动比对校验…", "Paste a hash to verify…")}
              className="w-full px-2 py-1 bg-[var(--pv-input)] border border-white/[0.09] text-[10.5px] font-mono text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-amber-500/50"
            />
            {verifyQuery.length > 0 && (
              <div
                className={`flex items-center gap-1.5 px-2 py-1 text-[10.5px] border ${
                  verifyMatch
                    ? "bg-emerald-500/12 border-emerald-500/30 text-emerald-300"
                    : "bg-rose-500/12 border-rose-500/30 text-rose-300"
                }`}
              >
                {verifyMatch ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {l(
                        `校验通过，匹配 ${verifyMatch.label} (${verifyMatch.algo})`,
                        `Verified — matches ${verifyMatch.label} (${verifyMatch.algo})`,
                      )}
                    </span>
                  </>
                ) : (
                  <>
                    <XCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {l(
                        "未匹配当前成组文件的 SHA-256 / BLAKE3",
                        "Does not match SHA-256 / BLAKE3 of files in this group",
                      )}
                    </span>
                  </>
                )}
              </div>
            )}
            <div className="flex items-center justify-between text-[10px] text-zinc-500">
              <span className="tabular-nums">
                {l(`耗时 ${currentHashResult.elapsedMs} ms`, `Elapsed ${currentHashResult.elapsedMs} ms`)}
              </span>
              <button
                type="button"
                disabled={isHashingCurrent}
                onClick={() => void handleComputeHashes()}
                className="inline-flex items-center gap-1 text-zinc-400 hover:text-zinc-200 transition"
                title={l("重新读取文件计算哈希", "Re-read files and recompute hashes")}
              >
                <RefreshCw
                  className={`w-3 h-3 ${isHashingCurrent ? "animate-spin" : ""}`}
                />
                {l("重新计算", "Recompute")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
