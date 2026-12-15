import React from "react";
import { AlertTriangle, Home, RotateCcw } from "lucide-react";
import { usePhotoStore } from "../store/usePhotoStore";

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error("Koma UI boundary caught error:", error, info.componentStack);
  }

  handleRecoverHome = () => {
    try {
      const st = usePhotoStore.getState();
      st.resetFilters();
      st.closeFolder();
    } catch {
      // fallback to state clear only
    }
    this.setState({ error: null });
  };

  handleReload = () => {
    window.location.reload();
  };

  render() {
    if (!this.state.error) {
      return this.props.children;
    }

    const isEn = usePhotoStore.getState().settings.uiLanguage === "en";

    return (
      <div className="h-screen w-screen bg-[var(--pv-bg)] text-[var(--pv-text)] flex items-center justify-center p-6 select-none">
        <div className="max-w-md w-full rounded-2xl bg-[var(--pv-panel)] border border-white/[0.1] p-6 space-y-4 shadow-2xl">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-rose-500/15 border border-rose-500/35 flex items-center justify-center text-rose-300 shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <div className="text-sm font-semibold text-zinc-100">
                {isEn ? "Interface Rendering Error" : "界面渲染遇到异常"}
              </div>
              <div className="text-[11px] text-zinc-400 mt-0.5">
                {isEn
                  ? "Your photos and local records are safe. You can safely recover."
                  : "你的照片与本地记录完全安全，可以安全恢复视图"}
              </div>
            </div>
          </div>

          <div className="rounded-xl bg-black/30 border border-white/[0.06] px-3 py-2 text-[11px] font-mono text-zinc-300 break-all max-h-28 overflow-y-auto select-text">
            {this.state.error.message || String(this.state.error)}
          </div>

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={this.handleRecoverHome}
              className="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-[var(--pv-accent-fg)] font-semibold text-xs transition"
            >
              <Home className="w-3.5 h-3.5" />
              {isEn ? "Return Home" : "返回主页继续使用"}
            </button>
            <button
              type="button"
              onClick={this.handleReload}
              className="flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-white/[0.07] hover:bg-white/[0.12] text-zinc-200 text-xs transition"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {isEn ? "Reload UI" : "重载界面"}
            </button>
          </div>
        </div>
      </div>
    );
  }
}
