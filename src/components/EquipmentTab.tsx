import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  MapPin,
  Plus,
  RotateCcw,
  Search,
  Sliders,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import type {
  BillingItemConfig,
  BlockDefinition,
  BlockLinkMode,
  ComputedProjectResult,
  SpaceBaseOverrides,
} from '../types/project';
import { formatBillingDisplayName } from '../utils/billingSources';
import {
  describeEquipmentFormula,
  evaluateBillingItem,
  roundTo,
} from '../utils/calcEngine';
import { BUILTIN_BLOCKS } from '../utils/demoData';
import {
  getSelectableQuoteBillingItems,
  isMergedEquipmentItem,
  isQuoteTemplateBillingItem,
} from '../utils/quoteTemplates';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';
import { NumericInput } from './NumericInput';

interface EquipmentTabProps {
  billingItems: BillingItemConfig[];
  computed: ComputedProjectResult;
  unitsList?: string[];
  spaceBaseOverrides: SpaceBaseOverrides;
  customBlocks: BlockDefinition[];
  lastEditedEquipmentId?: string;
  onUpdateSpaceBaseOverrides: (overrides: SpaceBaseOverrides) => void;
  onUpdateBillingItem: (item: BillingItemConfig, saveCloudImmediately?: boolean) => void;
  onAddBillingItem: (item: BillingItemConfig) => void;
  onDeleteBillingItem: (itemId: string) => void;
  onCreateCustomBlock?: (block: BlockDefinition) => Promise<void>;
}

const UNIT_PRESETS = ['M', '座', '組', '處', '樘', '式', '才', '間', '工'];

const LINK_MODE_OPTIONS: Array<{
  value: Exclude<BlockLinkMode, 'formula' | 'per_floor'>;
  label: string;
}> = [
  { value: 'per_bath', label: '依總浴廁數' },
  { value: 'per_unit', label: '依總戶數' },
  { value: 'per_kitchen', label: '依總廚房數' },
  { value: 'per_all_floors', label: '依全案啟用樓層數' },
  { value: 'per_std_floors', label: '依僅標準層數' },
  { value: 'manual', label: '手動固定數量' },
];

function normalizeLinkMode(item: BillingItemConfig): Exclude<BlockLinkMode, 'formula' | 'per_floor'> {
  if (item.kind === 'exhaust_hood') return 'manual';
  if (item.kind === 'toilet_base' || item.kind === 'undermount_basin') {
    const sm = item.sanitary_config?.mode;
    if (sm === 'all_dry') return 'per_bath';
    if (sm === 'master_only') return 'per_unit';
    return 'manual';
  }
  const m = item.link_mode;
  if (m === 'per_floor') return 'per_all_floors';
  if (
    m === 'per_bath' ||
    m === 'per_unit' ||
    m === 'per_kitchen' ||
    m === 'per_all_floors' ||
    m === 'per_std_floors' ||
    m === 'manual'
  ) {
    return m;
  }
  return 'manual';
}

function getBaseValue(
  mode: BlockLinkMode,
  bases: ComputedProjectResult['space_bases'],
  totalFloors: number
): number {
  switch (mode) {
    case 'per_bath':
      return bases.total_baths;
    case 'per_unit':
      return bases.total_units;
    case 'per_kitchen':
      return bases.total_kitchens;
    case 'per_floor':
    case 'per_all_floors':
      return totalFloors;
    case 'per_std_floors':
      return bases.standard_floors;
    default:
      return 0;
  }
}

export const EquipmentTab: React.FC<EquipmentTabProps> = ({
  billingItems,
  computed,
  spaceBaseOverrides,
  customBlocks,
  lastEditedEquipmentId,
  onUpdateSpaceBaseOverrides,
  onUpdateBillingItem,
  onAddBillingItem,
  onDeleteBillingItem,
}) => {
  const [basesExpanded, setBasesExpanded] = useState(false);
  const [search, setSearch] = useState('');
  const [showSearch, setShowSearch] = useState(false);
  const [reviewFilter, setReviewFilter] = useState<'all' | 'pending' | 'edited' | 'reviewed'>('all');
  const [jumpHighlightId, setJumpHighlightId] = useState<string | null>(null);
  const [pendingScrollId, setPendingScrollId] = useState<string | null>(null);

  // Inline "+ 新增品項" form state
  const [showAddForm, setShowAddForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newUnit, setNewUnit] = useState('M');
  const [newLinkMode, setNewLinkMode] =
    useState<Exclude<BlockLinkMode, 'formula' | 'per_floor'>>('per_bath');
  const [newDelta, setNewDelta] = useState(0);
  const [newMult, setNewMult] = useState(1);
  const [newManualQty, setNewManualQty] = useState(0);
  const [newMode, setNewMode] = useState<'merge' | 'standalone'>('merge');
  const [newTargetIds, setNewTargetIds] = useState<string[]>([]);

  // Per-row modals / inline editors
  const [editingNameId, setEditingNameId] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [targetModalItemId, setTargetModalItemId] = useState<string | null>(null);
  const [qtyModalItemId, setQtyModalItemId] = useState<string | null>(null);
  const [unitModalItemId, setUnitModalItemId] = useState<string | null>(null);
  const [customUnitDraft, setCustomUnitDraft] = useState('');
  const [pendingDeleteItem, setPendingDeleteItem] = useState<{
    item: BillingItemConfig;
    qty: number;
  } | null>(null);

  const { space_bases, cad_metrics, formula_scope } = computed;
  const totalAllFloors = formula_scope.total_floors ?? 0;

  // All non-CAD equipment & other items
  const equipmentItems = useMemo(
    () => billingItems.filter((item) => !item.kind.startsWith('cad_')),
    [billingItems]
  );

  // Valid Step 6 billing items that equipment can merge into:
  // Strictly prefer items from the active builder quote template + manual Step 6 items
  const targetBillingCandidates = useMemo(
    () => getSelectableQuoteBillingItems(billingItems),
    [billingItems]
  );

  const billingById = useMemo(() => {
    const map = new Map<string, BillingItemConfig>();
    for (const b of billingItems) map.set(b.id, b);
    return map;
  }, [billingItems]);

  const allExampleBlocks = useMemo(
    () => [...BUILTIN_BLOCKS, ...customBlocks],
    [customBlocks]
  );

  const hasAnyOverride = Object.values(spaceBaseOverrides).some((v) => v != null);

  useEffect(() => {
    if (!pendingScrollId) return;
    let clearTimer: ReturnType<typeof setTimeout> | undefined;
    const rafId = requestAnimationFrame(() => {
      const escaped = pendingScrollId.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      const el = document.querySelector(`tr[data-equip-id="${escaped}"]`);
      if (el instanceof HTMLElement) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setJumpHighlightId(pendingScrollId);
        clearTimer = setTimeout(() => setJumpHighlightId(null), 2000);
      }
      setPendingScrollId(null);
    });
    return () => {
      cancelAnimationFrame(rafId);
      if (clearTimer) clearTimeout(clearTimer);
    };
  }, [pendingScrollId, reviewFilter, search]);

  // Review progress stats across equipment items
  const progressStats = useMemo(() => {
    const total = equipmentItems.length;
    let enabled = 0;
    let reviewed = 0;
    let editedOnly = 0;
    let pending = 0;
    for (const it of equipmentItems) {
      if (it.enabled) enabled += 1;
      if (it.reviewed) reviewed += 1;
      else {
        pending += 1;
        if (it.edited_at) editedOnly += 1;
      }
    }
    const lastItem = lastEditedEquipmentId
      ? equipmentItems.find((i) => i.id === lastEditedEquipmentId) ?? null
      : null;
    const pct = total > 0 ? Math.round((reviewed / total) * 100) : 0;
    return { total, enabled, reviewed, editedOnly, pending, pct, lastItem };
  }, [equipmentItems, lastEditedEquipmentId]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return equipmentItems.filter((item) => {
      if (reviewFilter === 'pending' && item.reviewed) return false;
      if (reviewFilter === 'edited' && (item.reviewed || !item.edited_at)) return false;
      if (reviewFilter === 'reviewed' && !item.reviewed) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.unit.toLowerCase().includes(q) ||
        (item.note || '').toLowerCase().includes(q)
      );
    });
  }, [equipmentItems, reviewFilter, search]);

  const newPreviewQty = useMemo(() => {
    if (newLinkMode === 'manual') return Math.max(0, roundTo(newManualQty, 2));
    const base = getBaseValue(newLinkMode, space_bases, totalAllFloors);
    return roundTo(Math.max(0, base + newDelta) * newMult, 2);
  }, [newLinkMode, newManualQty, newDelta, newMult, space_bases, totalAllFloors]);

  const handleApplyExample = (blockId: string) => {
    const blk = allExampleBlocks.find((b) => b.id === blockId);
    if (!blk) return;
    setNewName(blk.name);
    setNewUnit(blk.unit || 'M');
    const lm =
      blk.link_mode === 'per_floor'
        ? 'per_all_floors'
        : blk.link_mode === 'per_bath' ||
            blk.link_mode === 'per_unit' ||
            blk.link_mode === 'per_kitchen' ||
            blk.link_mode === 'per_all_floors' ||
            blk.link_mode === 'per_std_floors' ||
            blk.link_mode === 'manual'
          ? blk.link_mode
          : 'manual';
    setNewLinkMode(lm);
    setNewDelta(0);
    setNewMult(blk.base_multiplier ?? 1);
    setNewManualQty(blk.manual_qty ?? 0);
  };

  const handleCreateEquipment = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = newName.trim();
    if (!cleanName) return;

    const nowIso = new Date().toISOString();
    const newItem: BillingItemConfig = {
      id: `equip_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      category_group: '設備與衛浴',
      kind: 'block',
      unit: newUnit.trim() || 'M',
      formula: '0',
      unit_price: 0,
      loss_factor: 1.0,
      responsibility: 'self',
      note: '',
      enabled: true,
      equipment_mode: newMode,
      ...(newMode === 'merge' ? { target_billing_item_ids: newTargetIds } : {}),
      link_mode: newLinkMode,
      base_delta: newLinkMode === 'manual' ? 0 : newDelta,
      base_multiplier: newLinkMode === 'manual' ? 1 : newMult,
      manual_qty: newLinkMode === 'manual' ? Math.max(0, newManualQty) : 0,
      edited_at: nowIso,
    };

    onAddBillingItem(newItem);
    setNewName('');
    setNewDelta(0);
    setNewMult(1);
    setNewManualQty(0);
    setNewTargetIds([]);
    setShowAddForm(false);
  };

  const targetModalItem = targetModalItemId
    ? equipmentItems.find((i) => i.id === targetModalItemId) ?? null
    : null;
  const qtyModalItem = qtyModalItemId
    ? equipmentItems.find((i) => i.id === qtyModalItemId) ?? null
    : null;
  const unitModalItem = unitModalItemId
    ? equipmentItems.find((i) => i.id === unitModalItemId) ?? null
    : null;

  return (
    <div className="space-y-3 pb-6">
      {/* Header Card (Mirrors Step 4 鋁門窗細項) */}
      <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-3.5 sm:p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Wrench className="w-4 h-4 text-sky-400" />
            <h2 className="text-sm sm:text-base font-bold text-slate-100">
              設備與其他
            </h2>
            <span className="px-2 py-0.5 rounded-full bg-slate-950 border border-slate-800 text-[11px] font-mono text-slate-300">
              啟用 <strong className="text-emerald-400">{progressStats.enabled}</strong> /{' '}
              {progressStats.total} 項
            </span>
            <button
              type="button"
              onClick={() => setShowSearch((v) => !v)}
              aria-label="搜尋設備品項"
              className={`p-1.5 rounded-lg border transition cursor-pointer ${
                showSearch || search.trim()
                  ? 'bg-sky-500/20 border-sky-400/60 text-sky-300'
                  : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              <Search className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowAddForm((v) => !v)}
            className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-extrabold transition cursor-pointer ${
              showAddForm
                ? 'bg-slate-800 text-slate-200 border border-slate-600'
                : 'bg-sky-500 hover:bg-sky-400 text-slate-950 shadow'
            }`}
          >
            {showAddForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            <span>{showAddForm ? '收合新增' : '新增品項'}</span>
          </button>
        </div>

        {(showSearch || search.trim() !== '') && (
          <div className="relative">
            <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              autoFocus={showSearch}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜尋設備名稱或單位（如 馬桶、電梯框、消防箱、M）..."
              className="w-full rounded-xl bg-slate-950 border border-slate-800 pl-10 pr-8 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="清除搜尋"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}

        {/* Collapsible Space Bases Strip */}
        <div className="rounded-xl bg-slate-950/75 border border-slate-800/90 overflow-hidden">
          <button
            type="button"
            onClick={() => setBasesExpanded((v) => !v)}
            className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-slate-800/40 transition cursor-pointer"
          >
            <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
              <span className="font-bold text-slate-300 inline-flex items-center gap-1">
                <Sliders className="w-3.5 h-3.5 text-sky-400" />
                連動空間基數
              </span>
              <span className="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-300">
                標準層 <strong className="text-sky-300 font-mono">{space_bases.standard_floors}</strong>
              </span>
              <span className="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-300">
                全案樓層 <strong className="text-indigo-300 font-mono">{totalAllFloors}</strong>
              </span>
              <span className="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-300">
                總戶數 <strong className="text-sky-300 font-mono">{space_bases.total_units}</strong>
              </span>
              <span className="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-300">
                總浴廁 <strong className="text-cyan-300 font-mono">{space_bases.total_baths}</strong>
              </span>
              <span className="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-300">
                總廚房 <strong className="text-emerald-300 font-mono">{space_bases.total_kitchens}</strong>
              </span>
              {hasAnyOverride && (
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 font-bold">
                  已覆寫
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
            <div className="px-3 pb-3 pt-2 border-t border-slate-800/80 space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                <span>可直接手動覆寫基數，刪空則恢復依圖面自動計算</span>
                {hasAnyOverride && (
                  <button
                    type="button"
                    onClick={() => onUpdateSpaceBaseOverrides({})}
                    className="inline-flex items-center gap-1 text-sky-400 hover:underline shrink-0 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    還原自動
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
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
                      className={`rounded-xl p-2 border ${
                        overridden
                          ? 'bg-amber-500/10 border-amber-500/40'
                          : 'bg-slate-900 border-slate-800'
                      }`}
                    >
                      <div className="flex items-center justify-between text-[10.5px] text-slate-400 mb-1">
                        <span>{field.label}</span>
                        <span className="text-[10px] text-slate-500">自動:{field.auto}</span>
                      </div>
                      <NumericInput
                        allowEmpty
                        integer
                        min={0}
                        value={overridden ? (spaceBaseOverrides[field.key] ?? null) : null}
                        placeholder={String(field.cur)}
                        onClear={() =>
                          onUpdateSpaceBaseOverrides({
                            ...spaceBaseOverrides,
                            [field.key]: null,
                          })
                        }
                        onValueChange={(v) =>
                          onUpdateSpaceBaseOverrides({
                            ...spaceBaseOverrides,
                            [field.key]: v,
                          })
                        }
                        className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1 text-xs font-mono font-bold text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Review Progress Bar + Quick Filter + Last Edited Jump */}
        {progressStats.total > 0 && (
          <div className="rounded-xl bg-slate-950/75 border border-slate-800/90 px-3 py-2 flex flex-col sm:flex-row sm:items-center gap-2">
            <div className="flex-1 min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px]">
                <span className="font-bold text-slate-200 inline-flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                  核對進度：已確認{' '}
                  <strong className="font-mono text-emerald-300">{progressStats.reviewed}</strong> /{' '}
                  <span className="font-mono text-slate-300">{progressStats.total}</span> 項
                  <span className="font-mono text-slate-500">({progressStats.pct}%)</span>
                </span>
                {progressStats.editedOnly > 0 && (
                  <span className="px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-500/35 text-[10px] font-bold text-sky-300">
                    已修改待確認 {progressStats.editedOnly} 項
                  </span>
                )}
                {progressStats.lastItem && (
                  <button
                    type="button"
                    onClick={() => {
                      setReviewFilter('all');
                      setSearch('');
                      setPendingScrollId(progressStats.lastItem!.id);
                    }}
                    className="px-2 py-0.5 rounded-full bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/40 text-[10px] font-bold text-cyan-200 inline-flex items-center gap-1 cursor-pointer transition"
                  >
                    <MapPin className="w-3 h-3" />
                    定位上次編輯：{progressStats.lastItem.name}
                  </button>
                )}
              </div>
              <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-sky-500 to-emerald-400 transition-all duration-300"
                  style={{ width: `${progressStats.pct}%` }}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1 shrink-0">
              {(
                [
                  ['all', `全部 ${progressStats.total}`],
                  ['pending', `待核對 ${progressStats.pending}`],
                  ['edited', `已修改 ${progressStats.editedOnly}`],
                  ['reviewed', `已確認 ${progressStats.reviewed}`],
                ] as const
              ).map(([key, label]) => {
                const active = reviewFilter === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setReviewFilter(key)}
                    className={`px-2 py-1 rounded-lg text-[10.5px] font-bold border transition cursor-pointer ${
                      active
                        ? key === 'reviewed'
                          ? 'bg-emerald-500/25 border-emerald-400/60 text-emerald-200'
                          : key === 'edited'
                            ? 'bg-sky-500/25 border-sky-400/60 text-sky-200'
                            : key === 'pending'
                              ? 'bg-amber-500/25 border-amber-400/60 text-amber-200'
                              : 'bg-slate-200 border-slate-100 text-slate-950'
                        : 'bg-slate-900/80 border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Inline "+ 新增品項" Form (No Modal) */}
        {showAddForm && (
          <form
            onSubmit={handleCreateEquipment}
            className="rounded-xl bg-slate-950 border border-sky-500/45 p-3.5 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-sky-300">
                新增設備與其他品項
              </span>
              <select
                aria-label="快速帶入常用範例"
                defaultValue=""
                onChange={(e) => {
                  if (e.target.value) handleApplyExample(e.target.value);
                }}
                className="rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1 text-[11px] text-slate-200 focus:border-sky-400 focus:outline-none"
              >
                <option value="">快速帶入常用範例（選填）...</option>
                {allExampleBlocks.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}（{b.unit}）
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <div className="sm:col-span-5 space-y-1">
                <label className="text-[11px] font-semibold text-slate-400">
                  品項名稱 *
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="例：馬桶周圈、電梯框、消防箱、檢修孔"
                  className="w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white focus:border-sky-400 focus:outline-none"
                />
              </div>

              <div className="sm:col-span-3 space-y-1">
                <label className="text-[11px] font-semibold text-slate-400">
                  計價單位 *
                </label>
                <div className="flex items-center gap-1">
                  <input
                    type="text"
                    required
                    value={newUnit}
                    onChange={(e) => setNewUnit(e.target.value)}
                    placeholder="M"
                    className="w-16 rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-2 text-xs font-mono font-bold text-center text-white focus:border-sky-400 focus:outline-none"
                  />
                  <div className="flex flex-wrap gap-1">
                    {['M', '座', '組', '處', '式'].map((u) => (
                      <button
                        key={u}
                        type="button"
                        onClick={() => setNewUnit(u)}
                        className={`px-1.5 py-1 rounded text-[10px] font-bold border cursor-pointer ${
                          newUnit === u
                            ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                            : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {u}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="sm:col-span-4 space-y-1">
                <label className="text-[11px] font-semibold text-slate-400">
                  數量連動選擇
                </label>
                <select
                  aria-label="數量連動選擇"
                  value={newLinkMode}
                  onChange={(e) =>
                    setNewLinkMode(
                      e.target.value as Exclude<BlockLinkMode, 'formula' | 'per_floor'>
                    )
                  }
                  className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-2 text-xs text-white focus:border-sky-400 focus:outline-none"
                >
                  {LINK_MODE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Linked Adjustment & Multiplier / Manual Qty */}
            <div className="flex flex-wrap items-end gap-3 rounded-xl bg-slate-900/70 border border-slate-800 p-2.5">
              {newLinkMode === 'manual' ? (
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-400">
                    固定數量
                  </label>
                  <NumericInput
                    min={0}
                    value={newManualQty}
                    onValueChange={setNewManualQty}
                    className="w-28 rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs font-mono font-bold text-white focus:border-sky-400 focus:outline-none"
                  />
                </div>
              ) : (
                <>
                  <div className="text-xs text-slate-300 pb-1.5">
                    基數：
                    <strong className="font-mono text-sky-300 ml-1">
                      {getBaseValue(newLinkMode, space_bases, totalAllFloors)}
                    </strong>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-slate-400">
                      加減調整 (±)
                    </label>
                    <NumericInput
                      integer
                      allowNegative
                      emptyFallback={0}
                      value={newDelta}
                      onValueChange={setNewDelta}
                      className="w-20 text-center rounded-lg bg-slate-950 border border-slate-700 px-2 py-1.5 text-xs font-mono font-bold text-white focus:border-sky-400 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-slate-400">
                      倍數（如 1.6）
                    </label>
                    <NumericInput
                      min={0}
                      value={newMult}
                      onValueChange={setNewMult}
                      className="w-24 text-center rounded-lg bg-slate-950 border border-slate-700 px-2 py-1.5 text-xs font-mono font-bold text-white focus:border-sky-400 focus:outline-none"
                    />
                  </div>
                </>
              )}

              <div className="ml-auto text-xs text-slate-300 pb-1.5">
                試算總量：
                <strong className="font-mono text-sm text-emerald-300 ml-1">
                  {newPreviewQty.toLocaleString()} {newUnit || 'M'}
                </strong>
              </div>
            </div>

            {/* Target Billing Item Selection (Merge Default vs Standalone) */}
            <div className="space-y-2 rounded-xl bg-slate-900/70 border border-slate-800 p-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-slate-300">
                  步驟 6 請款歸屬
                </span>
                <div className="inline-flex rounded-lg bg-slate-950 border border-slate-800 p-0.5">
                  <button
                    type="button"
                    onClick={() => setNewMode('merge')}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-bold cursor-pointer transition ${
                      newMode === 'merge'
                        ? 'bg-sky-500 text-slate-950'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    併入請款品項（預設）
                  </button>
                  <button
                    type="button"
                    onClick={() => setNewMode('standalone')}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-bold cursor-pointer transition ${
                      newMode === 'standalone'
                        ? 'bg-violet-500 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    獨立請款項
                  </button>
                </div>
              </div>

              {newMode === 'merge' ? (
                <div className="flex flex-wrap gap-1.5">
                  {targetBillingCandidates.length === 0 ? (
                    <span className="text-[11px] text-slate-500">
                      目前步驟 6 沒有可用的請款品項，可切換為「獨立請款項」。
                    </span>
                  ) : (
                    targetBillingCandidates.map((b) => {
                      const selected = newTargetIds.includes(b.id);
                      return (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() =>
                            setNewTargetIds((prev) =>
                              prev.includes(b.id)
                                ? prev.filter((x) => x !== b.id)
                                : [...prev, b.id]
                            )
                          }
                          className={`px-2.5 py-1 rounded-full border text-[11px] font-semibold cursor-pointer transition ${
                            selected
                              ? 'bg-sky-500/20 border-sky-400 text-sky-100 font-bold'
                              : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {formatBillingDisplayName(b.name)}（{b.unit}）
                        </button>
                      );
                    })
                  )}
                </div>
              ) : (
                <div className="text-[11px] text-violet-300/90">
                  將於步驟 6 請款報價台獨立列為一項（單價與損耗請於步驟 6 調整）。
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="px-3.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold cursor-pointer"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={!newName.trim()}
                className="px-4 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-slate-950 text-xs font-extrabold cursor-pointer"
              >
                加入清單
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Equipment Matrix Table (Mirrors Step 4: Clean, No Unit Price, No Batch Bar) */}
      <div className="rounded-2xl border border-slate-800 bg-slate-950 overflow-hidden shadow-lg shadow-slate-950/40">
        {filteredItems.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500 space-y-2">
            <div>
              {equipmentItems.length === 0
                ? '目前尚無設備與其他品項，請點擊上方「新增品項」建立'
                : '找不到符合條件的設備品項'}
            </div>
            {(search.trim() !== '' || reviewFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setReviewFilter('all');
                }}
                className="px-3 py-1.5 rounded-lg bg-slate-800 text-cyan-300 text-xs font-bold cursor-pointer"
              >
                清除篩選條件
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs min-w-[620px] sm:min-w-0">
              <thead>
                <tr className="bg-slate-900 border-b border-slate-800 text-[11px] font-semibold text-slate-400 whitespace-nowrap">
                  <th className="sticky left-0 z-20 bg-slate-900 py-2.5 pl-3 pr-2 text-left font-bold text-slate-200 border-r border-slate-700/90 min-w-[170px] sm:min-w-[220px]">
                    品項名稱
                  </th>
                  <th className="py-2.5 px-2.5 text-left font-bold text-slate-200 min-w-[180px]">
                    請款品項
                  </th>
                  <th className="py-2.5 px-2.5 text-right font-bold text-emerald-300 min-w-[155px]">
                    數量
                  </th>
                  <th className="py-2.5 px-2 text-center font-semibold text-slate-300 w-20">
                    單位
                  </th>
                  <th className="py-2.5 px-2.5 text-center font-semibold text-slate-300 w-24">
                    操作
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/75">
                {filteredItems.map((item) => {
                  const preview = evaluateBillingItem(
                    item,
                    space_bases,
                    formula_scope,
                    cad_metrics
                  );
                  const formulaDesc = describeEquipmentFormula(
                    item,
                    space_bases,
                    formula_scope
                  );
                  const isMerged = isMergedEquipmentItem(item);
                  const targetIds = item.target_billing_item_ids || [];
                  const isLastEdited = item.id === lastEditedEquipmentId;
                  const isJumpHighlight = jumpHighlightId === item.id;
                  const isEditingName = editingNameId === item.id;

                  const stickyBg = isJumpHighlight
                    ? 'bg-cyan-950'
                    : item.reviewed
                      ? 'bg-emerald-950/40'
                      : 'bg-slate-950';

                  return (
                    <tr
                      key={item.id}
                      data-equip-id={item.id}
                      className={`transition-colors ${
                        !item.enabled ? 'opacity-50' : ''
                      } ${
                        isJumpHighlight
                          ? 'bg-cyan-500/20 ring-2 ring-inset ring-cyan-400'
                          : item.reviewed
                            ? 'bg-emerald-950/20 hover:bg-emerald-950/30'
                            : 'hover:bg-slate-900/70'
                      }`}
                    >
                      {/* 1. 品項名稱 (sticky left + reviewed toggle + badges) */}
                      <td
                        className={`sticky left-0 z-10 py-2 pl-2.5 pr-2 align-middle border-r border-slate-700/90 shadow-[4px_0_12px_-4px_rgba(2,6,23,0.9)] ${stickyBg} ${
                          item.reviewed ? 'border-l-2 border-l-emerald-400/80' : ''
                        }`}
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateBillingItem({
                                ...item,
                                reviewed: !item.reviewed,
                              })
                            }
                            title={item.reviewed ? '已確認（點擊取消標記）' : '點擊標記此項為已確認'}
                            aria-label={`${item.name} ${item.reviewed ? '取消已確認' : '標記已確認'}`}
                            className={`shrink-0 p-0.5 rounded-full transition cursor-pointer ${
                              item.reviewed
                                ? 'text-emerald-400 hover:text-emerald-300'
                                : 'text-slate-600 hover:text-emerald-400'
                            }`}
                          >
                            {item.reviewed ? (
                              <CheckCircle2 className="w-4 h-4" />
                            ) : (
                              <Circle className="w-4 h-4" />
                            )}
                          </button>

                          <div className="min-w-0 flex-1">
                            {isEditingName ? (
                              <input
                                type="text"
                                autoFocus
                                value={nameDraft}
                                onChange={(e) => setNameDraft(e.target.value)}
                                onBlur={() => {
                                  const trimmed = nameDraft.trim();
                                  if (trimmed && trimmed !== item.name) {
                                    onUpdateBillingItem({ ...item, name: trimmed });
                                  }
                                  setEditingNameId(null);
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') e.currentTarget.blur();
                                  else if (e.key === 'Escape') setEditingNameId(null);
                                }}
                                className="w-full rounded-lg bg-slate-900 border border-cyan-400 px-2 py-1 text-xs font-bold text-white focus:outline-none"
                              />
                            ) : (
                              <div className="flex items-center gap-1 flex-wrap">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingNameId(item.id);
                                    setNameDraft(item.name);
                                  }}
                                  title="點擊修改品項名稱"
                                  className={`text-left font-bold leading-snug hover:text-cyan-200 cursor-text ${
                                    item.reviewed ? 'text-emerald-100' : 'text-white'
                                  }`}
                                >
                                  {item.name}
                                </button>
                                {isQuoteTemplateBillingItem(item) && (
                                  <span
                                    className="px-1 py-0.2 rounded bg-violet-500/20 border border-violet-400/40 text-[9px] font-bold text-violet-200"
                                    title="來自目前建商報價單範本"
                                  >
                                    報價單
                                  </span>
                                )}
                                {!item.reviewed && item.edited_at && (
                                  <span
                                    className="px-1 py-0.2 rounded bg-sky-500/20 border border-sky-400/40 text-[9px] font-bold text-sky-300"
                                    title="已修改過，點左側圓圈標記為已確認"
                                  >
                                    已改
                                  </span>
                                )}
                                {isLastEdited && (
                                  <span
                                    className="px-1 py-0.2 rounded bg-cyan-500/20 border border-cyan-400/50 text-[9px] font-bold text-cyan-200"
                                    title="上次最後編輯的位置"
                                  >
                                    上次
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>

                      {/* 2. 請款品項 (併入目標 / 獨立請款項) */}
                      <td className="py-2 px-2.5 align-middle">
                        <button
                          type="button"
                          onClick={() => setTargetModalItemId(item.id)}
                          className="text-left inline-flex flex-wrap items-center gap-1 cursor-pointer group"
                          title="點擊設定併入步驟 6 請款品項或切換為獨立請款項"
                        >
                          {isMerged ? (
                            targetIds.length === 0 ? (
                              <span className="px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/50 text-[10.5px] font-bold text-amber-200 group-hover:bg-amber-500/25">
                                未掛載（點擊選擇）
                              </span>
                            ) : (
                              targetIds.map((tid) => {
                                const target = billingById.get(tid);
                                return (
                                  <span
                                    key={tid}
                                    className="px-2 py-0.5 rounded-full bg-sky-500/15 border border-sky-500/40 text-[10.5px] font-semibold text-sky-200 group-hover:border-sky-300 max-w-[190px] truncate"
                                  >
                                    {target ? formatBillingDisplayName(target.name) : tid}
                                  </span>
                                );
                              })
                            )
                          ) : (
                            <span className="px-2 py-0.5 rounded-full bg-violet-500/15 border border-violet-500/40 text-[10.5px] font-bold text-violet-200 group-hover:border-violet-300">
                              獨立請款項
                            </span>
                          )}
                        </button>
                      </td>

                      {/* 3. 數量 (連動公式 + 總量，點擊可調連動／加減／倍數) */}
                      <td className="py-2 px-2.5 text-right align-middle whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setQtyModalItemId(item.id)}
                          className="inline-flex flex-col items-end hover:bg-slate-800/70 px-2 py-1 rounded-lg transition cursor-pointer"
                          title="點擊調整連動基數、加減調整與倍數"
                        >
                          <span className="font-mono text-sm font-extrabold text-emerald-300 tabular-nums">
                            {preview.raw_qty.toLocaleString()}
                          </span>
                          <span className="text-[10px] font-mono text-slate-400">
                            {formulaDesc}
                          </span>
                        </button>
                      </td>

                      {/* 4. 單位 */}
                      <td className="py-2 px-2 text-center align-middle whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => {
                            setUnitModalItemId(item.id);
                            setCustomUnitDraft(item.unit);
                          }}
                          className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-xs font-bold text-slate-200 cursor-pointer transition"
                          title="點擊修改計價單位"
                        >
                          {item.unit}
                        </button>
                      </td>

                      {/* 5. 操作 (啟用開關 + 刪除) */}
                      <td className="py-2 px-2.5 text-center align-middle whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateBillingItem({
                                ...item,
                                enabled: !item.enabled,
                              })
                            }
                            aria-label={`${item.name} ${item.enabled ? '停用' : '啟用'}`}
                            className={`px-2 py-1 rounded-lg text-[10.5px] font-bold border transition cursor-pointer ${
                              item.enabled
                                ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-200 hover:bg-emerald-500/30'
                                : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            {item.enabled ? '啟用' : '停用'}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setPendingDeleteItem({ item, qty: preview.raw_qty })
                            }
                            title={`刪除「${item.name}」`}
                            aria-label={`刪除 ${item.name}`}
                            className="p-1.5 rounded-lg bg-slate-900 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 border border-slate-800 hover:border-rose-500/45 transition cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modal 1: Target Billing Items Picker (Merge vs Standalone) */}
      {targetModalItem &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
            onClick={() => setTargetModalItemId(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-slate-900 border border-sky-500/50 shadow-2xl p-5 space-y-4 max-h-[85vh] flex flex-col safe-bottom"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-extrabold text-white">
                    設定請款品項 — {targetModalItem.name}
                  </h3>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    預設併入步驟 6 請款品項一起計價；也可切換為「獨立請款項」。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setTargetModalItemId(null)}
                  className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {(() => {
                const isQtItem = isQuoteTemplateBillingItem(targetModalItem);
                if (isQtItem) {
                  return (
                    <div className="rounded-xl bg-violet-950/25 border border-violet-500/30 p-3 text-xs text-violet-200">
                      此為建商報價單內建項目，固定獨立列於「步驟 6 請款報價台」（單價與損耗請於步驟 6 設定）。
                    </div>
                  );
                }
                const modalIsMerged = isMergedEquipmentItem(targetModalItem);
                return (
                  <>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateBillingItem({
                            ...targetModalItem,
                            equipment_mode: 'merge',
                            target_billing_item_ids: targetModalItem.target_billing_item_ids || [],
                          })
                        }
                        className={`py-2 rounded-xl border text-xs font-extrabold cursor-pointer ${
                          modalIsMerged
                            ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                            : 'bg-slate-950 border-slate-800 text-slate-400'
                        }`}
                      >
                        併入請款品項
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateBillingItem({
                            ...targetModalItem,
                            equipment_mode: 'standalone',
                          })
                        }
                        className={`py-2 rounded-xl border text-xs font-extrabold cursor-pointer ${
                          !modalIsMerged
                            ? 'bg-violet-500/20 border-violet-400 text-violet-200'
                            : 'bg-slate-950 border-slate-800 text-slate-400'
                        }`}
                      >
                        獨立請款項
                      </button>
                    </div>

                    {modalIsMerged ? (
                      <div className="flex-1 overflow-y-auto space-y-1.5 pr-0.5">
                        {targetBillingCandidates
                          .filter((b) => b.id !== targetModalItem.id)
                          .map((b) => {
                            const checked = (targetModalItem.target_billing_item_ids || []).includes(
                              b.id
                            );
                            return (
                              <label
                                key={b.id}
                                className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl border cursor-pointer transition ${
                                  checked
                                    ? 'bg-sky-500/15 border-sky-400/70 text-sky-100'
                                    : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                                }`}
                              >
                                <span className="flex items-center gap-2 min-w-0">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => {
                                      const cur = new Set(
                                        targetModalItem.target_billing_item_ids || []
                                      );
                                      if (cur.has(b.id)) cur.delete(b.id);
                                      else cur.add(b.id);
                                      onUpdateBillingItem({
                                        ...targetModalItem,
                                        equipment_mode: 'merge',
                                        target_billing_item_ids: Array.from(cur),
                                      });
                                    }}
                                    className="rounded border-slate-600 bg-slate-900 text-sky-400 cursor-pointer"
                                  />
                                  <span className="text-xs font-bold truncate">
                                    {formatBillingDisplayName(b.name)}
                                  </span>
                                </span>
                                <span className="text-[10.5px] font-mono text-slate-400 shrink-0">
                                  ${b.unit_price}/{b.unit}
                                </span>
                              </label>
                            );
                          })}
                      </div>
                    ) : (
                      <div className="rounded-xl bg-violet-950/25 border border-violet-500/30 p-3 text-xs text-violet-200">
                        此項目會在「步驟 6 請款報價台」獨立顯示為一列，單價與損耗可於步驟 6 統一設定。
                      </div>
                    )}
                  </>
                );
              })()}

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={() => setTargetModalItemId(null)}
                  className="px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-extrabold cursor-pointer"
                >
                  完成
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Modal 2: Linked Quantity & Multiplier Editor */}
      {qtyModalItem &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
            onClick={() => setQtyModalItemId(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-slate-900 border border-emerald-500/50 shadow-2xl p-5 space-y-4 safe-bottom"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-extrabold text-white">
                    數量連動設定 — {qtyModalItem.name}
                  </h3>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    選擇連動空間基數後，可微調加減數與倍數（例如馬桶 × 1.6、樓層 - 2 × 2）。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setQtyModalItemId(null)}
                  className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {(() => {
                const effMode = normalizeLinkMode(qtyModalItem);
                const effDelta = qtyModalItem.base_delta ?? 0;
                const effMult = qtyModalItem.base_multiplier ?? 1;
                const effManual =
                  qtyModalItem.manual_qty_override ?? qtyModalItem.manual_qty ?? 0;
                const previewRes = evaluateBillingItem(
                  qtyModalItem,
                  space_bases,
                  formula_scope,
                  cad_metrics
                );

                return (
                  <div className="space-y-3">
                    <div className="space-y-1">
                      <label className="text-[11px] font-semibold text-slate-400">
                        連動選擇
                      </label>
                      <select
                        aria-label="連動選擇"
                        value={effMode}
                        onChange={(e) => {
                          const nextMode = e.target.value as Exclude<
                            BlockLinkMode,
                            'formula' | 'per_floor'
                          >;
                          onUpdateBillingItem({
                            ...qtyModalItem,
                            kind: 'block',
                            manual_qty_override: null,
                            link_mode: nextMode,
                            base_multiplier: qtyModalItem.base_multiplier ?? 1,
                            base_delta: qtyModalItem.base_delta ?? 0,
                          });
                        }}
                        className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white focus:border-emerald-400 focus:outline-none"
                      >
                        {LINK_MODE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    {effMode === 'manual' ? (
                      <div className="space-y-1">
                        <label className="text-[11px] font-semibold text-slate-400">
                          固定數量（{qtyModalItem.unit}）
                        </label>
                        <NumericInput
                          min={0}
                          value={effManual}
                          onValueChange={(v) =>
                            onUpdateBillingItem({
                              ...qtyModalItem,
                              kind: 'block',
                              link_mode: 'manual',
                              manual_qty_override: null,
                              manual_qty: v,
                            })
                          }
                          className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm font-mono font-bold text-white focus:border-emerald-400 focus:outline-none"
                        />
                      </div>
                    ) : (
                      <div className="grid grid-cols-3 gap-2.5">
                        <div className="rounded-xl bg-slate-950 border border-slate-800 p-2.5">
                          <div className="text-[10.5px] text-slate-400">目前基數</div>
                          <div className="text-base font-mono font-extrabold text-sky-300 mt-1">
                            {getBaseValue(effMode, space_bases, totalAllFloors)}
                          </div>
                        </div>
                        <div className="space-y-1">
                          <label className="text-[11px] font-semibold text-slate-400">
                            加減調整 (±)
                          </label>
                          <NumericInput
                            integer
                            allowNegative
                            emptyFallback={0}
                            value={effDelta}
                            onValueChange={(v) =>
                              onUpdateBillingItem({
                                ...qtyModalItem,
                                kind: 'block',
                                manual_qty_override: null,
                                link_mode: effMode,
                                base_delta: v,
                              })
                            }
                            className="w-full text-center rounded-xl bg-slate-950 border border-slate-700 py-2 text-sm font-mono font-bold text-white focus:border-emerald-400 focus:outline-none"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-[11px] font-semibold text-slate-400">
                            倍數
                          </label>
                          <NumericInput
                            min={0}
                            value={effMult}
                            onValueChange={(v) =>
                              onUpdateBillingItem({
                                ...qtyModalItem,
                                kind: 'block',
                                manual_qty_override: null,
                                link_mode: effMode,
                                base_multiplier: v,
                              })
                            }
                            className="w-full text-center rounded-xl bg-slate-950 border border-slate-700 py-2 text-sm font-mono font-bold text-white focus:border-emerald-400 focus:outline-none"
                          />
                        </div>
                      </div>
                    )}

                    <div className="rounded-xl bg-emerald-950/25 border border-emerald-500/30 px-3 py-2.5 flex items-center justify-between text-xs">
                      <span className="text-slate-300 font-mono">
                        {describeEquipmentFormula(qtyModalItem, space_bases, formula_scope)}
                      </span>
                      <strong className="font-mono text-base font-extrabold text-emerald-300">
                        = {previewRes.raw_qty.toLocaleString()} {qtyModalItem.unit}
                      </strong>
                    </div>
                  </div>
                );
              })()}

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setQtyModalItemId(null)}
                  className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold cursor-pointer"
                >
                  完成
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Modal 3: Unit Picker */}
      {unitModalItem &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
            onClick={() => setUnitModalItemId(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-sm rounded-t-3xl sm:rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl p-5 space-y-3 safe-bottom"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-extrabold text-white">
                  修改單位 — {unitModalItem.name}
                </h3>
                <button
                  type="button"
                  onClick={() => setUnitModalItemId(null)}
                  className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {UNIT_PRESETS.map((u) => (
                  <button
                    key={u}
                    type="button"
                    onClick={() => {
                      onUpdateBillingItem({ ...unitModalItem, unit: u });
                      setUnitModalItemId(null);
                    }}
                    className={`px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer ${
                      unitModalItem.unit === u
                        ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                        : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    {u}
                  </button>
                ))}
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const clean = customUnitDraft.trim();
                  if (!clean) return;
                  onUpdateBillingItem({ ...unitModalItem, unit: clean });
                  setUnitModalItemId(null);
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  value={customUnitDraft}
                  onChange={(e) => setCustomUnitDraft(e.target.value)}
                  placeholder="自訂單位"
                  className="flex-1 rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white focus:border-sky-400 focus:outline-none"
                />
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-extrabold cursor-pointer"
                >
                  套用
                </button>
              </form>
            </div>
          </div>,
          document.body
        )}

      {/* Confirm Delete Modal */}
      <ConfirmDeleteModal
        open={Boolean(pendingDeleteItem)}
        title="確認刪除設備品項"
        description={
          pendingDeleteItem
            ? `確定要刪除「${pendingDeleteItem.item.name}」嗎？刪除後可立即按上方「復原」退回。`
            : ''
        }
        impactNote={
          pendingDeleteItem
            ? `目前計算數量：${pendingDeleteItem.qty.toLocaleString()} ${pendingDeleteItem.item.unit}`
            : undefined
        }
        confirmText="確認刪除"
        onCancel={() => setPendingDeleteItem(null)}
        onConfirm={() => {
          if (pendingDeleteItem) {
            onDeleteBillingItem(pendingDeleteItem.item.id);
          }
          setPendingDeleteItem(null);
        }}
      />
    </div>
  );
};
