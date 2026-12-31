import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Compass,
  Copy,
  Download,
  Eye,
  FileText,
  MapPin,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  Undo2,
  Wrench,
  X,
} from 'lucide-react';
import type {
  AiPreReviewAppliedChange,
  AiPreReviewCandidateOption,
  AiPreReviewPendingItem,
  AiPreReviewReport,
  BillingItemConfig,
  BlockLinkMode,
  ComputedProjectResult,
  FloorPlanData,
  WorkspaceState,
} from '../types/project';
import type { PreReviewBundleMeta, ReviewMemoryRule } from '../services/localEngineApi';
import type { WorkspaceTabId } from './WorkflowStepperBar';
import { PreReviewPdfLightbox } from './PreReviewPdfLightbox';
import {
  computePendingItemImpactLabel,
  detectDuplicateMarkerWarning,
  detectFloorBathOverrideWarning,
  detectZeroValueEquipmentWarning,
  extractCandidateOptions,
  extractPdfDiscrepancyRows,
  formatSignedCurrency,
  getDefaultEquipmentDraft,
  getHighlightCodeForItem,
  getHumanFieldLabel,
  getStepTargetForPendingItem,
  simulateCandidateCategoryDelta,
  simulateEquipmentDraftQtyAndAmount,
  simulatePendingItemDelta,
  type EquipmentDraft,
  type FloorBathOverrideInfo,
  type PdfDiscrepancyRow,
} from '../utils/preReviewHelpers';
import { normalizeCode } from '../utils/codeUtils';
import { getEffectiveMarkerUnit } from '../utils/calcEngine';

export interface PreReviewJumpFloorOptions {
  itemId?: string;
  targetLabel?: string;
  highlightCode?: string | null;
  duplicateMarkerIds?: string[];
}

export interface ZeroEquipmentUpdateInput {
  billingItemId: string;
  name: string;
  isSelf: boolean;
  link_mode: BlockLinkMode;
  base_multiplier: number;
  manual_qty: number;
}

interface AiPreReviewPageProps {
  projectName: string;
  projectId: string;
  activeQuoteTemplateId?: string | null;
  workspace: WorkspaceState;
  computed: ComputedProjectResult;
  floors: FloorPlanData[];
  allCategories: string[];
  report?: AiPreReviewReport;
  bundleMeta: PreReviewBundleMeta | null;
  memoryRules: ReviewMemoryRule[];
  busyGenerating: boolean;
  busyApplying: boolean;
  busyMemory?: boolean;
  isEngineOnline: boolean;
  engineBaseUrl: string;
  apiSecret: string;
  onGenerateBundle: (floorIds?: string[]) => void;
  onApplyPreReview: () => void;
  onRevertAppliedChange: (changeId: string) => void;
  onRevertAppliedGroup: (changeIds: string[]) => void;
  onRevertAllAppliedChanges: () => void;
  onResolvePendingItem: (itemId: string, action: 'apply' | 'dismiss') => void;
  onResolvePendingGroup: (itemIds: string[], action: 'apply' | 'dismiss') => void;
  onApplyPendingCandidate: (itemId: string, option: AiPreReviewCandidateOption) => void;
  onAcknowledgePendingItem: (itemId: string, note?: string) => void;
  onReopenPendingItem: (itemId: string) => void;
  onResolvePdfDiscrepancyRow: (
    itemId: string,
    code: string,
    choice: 'table' | 'elevation',
    elevDims: { width: number; height: number },
    allRowCodes: string[]
  ) => void;
  onApplyFloorBathOverride: (
    itemId: string,
    floorId: string,
    nextBathCount: number,
    floorName: string
  ) => void;
  onApplyZeroEquipmentBatch: (itemId: string, updates: ZeroEquipmentUpdateInput[]) => void;
  onIgnoreDuplicateMarkerInline: (
    pendingItemId: string,
    floorId: string,
    markerId: string
  ) => void;
  onRefreshMemory: () => void;
  onDeleteMemoryRule: (ruleId: string) => void;
  onJumpToFloor: (floorId: string, opts?: PreReviewJumpFloorOptions) => void;
  onJumpToStep: (
    tab: WorkspaceTabId,
    opts?: { itemId?: string; targetLabel?: string; highlightCode?: string | null }
  ) => void;
  onEnterWorkspace: () => void;
}

const PROMPT_MODES = [
  { id: 'full', label: '全案預審（步驟1~6）', prompt: '幫我 AI 預審這個案場：' },
  { id: 'unit_bath', label: '只審分戶與浴廁', prompt: '幫我 AI 預審這個案場的分戶與浴廁：' },
  { id: 'pdf_dim', label: '只審 PDF 門窗尺寸', prompt: '幫我 AI 預審這個案場的門窗表 PDF 尺寸：' },
  { id: 'equip_bill', label: '只審設備與報價稽核', prompt: '幫我 AI 預審這個案場的設備與報價單風險：' },
];

const NON_DIRECT_APPLY_FIELDS = new Set(['note', 'bath_parity']);

type MainTabKey = 'pending' | 'applied' | 'memory';
type PendingFilterKey = 'open' | 'conflict' | 'direct' | 'note' | 'resolved';

const LINK_MODE_OPTIONS: Array<{ value: BlockLinkMode; label: string }> = [
  { value: 'per_bath', label: '總浴廁' },
  { value: 'per_unit', label: '總戶數' },
  { value: 'per_kitchen', label: '總廚房' },
  { value: 'per_floor', label: '總樓層' },
  { value: 'manual', label: '手動固定數' },
];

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

interface EnrichedPendingItem {
  item: AiPreReviewPendingItem;
  stepTarget: ReturnType<typeof getStepTargetForPendingItem>;
  candidates: Array<AiPreReviewCandidateOption & { deltaAmount: number | null }>;
  dupInfo: ReturnType<typeof detectDuplicateMarkerWarning>;
  highlightCode: string | null;
  impactLabel: string | null;
  directDelta: number | null;
  pdfRows: PdfDiscrepancyRow[];
  bathOverrideInfo: FloorBathOverrideInfo | null;
  zeroEquipItems: BillingItemConfig[];
  kind: 'conflict' | 'direct' | 'note';
  typeLabel: string;
}

export const AiPreReviewPage: React.FC<AiPreReviewPageProps> = ({
  projectName,
  projectId,
  activeQuoteTemplateId,
  workspace,
  computed,
  floors,
  allCategories,
  report,
  bundleMeta,
  memoryRules,
  busyGenerating,
  busyApplying,
  busyMemory,
  isEngineOnline,
  engineBaseUrl,
  apiSecret,
  onGenerateBundle,
  onApplyPreReview,
  onRevertAppliedChange,
  onRevertAppliedGroup,
  onRevertAllAppliedChanges,
  onResolvePendingItem,
  onResolvePendingGroup,
  onApplyPendingCandidate,
  onAcknowledgePendingItem,
  onReopenPendingItem,
  onResolvePdfDiscrepancyRow,
  onApplyFloorBathOverride,
  onApplyZeroEquipmentBatch,
  onIgnoreDuplicateMarkerInline,
  onRefreshMemory,
  onDeleteMemoryRule,
  onJumpToFloor,
  onJumpToStep,
  onEnterWorkspace,
}) => {
  const [selectedFloorId, setSelectedFloorId] = useState<string>('ALL');
  const [copiedPromptId, setCopiedPromptId] = useState<string | null>(null);
  const [toolsOpen, setToolsOpen] = useState<boolean>(() => !report);
  const [summaryExpanded, setSummaryExpanded] = useState(false);
  const [activeMainTab, setActiveMainTab] = useState<MainTabKey>('pending');
  const [pendingFilter, setPendingFilter] = useState<PendingFilterKey>('open');
  const [expandedAppliedGroups, setExpandedAppliedGroups] = useState<Record<string, boolean>>({});

  // Inline note input state for "已人工確認（備註）"
  const [ackingItemId, setAckingItemId] = useState<string | null>(null);
  const [ackNoteDraft, setAckNoteDraft] = useState('');

  // Feature 2: PDF lightbox modal state
  const [pdfLightboxOpen, setPdfLightboxOpen] = useState(false);

  // Feature 4: Zero-value equipment inline drafts map keyed by pending item ID -> billing item ID
  const [equipDraftsByItem, setEquipDraftsByItem] = useState<
    Record<string, Record<string, EquipmentDraft>>
  >({});

  // Feature 5: Duplicate marker inline picker state
  const [dupPickerItemId, setDupPickerItemId] = useState<string | null>(null);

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

  const enrichedPending = useMemo<EnrichedPendingItem[]>(() => {
    return pendingList.map((item) => {
      const stepTarget = getStepTargetForPendingItem(item, floors);
      const rawCandidates = extractCandidateOptions(item, allCategories);
      const candidates = rawCandidates.map((opt) => ({
        ...opt,
        deltaAmount:
          item.scope === 'schedule' &&
          item.target_id &&
          (opt.field || 'category') === 'category' &&
          item.status === 'pending'
            ? simulateCandidateCategoryDelta(
                item.target_id,
                String(opt.value),
                workspace,
                computed
              )
            : null,
      }));
      const dupInfo = detectDuplicateMarkerWarning(item);
      const highlightCode = getHighlightCodeForItem(item);
      const impactLabel = computePendingItemImpactLabel(item, workspace, computed);
      const isNoteField = NON_DIRECT_APPLY_FIELDS.has(item.field);
      const directDelta =
        item.status === 'pending' && !isNoteField && candidates.length === 0
          ? simulatePendingItemDelta(item, workspace, computed)
          : null;
      const pdfRows = extractPdfDiscrepancyRows(item, workspace, computed);
      const bathOverrideInfo =
        item.status === 'pending'
          ? detectFloorBathOverrideWarning(item, floors, workspace, computed)
          : null;
      const zeroEquipItems =
        item.status === 'pending'
          ? detectZeroValueEquipmentWarning(item, workspace, computed)
          : [];

      let kind: EnrichedPendingItem['kind'] = 'direct';
      if (
        candidates.length > 0 ||
        dupInfo.isDuplicateWarning ||
        item.conflict_with_human ||
        pdfRows.length > 0
      ) {
        kind = 'conflict';
      } else if (isNoteField && !bathOverrideInfo && zeroEquipItems.length === 0) {
        kind = 'note';
      } else if (isNoteField) {
        kind = 'note';
      }

      const typeLabel =
        pdfRows.length > 0
          ? 'PDF 圖表微差'
          : bathOverrideInfo
            ? '浴廁基數核對'
            : zeroEquipItems.length > 0
              ? '0 值設備設定'
              : getHumanFieldLabel(item.scope, item.field, {
                  hasCandidates: candidates.length > 0,
                  isDuplicateWarning: dupInfo.isDuplicateWarning,
                });

      return {
        item,
        stepTarget,
        candidates,
        dupInfo,
        highlightCode,
        impactLabel,
        directDelta,
        pdfRows,
        bathOverrideInfo,
        zeroEquipItems,
        kind,
        typeLabel,
      };
    });
  }, [pendingList, floors, allCategories, workspace, computed]);

  const counts = useMemo(() => {
    let open = 0;
    let conflict = 0;
    let direct = 0;
    let note = 0;
    let resolved = 0;
    for (const ep of enrichedPending) {
      if (ep.item.status === 'pending') {
        open += 1;
        if (ep.kind === 'conflict') conflict += 1;
        else if (ep.kind === 'direct') direct += 1;
        else note += 1;
      } else {
        resolved += 1;
      }
    }
    return { open, conflict, direct, note, resolved };
  }, [enrichedPending]);

  const filteredPending = useMemo(() => {
    return enrichedPending.filter((ep) => {
      if (pendingFilter === 'open') return ep.item.status === 'pending';
      if (pendingFilter === 'conflict') return ep.item.status === 'pending' && ep.kind === 'conflict';
      if (pendingFilter === 'direct') return ep.item.status === 'pending' && ep.kind === 'direct';
      if (pendingFilter === 'note') return ep.item.status === 'pending' && ep.kind === 'note';
      return ep.item.status !== 'pending';
    });
  }, [enrichedPending, pendingFilter]);

  const directOpenIds = useMemo(
    () =>
      enrichedPending
        .filter(
          (ep) =>
            ep.item.status === 'pending' &&
            ep.kind === 'direct' &&
            !NON_DIRECT_APPLY_FIELDS.has(ep.item.field)
        )
        .map((ep) => ep.item.id),
    [enrichedPending]
  );

  const appliedGroups = useMemo(() => buildGroups(appliedList), [appliedList]);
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

  const openAckEditor = (itemId: string) => {
    setAckingItemId(itemId);
    setAckNoteDraft('');
  };

  const confirmAck = (itemId: string) => {
    onAcknowledgePendingItem(itemId, ackNoteDraft.trim() || undefined);
    setAckingItemId(null);
    setAckNoteDraft('');
  };

  const getDraftForItem = (pendingItemId: string, bi: BillingItemConfig): EquipmentDraft => {
    const saved = equipDraftsByItem[pendingItemId]?.[bi.id];
    return saved || getDefaultEquipmentDraft(bi);
  };

  const updateEquipDraft = (
    pendingItemId: string,
    bi: BillingItemConfig,
    patch: Partial<EquipmentDraft>
  ) => {
    setEquipDraftsByItem((prev) => {
      const curGroup = prev[pendingItemId] || {};
      const cur = curGroup[bi.id] || getDefaultEquipmentDraft(bi);
      return {
        ...prev,
        [pendingItemId]: {
          ...curGroup,
          [bi.id]: { ...cur, ...patch },
        },
      };
    });
  };

  const filterPills: Array<{ id: PendingFilterKey; label: string; count: number; tone: string }> = [
    { id: 'open', label: '待處理', count: counts.open, tone: 'amber' },
    { id: 'conflict', label: '衝突 / 需拍板', count: counts.conflict, tone: 'rose' },
    { id: 'direct', label: '一鍵可套用', count: counts.direct, tone: 'emerald' },
    { id: 'note', label: '核對提醒', count: counts.note, tone: 'sky' },
    { id: 'resolved', label: '已處理', count: counts.resolved, tone: 'slate' },
  ];

  const hasUnappliedAdjustments = useMemo(() => {
    if (!bundleMeta?.has_adjustments) return false;
    if (!report) return true;
    if (bundleMeta.adjustments_hash && report.adjustments_hash) {
      return bundleMeta.adjustments_hash !== report.adjustments_hash;
    }
    if (bundleMeta.adjustments_generated_at && report.generated_at) {
      return bundleMeta.adjustments_generated_at !== report.generated_at;
    }
    return false;
  }, [bundleMeta, report]);

  const getFloorName = (floorId?: string) => {
    if (!floorId) return null;
    return floors.find((f) => f.id === floorId)?.name || null;
  };

  const pdfTotalPages =
    bundleMeta?.pdf_schedule?.page_image_count || bundleMeta?.pdf_schedule?.total_pages || 1;
  const canOpenPdfLightbox = Boolean(isEngineOnline && bundleMeta?.pdf_schedule?.has_pdf);

  return (
    <div className="max-w-5xl mx-auto px-2 sm:px-4 py-3 sm:py-5 space-y-3.5">
      {/* Compact Hero Header */}
      <div className="rounded-2xl bg-slate-900/95 border border-cyan-500/35 p-4 shadow-xl space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-400/35 text-[11px] font-extrabold text-cyan-300">
                <Sparkles className="w-3 h-3" />
                AI 預審確認
              </span>
              {report ? (
                counts.open > 0 ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/45 text-[11px] font-extrabold text-amber-200">
                    <AlertTriangle className="w-3 h-3 text-amber-400" />
                    尚有 {counts.open} 項待你處理
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/45 text-[11px] font-extrabold text-emerald-200">
                    <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                    全部項目已處理完成
                  </span>
                )
              ) : (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-800 border border-slate-700 text-[11px] font-bold text-slate-300">
                  尚未套用預審
                </span>
              )}
              {report?.applied_at && (
                <span className="text-[11px] font-mono text-slate-500">
                  {new Date(report.applied_at).toLocaleString('zh-TW', { hour12: false })}
                </span>
              )}
            </div>
            <h1 className="text-lg sm:text-xl font-extrabold text-white truncate">{projectName}</h1>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {hasUnappliedAdjustments && (
              <button
                type="button"
                disabled={!isEngineOnline || busyApplying}
                onClick={onApplyPreReview}
                className="px-3.5 py-2 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-45 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 ring-2 ring-emerald-300/60 shadow-lg shadow-emerald-950/50 transition cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{busyApplying ? '套用中...' : '載入並套用新預審結果 ★'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setToolsOpen((v) => !v)}
              className={`px-3 py-2 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer ${
                toolsOpen
                  ? 'bg-cyan-500/20 border-cyan-400/60 text-cyan-200'
                  : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
              }`}
            >
              <Wrench className="w-3.5 h-3.5" />
              <span>預審工具 / 複製指令</span>
              {toolsOpen ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" />
              )}
            </button>

            <button
              type="button"
              onClick={onEnterWorkspace}
              className="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 shadow-lg shadow-emerald-950/40 transition cursor-pointer"
            >
              <span>進入工作台</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Optional 1-line summary toggle instead of wall of text */}
        {report?.summary_note && (
          <div className="pt-1 border-t border-slate-800/80">
            <button
              type="button"
              onClick={() => setSummaryExpanded((v) => !v)}
              className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-400 hover:text-cyan-300 transition cursor-pointer"
            >
              {summaryExpanded ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" />
              )}
              <span>{summaryExpanded ? '收合 AI 預審總結' : '查看 AI 預審總結'}</span>
            </button>
            {summaryExpanded && (
              <p className="mt-2 text-xs text-slate-300 leading-relaxed whitespace-pre-line rounded-xl bg-slate-950/75 border border-slate-800 p-3">
                {report.summary_note}
              </p>
            )}
          </div>
        )}

        {/* Collapsible Pre-Review Bundle & Prompt Drawer */}
        {toolsOpen && (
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
                  className={`px-3 py-1.5 rounded-xl disabled:opacity-45 text-xs font-extrabold inline-flex items-center gap-1.5 transition cursor-pointer ${
                    hasUnappliedAdjustments
                      ? 'bg-emerald-400 hover:bg-emerald-300 text-slate-950 ring-2 ring-emerald-300/60'
                      : bundleMeta?.has_adjustments && report
                        ? 'bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200'
                        : 'bg-cyan-500 hover:bg-cyan-400 text-slate-950'
                  }`}
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>
                    {busyApplying
                      ? '載入套用中...'
                      : hasUnappliedAdjustments
                        ? '2. 載入並套用新預審結果 ★'
                        : bundleMeta?.has_adjustments && report
                          ? '2. 重新套用預審（保留已處理狀態）'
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
                      {hasUnappliedAdjustments
                        ? '（偵測到新 ai_adjustments.json！）'
                        : bundleMeta.has_adjustments
                          ? '（已套用此份預審結果；重跑會保留已處理狀態）'
                          : ''}
                    </div>
                    <div className="font-mono text-[10px] text-slate-500 truncate max-w-md">
                      {bundleMeta.bundle_dir}
                    </div>
                  </>
                ) : (
                  <div>
                    先點「1. 產生預審包」，複製下方指令貼給 Antigravity，完成後回此頁點「2. 載入並套用」。
                  </div>
                )}
              </div>
            </div>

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
        )}
      </div>

      {/* 3 Clean Top-Level Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 pb-2">
        <button
          type="button"
          onClick={() => setActiveMainTab('pending')}
          className={`px-3.5 py-2 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 border transition cursor-pointer ${
            activeMainTab === 'pending'
              ? 'bg-amber-500/20 border-amber-400/70 text-amber-200 shadow-sm'
              : 'bg-slate-900/70 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
          }`}
        >
          <AlertTriangle className="w-3.5 h-3.5" />
          <span>待你處理</span>
          <span className="px-1.5 py-0.5 rounded-full bg-amber-500/25 text-amber-200 font-mono text-[10px]">
            {counts.open}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveMainTab('applied')}
          className={`px-3.5 py-2 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 border transition cursor-pointer ${
            activeMainTab === 'applied'
              ? 'bg-emerald-500/20 border-emerald-400/70 text-emerald-200 shadow-sm'
              : 'bg-slate-900/70 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
          }`}
        >
          <CheckCircle2 className="w-3.5 h-3.5" />
          <span>AI 已自動調整</span>
          <span className="px-1.5 py-0.5 rounded-full bg-emerald-500/25 text-emerald-200 font-mono text-[10px]">
            {activeAppliedCount}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveMainTab('memory')}
          className={`px-3.5 py-2 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 border transition cursor-pointer ${
            activeMainTab === 'memory'
              ? 'bg-indigo-500/20 border-indigo-400/70 text-indigo-200 shadow-sm'
              : 'bg-slate-900/70 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
          }`}
        >
          <Brain className="w-3.5 h-3.5" />
          <span>習慣記憶庫</span>
          <span className="px-1.5 py-0.5 rounded-full bg-indigo-500/25 text-indigo-200 font-mono text-[10px]">
            {memoryRules.length}
          </span>
        </button>
      </div>

      {/* TAB 1: 待你處理 */}
      {activeMainTab === 'pending' && (
        <div className="space-y-3">
          {/* Quick Filter Pills + Batch Action */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {filterPills.map((pill) => {
                const active = pendingFilter === pill.id;
                const activeClasses: Record<string, string> = {
                  amber: 'bg-amber-400 text-slate-950 border-amber-300',
                  rose: 'bg-rose-500 text-white border-rose-400',
                  emerald: 'bg-emerald-400 text-slate-950 border-emerald-300',
                  sky: 'bg-sky-400 text-slate-950 border-sky-300',
                  slate: 'bg-slate-200 text-slate-950 border-slate-100',
                };
                return (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={() => setPendingFilter(pill.id)}
                    className={`px-2.5 py-1.5 rounded-full border text-[11px] font-extrabold inline-flex items-center gap-1.5 transition cursor-pointer ${
                      active
                        ? activeClasses[pill.tone]
                        : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    <span>{pill.label}</span>
                    <span
                      className={`px-1.5 py-0.2 rounded-full font-mono text-[10px] ${
                        active ? 'bg-slate-950/20' : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {pill.count}
                    </span>
                  </button>
                );
              })}
            </div>

            {pendingFilter !== 'resolved' && directOpenIds.length >= 2 && (
              <button
                type="button"
                onClick={() => onResolvePendingGroup(directOpenIds, 'apply')}
                className="px-3 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-[11px] font-extrabold inline-flex items-center gap-1 transition cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                一鍵套用所有建議（{directOpenIds.length}）
              </button>
            )}
          </div>

          {filteredPending.length === 0 ? (
            <div className="rounded-2xl bg-slate-900/70 border border-slate-800 p-8 text-center space-y-2">
              <CheckCircle2 className="w-7 h-7 text-emerald-400 mx-auto" />
              <div className="text-sm font-bold text-slate-200">
                {pendingFilter === 'open'
                  ? '所有待處理項目皆已核對完成！'
                  : '此分類目前沒有項目'}
              </div>
              {pendingFilter === 'open' && counts.resolved > 0 && (
                <button
                  type="button"
                  onClick={() => setPendingFilter('resolved')}
                  className="mt-1 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold cursor-pointer"
                >
                  檢視已處理項目（{counts.resolved}）
                </button>
              )}
              {pendingFilter === 'open' && !report && (
                <p className="text-xs text-slate-400">
                  請先展開上方「預審工具 / 複製指令」產生預審包或載入結果。
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredPending.map((ep) => {
                const {
                  item,
                  stepTarget,
                  candidates,
                  dupInfo,
                  highlightCode,
                  impactLabel,
                  directDelta,
                  pdfRows,
                  bathOverrideInfo,
                  zeroEquipItems,
                  kind,
                  typeLabel,
                } = ep;
                const isPending = item.status === 'pending';
                const floorName = getFloorName(item.floor_id);
                const isAckEditing = ackingItemId === item.id;
                const directDeltaStr = formatSignedCurrency(directDelta);

                const pdfRowDecisions =
                  item.extra_meta?.pdf_row_decisions &&
                  typeof item.extra_meta.pdf_row_decisions === 'object'
                    ? (item.extra_meta.pdf_row_decisions as Record<string, 'table' | 'elevation'>)
                    : {};
                const allPdfCodes = pdfRows.map((r) => r.code);

                // Feature 5: Find candidate duplicate markers on floor for inline deletion picker
                const dupFloor =
                  dupInfo.isDuplicateWarning && item.floor_id
                    ? floors.find((f) => f.id === item.floor_id)
                    : undefined;
                const dupMarkers = (() => {
                  if (!dupFloor) return [];
                  if (dupInfo.markerIds.length > 0) {
                    const idSet = new Set(dupInfo.markerIds.map((x) => x.toLowerCase()));
                    return dupFloor.markers.filter(
                      (m) => idSet.has(m.id.toLowerCase()) && !m.ignored
                    );
                  }
                  if (dupInfo.code) {
                    const nc = normalizeCode(dupInfo.code);
                    return dupFloor.markers.filter(
                      (m) => !m.ignored && normalizeCode(m.code) === nc
                    );
                  }
                  return [];
                })();

                // Feature 4: Total preview delta for zero-value equipment batch
                const zeroEquipTotalDelta = zeroEquipItems.reduce((sum, bi) => {
                  const d = getDraftForItem(item.id, bi);
                  return sum + simulateEquipmentDraftQtyAndAmount(d, computed).amount;
                }, 0);

                const borderTone = !isPending
                  ? item.status === 'applied'
                    ? 'border-slate-800 border-l-emerald-500/70 opacity-85'
                    : item.status === 'acknowledged'
                      ? 'border-slate-800 border-l-sky-500/70 opacity-85'
                      : 'border-slate-800 border-l-slate-600 opacity-75'
                  : kind === 'conflict'
                    ? 'border-rose-500/40 border-l-rose-500 bg-rose-950/10'
                    : kind === 'direct'
                      ? 'border-amber-500/40 border-l-amber-400 bg-amber-950/10'
                      : 'border-sky-500/35 border-l-sky-400 bg-sky-950/10';

                const typeBadgeTone =
                  kind === 'conflict'
                    ? 'bg-rose-500/20 text-rose-200 border-rose-500/40'
                    : kind === 'direct'
                      ? 'bg-amber-500/20 text-amber-200 border-amber-500/40'
                      : 'bg-sky-500/20 text-sky-200 border-sky-500/40';

                const jumpFloorOpts: PreReviewJumpFloorOptions = {
                  itemId: item.id,
                  targetLabel: item.target_label,
                  highlightCode,
                  ...(dupInfo.isDuplicateWarning && dupInfo.markerIds.length > 0
                    ? { duplicateMarkerIds: dupInfo.markerIds }
                    : {}),
                };

                return (
                  <div
                    key={item.id}
                    className={`rounded-2xl bg-slate-900/95 border border-l-4 p-3.5 sm:p-4 space-y-3 shadow-sm ${borderTone}`}
                  >
                    {/* Header badges + Title */}
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="px-2 py-0.5 rounded-md bg-slate-800 border border-slate-700 text-[10px] font-extrabold text-slate-200">
                          {stepTarget.shortLabel}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-md border text-[10px] font-extrabold ${typeBadgeTone}`}
                        >
                          {typeLabel}
                        </span>
                        {impactLabel && (
                          <span className="px-2 py-0.5 rounded-md bg-cyan-950/70 border border-cyan-500/35 text-[10px] font-mono font-bold text-cyan-200">
                            {impactLabel}
                          </span>
                        )}
                        {item.conflict_with_human && (
                          <span className="px-2 py-0.5 rounded-md bg-rose-500/20 border border-rose-500/40 text-[10px] font-bold text-rose-200">
                            已人工確認保護
                          </span>
                        )}
                        {floorName && !impactLabel?.includes(floorName) && (
                          <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md bg-slate-950 border border-slate-800 text-[10px] font-bold text-slate-400">
                            <MapPin className="w-2.5 h-2.5" />
                            {floorName}
                          </span>
                        )}
                        {item.status === 'applied' && (
                          <span className="ml-auto px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-500/40 text-[10px] font-extrabold text-emerald-300">
                            {item.resolved_value_label
                              ? `已套用：${item.resolved_value_label}`
                              : '已套用建議'}
                          </span>
                        )}
                        {item.status === 'acknowledged' && (
                          <span className="ml-auto px-2 py-0.5 rounded-full bg-sky-500/20 border border-sky-500/40 text-[10px] font-extrabold text-sky-300">
                            已人工確認
                          </span>
                        )}
                        {item.status === 'dismissed' && (
                          <span className="ml-auto px-2 py-0.5 rounded-full bg-slate-800 border border-slate-700 text-[10px] font-bold text-slate-300">
                            已保留原狀
                          </span>
                        )}
                      </div>

                      <h3 className="text-sm font-extrabold text-white leading-snug">
                        {item.target_label}
                      </h3>
                    </div>

                    {/* Concise 2-Row Comparison */}
                    <div className="rounded-xl bg-slate-950/75 border border-slate-800/90 divide-y divide-slate-800/80 text-xs">
                      <div className="px-3 py-2 flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-3">
                        <span className="text-[11px] font-bold text-slate-500 shrink-0 w-14">現況</span>
                        <span className="text-slate-300 break-words">
                          {formatVal(item.current_value)}
                        </span>
                      </div>
                      <div className="px-3 py-2 flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-3">
                        <span className="text-[11px] font-bold text-amber-400/90 shrink-0 w-14">
                          AI 建議
                        </span>
                        <span className="text-amber-200 font-semibold break-words">
                          {formatVal(item.suggested_value)}
                        </span>
                      </div>
                    </div>

                    {item.reason && (
                      <p className="text-[11px] text-slate-400 leading-relaxed">{item.reason}</p>
                    )}

                    {/* Feature 2: Inline PDF Discrepancy Sub-List (W9B / W16 / W16A / W17) */}
                    {isPending && pdfRows.length > 0 && (
                      <div className="rounded-xl bg-slate-950/85 border border-cyan-500/30 p-3 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11px] font-extrabold text-cyan-200">
                            逐號決策（表列 vs 立面尺寸）
                          </span>
                          <button
                            type="button"
                            disabled={!canOpenPdfLightbox}
                            onClick={() => setPdfLightboxOpen(true)}
                            title={
                              canOpenPdfLightbox
                                ? '開啟高解析門窗詳圖 PDF 燈箱'
                                : '需連線至家裡電腦引擎並存在預審包 PDF 預覽'
                            }
                            className="px-2.5 py-1 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 disabled:opacity-40 border border-cyan-400/45 text-cyan-200 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <FileText className="w-3.5 h-3.5" />
                            <span>查看門窗詳圖 PDF</span>
                          </button>
                        </div>

                        <div className="space-y-2">
                          {pdfRows.map((row) => {
                            const decided = pdfRowDecisions[row.code];
                            const elevDeltaStr = formatSignedCurrency(row.elevDeltaAmount);
                            return (
                              <div
                                key={row.code}
                                className="rounded-lg bg-slate-900 border border-slate-800 px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                              >
                                <div className="space-y-0.5 min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="text-xs font-extrabold font-mono text-white">
                                      {row.code}
                                    </span>
                                    {row.markerCount > 0 && (
                                      <span className="px-1.5 py-0.2 rounded bg-slate-800 text-[10px] font-mono text-cyan-200">
                                        影響 {row.markerCount} 樘・{row.floorCount} 層
                                      </span>
                                    )}
                                    <span className="text-[10px] text-slate-400">{row.note}</span>
                                  </div>
                                  <div className="text-[11px] font-mono text-slate-300">
                                    表列{' '}
                                    <span className="text-slate-100">
                                      {row.tableWidthM.toFixed(2)}×{row.tableHeightM.toFixed(2)}m
                                    </span>{' '}
                                    vs 立面{' '}
                                    <span className="text-amber-300 font-bold">
                                      {row.elevWidthM.toFixed(2)}×{row.elevHeightM.toFixed(2)}m
                                    </span>
                                  </div>
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onResolvePdfDiscrepancyRow(
                                        item.id,
                                        row.code,
                                        'table',
                                        { width: row.elevWidthM, height: row.elevHeightM },
                                        allPdfCodes
                                      )
                                    }
                                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                                      decided === 'table'
                                        ? 'bg-sky-500/25 border-sky-400 text-sky-200'
                                        : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                                    }`}
                                  >
                                    {decided === 'table' ? '✓ 已維持表列' : '維持表列'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onResolvePdfDiscrepancyRow(
                                        item.id,
                                        row.code,
                                        'elevation',
                                        { width: row.elevWidthM, height: row.elevHeightM },
                                        allPdfCodes
                                      )
                                    }
                                    className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold border transition cursor-pointer ${
                                      decided === 'elevation'
                                        ? 'bg-emerald-400 border-emerald-300 text-slate-950'
                                        : 'bg-amber-400 hover:bg-amber-300 border-amber-300 text-slate-950'
                                    }`}
                                  >
                                    {decided === 'elevation'
                                      ? '✓ 已改採立面'
                                      : `改採立面${elevDeltaStr ? `（${elevDeltaStr}）` : ''}`}
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Feature 4: Zero-Value Manual Equipment Inline Configurator */}
                    {isPending && zeroEquipItems.length > 0 && (
                      <div className="rounded-xl bg-slate-950/85 border border-indigo-500/35 p-3 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11px] font-extrabold text-indigo-200">
                            逐項設定本包狀態與連動基數（試算不改合約單價）
                          </span>
                          <span className="text-[11px] font-mono text-emerald-300 font-bold">
                            預估合計：+${zeroEquipTotalDelta.toLocaleString('zh-TW')}
                          </span>
                        </div>

                        <div className="space-y-2">
                          {zeroEquipItems.map((bi) => {
                            const draft = getDraftForItem(item.id, bi);
                            const sim = simulateEquipmentDraftQtyAndAmount(draft, computed);
                            return (
                              <div
                                key={bi.id}
                                className={`rounded-lg border p-2.5 space-y-2 ${
                                  draft.isSelf
                                    ? 'bg-slate-900 border-slate-700'
                                    : 'bg-slate-950/70 border-slate-800 opacity-75'
                                }`}
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex items-center gap-2 min-w-0">
                                    <span className="text-xs font-extrabold text-white truncate">
                                      {bi.name}
                                    </span>
                                    <span className="text-[10px] font-mono text-slate-400 shrink-0">
                                      ${bi.unit_price.toLocaleString('zh-TW')}/{bi.unit}
                                    </span>
                                  </div>
                                  <div className="inline-flex rounded-lg border border-slate-700 overflow-hidden shrink-0">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateEquipDraft(item.id, bi, { isSelf: true })
                                      }
                                      className={`px-2.5 py-1 text-[10px] font-extrabold cursor-pointer ${
                                        draft.isSelf
                                          ? 'bg-emerald-400 text-slate-950'
                                          : 'bg-slate-900 text-slate-400 hover:text-slate-200'
                                      }`}
                                    >
                                      本包
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateEquipDraft(item.id, bi, { isSelf: false })
                                      }
                                      className={`px-2.5 py-1 text-[10px] font-extrabold cursor-pointer ${
                                        !draft.isSelf
                                          ? 'bg-slate-600 text-white'
                                          : 'bg-slate-900 text-slate-400 hover:text-slate-200'
                                      }`}
                                    >
                                      非本包
                                    </button>
                                  </div>
                                </div>

                                {draft.isSelf && (
                                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                                    <select
                                      value={draft.link_mode}
                                      aria-label={`${bi.name} 連動基數`}
                                      onChange={(e) =>
                                        updateEquipDraft(item.id, bi, {
                                          link_mode: e.target.value as BlockLinkMode,
                                        })
                                      }
                                      className="rounded-lg bg-slate-950 border border-slate-700 px-2 py-1 text-[11px] font-bold text-slate-200 focus:border-cyan-400 focus:outline-none"
                                    >
                                      {LINK_MODE_OPTIONS.map((opt) => (
                                        <option key={opt.value} value={opt.value}>
                                          {opt.label}
                                        </option>
                                      ))}
                                    </select>

                                    {draft.link_mode === 'manual' ? (
                                      <label className="inline-flex items-center gap-1 text-slate-300">
                                        <span>數量</span>
                                        <input
                                          type="number"
                                          min={0}
                                          step={1}
                                          value={draft.manual_qty}
                                          onChange={(e) =>
                                            updateEquipDraft(item.id, bi, {
                                              manual_qty: Math.max(0, Number(e.target.value) || 0),
                                            })
                                          }
                                          className="w-20 rounded-lg bg-slate-950 border border-slate-700 px-2 py-1 text-[11px] font-mono text-white focus:border-cyan-400 focus:outline-none"
                                        />
                                      </label>
                                    ) : (
                                      <div className="flex flex-wrap items-center gap-1">
                                        {[0.5, 1, 2].map((mult) => (
                                          <button
                                            key={mult}
                                            type="button"
                                            onClick={() =>
                                              updateEquipDraft(item.id, bi, {
                                                base_multiplier: mult,
                                              })
                                            }
                                            className={`px-2 py-1 rounded-md text-[10px] font-mono font-bold border cursor-pointer ${
                                              draft.base_multiplier === mult
                                                ? 'bg-cyan-400 border-cyan-300 text-slate-950'
                                                : 'bg-slate-950 border-slate-700 text-slate-300 hover:border-slate-500'
                                            }`}
                                          >
                                            ×{mult}
                                          </button>
                                        ))}
                                        <input
                                          type="number"
                                          min={0}
                                          step={0.5}
                                          value={draft.base_multiplier}
                                          aria-label={`${bi.name} 自訂倍數`}
                                          onChange={(e) =>
                                            updateEquipDraft(item.id, bi, {
                                              base_multiplier: Math.max(
                                                0,
                                                Number(e.target.value) || 0
                                              ),
                                            })
                                          }
                                          className="w-16 rounded-lg bg-slate-950 border border-slate-700 px-2 py-1 text-[11px] font-mono text-white focus:border-cyan-400 focus:outline-none"
                                        />
                                      </div>
                                    )}

                                    <span className="ml-auto font-mono text-[11px] text-emerald-300 font-bold">
                                      {draft.link_mode === 'manual'
                                        ? `${sim.rawQty} ${bi.unit}`
                                        : `${sim.baseLabel}(${sim.baseCount})×${draft.base_multiplier} = ${sim.rawQty} ${bi.unit}`}
                                      {`｜+$${sim.amount.toLocaleString('zh-TW')}`}
                                    </span>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Feature 5: Duplicate Marker Inline Deletion Picker */}
                    {isPending &&
                      dupInfo.isDuplicateWarning &&
                      dupPickerItemId === item.id && (
                        <div className="rounded-xl bg-rose-950/25 border border-rose-500/40 p-3 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-extrabold text-rose-200">
                              請選擇要排除的重複點位（{dupFloor?.name || '目標樓層'}）：
                            </span>
                            <button
                              type="button"
                              onClick={() => setDupPickerItemId(null)}
                              className="text-[11px] font-bold text-slate-400 hover:text-white cursor-pointer"
                            >
                              收合
                            </button>
                          </div>
                          {dupMarkers.length === 0 ? (
                            <p className="text-xs text-slate-400">
                              目前該層找不到對應的未排除重複點位（可能已在圖面排除）。
                            </p>
                          ) : (
                            <div className="space-y-1.5">
                              {dupMarkers.map((m) => (
                                <div
                                  key={m.id}
                                  className="rounded-lg bg-slate-950/90 border border-slate-800 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                                >
                                  <div className="flex flex-wrap items-center gap-2 font-mono">
                                    <span className="font-extrabold text-white">{m.id}</span>
                                    <span className="px-1.5 py-0.2 rounded bg-slate-800 text-[10px] text-cyan-200">
                                      {m.code}
                                    </span>
                                    <span className="text-[11px] text-slate-400">
                                      戶別：{getEffectiveMarkerUnit(m, dupFloor?.zones || [])}
                                    </span>
                                    <span className="text-[11px] text-slate-500">
                                      ({Math.round(m.x)}, {Math.round(m.y)})
                                    </span>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      onIgnoreDuplicateMarkerInline(
                                        item.id,
                                        dupFloor!.id,
                                        m.id
                                      );
                                      setDupPickerItemId(null);
                                    }}
                                    className="px-2.5 py-1 rounded-lg bg-rose-500 hover:bg-rose-400 text-white text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                    <span>排除此筆</span>
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                    {/* Acknowledged Note Box */}
                    {item.status === 'acknowledged' && item.acknowledged_note && (
                      <div className="rounded-xl bg-sky-950/40 border border-sky-500/35 px-3 py-2 text-[11px] text-sky-200">
                        <span className="font-bold">人工確認備註：</span>
                        {item.acknowledged_note}
                      </div>
                    )}

                    {/* Inline Ack Note Editor */}
                    {isPending && isAckEditing && (
                      <div className="rounded-xl bg-slate-950 border border-sky-500/40 p-2.5 flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                        <input
                          type="text"
                          value={ackNoteDraft}
                          onChange={(e) => setAckNoteDraft(e.target.value)}
                          placeholder="選填備註（例如：已核對圖面無誤、由他包施作）"
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') confirmAck(item.id);
                            if (e.key === 'Escape') setAckingItemId(null);
                          }}
                          autoFocus
                          className="flex-1 rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-sky-400 focus:outline-none"
                        />
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => confirmAck(item.id)}
                            className="px-3 py-1.5 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-extrabold cursor-pointer"
                          >
                            確認完成
                          </button>
                          <button
                            type="button"
                            onClick={() => setAckingItemId(null)}
                            className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold cursor-pointer"
                          >
                            取消
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Bottom Action Row */}
                    <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-800/70">
                      {isPending ? (
                        <>
                          {/* Case A: Conflict with candidate options (e.g. D16 / D15 / D15A) */}
                          {candidates.length > 0 && (
                            <>
                              {candidates.map((opt, idx) => {
                                const dStr = formatSignedCurrency(opt.deltaAmount);
                                return (
                                  <button
                                    key={`${opt.label}_${idx}`}
                                    type="button"
                                    onClick={() => onApplyPendingCandidate(item.id, opt)}
                                    className={`px-3 py-1.5 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 transition cursor-pointer ${
                                      idx === 0
                                        ? 'bg-emerald-400 hover:bg-emerald-300 text-slate-950 shadow-sm'
                                        : idx === 1
                                          ? 'bg-cyan-500 hover:bg-cyan-400 text-slate-950'
                                          : 'bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-100'
                                    }`}
                                  >
                                    <Check className="w-3.5 h-3.5" />
                                    <span>
                                      統一套用：{opt.label}
                                      {dStr ? `（${dStr}）` : ''}
                                    </span>
                                  </button>
                                );
                              })}
                              {item.floor_id && (
                                <button
                                  type="button"
                                  onClick={() => onJumpToFloor(item.floor_id!, jumpFloorOpts)}
                                  className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sky-300 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  <span>看該層圖面</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  onJumpToStep(stepTarget.tab, {
                                    itemId: item.id,
                                    targetLabel: item.target_label,
                                    highlightCode,
                                  })
                                }
                                className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-indigo-200 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Compass className="w-3.5 h-3.5" />
                                <span>前往{stepTarget.shortLabel}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => onResolvePendingItem(item.id, 'dismiss')}
                                className="px-2.5 py-1.5 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-300 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                                <span>保留原狀</span>
                              </button>
                            </>
                          )}

                          {/* Case B: Duplicate marker warning (e.g. B3F D1C) */}
                          {candidates.length === 0 && dupInfo.isDuplicateWarning && (
                            <>
                              {item.floor_id && (
                                <button
                                  type="button"
                                  onClick={() => onJumpToFloor(item.floor_id!, jumpFloorOpts)}
                                  className="px-3 py-1.5 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/50 text-sky-200 text-xs font-extrabold inline-flex items-center gap-1.5 transition cursor-pointer"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  <span>2D 看圖</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => onAcknowledgePendingItem(item.id, '已確認保留為雙門')}
                                className="px-3 py-1.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 transition cursor-pointer"
                              >
                                <Check className="w-3.5 h-3.5" />
                                <span>確認保留為雙門</span>
                              </button>
                              {item.floor_id && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setDupPickerItemId((cur) => (cur === item.id ? null : item.id))
                                  }
                                  className="px-3 py-1.5 rounded-xl bg-rose-500/90 hover:bg-rose-400 text-white text-xs font-extrabold inline-flex items-center gap-1.5 transition cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>刪除重複點位</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => onResolvePendingItem(item.id, 'dismiss')}
                                className="px-2.5 py-1.5 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-300 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                                <span>保留原狀</span>
                              </button>
                            </>
                          )}

                          {/* Case C: Floor bath override Yes/No card (e.g. 1F 無障礙廁所) */}
                          {candidates.length === 0 && !dupInfo.isDuplicateWarning && bathOverrideInfo && (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  onApplyFloorBathOverride(
                                    item.id,
                                    bathOverrideInfo.floorId,
                                    bathOverrideInfo.nextBaths,
                                    bathOverrideInfo.floorName
                                  )
                                }
                                className="px-3 py-1.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 transition cursor-pointer"
                              >
                                <Check className="w-3.5 h-3.5" />
                                <span>
                                  是（本包施作，{bathOverrideInfo.floorName} 改{' '}
                                  {bathOverrideInfo.nextBaths} 間
                                  {formatSignedCurrency(bathOverrideInfo.deltaAmount)
                                    ? `｜${formatSignedCurrency(bathOverrideInfo.deltaAmount)}`
                                    : ''}
                                  ）
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  onAcknowledgePendingItem(item.id, '已確認（非本包施作）')
                                }
                                className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                                <span>否（非本包／不計入）</span>
                              </button>
                              {item.floor_id && (
                                <button
                                  type="button"
                                  onClick={() => onJumpToFloor(item.floor_id!, jumpFloorOpts)}
                                  className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sky-300 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  <span>看該層圖面</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  onJumpToStep(stepTarget.tab, {
                                    itemId: item.id,
                                    targetLabel: item.target_label,
                                    highlightCode,
                                  })
                                }
                                className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-indigo-200 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Compass className="w-3.5 h-3.5" />
                                <span>前往{stepTarget.shortLabel}</span>
                              </button>
                            </>
                          )}

                          {/* Case D: Zero-value equipment batch card */}
                          {candidates.length === 0 &&
                            !dupInfo.isDuplicateWarning &&
                            !bathOverrideInfo &&
                            zeroEquipItems.length > 0 && (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    onApplyZeroEquipmentBatch(
                                      item.id,
                                      zeroEquipItems.map((bi) => {
                                        const d = getDraftForItem(item.id, bi);
                                        return {
                                          billingItemId: bi.id,
                                          name: bi.name,
                                          isSelf: d.isSelf,
                                          link_mode: d.link_mode,
                                          base_multiplier: d.base_multiplier,
                                          manual_qty: d.manual_qty,
                                        };
                                      })
                                    )
                                  }
                                  className="px-3 py-1.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 transition cursor-pointer"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  <span>
                                    一鍵套用以上設備設定（預估 +$
                                    {zeroEquipTotalDelta.toLocaleString('zh-TW')}）
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    onJumpToStep(stepTarget.tab, {
                                      itemId: item.id,
                                      targetLabel: item.target_label,
                                      highlightCode,
                                    })
                                  }
                                  className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-indigo-200 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Compass className="w-3.5 h-3.5" />
                                  <span>前往{stepTarget.shortLabel}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onResolvePendingItem(item.id, 'dismiss')}
                                  className="px-2.5 py-1.5 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-300 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <X className="w-3.5 h-3.5" />
                                  <span>保留原狀</span>
                                </button>
                              </>
                            )}

                          {/* Case E: Direct-apply suggestion */}
                          {candidates.length === 0 &&
                            !dupInfo.isDuplicateWarning &&
                            !bathOverrideInfo &&
                            zeroEquipItems.length === 0 &&
                            !NON_DIRECT_APPLY_FIELDS.has(item.field) && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => onResolvePendingItem(item.id, 'apply')}
                                  className="px-3 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 transition cursor-pointer"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  <span>
                                    套用建議{directDeltaStr ? `（${directDeltaStr}）` : ''}
                                  </span>
                                </button>
                                {item.floor_id && (
                                  <button
                                    type="button"
                                    onClick={() => onJumpToFloor(item.floor_id!, jumpFloorOpts)}
                                    className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sky-300 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <Eye className="w-3.5 h-3.5" />
                                    <span>看該層圖面</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    onJumpToStep(stepTarget.tab, {
                                      itemId: item.id,
                                      targetLabel: item.target_label,
                                      highlightCode,
                                    })
                                  }
                                  className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-indigo-200 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Compass className="w-3.5 h-3.5" />
                                  <span>前往{stepTarget.shortLabel}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onResolvePendingItem(item.id, 'dismiss')}
                                  className="px-2.5 py-1.5 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-300 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <X className="w-3.5 h-3.5" />
                                  <span>保留原狀</span>
                                </button>
                              </>
                            )}

                          {/* Case F: Pure note / bath_parity / PDF discrepancy reminder */}
                          {candidates.length === 0 &&
                            !dupInfo.isDuplicateWarning &&
                            !bathOverrideInfo &&
                            zeroEquipItems.length === 0 &&
                            NON_DIRECT_APPLY_FIELDS.has(item.field) && (
                              <>
                                {!isAckEditing && (
                                  <button
                                    type="button"
                                    onClick={() => openAckEditor(item.id)}
                                    className="px-3 py-1.5 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 transition cursor-pointer"
                                  >
                                    <Check className="w-3.5 h-3.5" />
                                    <span>已人工確認（備註）</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    onJumpToStep(stepTarget.tab, {
                                      itemId: item.id,
                                      targetLabel: item.target_label,
                                      highlightCode,
                                    })
                                  }
                                  className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-indigo-200 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Compass className="w-3.5 h-3.5" />
                                  <span>前往{stepTarget.shortLabel}</span>
                                </button>
                                {item.floor_id && (
                                  <button
                                    type="button"
                                    onClick={() => onJumpToFloor(item.floor_id!, jumpFloorOpts)}
                                    className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sky-300 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <Eye className="w-3.5 h-3.5" />
                                    <span>看該層圖面</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => onResolvePendingItem(item.id, 'dismiss')}
                                  className="px-2.5 py-1.5 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-300 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <X className="w-3.5 h-3.5" />
                                  <span>保留原狀</span>
                                </button>
                              </>
                            )}
                        </>
                      ) : (
                        <>
                          {item.floor_id && (
                            <button
                              type="button"
                              onClick={() => onJumpToFloor(item.floor_id!, jumpFloorOpts)}
                              className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-sky-300 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Eye className="w-3 h-3" />
                              <span>看該層圖面</span>
                            </button>
                          )}
                          {(item.status === 'acknowledged' || item.status === 'dismissed') && (
                            <button
                              type="button"
                              onClick={() => onReopenPendingItem(item.id)}
                              className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Undo2 className="w-3 h-3" />
                              <span>改回待確認</span>
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: AI 已自動調整 */}
      {activeMainTab === 'applied' && (
        <div className="rounded-2xl bg-slate-900/95 border border-slate-800 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h2 className="text-sm font-extrabold text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              AI 已自動調整與已拍板項目（{activeAppliedCount} 筆 / {appliedGroups.length} 組）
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
                                <span className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] font-bold text-slate-300">
                                  {getHumanFieldLabel(chg.scope, chg.field)}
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
                              {chg.reason && (
                                <p className="text-[11px] text-slate-400">{chg.reason}</p>
                              )}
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
      )}

      {/* TAB 3: 習慣記憶庫 */}
      {activeMainTab === 'memory' && (
        <div className="rounded-2xl bg-slate-900/95 border border-indigo-500/30 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 min-w-0">
              <Brain className="w-4 h-4 text-indigo-400 shrink-0" />
              <span className="text-sm font-extrabold text-indigo-200 truncate">
                兩層習慣記憶庫（{memoryRules.length} 條）
              </span>
              {activeQuoteTemplateId && (
                <span className="px-2 py-0.5 rounded-full bg-indigo-500/15 border border-indigo-500/30 text-[10px] font-mono text-indigo-300 hidden sm:inline">
                  範本：{activeQuoteTemplateId}
                </span>
              )}
            </div>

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

          <p className="text-[11px] text-slate-400">
            當你在此頁點擊「還原此筆」或「保留原狀」時，系統會自動將偏好寫入本機{' '}
            <span className="font-mono text-slate-300">review_memory.json</span>
            （區分「全域通用」與「依報價範本分層」），供 Antigravity 下次預審參考。
          </p>

          {memoryRules.length === 0 ? (
            <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-4 text-xs text-slate-500 text-center">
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
                        {rule.action === 'revert' ? '曾還原' : '曾保留原狀'} ·{' '}
                        {getHumanFieldLabel(rule.item_scope, rule.field)}
                        {rule.code ? ` (${rule.code})` : ''}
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

      {/* Feature 2: In-page zoomable PDF Schedule Lightbox */}
      <PreReviewPdfLightbox
        open={pdfLightboxOpen}
        onClose={() => setPdfLightboxOpen(false)}
        engineBaseUrl={engineBaseUrl}
        apiSecret={apiSecret}
        projectId={projectId}
        totalPages={pdfTotalPages}
        title={`${projectName} · 門窗詳圖 PDF`}
      />
    </div>
  );
};
