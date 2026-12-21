import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  EyeOff,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AuditIssue,
  AuditSummary,
  AuditWhitelistEntry,
} from '../types/audit';
import { sortAuditIssues } from '../utils/aiAudit';

const CHECK_TYPE_META: Record<
  string,
  { label: string; badgeClass: string }
> = {
  category_mismatch: {
    label: '分類錯置',
    badgeClass: 'bg-sky-500/15 text-sky-300 border-sky-500/35',
  },
  dimension_conflict: {
    label: '尺寸衝突',
    badgeClass: 'bg-violet-500/15 text-violet-300 border-violet-500/35',
  },
  missing_mark: {
    label: '漏標疑慮',
    badgeClass: 'bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-500/35',
  },
};

interface AiAuditDrawerProps {
  open: boolean;
  loading: boolean;
  error: string | null;
  scopeLabel: string;
  issues: AuditIssue[];
  summary: AuditSummary | null;
  filteredWhitelistCount: number;
  allMissingNearbyTexts: boolean;
  whitelist: AuditWhitelistEntry[];
  activeIssueId?: string | null;
  onClose: () => void;
  onRerun: () => void;
  onFocusIssue: (issue: AuditIssue) => void;
  onApplySuggestion: (issue: AuditIssue) => void;
  onIgnoreIssue: (issue: AuditIssue, rememberRule: boolean) => void;
  onRemoveWhitelistEntry: (key: string) => void;
}

export const AiAuditDrawer: React.FC<AiAuditDrawerProps> = ({
  open,
  loading,
  error,
  scopeLabel,
  issues,
  summary,
  filteredWhitelistCount,
  allMissingNearbyTexts,
  whitelist,
  activeIssueId,
  onClose,
  onRerun,
  onFocusIssue,
  onApplySuggestion,
  onIgnoreIssue,
  onRemoveWhitelistEntry,
}) => {
  const [handledExpanded, setHandledExpanded] = useState(false);
  const [whitelistExpanded, setWhitelistExpanded] = useState(false);
  const [rememberByIssueId, setRememberByIssueId] = useState<
    Record<string, boolean>
  >({});

  const { openIssues, handledIssues, openRed, openYellow } = useMemo(() => {
    const openList: AuditIssue[] = [];
    const handledList: AuditIssue[] = [];
    let red = 0;
    let yellow = 0;

    for (const iss of issues) {
      if (iss.status === 'open') {
        openList.push(iss);
        if (iss.severity === 'red') red += 1;
        else yellow += 1;
      } else {
        handledList.push(iss);
      }
    }

    return {
      openIssues: sortAuditIssues(openList),
      handledIssues: handledList,
      openRed: red,
      openYellow: yellow,
    };
  }, [issues]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <aside
        role="dialog"
        aria-label="AI 健檢複檢清單"
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-md h-full bg-slate-900 border-l border-slate-700/90 shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-slate-800 bg-slate-950/80 flex items-start justify-between gap-2 shrink-0">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <Sparkles className="w-4 h-4 text-cyan-400 shrink-0" />
              <h3 className="text-sm font-extrabold text-white">
                AI 健檢疑點清單
              </h3>
              <span className="text-[10.5px] font-bold px-2 py-0.5 rounded-full bg-slate-800 text-sky-300 border border-slate-700">
                {scopeLabel}
              </span>
            </div>

            <div className="flex items-center gap-2 flex-wrap text-[11px] text-slate-400">
              <span className="inline-flex items-center gap-1 font-mono font-bold text-rose-300">
                🔴 {openRed}
              </span>
              <span className="inline-flex items-center gap-1 font-mono font-bold text-amber-300">
                🟡 {openYellow}
              </span>
              {summary && (
                <>
                  <span>· 已檢 {summary.checked_items} 項</span>
                  {summary.cache_hit > 0 && (
                    <span>· 快取 {summary.cache_hit}</span>
                  )}
                </>
              )}
              {filteredWhitelistCount > 0 && (
                <span className="text-slate-500">
                  · 白名單略過 {filteredWhitelistCount}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={loading}
              onClick={onRerun}
              className="px-2.5 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 disabled:opacity-45 border border-cyan-500/40 text-cyan-200 text-xs font-bold inline-flex items-center gap-1 transition"
            >
              {loading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              重新健檢
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="收合 AI 健檢清單"
              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-3.5 space-y-3 safe-bottom">
          {/* Safeguard 1: All markers missing nearby_texts */}
          {allMissingNearbyTexts && (
            <div className="rounded-xl bg-amber-950/40 border border-amber-500/40 px-3 py-2.5 text-[11.5px] text-amber-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <span>
                目前送檢標點皆缺少空間文字（nearby_texts），建議重新透過本機引擎轉檔以取得空間文字，讓 AI 分類判讀更精準。
              </span>
            </div>
          )}

          {/* Friendly Error Banner */}
          {error && (
            <div className="rounded-xl bg-rose-950/45 border border-rose-500/45 px-3 py-2.5 text-xs text-rose-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Loading State */}
          {loading && (
            <div className="rounded-xl border border-cyan-500/30 bg-cyan-950/20 px-4 py-6 text-center space-y-2">
              <Loader2 className="w-6 h-6 text-cyan-400 animate-spin mx-auto" />
              <div className="text-xs font-bold text-cyan-200">
                AI 正在稽核「{scopeLabel}」門窗分類…
              </div>
              <div className="text-[11px] text-slate-400">
                僅傳送門窗編號與周邊文字，不傳送底圖座標，不自動改動任何數據
              </div>
            </div>
          )}

          {/* Open Issues */}
          {!loading && openIssues.length === 0 && !error && (
            <div className="rounded-xl border border-dashed border-slate-800 bg-slate-950/60 px-4 py-8 text-center space-y-1.5">
              <CheckCircle2 className="w-7 h-7 text-emerald-400 mx-auto" />
              <div className="text-xs font-bold text-slate-200">
                {summary
                  ? '目前範圍未發現待處理疑點'
                  : '點擊上方「重新健檢」開始檢查'}
              </div>
              <div className="text-[11px] text-slate-500">
                AI 僅提供紅／黃燈提示，需由人工確認後才會變更分類與報價。
              </div>
            </div>
          )}

          {openIssues.map((issue) => {
            const isRed = issue.severity === 'red';
            const typeMeta = CHECK_TYPE_META[issue.check_type] || {
              label: issue.check_type,
              badgeClass: 'bg-slate-800 text-slate-300 border-slate-700',
            };
            const rememberRule = Boolean(rememberByIssueId[issue.issue_id]);
            const isFocused = activeIssueId === issue.issue_id;
            const suggestedTo = issue.suggested_action?.to;
            const suggestedFrom =
              issue.suggested_action?.from || issue.current_category;

            return (
              <div
                key={issue.issue_id}
                role="button"
                tabIndex={0}
                onClick={() => onFocusIssue(issue)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onFocusIssue(issue);
                  }
                }}
                className={`rounded-2xl border p-3.5 space-y-2.5 cursor-pointer transition ${
                  isFocused
                    ? 'bg-cyan-950/35 border-cyan-400 ring-1 ring-cyan-400/50'
                    : isRed
                      ? 'bg-rose-950/20 border-rose-500/45 hover:border-rose-400/75'
                      : 'bg-amber-950/15 border-amber-500/40 hover:border-amber-400/75'
                }`}
              >
                {/* Top Badges */}
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span
                      className={`text-[10.5px] font-extrabold px-2 py-0.5 rounded-full border ${
                        isRed
                          ? 'bg-rose-500/20 text-rose-200 border-rose-500/50'
                          : 'bg-amber-500/20 text-amber-200 border-amber-500/50'
                      }`}
                    >
                      {isRed ? '🔴 紅燈' : '🟡 黃燈'}
                    </span>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${typeMeta.badgeClass}`}
                    >
                      {typeMeta.label}
                    </span>
                    <span className="font-mono text-xs font-extrabold text-white bg-slate-950 px-2 py-0.5 rounded-md border border-slate-700">
                      {issue.code}
                    </span>
                    {issue.unit_id && (
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                        {issue.unit_id}
                      </span>
                    )}
                  </div>
                  <span className="text-[10px] text-cyan-400 font-semibold">
                    點擊定位 →
                  </span>
                </div>

                {/* Title & Reason */}
                <div className="space-y-1">
                  <div className="text-xs font-extrabold text-slate-100">
                    {issue.title}
                  </div>
                  <p className="text-[11.5px] leading-relaxed text-slate-300">
                    {issue.reason}
                  </p>
                </div>

                {/* Suggested Action Summary */}
                {suggestedTo && (
                  <div className="rounded-xl bg-slate-950/90 border border-slate-800 px-2.5 py-2 text-[11px] flex items-center gap-1.5 flex-wrap">
                    <span className="text-slate-400">建議調整：</span>
                    {suggestedFrom && (
                      <>
                        <span className="text-slate-300 line-through">
                          {suggestedFrom}
                        </span>
                        <span className="text-slate-500">→</span>
                      </>
                    )}
                    <span className="font-extrabold text-emerald-300">
                      {suggestedTo}
                    </span>
                  </div>
                )}

                {/* Manual Review Action Bar */}
                <div
                  className="pt-1 space-y-2"
                  onClick={(e) => e.stopPropagation()}
                >
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-400 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={rememberRule}
                      onChange={(e) =>
                        setRememberByIssueId((prev) => ({
                          ...prev,
                          [issue.issue_id]: e.target.checked,
                        }))
                      }
                      className="rounded border-slate-600 bg-slate-950 text-cyan-500"
                    />
                    <span>此案同規則不再提醒（加入白名單）</span>
                  </label>

                  <div className="flex items-center gap-2">
                    {suggestedTo && (
                      <button
                        type="button"
                        onClick={() => onApplySuggestion(issue)}
                        className="flex-1 py-2 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold inline-flex items-center justify-center gap-1 transition"
                      >
                        <Check className="w-3.5 h-3.5" />
                        套用建議
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onIgnoreIssue(issue, rememberRule)}
                      className="flex-1 py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-bold inline-flex items-center justify-center gap-1 transition"
                    >
                      <EyeOff className="w-3.5 h-3.5" />
                      無誤（忽略）
                    </button>
                  </div>
                </div>
              </div>
            );
          })}

          {/* Collapsible Handled Issues */}
          {handledIssues.length > 0 && (
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 overflow-hidden">
              <button
                type="button"
                onClick={() => setHandledExpanded((v) => !v)}
                className="w-full px-3 py-2.5 flex items-center justify-between text-xs font-bold text-slate-300 hover:bg-slate-900/80 transition"
              >
                <span className="flex items-center gap-1.5">
                  {handledExpanded ? (
                    <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                  )}
                  已處理 ({handledIssues.length})
                </span>
                <span className="text-[10.5px] text-slate-500">
                  {handledExpanded ? '點擊收合' : '點擊展開'}
                </span>
              </button>

              {handledExpanded && (
                <div className="p-2.5 pt-0 space-y-1.5 border-t border-slate-800/80">
                  {handledIssues.map((iss) => (
                    <div
                      key={iss.issue_id}
                      onClick={() => onFocusIssue(iss)}
                      className="rounded-lg bg-slate-900/90 border border-slate-800 px-2.5 py-2 flex items-center justify-between gap-2 cursor-pointer hover:border-slate-700"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-[11px] font-bold text-slate-200">
                            {iss.code}
                          </span>
                          <span className="text-[11px] text-slate-300 truncate">
                            {iss.title}
                          </span>
                        </div>
                        {iss.suggested_action?.to && iss.status === 'applied' && (
                          <div className="text-[10px] text-emerald-400">
                            已改為：{iss.suggested_action.to}
                          </div>
                        )}
                      </div>
                      <span
                        className={`shrink-0 text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                          iss.status === 'applied'
                            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                            : iss.whitelisted
                              ? 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                              : 'bg-slate-800 text-slate-400 border-slate-700'
                        }`}
                      >
                        {iss.status === 'applied'
                          ? '已套用'
                          : iss.whitelisted
                            ? '已列白名單'
                            : '已忽略'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Collapsible Project Whitelist */}
          {whitelist.length > 0 && (
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 overflow-hidden">
              <button
                type="button"
                onClick={() => setWhitelistExpanded((v) => !v)}
                className="w-full px-3 py-2.5 flex items-center justify-between text-xs font-bold text-slate-400 hover:bg-slate-900/80 transition"
              >
                <span className="flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />
                  本案白名單規則 ({whitelist.length})
                </span>
                {whitelistExpanded ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" />
                )}
              </button>

              {whitelistExpanded && (
                <div className="p-2.5 pt-0 space-y-1.5 border-t border-slate-800/80">
                  {whitelist.map((wl) => (
                    <div
                      key={wl.key}
                      className="rounded-lg bg-slate-900/90 border border-slate-800 px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px]"
                    >
                      <div className="min-w-0 truncate text-slate-300">
                        <span className="font-mono font-bold text-white mr-1.5">
                          {wl.code}
                        </span>
                        <span className="text-slate-400">
                          {wl.layer ? `${wl.layer} · ` : ''}
                          {wl.current_category}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onRemoveWhitelistEntry(wl.key)}
                        title="移出白名單"
                        aria-label={`移出白名單 ${wl.code}`}
                        className="p-1 rounded text-slate-400 hover:text-rose-400 hover:bg-rose-500/15 shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
};
