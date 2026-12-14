import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Blocks,
  BookmarkCheck,
  Calculator,
  Check,
  ChevronDown,
  ChevronUp,
  CloudUpload,
  FolderKanban,
  Plus,
  RefreshCw,
  RotateCcw,
  Sliders,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import {
  QUICK_RESPONSIBILITY_REASONS,
  type BillingItemConfig,
  type BlockDefinition,
  type BlockLinkMode,
  type BuilderTemplate,
  type ComputedBillingRow,
  type ComputedProjectResult,
  type ResponsibilityStatus,
  type SanitaryMode,
  type SpaceBaseOverrides,
} from '../types/project';
import { evaluateBillingItem } from '../utils/calcEngine';
import { getCategoryBadgeClass } from '../utils/categories';
import { BUILTIN_BLOCKS, createBlockBillingItem } from '../utils/demoData';
import { isPublicUnit } from '../utils/geometry';

interface BillingTabProps {
  billingItems: BillingItemConfig[];
  computed: ComputedProjectResult;
  unitsList: string[];
  customCategories?: string[];
  spaceBaseOverrides: SpaceBaseOverrides;
  templates: BuilderTemplate[];
  customBlocks: BlockDefinition[];
  isSavingCloud: boolean;
  isSyncingTemplates: boolean;
  onUpdateSpaceBaseOverrides: (overrides: SpaceBaseOverrides) => void;
  onUpdateBillingItem: (item: BillingItemConfig, saveCloudImmediately?: boolean) => void;
  onAddBillingItem: (item: BillingItemConfig) => void;
  onDeleteBillingItem: (itemId: string) => void;
  onApplyTemplate: (template: BuilderTemplate) => void;
  onSaveAsTemplate: (name: string, description: string) => Promise<void>;
  onCreateCustomBlock: (block: BlockDefinition) => Promise<void>;
  onRefreshTemplates: () => Promise<void>;
}

const RESP_META: Record<
  ResponsibilityStatus,
  { label: string; short: string; badgeClass: string; btnActive: string }
> = {
  self: {
    label: '本包施作',
    short: '🟢 本包施作',
    badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
    btnActive: 'bg-emerald-500 text-slate-950 border-emerald-300 font-extrabold',
  },
  other: {
    label: '他包收尾',
    short: '⚪ 他包收尾',
    badgeClass: 'bg-slate-700/40 text-slate-300 border-slate-600/60',
    btnActive: 'bg-slate-200 text-slate-950 border-white font-extrabold',
  },
  pending: {
    label: '介面待確認',
    short: '🟡 介面待確認',
    badgeClass: 'bg-amber-500/20 text-amber-300 border-amber-500/50',
    btnActive: 'bg-amber-400 text-slate-950 border-amber-200 font-extrabold',
  },
};

export const BillingTab: React.FC<BillingTabProps> = ({
  billingItems,
  computed,
  unitsList,
  customCategories = [],
  spaceBaseOverrides,
  templates,
  customBlocks,
  isSavingCloud,
  isSyncingTemplates,
  onUpdateSpaceBaseOverrides,
  onUpdateBillingItem,
  onAddBillingItem,
  onDeleteBillingItem,
  onApplyTemplate,
  onSaveAsTemplate,
  onCreateCustomBlock,
  onRefreshTemplates,
}) => {
  const [statusFilter, setStatusFilter] = useState<'all' | ResponsibilityStatus>('all');
  const [basesExpanded, setBasesExpanded] = useState(false);

  // Drawers
  const [editingItem, setEditingItem] = useState<BillingItemConfig | null>(null);
  const [showBlocksDrawer, setShowBlocksDrawer] = useState(false);
  const [showTemplatesDrawer, setShowTemplatesDrawer] = useState(false);

  // New custom block form
  const [showNewBlockForm, setShowNewBlockForm] = useState(false);
  const [nbName, setNbName] = useState('');
  const [nbUnit, setNbUnit] = useState('式');
  const [nbPrice, setNbPrice] = useState('500');
  const [nbLinkMode, setNbLinkMode] = useState<BlockLinkMode>('per_unit');
  const [nbMult, setNbMult] = useState('1');
  const [nbResp, setNbResp] = useState<ResponsibilityStatus>('self');

  // New template form
  const [tplName, setTplName] = useState('');
  const [tplDesc, setTplDesc] = useState('');
  const [savingTpl, setSavingTpl] = useState(false);

  const residentialUnits = useMemo(
    () => unitsList.filter((u) => !isPublicUnit(u)),
    [unitsList]
  );

  const computedMap = useMemo(() => {
    const map = new Map<string, ComputedBillingRow>();
    for (const r of computed.billing_items) map.set(r.id, r);
    return map;
  }, [computed.billing_items]);

  const visibleItems = useMemo(() => {
    return billingItems.filter((item) => {
      if (!item.enabled) return false;
      if (statusFilter !== 'all' && item.responsibility !== statusFilter) return false;
      return true;
    });
  }, [billingItems, statusFilter]);

  const allBlocks = useMemo(
    () => [...BUILTIN_BLOCKS, ...customBlocks],
    [customBlocks]
  );

  const activeItemIds = useMemo(
    () => new Set(billingItems.filter((i) => i.enabled).map((i) => i.id)),
    [billingItems]
  );

  // Live preview for the currently edited item inside the bottom drawer
  const draftPreview = useMemo(() => {
    if (!editingItem) return null;
    return evaluateBillingItem(
      editingItem,
      computed.space_bases,
      computed.formula_scope,
      computed.cad_metrics
    );
  }, [editingItem, computed.space_bases, computed.formula_scope, computed.cad_metrics]);

  const { summary, space_bases } = computed;

  const handleCreateCustomBlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nbName.trim()) return;
    const newBlock: BlockDefinition = {
      id: `custom_${Date.now()}`,
      name: nbName.trim(),
      unit: nbUnit.trim() || '式',
      default_price: Math.max(0, Number(nbPrice) || 0),
      default_loss_factor: 1.0,
      link_mode: nbLinkMode,
      base_multiplier: Math.max(0.1, Number(nbMult) || 1),
      manual_qty: nbLinkMode === 'manual' ? Math.max(1, Number(nbMult) || 1) : 1,
      default_responsibility: nbResp,
      default_note: '自訂工項積木',
      is_custom: true,
    };
    await onCreateCustomBlock(newBlock);
    onAddBillingItem(createBlockBillingItem(newBlock));
    setNbName('');
    setShowNewBlockForm(false);
  };

  const handleSaveTemplateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tplName.trim()) return;
    setSavingTpl(true);
    try {
      await onSaveAsTemplate(tplName.trim(), tplDesc.trim() || '從現場案場儲存之建商範本');
      setTplName('');
      setTplDesc('');
    } finally {
      setSavingTpl(false);
    }
  };

  const hasAnyOverride = Object.values(spaceBaseOverrides).some((v) => v != null);

  return (
    <div className="space-y-4 pb-8">
      {/* Dual KPI Total Board */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {/* Confirmed Self Total */}
        <button
          type="button"
          onClick={() => setStatusFilter((prev) => (prev === 'self' ? 'all' : 'self'))}
          className={`text-left rounded-2xl p-4 border transition ${
            statusFilter === 'self'
              ? 'bg-emerald-950/50 border-emerald-400 shadow-lg shadow-emerald-950/40'
              : 'bg-gradient-to-br from-slate-900 to-slate-900/90 border-slate-800 hover:border-emerald-500/40'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span className="font-semibold text-emerald-300">🟢 本包確定總價（未稅）</span>
            <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 font-semibold">
              {summary.self_count} 項
            </span>
          </div>
          <div className="text-3xl sm:text-4xl font-mono font-extrabold text-white tracking-tight mt-1.5">
            ${summary.self_total.toLocaleString()}
          </div>
          <div className="text-[11px] text-slate-400 mt-1 flex items-center justify-between">
            <span>含稅 5%：${summary.self_total_with_tax.toLocaleString()}</span>
            <span className="text-slate-500">
              {statusFilter === 'self' ? '✓ 篩選中（再點顯示全部）' : '點擊只看本包'}
            </span>
          </div>
        </button>

        {/* Pending Interface Warning Card */}
        <button
          type="button"
          onClick={() => setStatusFilter((prev) => (prev === 'pending' ? 'all' : 'pending'))}
          className={`text-left rounded-2xl p-4 border transition ${
            statusFilter === 'pending'
              ? 'bg-amber-950/60 border-amber-400 shadow-lg shadow-amber-950/40'
              : summary.pending_count > 0
                ? 'bg-amber-500/10 border-amber-500/40 hover:border-amber-400'
                : 'bg-slate-900 border-slate-800'
          }`}
        >
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold text-amber-300 flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              介面待確認項目
            </span>
            <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-200 font-bold">
              {summary.pending_count} 項
            </span>
          </div>
          <div className="text-2xl sm:text-3xl font-mono font-extrabold text-amber-200 tracking-tight mt-2">
            預估 ${summary.pending_total.toLocaleString()}
          </div>
          <div className="text-[11px] text-amber-200/75 mt-1 flex items-center justify-between">
            <span>他包收尾：{summary.other_count} 項（${summary.other_total.toLocaleString()}）</span>
            <span className="font-semibold underline">
              {statusFilter === 'pending' ? '返回全部' : '一鍵篩選對焦'}
            </span>
          </div>
        </button>
      </div>

      {/* Collapsible Space Bases Summary Bar */}
      <div className="rounded-2xl bg-slate-900/90 border border-slate-800 overflow-hidden">
        <button
          type="button"
          onClick={() => setBasesExpanded((v) => !v)}
          className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left hover:bg-slate-800/40 transition"
        >
          <div className="flex items-center gap-2 flex-wrap text-xs">
            <span className="font-bold text-slate-300 flex items-center gap-1.5">
              <Sliders className="w-3.5 h-3.5 text-sky-400" />
              空間基數
            </span>
            <span className="px-2 py-0.5 rounded-lg bg-slate-950 border border-slate-800 text-slate-200">
              標準層 <strong className="text-sky-300">{space_bases.standard_floors}</strong>
            </span>
            <span className="px-2 py-0.5 rounded-lg bg-slate-950 border border-slate-800 text-slate-200">
              總戶數 <strong className="text-sky-300">{space_bases.total_units}</strong>
            </span>
            <span className="px-2 py-0.5 rounded-lg bg-slate-950 border border-slate-800 text-slate-200">
              總浴廁 <strong className="text-cyan-300">{space_bases.total_baths}</strong>
            </span>
            <span className="px-2 py-0.5 rounded-lg bg-slate-950 border border-slate-800 text-slate-200">
              總廚房 <strong className="text-emerald-300">{space_bases.total_kitchens}</strong>
            </span>
            {hasAnyOverride && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 font-bold">
                已手動覆寫
              </span>
            )}
          </div>
          {basesExpanded ? (
            <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
          )}
        </button>

        {basesExpanded && (
          <div className="px-4 pb-4 pt-2 border-t border-slate-800 bg-slate-950/60 space-y-3">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>點擊數值可手動覆寫基數（留空則依 CAD 與分戶結果自動計算）</span>
              {hasAnyOverride && (
                <button
                  type="button"
                  onClick={() => onUpdateSpaceBaseOverrides({})}
                  className="inline-flex items-center gap-1 text-sky-400 hover:underline"
                >
                  <RotateCcw className="w-3 h-3" />
                  全部還原自動
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {(
                [
                  {
                    key: 'standard_floors',
                    label: '標準層數',
                    auto: space_bases.auto_values.standard_floors,
                    cur: space_bases.standard_floors,
                  },
                  {
                    key: 'total_units',
                    label: '總戶數',
                    auto: space_bases.auto_values.total_units,
                    cur: space_bases.total_units,
                  },
                  {
                    key: 'total_baths',
                    label: '總浴廁數',
                    auto: space_bases.auto_values.total_baths,
                    cur: space_bases.total_baths,
                  },
                  {
                    key: 'total_kitchens',
                    label: '總廚房數',
                    auto: space_bases.auto_values.total_kitchens,
                    cur: space_bases.total_kitchens,
                  },
                ] as const
              ).map((field) => {
                const overridden = spaceBaseOverrides[field.key] != null;
                return (
                  <div
                    key={field.key}
                    className={`rounded-xl p-2.5 border ${
                      overridden
                        ? 'bg-amber-500/10 border-amber-500/40'
                        : 'bg-slate-900 border-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
                      <span>{field.label}</span>
                      <span className="text-[10px] text-slate-500">自動:{field.auto}</span>
                    </div>
                    <input
                      type="number"
                      min="0"
                      value={overridden ? String(spaceBaseOverrides[field.key]) : ''}
                      placeholder={String(field.cur)}
                      onChange={(e) => {
                        const raw = e.target.value;
                        onUpdateSpaceBaseOverrides({
                          ...spaceBaseOverrides,
                          [field.key]: raw === '' ? null : Math.max(0, parseInt(raw, 10) || 0),
                        });
                      }}
                      className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-sm font-mono font-bold text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
                    />
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Action Bar: Filter Pills + Blocks Library & Cloud Templates Buttons */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {(
            [
              { id: 'all', label: `全部 (${computed.billing_items.length})` },
              { id: 'self', label: `🟢 本包 (${summary.self_count})` },
              { id: 'pending', label: `🟡 待確認 (${summary.pending_count})` },
              { id: 'other', label: `⚪ 他包 (${summary.other_count})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-bold border transition ${
                statusFilter === tab.id
                  ? 'bg-sky-500 text-slate-950 border-sky-400'
                  : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          <button
            type="button"
            onClick={() => setShowBlocksDrawer(true)}
            className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-sky-300 text-xs font-bold transition"
          >
            <Blocks className="w-4 h-4" />
            ＋ 工項積木庫
          </button>
          <button
            type="button"
            onClick={() => setShowTemplatesDrawer(true)}
            className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-violet-500/15 hover:bg-violet-500/25 border border-violet-500/40 text-violet-300 text-xs font-bold transition"
          >
            <FolderKanban className="w-4 h-4" />
            雲端建商範本
          </button>
        </div>
      </div>

      {/* Billing Item Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {visibleItems.map((item) => {
          const row = computedMap.get(item.id);
          if (!row) return null;
          const resp = RESP_META[item.responsibility];

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setEditingItem(structuredClone(item))}
              className={`text-left rounded-2xl p-4 border transition hover:border-sky-500/60 active:scale-[0.995] flex flex-col justify-between gap-3 ${
                item.responsibility === 'pending'
                  ? 'bg-amber-950/20 border-amber-500/45'
                  : item.responsibility === 'other'
                    ? 'bg-slate-900/50 border-slate-800/80 opacity-85'
                    : 'bg-slate-900/90 border-slate-800'
              }`}
            >
              <div className="space-y-1.5 w-full">
                <div className="flex items-start justify-between gap-2">
                  <div className="font-bold text-sm text-white leading-snug flex items-center gap-1.5 flex-wrap">
                    <span>{item.name}</span>
                    {item.kind === 'cad_custom_category' && item.custom_category_name && (
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${getCategoryBadgeClass(
                          item.custom_category_name,
                          customCategories
                        )}`}
                      >
                        自訂分類 ·{' '}
                        {computed.cad_metrics.custom_category_metrics?.[
                          item.custom_category_name
                        ]?.qty ?? 0}{' '}
                        樘
                      </span>
                    )}
                  </div>
                  <span
                    className={`shrink-0 text-[10px] font-bold px-2 py-0.5 rounded-full border ${resp.badgeClass}`}
                  >
                    {resp.short}
                  </span>
                </div>

                {row.formula_error ? (
                  <div className="text-xs text-rose-400">⚠️ 公式錯誤：{row.formula_error}</div>
                ) : (
                  <div className="flex items-baseline justify-between gap-2 pt-1">
                    <div className="text-xs text-slate-400 flex items-center gap-2 flex-wrap">
                      <span>
                        <strong className="text-slate-100 font-mono text-sm">
                          {row.effective_qty.toLocaleString()}
                        </strong>{' '}
                        {row.unit}
                      </span>
                      {row.loss_factor !== 1 && (
                        <span className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] text-sky-300 font-mono">
                          損耗×{row.loss_factor}
                        </span>
                      )}
                      <span className="text-slate-500">×</span>
                      <span className="font-mono text-slate-300">
                        ${row.unit_price.toLocaleString()}/{row.unit}
                      </span>
                    </div>

                    <div
                      className={`font-mono text-lg font-extrabold shrink-0 ${
                        item.responsibility === 'self'
                          ? 'text-emerald-300'
                          : item.responsibility === 'pending'
                            ? 'text-amber-300'
                            : 'text-slate-400 line-through'
                      }`}
                    >
                      ${row.amount.toLocaleString()}
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800/80 text-[11px] text-slate-400 w-full">
                <span className="truncate">
                  {item.note ? `備註：${item.note}` : '點擊卡片編輯公式、單價與責任介面'}
                </span>
                <span className="shrink-0 text-[10px] px-1.5 py-0.5 rounded bg-slate-950 text-slate-500">
                  {item.category_group}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {visibleItems.length === 0 && (
        <div className="rounded-2xl border border-dashed border-slate-800 p-10 text-center text-sm text-slate-500">
          此篩選條件下目前沒有工項
        </div>
      )}

      {/* ================================================================ */}
      {/* BOTTOM EDIT DRAWER FOR SELECTED BILLING ITEM                      */}
      {/* ================================================================ */}
      {editingItem && draftPreview && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setEditingItem(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-xl rounded-t-3xl sm:rounded-2xl bg-slate-900 border-t sm:border border-slate-700 shadow-2xl max-h-[92vh] flex flex-col overflow-hidden"
          >
            {/* Drawer Header */}
            <div className="px-5 py-4 border-b border-slate-800 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[11px] text-sky-400 font-semibold">
                  {editingItem.category_group} · 現場即時試算編輯
                </div>
                <input
                  value={editingItem.name}
                  onChange={(e) =>
                    setEditingItem({ ...editingItem, name: e.target.value })
                  }
                  className="mt-0.5 w-full bg-transparent text-base font-extrabold text-white focus:outline-none focus:border-b focus:border-sky-400"
                />
              </div>
              <button
                type="button"
                onClick={() => setEditingItem(null)}
                className="p-2 rounded-xl bg-slate-800 text-slate-400 hover:text-white shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Live Preview Banner */}
            <div className="px-5 py-3 bg-slate-950/90 border-b border-slate-800 flex items-center justify-between gap-2">
              <div className="text-xs text-slate-400">
                實作數量：
                <strong className="text-white font-mono text-sm ml-1">
                  {draftPreview.effective_qty.toLocaleString()} {editingItem.unit}
                </strong>
                {editingItem.loss_factor !== 1 && (
                  <span className="ml-1.5 text-[11px] text-slate-500">
                    (淨量 {draftPreview.raw_qty} × {editingItem.loss_factor})
                  </span>
                )}
              </div>
              <div className="font-mono text-xl font-extrabold text-emerald-300">
                ${draftPreview.amount.toLocaleString()}
              </div>
            </div>

            {/* Drawer Scroll Body */}
            <div className="p-5 space-y-5 overflow-y-auto flex-1">
              {/* 1. Responsibility Switch + Quick Reasons */}
              <div className="space-y-2.5">
                <label className="text-xs font-bold text-slate-300">責任介面狀態</label>
                <div className="grid grid-cols-3 gap-2">
                  {(['self', 'other', 'pending'] as ResponsibilityStatus[]).map((st) => {
                    const active = editingItem.responsibility === st;
                    return (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setEditingItem({ ...editingItem, responsibility: st })}
                        className={`py-2.5 px-2 rounded-xl text-xs border transition ${
                          active
                            ? RESP_META[st].btnActive
                            : 'bg-slate-950 text-slate-400 border-slate-800 hover:text-white'
                        }`}
                      >
                        {RESP_META[st].short}
                      </button>
                    );
                  })}
                </div>

                {/* Quick Reason Tags */}
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {QUICK_RESPONSIBILITY_REASONS.map((reason) => (
                    <button
                      key={reason}
                      type="button"
                      onClick={() => setEditingItem({ ...editingItem, note: reason })}
                      className={`px-2.5 py-1 rounded-full text-[11px] border transition ${
                        editingItem.note === reason
                          ? 'bg-sky-500/20 border-sky-400 text-sky-200 font-semibold'
                          : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {reason}
                    </button>
                  ))}
                </div>

                <input
                  type="text"
                  value={editingItem.note}
                  onChange={(e) => setEditingItem({ ...editingItem, note: e.target.value })}
                  placeholder="輸入自訂介面備註..."
                  className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3.5 py-2 text-xs text-slate-100 placeholder:text-slate-600 focus:border-sky-400 focus:outline-none"
                />
              </div>

              {/* 2. Price, Loss Factor & Unit */}
              <div className="grid grid-cols-3 gap-2.5">
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-400">單價 ($)</label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={editingItem.unit_price}
                    onChange={(e) =>
                      setEditingItem({
                        ...editingItem,
                        unit_price: Math.max(0, Number(e.target.value) || 0),
                      })
                    }
                    className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm font-mono font-bold text-white focus:border-sky-400 focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-400">損耗係數</label>
                  <input
                    type="number"
                    min="0.1"
                    step="0.01"
                    value={editingItem.loss_factor}
                    onChange={(e) =>
                      setEditingItem({
                        ...editingItem,
                        loss_factor: Math.max(0.1, Number(e.target.value) || 1),
                      })
                    }
                    className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm font-mono font-bold text-white focus:border-sky-400 focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-400">單位</label>
                  <input
                    type="text"
                    value={editingItem.unit}
                    onChange={(e) => setEditingItem({ ...editingItem, unit: e.target.value })}
                    className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm font-bold text-white focus:border-sky-400 focus:outline-none"
                  />
                </div>
              </div>

              {/* 3A. Dedicated Exhaust Hood Configurator */}
              {editingItem.kind === 'exhaust_hood' && editingItem.exhaust_config && (
                <div className="rounded-2xl bg-slate-950 border border-sky-500/30 p-3.5 space-y-3">
                  <div className="text-xs font-bold text-sky-300">排煙罩專屬配料模式</div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {(
                      [
                        {
                          key: 'toilet_exhaust',
                          label: '廁所排氣',
                          sub: `+${space_bases.total_baths} 處`,
                        },
                        {
                          key: 'range_hood',
                          label: '抽油煙機',
                          sub: `+${space_bases.total_kitchens} 處`,
                        },
                        {
                          key: 'water_heater',
                          label: '熱水器強排',
                          sub: `+${space_bases.total_units} 處`,
                        },
                      ] as const
                    ).map((opt) => {
                      const checked = editingItem.exhaust_config![opt.key];
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() =>
                            setEditingItem({
                              ...editingItem,
                              exhaust_config: {
                                ...editingItem.exhaust_config!,
                                [opt.key]: !checked,
                              },
                            })
                          }
                          className={`p-2.5 rounded-xl border text-left transition ${
                            checked
                              ? 'bg-sky-500/15 border-sky-400 text-sky-200'
                              : 'bg-slate-900 border-slate-800 text-slate-500'
                          }`}
                        >
                          <div className="flex items-center justify-between text-xs font-bold">
                            <span>{opt.label}</span>
                            <span>{checked ? '✓' : '—'}</span>
                          </div>
                          <div className="text-[11px] opacity-80 mt-0.5">{opt.sub}</div>
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className="text-xs text-slate-300">1F 公設／店面補數</span>
                    <input
                      type="number"
                      value={editingItem.exhaust_config.floor1_extra}
                      onChange={(e) =>
                        setEditingItem({
                          ...editingItem,
                          exhaust_config: {
                            ...editingItem.exhaust_config!,
                            floor1_extra: parseInt(e.target.value, 10) || 0,
                          },
                        })
                      }
                      className="w-24 text-center rounded-lg bg-slate-900 border border-slate-700 py-1.5 text-sm font-mono font-bold text-white"
                    />
                  </div>

                  {/* Per-unit fine adjustment */}
                  <div className="space-y-1.5 pt-1 border-t border-slate-800">
                    <div className="text-[11px] text-slate-400">
                      各戶微調（單標準層每戶增減數 × {space_bases.standard_floors} 層）
                    </div>
                    <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5">
                      {residentialUnits.map((u) => {
                        const val = editingItem.exhaust_config!.per_unit_adjust?.[u] ?? 0;
                        return (
                          <div
                            key={u}
                            className="flex items-center justify-between rounded-lg bg-slate-900 border border-slate-800 px-2 py-1"
                          >
                            <span className="text-[11px] font-mono font-bold text-slate-300">
                              {u}
                            </span>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() =>
                                  setEditingItem({
                                    ...editingItem,
                                    exhaust_config: {
                                      ...editingItem.exhaust_config!,
                                      per_unit_adjust: {
                                        ...editingItem.exhaust_config!.per_unit_adjust,
                                        [u]: val - 1,
                                      },
                                    },
                                  })
                                }
                                className="w-5 h-5 rounded bg-slate-800 text-xs text-slate-200"
                              >
                                -
                              </button>
                              <span className="w-5 text-center font-mono text-xs font-bold text-sky-300">
                                {val > 0 ? `+${val}` : val}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  setEditingItem({
                                    ...editingItem,
                                    exhaust_config: {
                                      ...editingItem.exhaust_config!,
                                      per_unit_adjust: {
                                        ...editingItem.exhaust_config!.per_unit_adjust,
                                        [u]: val + 1,
                                      },
                                    },
                                  })
                                }
                                className="w-5 h-5 rounded bg-slate-800 text-xs text-slate-200"
                              >
                                +
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {/* 3B. Dedicated Toilet Base / Undermount Basin 4-Segment Configurator */}
              {(editingItem.kind === 'toilet_base' ||
                editingItem.kind === 'undermount_basin') &&
                editingItem.sanitary_config && (
                  <div className="rounded-2xl bg-slate-950 border border-cyan-500/30 p-3.5 space-y-3">
                    <div className="text-xs font-bold text-cyan-300">衛浴配料連動模式（四段切換）</div>

                    <div className="grid grid-cols-2 gap-2">
                      {(
                        [
                          { id: 'all_dry', label: `全乾式 (=總浴廁 ${space_bases.total_baths})` },
                          { id: 'master_only', label: `僅主浴 (=總戶數 ${space_bases.total_units})` },
                          { id: 'per_unit', label: '各戶自訂數量' },
                          { id: 'manual', label: '手動輸入總數' },
                        ] as { id: SanitaryMode; label: string }[]
                      ).map((m) => {
                        const active = editingItem.sanitary_config!.mode === m.id;
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() =>
                              setEditingItem({
                                ...editingItem,
                                sanitary_config: {
                                  ...editingItem.sanitary_config!,
                                  mode: m.id,
                                },
                              })
                            }
                            className={`py-2 px-2.5 rounded-xl text-xs font-bold border text-left transition ${
                              active
                                ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
                                : 'bg-slate-900 border-slate-800 text-slate-400'
                            }`}
                          >
                            {m.label}
                          </button>
                        );
                      })}
                    </div>

                    {editingItem.sanitary_config.mode === 'per_unit' && (
                      <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5 pt-1">
                        {residentialUnits.map((u) => {
                          const val =
                            editingItem.sanitary_config!.per_unit_counts?.[u] ??
                            space_bases.unit_bath_distribution[u] ??
                            1;
                          return (
                            <div
                              key={u}
                              className="flex items-center justify-between rounded-lg bg-slate-900 border border-slate-800 px-2 py-1"
                            >
                              <span className="text-[11px] font-mono font-bold text-slate-300">
                                {u}
                              </span>
                              <input
                                type="number"
                                min="0"
                                value={val}
                                onChange={(e) =>
                                  setEditingItem({
                                    ...editingItem,
                                    sanitary_config: {
                                      ...editingItem.sanitary_config!,
                                      per_unit_counts: {
                                        ...editingItem.sanitary_config!.per_unit_counts,
                                        [u]: Math.max(0, parseInt(e.target.value, 10) || 0),
                                      },
                                    },
                                  })
                                }
                                className="w-10 text-center rounded bg-slate-950 border border-slate-700 text-xs font-mono text-white py-0.5"
                              />
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {editingItem.sanitary_config.mode === 'manual' && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs text-slate-300">手動總數量</span>
                        <input
                          type="number"
                          min="0"
                          value={editingItem.sanitary_config.manual_qty}
                          onChange={(e) =>
                            setEditingItem({
                              ...editingItem,
                              sanitary_config: {
                                ...editingItem.sanitary_config!,
                                manual_qty: Math.max(0, Number(e.target.value) || 0),
                              },
                            })
                          }
                          className="w-28 text-center rounded-lg bg-slate-900 border border-slate-700 py-1.5 text-sm font-mono font-bold text-white"
                        />
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-800">
                      <span className="text-xs text-slate-300">1F 公廁增減數</span>
                      <input
                        type="number"
                        value={editingItem.sanitary_config.floor1_delta}
                        onChange={(e) =>
                          setEditingItem({
                            ...editingItem,
                            sanitary_config: {
                              ...editingItem.sanitary_config!,
                              floor1_delta: parseInt(e.target.value, 10) || 0,
                            },
                          })
                        }
                        className="w-24 text-center rounded-lg bg-slate-900 border border-slate-700 py-1.5 text-sm font-mono font-bold text-white"
                      />
                    </div>
                  </div>
                )}

              {/* 3C. Block Link Mode Configurator */}
              {editingItem.kind === 'block' && (
                <div className="rounded-2xl bg-slate-950 border border-slate-800 p-3.5 space-y-3">
                  <div className="text-xs font-bold text-slate-200">積木連動模式</div>
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={editingItem.link_mode || 'manual'}
                      onChange={(e) =>
                        setEditingItem({
                          ...editingItem,
                          link_mode: e.target.value as BlockLinkMode,
                        })
                      }
                      className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-slate-100"
                    >
                      <option value="manual">手動輸入數量</option>
                      <option value="per_unit">連動總戶數 ({space_bases.total_units})</option>
                      <option value="per_bath">連動總浴廁數 ({space_bases.total_baths})</option>
                      <option value="per_kitchen">連動總廚房數 ({space_bases.total_kitchens})</option>
                      <option value="per_floor">
                        連動總樓層數 ({computed.cad_metrics.active_floors_total_mult})
                      </option>
                      <option value="formula">自訂 mathjs 公式</option>
                    </select>

                    {editingItem.link_mode === 'manual' ? (
                      <input
                        type="number"
                        step="0.5"
                        min="0"
                        value={editingItem.manual_qty ?? 0}
                        onChange={(e) =>
                          setEditingItem({
                            ...editingItem,
                            manual_qty: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                        placeholder="手動數量"
                        className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs font-mono font-bold text-white"
                      />
                    ) : editingItem.link_mode !== 'formula' ? (
                      <input
                        type="number"
                        step="0.1"
                        min="0"
                        value={editingItem.base_multiplier ?? 1}
                        onChange={(e) =>
                          setEditingItem({
                            ...editingItem,
                            base_multiplier: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                        placeholder="係數"
                        className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs font-mono font-bold text-white"
                      />
                    ) : null}
                  </div>
                </div>
              )}

              {/* 4. Formula Editor (CAD items & formula blocks) */}
              {(editingItem.kind.startsWith('cad_') ||
                (editingItem.kind === 'block' && editingItem.link_mode === 'formula')) && (
                <div className="rounded-2xl bg-slate-950 border border-slate-800 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                      <Calculator className="w-3.5 h-3.5 text-sky-400" />
                      動態計算公式（mathjs）
                    </label>
                    {draftPreview.formula_error && (
                      <span className="text-[11px] text-rose-400">
                        {draftPreview.formula_error}
                      </span>
                    )}
                  </div>

                  <input
                    type="text"
                    value={editingItem.formula}
                    onChange={(e) =>
                      setEditingItem({ ...editingItem, formula: e.target.value })
                    }
                    className="w-full rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 font-mono text-xs text-sky-200 focus:border-sky-400 focus:outline-none"
                  />

                  {/* Quick Formula Presets */}
                  {editingItem.kind === 'cad_alum_silicone' && (
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setEditingItem({ ...editingItem, formula: 'alum_exterior_m' })
                        }
                        className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] text-slate-300"
                      >
                        切換「單面外框」
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setEditingItem({
                            ...editingItem,
                            formula: 'alum_exterior_m + alum_interior_m',
                          })
                        }
                        className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] text-sky-300"
                      >
                        切換「雙面（外框＋室內側）」
                      </button>
                    </div>
                  )}

                  {editingItem.kind === 'cad_alum_peel' && (
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => setEditingItem({ ...editingItem, formula: 'alum_cai' })}
                        className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] text-sky-300"
                      >
                        標準才數 (alum_cai)
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setEditingItem({
                            ...editingItem,
                            formula: 'alum_area_m2 * 10.89 * 1.1',
                          })
                        }
                        className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] text-slate-300"
                      >
                        面積×10.89×1.1
                      </button>
                    </div>
                  )}

                  {editingItem.kind === 'cad_custom_category' &&
                    editingItem.custom_category_name && (
                      <div className="space-y-2">
                        {(() => {
                          const cm = computed.cad_metrics.custom_category_metrics?.[
                            editingItem.custom_category_name!
                          ];
                          return (
                            <div className="text-[11px] text-slate-300 bg-slate-900 rounded-lg px-2.5 py-1.5 border border-slate-800 flex flex-wrap gap-x-3 gap-y-1">
                              <span>
                                總數：<strong className="text-sky-300 font-mono">{cm?.qty ?? 0}</strong> 樘
                              </span>
                              <span>
                                外框：<strong className="text-slate-100 font-mono">{cm?.exterior_m ?? 0}</strong> M
                              </span>
                              <span>
                                室內側：<strong className="text-teal-300 font-mono">{cm?.interior_m ?? 0}</strong> M
                              </span>
                              <span>
                                合計：<strong className="text-emerald-300 font-mono">{cm?.total_m ?? 0}</strong> M
                              </span>
                            </div>
                          );
                        })()}
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setEditingItem({ ...editingItem, formula: 'cat_m', unit: 'M' })
                            }
                            className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] text-sky-300"
                          >
                            含室內側總米數 (cat_m)
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setEditingItem({ ...editingItem, formula: 'cat_ext_m', unit: 'M' })
                            }
                            className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] text-slate-300"
                          >
                            單面外框米數 (cat_ext_m)
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setEditingItem({ ...editingItem, formula: 'cat_cnt', unit: '樘' })
                            }
                            className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] text-slate-300"
                          >
                            依樘數計價 (cat_cnt)
                          </button>
                        </div>
                      </div>
                    )}

                  <div className="text-[10px] text-slate-500 font-mono leading-relaxed">
                    可用變數：alum_exterior_m, alum_interior_m, alum_area_m2, alum_cai,
                    bath_kitchen_m, entry_door_m, fire_door_m, wood_door_cnt, total_units,
                    total_baths, total_kitchens
                  </div>
                </div>
              )}

              {/* Delete option for modular blocks */}
              {editingItem.kind === 'block' && (
                <button
                  type="button"
                  onClick={() => {
                    onDeleteBillingItem(editingItem.id);
                    setEditingItem(null);
                  }}
                  className="inline-flex items-center gap-1.5 text-xs text-rose-400 hover:text-rose-300"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  從本案移除此積木工項
                </button>
              )}
            </div>

            {/* Bottom Dual Action Buttons */}
            <div className="p-4 border-t border-slate-800 bg-slate-950/95 grid grid-cols-1 sm:grid-cols-2 gap-2.5 safe-bottom">
              <button
                type="button"
                onClick={() => {
                  onUpdateBillingItem(editingItem, false);
                  setEditingItem(null);
                }}
                className="py-3 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 font-bold text-xs flex items-center justify-center gap-1.5 transition"
              >
                <Check className="w-4 h-4 text-sky-400" />
                套用變更（暫存）
              </button>
              <button
                type="button"
                disabled={isSavingCloud}
                onClick={() => {
                  onUpdateBillingItem(editingItem, true);
                  setEditingItem(null);
                }}
                className="py-3 px-4 rounded-xl bg-gradient-to-r from-sky-500 to-cyan-400 hover:from-sky-400 hover:to-cyan-300 disabled:opacity-50 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-1.5 shadow-lg shadow-sky-950/50 transition"
              >
                <Zap className="w-4 h-4" />
                ⚡ 直接儲存並同步試算表
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================ */}
      {/* BLOCKS LIBRARY DRAWER (＋ 工項積木庫)                             */}
      {/* ================================================================ */}
      {showBlocksDrawer && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setShowBlocksDrawer(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-xl rounded-t-3xl sm:rounded-2xl bg-slate-900 border border-slate-700 max-h-[90vh] flex flex-col overflow-hidden shadow-2xl"
          >
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <Blocks className="w-4 h-4 text-sky-400" />
                  工項積木庫
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  一鍵加入常用矽利康選配工項，或建立雲端同步的自訂新積木
                </p>
              </div>
              <button
                onClick={() => setShowBlocksDrawer(false)}
                className="p-2 rounded-xl bg-slate-800 text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3 overflow-y-auto flex-1">
              {/* Toggle Custom Block Creator */}
              <button
                type="button"
                onClick={() => setShowNewBlockForm((v) => !v)}
                className="w-full py-2.5 px-4 rounded-xl border border-dashed border-sky-500/50 bg-sky-500/10 hover:bg-sky-500/15 text-sky-300 text-xs font-bold flex items-center justify-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                {showNewBlockForm ? '收合自訂積木表單' : '建立自訂新積木（同步至雲端積木庫）'}
              </button>

              {showNewBlockForm && (
                <form
                  onSubmit={handleCreateCustomBlockSubmit}
                  className="rounded-2xl bg-slate-950 border border-sky-500/40 p-4 space-y-3"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <input
                      required
                      value={nbName}
                      onChange={(e) => setNbName(e.target.value)}
                      placeholder="積木名稱（如 石材檯面收邊）"
                      className="sm:col-span-2 rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white"
                    />
                    <input
                      value={nbUnit}
                      onChange={(e) => setNbUnit(e.target.value)}
                      placeholder="單位 (式/戶/M)"
                      className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white"
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <input
                      type="number"
                      min="0"
                      value={nbPrice}
                      onChange={(e) => setNbPrice(e.target.value)}
                      placeholder="單價"
                      className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white"
                    />
                    <select
                      value={nbLinkMode}
                      onChange={(e) => setNbLinkMode(e.target.value as BlockLinkMode)}
                      className="rounded-xl bg-slate-900 border border-slate-700 px-2 py-2 text-xs text-white"
                    >
                      <option value="per_unit">依總戶數</option>
                      <option value="per_bath">依總浴廁</option>
                      <option value="per_kitchen">依總廚房</option>
                      <option value="per_floor">依總樓層</option>
                      <option value="manual">手動輸入</option>
                    </select>
                    <input
                      type="number"
                      step="0.5"
                      min="0.1"
                      value={nbMult}
                      onChange={(e) => setNbMult(e.target.value)}
                      placeholder={nbLinkMode === 'manual' ? '數量' : '倍率'}
                      className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <select
                      value={nbResp}
                      onChange={(e) => setNbResp(e.target.value as ResponsibilityStatus)}
                      className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs text-white"
                    >
                      <option value="self">🟢 本包施作</option>
                      <option value="pending">🟡 介面待確認</option>
                      <option value="other">⚪ 他包收尾</option>
                    </select>
                    <button
                      type="submit"
                      className="px-4 py-2 rounded-xl bg-sky-500 text-slate-950 font-extrabold text-xs"
                    >
                      儲存並加入本案
                    </button>
                  </div>
                </form>
              )}

              {/* Blocks List */}
              <div className="space-y-2">
                {allBlocks.map((blk) => {
                  const billId = blk.id.startsWith('bill_') ? blk.id : `bill_${blk.id}`;
                  const exists = activeItemIds.has(billId);
                  return (
                    <div
                      key={blk.id}
                      className="rounded-xl bg-slate-950 border border-slate-800 p-3 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-sm font-bold text-slate-100">{blk.name}</span>
                          {blk.is_custom && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-300">
                              自訂
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5">
                          預設 ${blk.default_price}/{blk.unit} · {blk.default_note}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const newItem = createBlockBillingItem(blk);
                          if (exists) {
                            // Add an extra numbered copy if user explicitly taps again
                            newItem.id = `${billId}_${Date.now().toString(36).slice(-4)}`;
                          }
                          onAddBillingItem(newItem);
                          setShowBlocksDrawer(false);
                        }}
                        className={`shrink-0 px-3 py-2 rounded-xl text-xs font-bold transition ${
                          exists
                            ? 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                            : 'bg-sky-500 hover:bg-sky-400 text-slate-950'
                        }`}
                      >
                        {exists ? '再加一項' : '＋ 加入'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================ */}
      {/* CLOUD BUILDER TEMPLATES DRAWER (📁 雲端建商範本)                  */}
      {/* ================================================================ */}
      {showTemplatesDrawer && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setShowTemplatesDrawer(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-xl rounded-t-3xl sm:rounded-2xl bg-slate-900 border border-slate-700 max-h-[90vh] flex flex-col overflow-hidden shadow-2xl"
          >
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <FolderKanban className="w-4 h-4 text-violet-400" />
                  雲端建商範本（跨手機／平板共享）
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  一鍵套用建商專屬單價、開關、配料組合與責任介面標籤
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={isSyncingTemplates}
                  onClick={() => void onRefreshTemplates()}
                  className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300"
                  title="從雲端重新同步範本"
                >
                  <RefreshCw className={`w-4 h-4 ${isSyncingTemplates ? 'animate-spin' : ''}`} />
                </button>
                <button
                  onClick={() => setShowTemplatesDrawer(false)}
                  className="p-2 rounded-xl bg-slate-800 text-slate-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-4 space-y-4 overflow-y-auto flex-1">
              {/* Save Current Project As Template */}
              <form
                onSubmit={handleSaveTemplateSubmit}
                className="rounded-2xl bg-slate-950 border border-violet-500/35 p-3.5 space-y-2.5"
              >
                <div className="text-xs font-bold text-violet-300 flex items-center gap-1.5">
                  <CloudUpload className="w-3.5 h-3.5" />
                  將目前報價單價＆介面存為新範本（同步雲端）
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    required
                    value={tplName}
                    onChange={(e) => setTplName(e.target.value)}
                    placeholder="範本名稱（如 寶佳標準包）"
                    className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white"
                  />
                  <input
                    value={tplDesc}
                    onChange={(e) => setTplDesc(e.target.value)}
                    placeholder="備註說明（選填）"
                    className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white"
                  />
                </div>
                <button
                  type="submit"
                  disabled={savingTpl}
                  className="w-full py-2 rounded-xl bg-violet-500 hover:bg-violet-400 disabled:opacity-50 text-slate-950 font-extrabold text-xs transition"
                >
                  {savingTpl ? '雲端儲存中...' : '儲存新範本並同步試算表'}
                </button>
              </form>

              {/* Template Cards */}
              <div className="space-y-2.5">
                {templates.map((tpl) => (
                  <div
                    key={tpl.id}
                    className="rounded-2xl bg-slate-950 border border-slate-800 p-4 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2">
                        <BookmarkCheck className="w-4 h-4 text-violet-400 shrink-0" />
                        <span className="text-sm font-bold text-white">{tpl.name}</span>
                      </div>
                      <p className="text-xs text-slate-400 leading-relaxed">{tpl.description}</p>
                      <div className="text-[10px] text-slate-500">
                        包含 {Object.keys(tpl.item_overrides || {}).length} 項單價／介面規則
                        {tpl.included_block_ids?.length
                          ? ` · 附加 ${tpl.included_block_ids.length} 個積木`
                          : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onApplyTemplate(tpl);
                        setShowTemplatesDrawer(false);
                      }}
                      className="shrink-0 px-3.5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs transition"
                    >
                      一鍵套用
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
