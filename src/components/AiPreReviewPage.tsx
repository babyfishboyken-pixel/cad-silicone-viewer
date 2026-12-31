import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Download,
  RefreshCw,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  AiPreReviewAppliedChange,
  AiPreReviewPendingItem,
  AiPreReviewReport,
  FloorPlanData,
} from '../types/project';
import type { PreReviewBundleMeta } from '../services/localEngineApi';

interface AiPreReviewPageProps {
  projectName: string;
  floors: FloorPlanData[];
  report?: AiPreReviewReport;
  bundleMeta: PreReviewBundleMeta | null;
  busyGenerating: boolean;
  busyApplying: boolean;
  isEngineOnline: boolean;
  onGenerateBundle: (floorIds?: string[]) => void;
  onApplyPreReview: () => void;
  onRevertAppliedChange: (changeId: string) => void;
  onRevertAllAppliedChanges: () => void;
  onResolvePendingItem: (itemId: string, action: 'apply' | 'dismiss') => void;
  onJumpToFloor: (floorId: string) => void;
  onEnterWorkspace: () => void;
}

function formatVal(v: unknown): string {
  if (v === null || v === undefined) return '（空）';
  if (typeof v === 'boolean') return v ? '是' : '否';
  return String(v);
}

export const AiPreReviewPage: React.FC<AiPreReviewPageProps> = ({
  projectName,
  floors,
  report,
  bundleMeta,
  busyGenerating,
  busyApplying,
  isEngineOnline,
  onGenerateBundle,
  onApplyPreReview,
  onRevertAppliedChange,
  onRevertAllAppliedChanges,
  onResolvePendingItem,
  onJumpToFloor,
  onEnterWorkspace,
}) => {
  const [selectedFloorId, setSelectedFloorId] = useState<string>('ALL');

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

  return (
    <div className="max-w-5xl mx-auto px-3 sm:px-4 py-4 sm:py-6 space-y-4">
      {/* Top Hero Header */}
      <div className="rounded-2xl bg-slate-900/95 border border-cyan-500/40 p-4 sm:p-5 shadow-xl space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-400/40 text-[11px] font-extrabold text-cyan-300">
              <Sparkles className="w-3.5 h-3.5" />
              AI 全域預審確認頁（人工審查前）
            </div>
            <h1 className="text-lg sm:text-xl font-extrabold text-white">{projectName}</h1>
            <p className="text-xs text-slate-400">
              {report?.summary_note ||
                '由 Antigravity 讀取本機預審包（全樓層縮圖＋雙層 CAD 圖面＋摘要 JSON）進行全域辨識調整，高信心度自動套用並保留一鍵還原，低信心度或與已確認樓層衝突的項目列於下方待你拍板。'}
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
        <div className="rounded-xl bg-slate-950/90 border border-slate-800 p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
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
              className="px-3 py-1.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 disabled:opacity-45 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 transition cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{busyApplying ? '載入套用中...' : '2. 載入並套用 AI 預審結果'}</span>
            </button>
          </div>

          <div className="text-[11px] text-slate-400 space-y-0.5">
            {bundleMeta ? (
              <>
                <div className="text-emerald-300 font-semibold">
                  ✓ 預審包就緒：{bundleMeta.floor_images.length} 張代表圖 ＋ 總覽表
                  {bundleMeta.has_adjustments ? '（已偵測到 ai_adjustments.json！）' : ''}
                </div>
                <div className="font-mono text-[10px] text-slate-500 truncate max-w-md">
                  {bundleMeta.bundle_dir}
                </div>
              </>
            ) : (
              <div>
                請先點「1. 產生預審包」，再於 Antigravity 輸入「幫我 AI 預審這個案場」，最後點「2. 載入並套用」。
              </div>
            )}
          </div>
        </div>

        {/* Summary Counters */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
          <div className="rounded-xl bg-slate-950/80 border border-slate-800 px-3 py-2">
            <div className="text-[11px] text-slate-400">AI 已自動套用</div>
            <div className="text-lg font-extrabold font-mono text-emerald-300">
              {activeAppliedCount}{' '}
              <span className="text-xs font-normal text-slate-500">/ {appliedList.length} 筆</span>
            </div>
          </div>
          <div className="rounded-xl bg-slate-950/80 border border-slate-800 px-3 py-2">
            <div className="text-[11px] text-slate-400">待人工確認 / 衝突提醒</div>
            <div className="text-lg font-extrabold font-mono text-amber-300">
              {unresolvedPendingCount}{' '}
              <span className="text-xs font-normal text-slate-500">/ {pendingList.length} 筆</span>
            </div>
          </div>
          <div className="col-span-2 sm:col-span-1 rounded-xl bg-slate-950/80 border border-slate-800 px-3 py-2">
            <div className="text-[11px] text-slate-400">最後預審時間</div>
            <div className="text-xs font-bold font-mono text-slate-200 mt-1">
              {report?.applied_at
                ? new Date(report.applied_at).toLocaleString('zh-TW', { hour12: false })
                : '尚未套用'}
            </div>
          </div>
        </div>
      </div>

      {/* Pending Confirmation Items */}
      <div className="rounded-2xl bg-slate-900/95 border border-amber-500/35 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-extrabold text-amber-200 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-400" />
            待人工確認與衝突提醒（{unresolvedPendingCount}）
          </h2>
        </div>

        {pendingList.length === 0 ? (
          <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-4 text-xs text-slate-400 text-center">
            目前沒有待確認項目。
          </div>
        ) : (
          <div className="space-y-2">
            {pendingList.map((item) => {
              const isPending = item.status === 'pending';
              return (
                <div
                  key={item.id}
                  className={`rounded-xl border p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                    isPending
                      ? 'bg-amber-950/20 border-amber-500/45'
                      : 'bg-slate-950/60 border-slate-800 opacity-65'
                  }`}
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-extrabold text-white">{item.target_label}</span>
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
                      目前：<span className="font-mono text-slate-400">{formatVal(item.current_value)}</span>{' '}
                      → AI 建議：<span className="font-mono font-bold text-amber-300">{formatVal(item.suggested_value)}</span>
                    </div>
                    {item.reason && <p className="text-[11px] text-slate-400">{item.reason}</p>}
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
                        {item.field !== 'note' && item.field !== 'bath_parity' && (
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

      {/* Auto-Applied Changes with 1-Click Rollback */}
      <div className="rounded-2xl bg-slate-900/95 border border-slate-800 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h2 className="text-sm font-extrabold text-emerald-300 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            AI 已自動調整項目（高信心度・支援一鍵還原）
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

        {appliedList.length === 0 ? (
          <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-4 text-xs text-slate-400 text-center">
            尚無 AI 自動調整紀錄。
          </div>
        ) : (
          <div className="space-y-2">
            {appliedList.map((chg) => (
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
                    <span className="text-xs font-extrabold text-white">{chg.target_label}</span>
                    <span className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] font-mono text-slate-300">
                      {chg.field}
                    </span>
                    {chg.reverted && (
                      <span className="px-2 py-0.5 rounded-full bg-slate-800 text-[10px] font-bold text-slate-400">
                        已還原
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-300">
                    原值：<span className="font-mono text-slate-400">{formatVal(chg.previous_value)}</span>{' '}
                    → 已改為：<span className="font-mono font-bold text-emerald-300">{formatVal(chg.new_value)}</span>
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
    </div>
  );
};
