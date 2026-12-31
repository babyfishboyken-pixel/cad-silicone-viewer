import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AiPreReviewAppliedChange,
  AiPreReviewPendingItem,
  AiPreReviewReport,
  FloorPlanData,
} from '../types/project';
import type { PreReviewBundleMeta, ReviewMemoryRule } from '../services/localEngineApi';

interface AiPreReviewPageProps {
  projectName: string;
  activeQuoteTemplateId?: string | null;
  floors: FloorPlanData[];
  report?: AiPreReviewReport;
  bundleMeta: PreReviewBundleMeta | null;
  memoryRules: ReviewMemoryRule[];
  busyGenerating: boolean;
  busyApplying: boolean;
  busyMemory?: boolean;
  isEngineOnline: boolean;
  onGenerateBundle: (floorIds?: string[]) => void;
  onApplyPreReview: () => void;
  onRevertAppliedChange: (changeId: string) => void;
  onRevertAppliedGroup: (changeIds: string[]) => void;
  onRevertAllAppliedChanges: () => void;
  onResolvePendingItem: (itemId: string, action: 'apply' | 'dismiss') => void;
  onResolvePendingGroup: (itemIds: string[], action: 'apply' | 'dismiss') => void;
  onRefreshMemory: () => void;
  onDeleteMemoryRule: (ruleId: string) => void;
  onJumpToFloor: (floorId: string) => void;
  onEnterWorkspace: () => void;
}

const PROMPT_MODES = [
  { id: 'full', label: '全案預審（步驟1~6）', prompt: '幫我 AI 預審這個案場：' },
  { id: 'unit_bath', label: '只審分戶與浴廁', prompt: '幫我 AI 預審這個案場的分戶與浴廁：' },
  { id: 'pdf_dim', label: '只審 PDF 門窗尺寸', prompt: '幫我 AI 預審這個案場的門窗表 PDF 尺寸：' },
  { id: 'equip_bill', label: '只審設備與報價稽核', prompt: '幫我 AI 預審這個案場的設備與報價單風險：' },
];

const NON_DIRECT_APPLY_FIELDS = new Set(['note', 'bath_parity']);

function formatVal(v: unknown): string {
  if (v === null || v === undefined) return '（空）';
  if (typeof v === 'boolean') return v ? '是' : '否';
  if (Array.isArray(v)) return `${v.length} 筆資料`;
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if ('width' in o && 'height' in o) {
      return `${Number(o.width).toFixed(2)} × ${Number(o.height).toFixed(2)} m`;
    }
    return JSON.stringify(v);
  }
  return String(v);
}

interface ItemGroup<T> {
  key: string;
  label: string;
  items: T[];
}

function buildGroups<
  T extends { group_key?: string; group_label?: string; scope: string; field: string },
>(items: T[]): ItemGroup<T>[] {
  const map = new Map<string, ItemGroup<T>>();
  for (const it of items) {
    const key = it.group_key || `${it.scope}::${it.field}`;
    const label = it.group_label || `${it.scope} · ${it.field}`;
    const existing = map.get(key);
    if (existing) {
      existing.items.push(it);
    } else {
      map.set(key, { key, label, items: [it] });
    }
  }
  return Array.from(map.values());
}

export const AiPreReviewPage: React.FC<AiPreReviewPageProps> = ({
  projectName,
  activeQuoteTemplateId,
  floors,
  report,
  bundleMeta,
  memoryRules,
  busyGenerating,
  busyApplying,
  busyMemory,
  isEngineOnline,
  onGenerateBundle,
  onApplyPreReview,
  onRevertAppliedChange,
  onRevertAppliedGroup,
  onRevertAllAppliedChanges,
  onResolvePendingItem,
  onResolvePendingGroup,
  onRefreshMemory,
  onDeleteMemoryRule,
  onJumpToFloor,
  onEnterWorkspace,
}) => {
  const [selectedFloorId, setSelectedFloorId] = useState<string>('ALL');
  const [copiedPromptId, setCopiedPromptId] = useState<string | null>(null);
  const [expandedPendingGroups, setExpandedPendingGroups] = useState<Record<string, boolean>>({});
  const [expandedAppliedGroups, setExpandedAppliedGroups] = useState<Record<string, boolean>>({});
  const [memoryOpen, setMemoryOpen] = useState(false);

  const appliedList: AiPreReviewAppliedChange[] = useMemo(
    () => report?.applied_changes || [],
    [report]
  );
  const activeAppliedCount = useMemo(
    () => appliedList.filter((c) => !c.reverted).length,
    [appliedList]
  );
  const pendingList: AiPreReviewPendingItem[] = useMemo(
    () => report?.pending_items || [],
    [report]
  );
  const unresolvedPendingCount = useMemo(
    () => pendingList.filter((p) => p.status === 'pending').length,
    [pendingList]
  );

  const pendingGroups = useMemo(() => buildGroups(pendingList), [pendingList]);
  const appliedGroups = useMemo(() => buildGroups(appliedList), [appliedList]);

  const isPendingExpanded = (g: ItemGroup<AiPreReviewPendingItem>) => {
    if (expandedPendingGroups[g.key] !== undefined) return expandedPendingGroups[g.key];
    return g.items.length <= 3;
  };
  const isAppliedExpanded = (g: ItemGroup<AiPreReviewAppliedChange>) => {
    if (expandedAppliedGroups[g.key] !== undefined) return expandedAppliedGroups[g.key];
    return g.items.length <= 3;
  };

  const handleCopyPrompt = async (modeId: string, prefix: string) => {
    const text = `${prefix}${projectName}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedPromptId(modeId);
      window.setTimeout(() => setCopiedPromptId((cur) => (cur === modeId ? null : cur)), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-3 sm:px-4 py-4 sm:py-6 space-y-4">
      {/* Top Hero Header */}
      <div className="rounded-2xl bg-slate-900/95 border border-cyan-500/40 p-4 sm:p-5 shadow-xl space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-400/40 text-[11px] font-extrabold text-cyan-300">
              <Sparkles className="w-3.5 h-3.5" />
              AI 全域預審確認頁 v2（步驟 1~6 整合）
            </div>
            <h1 className="text-lg sm:text-xl font-extrabold text-white">{projectName}</h1>
            <p className="text-xs text-slate-400">
              {report?.summary_note ||
                '由 Antigravity 讀取本機預審包（雙尺度 CAD 牆線＋綠色分戶框＋高解析門窗表 PDF 頁面＋摘要 JSON）進行全棟精審，高信心度自動套用並同步重算工項分派，保留整組／單筆一鍵還原。'}
            </p>
          </div>

          <button
            type="button"
            onClick={onEnterWorkspace}
            className="shrink-0 px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-1.5 shadow-lg shadow-emerald-950/50 transition cursor-pointer"
          >
            <span>確認進入 6 步驟工作台</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        {/* Antigravity Bundle & Apply Action Strip */}
        <div className="rounded-xl bg-slate-950/90 border border-slate-800 p-3 space-y-2.5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={selectedFloorId}
                onChange={(e) => setSelectedFloorId(e.target.value)}
                aria-label="選擇預審範圍"
                className="rounded-xl bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-xs font-bold text-slate-200 focus:border-cyan-400 focus:outline-none"
              >
                <option value="ALL">全案所有樓層（{floors.length} 張）</option>
                {floors.map((f) => (
                  <option key={f.id} value={f.id}>
                    單層重跑：{f.name}
                  </option>
                ))}
              </select>

              <button
                type="button"
                disabled={!isEngineOnline || busyGenerating}
                onClick={() =>
                  onGenerateBundle(selectedFloorId === 'ALL' ? undefined : [selectedFloorId])
                }
                className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-45 border border-slate-600 text-cyan-200 text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${busyGenerating ? 'animate-spin' : ''}`} />
                <span>{busyGenerating ? '產出預審包中...' : '1. 產生／重跑預審包'}</span>
              </button>

              <button
                type="button"
                disabled={!isEngineOnline || busyApplying}
                onClick={onApplyPreReview}
                className={`px-3 py-1.5 rounded-xl disabled:opacity-45 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 transition cursor-pointer ${
                  bundleMeta?.has_adjustments
                    ? 'bg-emerald-400 hover:bg-emerald-300 ring-2 ring-emerald-300/60 shadow-lg shadow-emerald-950/60'
                    : 'bg-cyan-500 hover:bg-cyan-400'
                }`}
              >
                <Download className="w-3.5 h-3.5" />
                <span>
                  {busyApplying
                    ? '載入套用中...'
                    : bundleMeta?.has_adjustments
                      ? '2. 載入並套用新預審結果 ★'
                      : '2. 載入並套用 AI 預審結果'}
                </span>
              </button>
            </div>

            <div className="text-[11px] text-slate-400 space-y-0.5">
              {bundleMeta ? (
                <>
                  <div className="text-emerald-300 font-semibold">
                    ✓ 預審包就緒：{bundleMeta.floor_images.length} 張雙尺度圖
                    {bundleMeta.pdf_schedule?.has_pdf
                      ? ` ＋ ${bundleMeta.pdf_schedule.page_image_count} 頁 PDF`
                      : ''}
                    {bundleMeta.has_cad_text_hints ? ' ＋ CAD 文字快取' : ''}
                    {bundleMeta.has_adjustments ? '（已偵測到 ai_adjustments.json！）' : ''}
                  </div>
                  <div className="font-mono text-[10px] text-slate-500 truncate max-w-md">
                    {bundleMeta.bundle_dir}
                  </div>
                </>
              ) : (
                <div>
                  請先點「1. 產生預審包」，複製下方指令貼給 Antigravity，完成後回此頁自動偵測並點「2. 載入並套用」。
                </div>
              )}
            </div>
          </div>

          {/* Specialized Mode Prompt Chips */}
          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-800/80">
            <span className="text-[10px] font-bold text-slate-500 mr-1">複製預審指令：</span>
            {PROMPT_MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => void handleCopyPrompt(m.id, m.prompt)}
                className="px-2 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] text-slate-200 inline-flex items-center gap-1 transition cursor-pointer"
              >
                {copiedPromptId === m.id ? (
                  <Check className="w-3 h-3 text-emerald-400" />
                ) : (
                  <Copy className="w-3 h-3 text-cyan-400" />
                )}
                <span>{copiedPromptId === m.id ? '已複製' : m.label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Summary Counters */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div className="rounded-xl bg-slate-950/80 border border-slate-800 px-3 py-2">
            <div className="text-[11px] text-slate-400">AI 已自動套用</div>
            <div className="text-lg font-extrabold font-mono text-emerald-300">
              {activeAppliedCount}{' '}
              <span className="text-xs font-normal text-slate-500">/ {appliedList.length} 筆</span>
            </div>
          </div>
          <div className="rounded-xl bg-slate-950/80 border border-slate-800 px-3 py-2">
            <div className="text-[11px] text-slate-400">待人工確認 / 衝突</div>
            <div className="text-lg font-extrabold font-mono text-amber-300">
              {unresolvedPendingCount}{' '}
              <span className="text-xs font-normal text-slate-500">/ {pendingList.length} 筆</span>
            </div>
          </div>
          <div className="rounded-xl bg-slate-950/80 border border-slate-800 px-3 py-2">
            <div className="text-[11px] text-slate-400">已記住習慣規則</div>
            <div className="text-lg font-extrabold font-mono text-indigo-300">
              {memoryRules.length}{' '}
              <span className="text-xs font-normal text-slate-500">條</span>
            </div>
          </div>
          <div className="rounded-xl bg-slate-950/80 border border-slate-800 px-3 py-2">
            <div className="text-[11px] text-slate-400">最後預審時間</div>
            <div className="text-xs font-bold font-mono text-slate-200 mt-1">
              {report?.applied_at
                ? new Date(report.applied_at).toLocaleString('zh-TW', { hour12: false })
                : '尚未套用'}
            </div>
          </div>
        </div>
      </div>

      {/* Pending Confirmation Items (Grouped Collapsible Cards) */}
      <div className="rounded-2xl bg-slate-900/95 border border-amber-500/35 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-extrabold text-amber-200 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-400" />
            待人工確認與衝突提醒（{unresolvedPendingCount} 筆 / {pendingGroups.length} 組）
          </h2>
        </div>

        {pendingGroups.length === 0 ? (
          <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-4 text-xs text-slate-400 text-center">
            目前沒有待確認項目。
          </div>
        ) : (
          <div className="space-y-2.5">
            {pendingGroups.map((group) => {
              const expanded = isPendingExpanded(group);
              const openItems = group.items.filter((i) => i.status === 'pending');
              const applyableIds = openItems
                .filter((i) => !NON_DIRECT_APPLY_FIELDS.has(i.field))
                .map((i) => i.id);
              const openIds = openItems.map((i) => i.id);

              return (
                <div
                  key={group.key}
                  className="rounded-xl bg-slate-950/70 border border-amber-500/30 overflow-hidden"
                >
                  <div className="px-3 py-2.5 bg-amber-950/20 flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedPendingGroups((prev) => ({ ...prev, [group.key]: !expanded }))
                      }
                      className="flex items-center gap-2 text-left min-w-0 flex-1 cursor-pointer"
                    >
                      {expanded ? (
                        <ChevronDown className="w-4 h-4 text-amber-300 shrink-0" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-amber-300 shrink-0" />
                      )}
                      <span className="text-xs font-extrabold text-amber-100 truncate">
                        {group.label}
                      </span>
                      <span className="px-1.5 py-0.5 rounded-full bg-amber-500/20 text-[10px] font-mono font-bold text-amber-300 shrink-0">
                        {openItems.length}/{group.items.length}
                      </span>
                    </button>

                    {openIds.length > 0 && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        {applyableIds.length > 0 && (
                          <button
                            type="button"
                            onClick={() => onResolvePendingGroup(applyableIds, 'apply')}
                            className="px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Check className="w-3 h-3" />
                            整組套用（{applyableIds.length}）
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onResolvePendingGroup(openIds, 'dismiss')}
                          className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                          整組保留
                        </button>
                      </div>
                    )}
                  </div>

                  {expanded && (
                    <div className="p-2.5 space-y-2 border-t border-slate-800/80">
                      {group.items.map((item) => {
                        const isPending = item.status === 'pending';
                        return (
                          <div
                            key={item.id}
                            className={`rounded-xl border p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                              isPending
                                ? 'bg-amber-950/15 border-amber-500/40'
                                : 'bg-slate-950/60 border-slate-800 opacity-65'
                            }`}
                          >
                            <div className="space-y-1 min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-xs font-extrabold text-white">
                                  {item.target_label}
                                </span>
                                <span className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] font-mono text-slate-300">
                                  {item.field}
                                </span>
                                {item.conflict_with_human && (
                                  <span className="px-2 py-0.5 rounded-full bg-rose-500/20 border border-rose-500/40 text-[10px] font-bold text-rose-300">
                                    已人工確認保護（僅提醒）
                                  </span>
                                )}
                                {item.status !== 'pending' && (
                                  <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-[10px] font-bold text-emerald-300">
                                    {item.status === 'applied' ? '已套用建議' : '已保留原狀'}
                                  </span>
                                )}
                              </div>
                              <div className="text-xs text-slate-300">
                                目前：
                                <span className="font-mono text-slate-400">
                                  {formatVal(item.current_value)}
                                </span>{' '}
                                → AI 建議：
                                <span className="font-mono font-bold text-amber-300">
                                  {formatVal(item.suggested_value)}
                                </span>
                              </div>
                              {item.reason && (
                                <p className="text-[11px] text-slate-400">{item.reason}</p>
                              )}
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                              {item.floor_id && (
                                <button
                                  type="button"
                                  onClick={() => onJumpToFloor(item.floor_id!)}
                                  className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-sky-300 text-[11px] font-bold cursor-pointer"
                                >
                                  看該層圖面
                                </button>
                              )}
                              {isPending && (
                                <>
                                  {!NON_DIRECT_APPLY_FIELDS.has(item.field) && (
                                    <button
                                      type="button"
                                      onClick={() => onResolvePendingItem(item.id, 'apply')}
                                      className="px-2.5 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer"
                                    >
                                      <Check className="w-3.5 h-3.5" />
                                      套用建議
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => onResolvePendingItem(item.id, 'dismiss')}
                                    className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                    保留原狀
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Auto-Applied Changes (Grouped Collapsible Cards with Batch Rollback) */}
      <div className="rounded-2xl bg-slate-900/95 border border-slate-800 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h2 className="text-sm font-extrabold text-emerald-300 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            AI 已自動調整項目（{activeAppliedCount} 筆 / {appliedGroups.length} 組・支援整組與單筆還原）
          </h2>
          {activeAppliedCount > 0 && (
            <button
              type="button"
              onClick={onRevertAllAppliedChanges}
              className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-rose-950/60 border border-slate-700 hover:border-rose-500/50 text-rose-300 text-[11px] font-bold inline-flex items-center gap-1 transition cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              全部還原
            </button>
          )}
        </div>

        {appliedGroups.length === 0 ? (
          <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-4 text-xs text-slate-400 text-center">
            尚無 AI 自動調整紀錄。
          </div>
        ) : (
          <div className="space-y-2.5">
            {appliedGroups.map((group) => {
              const expanded = isAppliedExpanded(group);
              const activeIds = group.items.filter((c) => !c.reverted).map((c) => c.id);

              return (
                <div
                  key={group.key}
                  className="rounded-xl bg-slate-950/70 border border-emerald-500/25 overflow-hidden"
                >
                  <div className="px-3 py-2.5 bg-emerald-950/15 flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedAppliedGroups((prev) => ({ ...prev, [group.key]: !expanded }))
                      }
                      className="flex items-center gap-2 text-left min-w-0 flex-1 cursor-pointer"
                    >
                      {expanded ? (
                        <ChevronDown className="w-4 h-4 text-emerald-300 shrink-0" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-emerald-300 shrink-0" />
                      )}
                      <span className="text-xs font-extrabold text-emerald-100 truncate">
                        {group.label}
                      </span>
                      <span className="px-1.5 py-0.5 rounded-full bg-emerald-500/20 text-[10px] font-mono font-bold text-emerald-300 shrink-0">
                        {activeIds.length}/{group.items.length}
                      </span>
                    </button>

                    {activeIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => onRevertAppliedGroup(activeIds)}
                        className="shrink-0 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-rose-950/60 border border-slate-700 hover:border-rose-500/50 text-rose-300 text-[11px] font-bold inline-flex items-center gap-1 transition cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        整組還原（{activeIds.length}）
                      </button>
                    )}
                  </div>

                  {expanded && (
                    <div className="p-2.5 space-y-2 border-t border-slate-800/80">
                      {group.items.map((chg) => (
                        <div
                          key={chg.id}
                          className={`rounded-xl border p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                            chg.reverted
                              ? 'bg-slate-950/50 border-slate-800 opacity-55'
                              : 'bg-slate-950/85 border-emerald-500/30'
                          }`}
                        >
                          <div className="space-y-0.5 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-xs font-extrabold text-white">
                                {chg.target_label}
                              </span>
                              <span className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] font-mono text-slate-300">
                                {chg.field}
                              </span>
                              {chg.needs_allocation_resync && (
                                <span className="px-1.5 py-0.5 rounded bg-cyan-500/20 text-[10px] font-bold text-cyan-300">
                                  已連動重算工項分派
                                </span>
                              )}
                              {chg.reverted && (
                                <span className="px-2 py-0.5 rounded-full bg-slate-800 text-[10px] font-bold text-slate-400">
                                  已還原
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-slate-300">
                              原值：
                              <span className="font-mono text-slate-400">
                                {formatVal(chg.previous_value)}
                              </span>{' '}
                              → 已改為：
                              <span className="font-mono font-bold text-emerald-300">
                                {formatVal(chg.new_value)}
                              </span>
                            </div>
                            {chg.reason && <p className="text-[11px] text-slate-400">{chg.reason}</p>}
                          </div>

                          {!chg.reverted && (
                            <button
                              type="button"
                              onClick={() => onRevertAppliedChange(chg.id)}
                              className="shrink-0 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-rose-950/60 border border-slate-700 hover:border-rose-500/50 text-rose-300 text-[11px] font-bold inline-flex items-center gap-1 transition cursor-pointer"
                            >
                              <RotateCcw className="w-3 h-3" />
                              還原此筆
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Two-Tier Habit Memory Panel (review_memory.json) */}
      <div className="rounded-2xl bg-slate-900/95 border border-indigo-500/30 overflow-hidden">
        <div className="px-4 py-3 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setMemoryOpen((v) => !v)}
            className="flex items-center gap-2 text-left min-w-0 flex-1 cursor-pointer"
          >
            {memoryOpen ? (
              <ChevronDown className="w-4 h-4 text-indigo-300 shrink-0" />
            ) : (
              <ChevronRight className="w-4 h-4 text-indigo-300 shrink-0" />
            )}
            <Brain className="w-4 h-4 text-indigo-400 shrink-0" />
            <span className="text-sm font-extrabold text-indigo-200 truncate">
              兩層習慣記憶庫（{memoryRules.length} 條）
            </span>
            {activeQuoteTemplateId && (
              <span className="px-2 py-0.5 rounded-full bg-indigo-500/15 border border-indigo-500/30 text-[10px] font-mono text-indigo-300 hidden sm:inline">
                範本：{activeQuoteTemplateId}
              </span>
            )}
          </button>

          <button
            type="button"
            disabled={!isEngineOnline || busyMemory}
            onClick={onRefreshMemory}
            className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-45 text-indigo-200 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 ${busyMemory ? 'animate-spin' : ''}`} />
            重新整理
          </button>
        </div>

        {memoryOpen && (
          <div className="px-4 pb-4 pt-1 border-t border-slate-800 space-y-2">
            <p className="text-[11px] text-slate-400">
              當你在此頁點擊「還原此筆」或「保留原狀」時，系統會自動將你的偏好寫入本機{' '}
              <span className="font-mono text-slate-300">review_memory.json</span>（區分「全域通用」與「依報價範本分層」），供 Antigravity 下次預審自動參考。
            </p>
            {memoryRules.length === 0 ? (
              <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3 text-xs text-slate-500 text-center">
                目前尚無記憶規則。
              </div>
            ) : (
              <div className="space-y-1.5">
                {memoryRules.map((rule) => (
                  <div
                    key={rule.id}
                    className="rounded-xl bg-slate-950/80 border border-slate-800 px-3 py-2 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                            rule.scope === 'global'
                              ? 'bg-sky-500/20 text-sky-300'
                              : 'bg-indigo-500/20 text-indigo-300'
                          }`}
                        >
                          {rule.scope === 'global' ? '全域' : `範本:${rule.template_id || ''}`}
                        </span>
                        <span className="text-[11px] font-bold text-slate-200">
                          {rule.action === 'revert' ? '曾還原' : '曾保留原狀'} · {rule.item_scope}
                          {rule.code ? ` (${rule.code})` : ''} · {rule.field}
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-400 truncate">
                        AI 建議：{formatVal(rule.ai_value)} → 你保留：{formatVal(rule.user_value)}
                        {rule.note ? `｜${rule.note}` : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={!isEngineOnline}
                      onClick={() => onDeleteMemoryRule(rule.id)}
                      aria-label="刪除此記憶規則"
                      className="p-1.5 rounded-lg bg-slate-900 hover:bg-rose-950/60 text-slate-400 hover:text-rose-300 transition cursor-pointer shrink-0"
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
    </div>
  );
};
