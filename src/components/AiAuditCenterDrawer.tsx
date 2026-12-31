import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  EyeOff,
  FileText,
  FolderOpen,
  Layers,
  Loader2,
  RefreshCw,
  Ruler,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import {
  getDimensionAuditJobStatusViaEngine,
  getDoorWindowPdfStatusViaEngine,
  startDimensionAuditViaEngine,
} from '../services/localEngineApi';
import type {
  DimensionAuditIssue,
  DimensionCheckResponse,
  DimensionExtractedEntry,
  DoorWindowPdfStatus,
} from '../types/audit';
import type { AiAuditDecision, ScheduleEntry } from '../types/project';
import { AuditCropPreview, resolveCropImageSrc } from './AuditCropPreview';

const DIM_IGNORED_PREFIX = 'cad_silicone_dim_ignored_v1::';

function loadIgnoredCodes(projectName: string): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const key = `${DIM_IGNORED_PREFIX}${(projectName || 'default').trim() || 'default'}`;
    const raw = window.localStorage.getItem(key);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.map((x) => String(x))) : new Set();
  } catch {
    return new Set();
  }
}

function saveIgnoredCodes(projectName: string, codes: Set<string>): void {
  if (typeof window === 'undefined') return;
  try {
    const key = `${DIM_IGNORED_PREFIX}${(projectName || 'default').trim() || 'default'}`;
    window.localStorage.setItem(key, JSON.stringify(Array.from(codes)));
  } catch {
    // ignore storage errors
  }
}

interface AiAuditCenterDrawerProps {
  open: boolean;
  projectName: string;
  isEngineOnline: boolean;
  engineBaseUrl: string;
  apiSecret: string;
  scheduleDict: Record<string, ScheduleEntry>;
  onClose: () => void;
  onOpenProjectAssets: () => void;
  onOpenPreReview?: () => void;
  onJumpCategoryAudit: () => void;
  onApplyDimension: (code: string, widthM: number, heightM: number) => void;
  aiAuditDecisions?: Record<string, AiAuditDecision>;
  onSkipDimension?: (code: string, aiWidthM?: number | null, aiHeightM?: number | null) => void;
  onNotify?: (type: 'success' | 'error' | 'info', text: string) => void;
  backendVersion?: string;
  geminiModel?: string;
  result?: DimensionCheckResponse | null;
  onResultChange?: (res: DimensionCheckResponse | null) => void;
  onEngineReachable?: () => void;
}

export const AiAuditCenterDrawer: React.FC<AiAuditCenterDrawerProps> = ({
  open,
  projectName,
  isEngineOnline,
  engineBaseUrl,
  apiSecret,
  scheduleDict,
  onClose,
  onOpenProjectAssets,
  onOpenPreReview,
  onJumpCategoryAudit,
  onApplyDimension,
  aiAuditDecisions,
  onSkipDimension,
  onNotify,
  backendVersion,
  geminiModel,
  result: controlledResult,
  onResultChange,
  onEngineReachable,
}) => {
  const [pdfStatus, setPdfStatus] = useState<DoorWindowPdfStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const [deletePdfAfterAudit, setDeletePdfAfterAudit] = useState(false);

  const [checking, setChecking] = useState(false);
  const [jobProgress, setJobProgress] = useState<{
    jobId: string;
    done: number;
    total: number;
    extracted: number;
    stage: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [localResult, setLocalResult] = useState<DimensionCheckResponse | null>(null);
  const result = controlledResult !== undefined ? controlledResult : localResult;
  const setResult = useCallback(
    (next: DimensionCheckResponse | null) => {
      setLocalResult(next);
      onResultChange?.(next);
    },
    [onResultChange]
  );
  const [issues, setIssues] = useState<DimensionAuditIssue[]>([]);
  const [ignoredCodes, setIgnoredCodes] = useState<Set<string>>(() =>
    loadIgnoredCodes(projectName)
  );

  const [missingOpen, setMissingOpen] = useState(false);
  const [notFoundOpen, setNotFoundOpen] = useState(false);
  const [handledOpen, setHandledOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);

  const pollTimerRef = useRef<number | null>(null);
  const pollActiveRef = useRef(false);

  const stopPolling = useCallback(() => {
    pollActiveRef.current = false;
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    stopPolling();
    setChecking(false);
    setJobProgress(null);
    setIgnoredCodes(loadIgnoredCodes(projectName));
    setLocalResult(null);
    setIssues([]);
    setError(null);
  }, [projectName, stopPolling]);

  useEffect(() => {
    if (!result) return;
    const currentIgnored = loadIgnoredCodes(projectName);
    setIgnoredCodes(currentIgnored);
    setIssues(
      (result.issues || []).map((iss) => {
        const dec = aiAuditDecisions?.[iss.normalized_code];
        const status =
          dec?.status === 'applied'
            ? 'applied'
            : dec?.status === 'skipped' || currentIgnored.has(iss.normalized_code)
              ? 'ignored'
              : 'open';
        return { ...iss, status };
      })
    );
  }, [result, projectName, aiAuditDecisions]);

  useEffect(() => {
    if (!open) {
      stopPolling();
      setChecking(false);
      setJobProgress(null);
    }
    return () => {
      stopPolling();
    };
  }, [open, stopPolling]);

  const refreshStatus = useCallback(async () => {
    if (!engineBaseUrl.trim() || !projectName.trim()) {
      setPdfStatus(null);
      return;
    }
    setStatusLoading(true);
    try {
      const st = await getDoorWindowPdfStatusViaEngine(
        engineBaseUrl,
        apiSecret,
        projectName
      );
      setPdfStatus(st);
      onEngineReachable?.();
    } catch {
      // handled cleanly when user runs check
    } finally {
      setStatusLoading(false);
    }
  }, [engineBaseUrl, apiSecret, projectName, onEngineReachable]);

  useEffect(() => {
    if (open) {
      void refreshStatus();
    }
  }, [open, refreshStatus]);

  const previewMap = useMemo(() => {
    const map = new Map<string, DimensionExtractedEntry>();
    for (const ent of result?.extracted_table_preview || []) {
      const k = (ent.code || '').trim().toUpperCase();
      if (k) map.set(k, ent);
    }
    return map;
  }, [result]);

  const { openIssues, handledIssues } = useMemo(() => {
    const openList: DimensionAuditIssue[] = [];
    const handledList: DimensionAuditIssue[] = [];
    for (const iss of issues) {
      if (iss.status === 'open') openList.push(iss);
      else handledList.push(iss);
    }
    openList.sort((a, b) => {
      if (a.severity === b.severity) return 0;
      return a.severity === 'red' ? -1 : 1;
    });
    return { openIssues: openList, handledIssues: handledList };
  }, [issues]);

  if (!open) return null;

  const applyAuditResult = (res: DimensionCheckResponse) => {
    const currentIgnored = loadIgnoredCodes(projectName);
    setIgnoredCodes(currentIgnored);
    setResult(res);
    setIssues(
      (res.issues || []).map((iss) => ({
        ...iss,
        status: currentIgnored.has(iss.normalized_code) ? 'ignored' : 'open',
      }))
    );
    void refreshStatus();
  };

  const handleCancelWaiting = () => {
    stopPolling();
    setChecking(false);
    setJobProgress(null);
    onNotify?.('info', '已取消前端等待，後端仍會保留已完成的辨識快取進度');
  };

  const handleRunDimensionAudit = async (forceRefresh: boolean) => {
    setError(null);
    stopPolling();
    setJobProgress(null);

    if (!engineBaseUrl.trim()) {
      setError(
        isEngineOnline
          ? '找不到電腦轉檔引擎網址，請於右上角「⚙️ 設定」確認連線設定。'
          : '尚未設定電腦轉檔引擎網址，請先點右上角「⚙️ 設定」填入 Tailscale 電腦網址，或確認本機引擎已啟動。'
      );
      return;
    }
    const entries = Object.values(scheduleDict);
    if (entries.length === 0) {
      setError('目前案場尚無任何鋁門窗細項編號可比對，請先匯入或新增編號。');
      return;
    }

    setChecking(true);
    try {
      const startRes = await startDimensionAuditViaEngine(
        engineBaseUrl,
        apiSecret,
        {
          project_name: projectName,
          items: entries.map((e) => ({
            target_id: e.code,
            code: e.code,
            width_m: e.width,
            height_m: e.height,
            category: e.category,
          })),
          force_refresh: forceRefresh,
          delete_pdf_after_audit: deletePdfAfterAudit,
        }
      );

      if (startRes.status === 'completed' && startRes.result) {
        onEngineReachable?.();
        applyAuditResult(startRes.result);
        setChecking(false);
        setJobProgress(null);
        return;
      }

      if (startRes.status === 'failed') {
        setError(startRes.error || '門窗表辨識失敗');
        setChecking(false);
        setJobProgress(null);
        return;
      }

      onEngineReachable?.();
      setJobProgress({
        jobId: startRes.job_id,
        done: startRes.progress_done,
        total: startRes.progress_total,
        extracted: startRes.extracted_count_so_far,
        stage: startRes.current_stage,
      });

      pollActiveRef.current = true;
      let consecutivePollErrors = 0;
      const pollOnce = async () => {
        if (!pollActiveRef.current) return;
        try {
          const st = await getDimensionAuditJobStatusViaEngine(
            engineBaseUrl,
            apiSecret,
            startRes.job_id
          );
          if (!pollActiveRef.current) return;
          consecutivePollErrors = 0;

          setJobProgress({
            jobId: st.job_id,
            done: st.progress_done,
            total: st.progress_total,
            extracted: st.extracted_count_so_far,
            stage: st.current_stage,
          });

          if (st.status === 'completed' && st.result) {
            stopPolling();
            applyAuditResult(st.result);
            setChecking(false);
            setJobProgress(null);
            return;
          }
          if (st.status === 'failed') {
            stopPolling();
            setError(st.error || '門窗表辨識失敗');
            setChecking(false);
            setJobProgress(null);
            return;
          }
          pollTimerRef.current = window.setTimeout(() => {
            void pollOnce();
          }, 1500);
        } catch (pollErr) {
          if (!pollActiveRef.current) return;
          consecutivePollErrors += 1;
          if (consecutivePollErrors <= 3) {
            pollTimerRef.current = window.setTimeout(() => {
              void pollOnce();
            }, 2000);
            return;
          }
          stopPolling();
          setError(
            pollErr instanceof Error ? pollErr.message : '輪詢門窗尺寸核對進度失敗'
          );
          setChecking(false);
          setJobProgress(null);
        }
      };

      pollTimerRef.current = window.setTimeout(() => {
        void pollOnce();
      }, 1500);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '啟動門窗尺寸核對失敗';
      setError(msg);
      setChecking(false);
      setJobProgress(null);
    }
  };

  const handleApplyCardDimension = (iss: DimensionAuditIssue) => {
    const act = iss.suggested_action;
    if (!act) return;
    onApplyDimension(iss.code, act.to_width_m, act.to_height_m);
    setIssues((prev) =>
      prev.map((it) =>
        it.issue_id === iss.issue_id ? { ...it, status: 'applied' } : it
      )
    );
    onNotify?.(
      'success',
      `已將 ${iss.code} 尺寸改為 ${act.to_width_m.toFixed(2)} × ${act.to_height_m.toFixed(2)} m，並即時重算報價`
    );
  };

  const handleIgnoreCard = (iss: DimensionAuditIssue) => {
    const nextIgnored = new Set(ignoredCodes);
    nextIgnored.add(iss.normalized_code);
    saveIgnoredCodes(projectName, nextIgnored);
    setIgnoredCodes(nextIgnored);
    const prev = previewMap.get(iss.normalized_code);
    const cand = iss.pdf_candidates?.[0];
    const pdfW = iss.suggested_action?.to_width_m ?? prev?.width_m ?? cand?.width_m ?? null;
    const pdfH = iss.suggested_action?.to_height_m ?? prev?.height_m ?? cand?.height_m ?? null;
    onSkipDimension?.(iss.code, pdfW, pdfH);
    setIssues((prevList) =>
      prevList.map((it) =>
        it.issue_id === iss.issue_id ? { ...it, status: 'ignored' } : it
      )
    );
    onNotify?.('info', `已略過 ${iss.code}，若 AI 尺寸未變動將保留略過狀態`);
  };

  const handleRestoreIgnored = (iss: DimensionAuditIssue) => {
    const nextIgnored = new Set(ignoredCodes);
    nextIgnored.delete(iss.normalized_code);
    saveIgnoredCodes(projectName, nextIgnored);
    setIgnoredCodes(nextIgnored);
    setIssues((prev) =>
      prev.map((it) =>
        it.issue_id === iss.issue_id ? { ...it, status: 'open' } : it
      )
    );
  };

  const hasAnyPdfOrCache = Boolean(
    pdfStatus?.has_pdf_file || pdfStatus?.has_cached_dimensions
  );

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <aside
        role="dialog"
        aria-label="AI 核對中心"
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-xl h-full bg-slate-900 border-l border-slate-700/90 shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-slate-800 bg-slate-950/85 flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0 flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-cyan-400 shrink-0" />
            <div>
              <h2 className="text-sm font-extrabold text-white">AI 核對中心</h2>
              <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                <p className="text-[11px] text-slate-400 truncate max-w-[200px]">
                  案場：{projectName || '未命名案場'}
                </p>
                {backendVersion && (
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-md bg-slate-800/90 border border-slate-700 text-slate-300">
                    後端 {backendVersion.startsWith('v') ? backendVersion : `v${backendVersion}`}
                  </span>
                )}
                {geminiModel && (
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-md bg-slate-800/90 border border-slate-700 text-cyan-300/90">
                    {geminiModel}
                  </span>
                )}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="關閉 AI 核對中心"
            className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3.5 safe-bottom">
          {/* Module 1: Door/Window PDF Dimension Check */}
          <div className="rounded-2xl bg-slate-950/80 border border-cyan-500/40 p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Ruler className="w-4 h-4 text-cyan-400" />
                <span className="text-xs font-extrabold text-white">
                  1. 門窗表 PDF 尺寸核對
                </span>
              </div>
              {statusLoading && (
                <Loader2 className="w-3.5 h-3.5 text-cyan-400 animate-spin" />
              )}
            </div>

            {onOpenPreReview && (
              <div className="rounded-xl bg-indigo-950/45 border border-indigo-500/40 px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="text-[11px] text-indigo-100 leading-relaxed">
                  電腦端大案建議：改由 <span className="font-extrabold text-cyan-300">Antigravity 本機精審</span>（$0 API 費用・共用步驟 4 紅黃綠燈狀態）
                </div>
                <button
                  type="button"
                  onClick={onOpenPreReview}
                  className="shrink-0 px-2.5 py-1.5 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-white text-[11px] font-extrabold transition cursor-pointer whitespace-nowrap"
                >
                  前往 AI 預審確認頁
                </button>
              </div>
            )}

            {!isEngineOnline ? (
              <div className="rounded-xl bg-amber-950/40 border border-amber-500/40 px-3 py-2 text-[11px] text-amber-200">
                家裡電腦引擎目前離線，無法讀取或辨識門窗表 PDF。
              </div>
            ) : !hasAnyPdfOrCache ? (
              <div className="rounded-xl bg-slate-900 border border-dashed border-slate-700 p-3 space-y-2">
                <div className="text-xs text-slate-300">
                  本案尚未上傳門窗表 PDF，也沒有先前保留的尺寸快取。
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenProjectAssets();
                  }}
                  className="px-3 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 transition"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  前往「專案圖資」上傳門窗表 PDF
                </button>
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="rounded-xl bg-slate-900 border border-slate-800 px-3 py-2 text-[11px] text-slate-300 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <FileText className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span className="truncate font-semibold">
                      {pdfStatus?.has_pdf_file
                        ? `${pdfStatus.file_names.join('、') || 'door_window.pdf'} (${pdfStatus.total_pages} 頁)`
                        : '僅保留輕量尺寸快取'}
                    </span>
                  </div>
                  {pdfStatus?.has_cached_dimensions && (
                    <span className="text-cyan-300 font-bold shrink-0">
                      已快取 {pdfStatus.cached_code_count} 編號
                    </span>
                  )}
                </div>

                <label className="flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={deletePdfAfterAudit}
                    onChange={(e) => setDeletePdfAfterAudit(e.target.checked)}
                    className="rounded border-slate-600 bg-slate-900 text-cyan-500"
                  />
                  <span>首次辨識完成後自動刪除暫存 PDF（保留輕量尺寸快取）</span>
                </label>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={checking}
                    onClick={() => void handleRunDimensionAudit(false)}
                    className="flex-1 py-2 px-3 rounded-xl bg-cyan-500 hover:bg-cyan-400 disabled:opacity-45 text-slate-950 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition"
                  >
                    {checking ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Sparkles className="w-4 h-4" />
                    )}
                    {checking ? '辨識比對中...' : '開始核對尺寸'}
                  </button>

                  {pdfStatus?.has_pdf_file && (
                    <button
                      type="button"
                      disabled={checking}
                      onClick={() => void handleRunDimensionAudit(true)}
                      className="py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-45 border border-slate-700 text-slate-200 text-xs font-bold inline-flex items-center gap-1 transition"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      強制重新辨識 PDF
                    </button>
                  )}
                </div>

                {/* Live Async Progress Bar */}
                {checking && jobProgress && (
                  <div className="rounded-xl bg-slate-900 border border-cyan-500/35 p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-bold text-cyan-200">
                        正在辨識門窗表：已完成 {jobProgress.done} / {jobProgress.total} 片・已讀出{' '}
                        {jobProgress.extracted} 個編號
                      </span>
                      <button
                        type="button"
                        onClick={handleCancelWaiting}
                        className="px-2 py-0.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 text-[10.5px] font-bold shrink-0"
                      >
                        取消等待
                      </button>
                    </div>
                    <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className="h-full bg-cyan-400 transition-all duration-300"
                        style={{
                          width: `${
                            jobProgress.total > 0
                              ? Math.max(
                                  5,
                                  Math.min(
                                    100,
                                    Math.round((jobProgress.done / jobProgress.total) * 100)
                                  )
                                )
                              : 10
                          }%`,
                        }}
                      />
                    </div>
                    {jobProgress.stage && (
                      <div className="text-[10.5px] text-slate-400 truncate">
                        {jobProgress.stage}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Module 2 & 3 Quick Entries */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={onJumpCategoryAudit}
              className="rounded-xl bg-slate-950/75 hover:bg-slate-900 border border-slate-800 hover:border-sky-500/45 p-3 text-left transition flex items-center justify-between gap-2"
            >
              <div className="min-w-0">
                <div className="text-xs font-extrabold text-sky-300 flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 shrink-0" />
                  2. 標準層分類健檢
                </div>
                <div className="text-[10.5px] text-slate-400 mt-0.5">
                  切換至標準層並執行分類檢查
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
            </button>

            <div className="rounded-xl bg-slate-950/50 border border-slate-800/80 p-3 flex items-center justify-between gap-2 opacity-60 cursor-not-allowed">
              <div className="min-w-0">
                <div className="text-xs font-bold text-slate-400">
                  3. 單戶框選漏標檢查
                </div>
                <div className="text-[10.5px] text-slate-500 mt-0.5">
                  敬請期待
                </div>
              </div>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 border border-slate-700 shrink-0">
                規劃中
              </span>
            </div>
          </div>

          {error && (
            <div className="rounded-xl bg-rose-950/45 border border-rose-500/45 px-3 py-2.5 text-xs text-rose-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Dimension Audit Results */}
          {result && (
            <div className="space-y-3">
              {/* Summary Grid */}
              <div className="rounded-2xl bg-slate-950/90 border border-slate-800 p-3 space-y-2">
                <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5 text-center">
                  <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 p-1.5">
                    <div className="text-[10px] text-emerald-300">符合</div>
                    <div className="font-mono text-sm font-extrabold text-white">
                      {result.summary.matched_count}
                    </div>
                  </div>
                  <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 p-1.5">
                    <div className="text-[10px] text-rose-300">🔴 不符</div>
                    <div className="font-mono text-sm font-extrabold text-rose-200">
                      {result.summary.mismatch_red}
                    </div>
                  </div>
                  <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 p-1.5">
                    <div className="text-[10px] text-amber-300">🟡 警示</div>
                    <div className="font-mono text-sm font-extrabold text-amber-200">
                      {result.summary.warning_yellow}
                    </div>
                  </div>
                  <div className="rounded-lg bg-slate-900 border border-slate-800 p-1.5">
                    <div className="text-[10px] text-slate-400">圖有系缺</div>
                    <div className="font-mono text-sm font-extrabold text-sky-300">
                      {result.summary.missing_in_system_count}
                    </div>
                  </div>
                  <div className="rounded-lg bg-slate-900 border border-slate-800 p-1.5">
                    <div className="text-[10px] text-slate-400">系有圖無</div>
                    <div className="font-mono text-sm font-extrabold text-slate-300">
                      {result.summary.not_found_in_pdf_count}
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-slate-400 px-1">
                  <span>
                    快取命中：{result.summary.cache_hit ? '是 ($0)' : '否（本次已 AI 辨識）'}
                  </span>
                  <span>渲染切片：{result.summary.pdf_tile_count} 片</span>
                </div>
              </div>

              {/* Unreadable Warning */}
              {(result.summary.unreadable_warning ||
                result.summary.unreadable_count > 0) && (
                <div className="rounded-xl bg-amber-950/45 border border-amber-500/50 px-3.5 py-2.5 text-xs text-amber-200 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <span>
                    部分圖面模糊無法辨識，系統未猜測數字；建議用 Autodesk DWG TrueView（印表機選 DWG To PDF.pc3、紙張 A0、取消勾選線寬與透明度）重轉後至「專案圖資」覆蓋上傳。
                  </span>
                </div>
              )}

              {/* Open Issue Cards */}
              {openIssues.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-800 bg-slate-950/60 px-4 py-6 text-center space-y-1">
                  <CheckCircle2 className="w-6 h-6 text-emerald-400 mx-auto" />
                  <div className="text-xs font-bold text-slate-200">
                    目前沒有待處理的尺寸疑點
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {openIssues.map((iss) => {
                    const isRed = iss.severity === 'red';
                    const preview = previewMap.get(iss.normalized_code);
                    const act = iss.suggested_action;
                    const sysEntry = scheduleDict[iss.code];
                    const sysW = act ? act.from_width_m : sysEntry?.width;
                    const sysH = act ? act.from_height_m : sysEntry?.height;

                    return (
                      <div
                        key={iss.issue_id}
                        className={`rounded-2xl border p-3.5 space-y-2.5 ${
                          isRed
                            ? 'bg-rose-950/20 border-rose-500/45'
                            : 'bg-amber-950/15 border-amber-500/40'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span
                              className={`text-[10.5px] font-extrabold px-2 py-0.5 rounded-full border ${
                                isRed
                                  ? 'bg-rose-500/20 text-rose-200 border-rose-500/50'
                                  : 'bg-amber-500/20 text-amber-200 border-amber-500/50'
                              }`}
                            >
                              {isRed ? '🔴 不符' : '🟡 警示'}
                            </span>
                            <span className="font-mono text-xs font-extrabold text-white bg-slate-950 px-2 py-0.5 rounded-md border border-slate-700">
                              {iss.code}
                            </span>
                            {preview?.confidence && (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-800 text-slate-300">
                                信心：{preview.confidence}
                              </span>
                            )}
                            {preview?.page && (
                              <span className="text-[10px] font-mono text-slate-400">
                                P{preview.page} {preview.tile || ''}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="text-xs font-extrabold text-slate-100">
                          {iss.title}
                        </div>

                        {sysW !== undefined && sysH !== undefined && (
                          <div className="rounded-xl bg-slate-950/90 border border-slate-800 px-3 py-2 text-[11px] space-y-1 font-mono">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-slate-400 font-sans">系統目前：</span>
                              <span className="text-slate-200 font-bold">
                                {sysW.toFixed(2)} × {sysH.toFixed(2)} m
                              </span>
                            </div>
                            {act && (
                              <>
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-slate-400 font-sans">門窗表 PDF：</span>
                                  <span className="text-emerald-300 font-extrabold">
                                    {act.to_width_m.toFixed(2)} × {act.to_height_m.toFixed(2)} m
                                  </span>
                                </div>
                                <div className="flex items-center justify-between gap-2 text-[10.5px]">
                                  <span className="text-slate-500 font-sans">差值：</span>
                                  <span className="text-amber-300">
                                    ΔW {(act.to_width_m - sysW).toFixed(2)}m · ΔH{' '}
                                    {(act.to_height_m - sysH).toFixed(2)}m
                                  </span>
                                </div>
                              </>
                            )}
                          </div>
                        )}

                        <p className="text-[11px] text-slate-300 leading-relaxed">
                          {iss.reason}
                        </p>

                        {preview?.note && preview.note !== iss.reason && (
                          <div className="text-[10.5px] text-slate-400">
                            AI 備註：{preview.note}
                          </div>
                        )}

                        {iss.pdf_candidates && iss.pdf_candidates.length > 0 && (
                          <div className="rounded-lg bg-slate-950/80 border border-slate-800 px-2.5 py-1.5 text-[10.5px] text-amber-200 space-y-0.5">
                            <div className="font-bold">讀數候選：</div>
                            {iss.pdf_candidates.map((c, idx) => (
                              <div key={idx} className="font-mono">
                                • {c.width_m.toFixed(2)} × {c.height_m.toFixed(2)} m（P{c.page} {c.tile}，{c.confidence}）
                              </div>
                            ))}
                          </div>
                        )}

                        <AuditCropPreview
                          code={iss.code}
                          imageUrl={
                            resolveCropImageSrc(engineBaseUrl, iss) ||
                            resolveCropImageSrc(engineBaseUrl, preview)
                          }
                          page={preview?.page ?? iss.pdf_candidates?.[0]?.page}
                          tile={preview?.tile ?? iss.pdf_candidates?.[0]?.tile}
                        />

                        <div className="flex items-center gap-2 pt-1">
                          {act ? (
                            <button
                              type="button"
                              onClick={() => handleApplyCardDimension(iss)}
                              className="flex-1 py-2 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold inline-flex items-center justify-center gap-1 transition"
                            >
                              <Check className="w-3.5 h-3.5" />
                              套用
                            </button>
                          ) : (
                            <div className="flex-1 py-2 px-2.5 rounded-xl bg-amber-500/10 border border-amber-500/35 text-[10.5px] text-amber-200 text-center font-semibold">
                              請人工目視確認原圖後手動修改
                            </div>
                          )}
                          <button
                            type="button"
                            onClick={() => handleIgnoreCard(iss)}
                            className="py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-bold inline-flex items-center justify-center gap-1 shrink-0 transition"
                          >
                            <EyeOff className="w-3.5 h-3.5" />
                            略過
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Collapsible: Missing in System */}
              {result.missing_in_system.length > 0 && (
                <div className="rounded-xl border border-slate-800 bg-slate-950/75 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setMissingOpen((v) => !v)}
                    className="w-full px-3 py-2.5 flex items-center justify-between text-xs font-bold text-sky-300 hover:bg-slate-900/70"
                  >
                    <span className="flex items-center gap-1.5">
                      {missingOpen ? (
                        <ChevronDown className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5" />
                      )}
                      門窗表有、但細項清單缺漏的編號 ({result.missing_in_system.length})
                    </span>
                    <span className="text-[10px] text-slate-500">唯讀參考</span>
                  </button>
                  {missingOpen && (
                    <div className="p-2.5 pt-0 space-y-1 border-t border-slate-800/80">
                      {result.missing_in_system.map((m) => (
                        <div
                          key={m.normalized_code}
                          className="rounded-lg bg-slate-900/90 px-2.5 py-1.5 flex items-center justify-between text-[11px] font-mono"
                        >
                          <span className="font-bold text-white">{m.code}</span>
                          <span className="text-slate-300">
                            {m.width_m.toFixed(2)} × {m.height_m.toFixed(2)} m · P{m.page} ({m.confidence})
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Collapsible: Not Found in PDF */}
              {result.not_found_in_pdf.length > 0 && (
                <div className="rounded-xl border border-slate-800 bg-slate-950/75 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setNotFoundOpen((v) => !v)}
                    className="w-full px-3 py-2.5 flex items-center justify-between text-xs font-bold text-slate-300 hover:bg-slate-900/70"
                  >
                    <span className="flex items-center gap-1.5">
                      {notFoundOpen ? (
                        <ChevronDown className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5" />
                      )}
                      系統有、但門窗表未找到的編號 ({result.not_found_in_pdf.length})
                    </span>
                  </button>
                  {notFoundOpen && (
                    <div className="p-2.5 pt-0 space-y-1 border-t border-slate-800/80">
                      {result.not_found_in_pdf.map((n) => (
                        <div
                          key={n.target_id}
                          className="rounded-lg bg-slate-900/90 px-2.5 py-1.5 flex items-center justify-between text-[11px] font-mono"
                        >
                          <span className="font-bold text-slate-200">{n.code}</span>
                          <span className="text-slate-400">
                            {n.width_m.toFixed(2)} × {n.height_m.toFixed(2)} m
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Collapsible: Handled / Ignored */}
              {handledIssues.length > 0 && (
                <div className="rounded-xl border border-slate-800 bg-slate-950/75 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setHandledOpen((v) => !v)}
                    className="w-full px-3 py-2.5 flex items-center justify-between text-xs font-bold text-slate-300 hover:bg-slate-900/70"
                  >
                    <span className="flex items-center gap-1.5">
                      {handledOpen ? (
                        <ChevronDown className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5" />
                      )}
                      已處理／已忽略 ({handledIssues.length})
                    </span>
                  </button>
                  {handledOpen && (
                    <div className="p-2.5 pt-0 space-y-1.5 border-t border-slate-800/80">
                      {handledIssues.map((iss) => (
                        <div
                          key={iss.issue_id}
                          className="rounded-lg bg-slate-900/90 border border-slate-800 px-2.5 py-2 flex items-center justify-between gap-2 text-[11px]"
                        >
                          <div className="min-w-0">
                            <span className="font-mono font-bold text-white mr-1.5">
                              {iss.code}
                            </span>
                            <span className="text-slate-300 truncate">{iss.title}</span>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                                iss.status === 'applied'
                                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                                  : 'bg-slate-800 text-slate-400 border-slate-700'
                              }`}
                            >
                              {iss.status === 'applied' ? '已套用' : '已忽略'}
                            </span>
                            {iss.status === 'ignored' && (
                              <button
                                type="button"
                                onClick={() => handleRestoreIgnored(iss)}
                                className="text-[10px] text-sky-400 hover:underline"
                              >
                                復原
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Collapsible: AI Extracted Table Preview */}
              {(result.extracted_table_preview?.length ?? 0) > 0 && (
                <div className="rounded-xl border border-slate-800 bg-slate-950/75 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setPreviewOpen((v) => !v)}
                    className="w-full px-3 py-2.5 flex items-center justify-between text-xs font-bold text-cyan-300 hover:bg-slate-900/70"
                  >
                    <span className="flex items-center gap-1.5">
                      {previewOpen ? (
                        <ChevronDown className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5" />
                      )}
                      AI 實際讀出的門窗表清單 ({result.extracted_table_preview!.length} 筆)
                    </span>
                    <span className="text-[10px] text-slate-500">
                      {previewOpen ? '點擊收合' : '點擊檢視'}
                    </span>
                  </button>
                  {previewOpen && (
                    <div className="p-2.5 pt-0 border-t border-slate-800/80 overflow-x-auto">
                      <table className="w-full text-left text-[11px] border-collapse">
                        <thead>
                          <tr className="text-slate-400 border-b border-slate-800">
                            <th className="py-1.5 pr-2">編號</th>
                            <th className="py-1.5 px-2">辨識寬×高</th>
                            <th className="py-1.5 px-2">單位</th>
                            <th className="py-1.5 px-2">信心度</th>
                            <th className="py-1.5 pl-2 text-right">頁碼</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/60">
                          {result.extracted_table_preview!.map((ent, idx) => (
                            <tr key={`${ent.code}_${idx}`} className="text-slate-200">
                              <td className="py-1.5 pr-2 font-mono font-bold text-white whitespace-nowrap">
                                {ent.raw_code || ent.code}
                              </td>
                              <td className="py-1.5 px-2 font-mono whitespace-nowrap">
                                {ent.width_m != null && ent.height_m != null
                                  ? `${ent.width_m.toFixed(2)} × ${ent.height_m.toFixed(2)} m`
                                  : '無法判讀'}
                              </td>
                              <td className="py-1.5 px-2 font-mono text-slate-400 whitespace-nowrap">
                                {ent.unit_detected || '-'}
                              </td>
                              <td className="py-1.5 px-2 whitespace-nowrap">
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                    ent.confidence === 'high'
                                      ? 'bg-emerald-500/15 text-emerald-300'
                                      : ent.confidence === 'medium'
                                        ? 'bg-sky-500/15 text-sky-300'
                                        : 'bg-amber-500/15 text-amber-300'
                                  }`}
                                >
                                  {ent.confidence}
                                </span>
                              </td>
                              <td className="py-1.5 pl-2 text-right font-mono text-slate-400 whitespace-nowrap">
                                P{ent.page ?? 1}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
};
