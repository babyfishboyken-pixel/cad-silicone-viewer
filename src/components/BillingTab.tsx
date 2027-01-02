import React, { useEffect, useMemo, useState } from 'react';
import { NumericInput } from './NumericInput';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  Calculator,
  Check,
  ChevronRight,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Layers,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings,
  Table2,
  Trash2,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import type {
  BillingItemConfig,
  BlockLinkMode,
  ComputedBillingRow,
  ComputedProjectResult,
  DoorCategory,
  FloorPlanData,
  PerimeterMode,
  QuoteTemplate,
  SanitaryMode,
  ScheduleEntry,
  TableSortPref,
} from '../types/project';
import {
  formatBillingDisplayName,
  getAllBillingSourceOptions,
  getBillingSourceLabel,
  getBillingSourceValue,
  inferSourceKeysFromItem,
} from '../utils/billingSources';
import { evaluateBillingItem, roundTo } from '../utils/calcEngine';
import { getCategoryBadgeClass } from '../utils/categories';
import { isPublicUnit } from '../utils/geometry';
import { PERIMETER_MODE_SHORT_LABELS } from '../utils/quoteAllocations';
import { isMergedEquipmentItem } from '../utils/quoteTemplates';
import { CodeDistributionModal } from './CodeDistributionModal';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';
import {
  BillingHotspotDrawer,
  type HotspotAllocationToggleParams,
} from './BillingHotspotDrawer';

export interface AllocationRuleUpdateParams {
  billingItemId: string;
  billingItemName: string;
  code: string;
  isPerMarkerOverride: boolean;
  overrideMarkerIds?: string[];
  floorGroupId?: string;
  floorGroupLabel?: string;
  oldPerimeterMode: PerimeterMode;
  oldMultiplier: number;
  nextPerimeterMode: PerimeterMode;
  nextMultiplier: number;
}

interface BillingTabProps {
  billingItems: BillingItemConfig[];
  computed: ComputedProjectResult;
  unitsList: string[];
  customCategories?: string[];
  quoteTemplates: QuoteTemplate[];
  activeQuoteTemplateId: string | null;
  isSavingCloud: boolean;
  onUpdateBillingItem: (item: BillingItemConfig, saveCloudImmediately?: boolean) => void;
  onAddBillingItem?: (item: BillingItemConfig) => void;
  onUpdateAllocationRule?: (params: AllocationRuleUpdateParams) => void;
  onDeleteBillingItem: (itemId: string) => void;
  onApplyQuoteTemplate: (template: QuoteTemplate) => void;
  onOpenQuoteManager: () => void;
  onSyncPriceToQuoteTemplate: (item: BillingItemConfig) => Promise<void>;
  onOpenEquipmentTab: () => void;
  onNavigateToSchedule?: () => void;
  onExportExcel?: () => void;
  exportingExcel?: boolean;
  standardFloor?: FloorPlanData;
  standardFloors?: FloorPlanData[];
  nonStandardFloors?: FloorPlanData[];
  scheduleDict?: Record<string, ScheduleEntry>;
  allCategories?: DoorCategory[];
  onUpdateFloor?: (floorId: string, updater: (prev: FloorPlanData) => FloorPlanData) => void;
  onToggleHotspotAllocation?: (params: HotspotAllocationToggleParams) => void;
  savedDetailSort?: TableSortPref;
  onChangeDetailSort?: (sort: TableSortPref) => void;
}

type BillingDetailSortCol =
  | 'code'
  | 'category'
  | 'height'
  | 'width'
  | 'singleSize'
  | 'multiplier'
  | 'perFloorCount'
  | 'floors'
  | 'totalQty'
  | 'totalMeasure';

const BILLING_DETAIL_SORT_OPTIONS: Array<[BillingDetailSortCol, string]> = [
  ['code', '圖面編號'],
  ['category', '分類'],
  ['height', '高'],
  ['width', '寬'],
  ['singleSize', '單次尺寸'],
  ['multiplier', '次數'],
  ['perFloorCount', '每層數'],
  ['floors', '樓層數'],
  ['totalQty', '總數'],
  ['totalMeasure', '總量'],
];

const VALID_BILLING_SORT_COLS = new Set<BillingDetailSortCol>(
  BILLING_DETAIL_SORT_OPTIONS.map(([k]) => k)
);

function normalizeBillingDetailSort(pref?: TableSortPref): {
  col: BillingDetailSortCol;
  dir: 'asc' | 'desc';
} {
  if (
    pref &&
    VALID_BILLING_SORT_COLS.has(pref.col as BillingDetailSortCol) &&
    (pref.dir === 'asc' || pref.dir === 'desc')
  ) {
    return { col: pref.col as BillingDetailSortCol, dir: pref.dir };
  }
  return { col: 'code', dir: 'asc' };
}

export const BillingTab: React.FC<BillingTabProps> = ({
  billingItems,
  computed,
  unitsList,
  customCategories = [],
  quoteTemplates,
  activeQuoteTemplateId,
  isSavingCloud,
  onUpdateBillingItem,
  onAddBillingItem,
  onDeleteBillingItem,
  onApplyQuoteTemplate,
  onOpenQuoteManager,
  onSyncPriceToQuoteTemplate,
  onOpenEquipmentTab,
  onNavigateToSchedule,
  onExportExcel,
  exportingExcel = false,
  standardFloor,
  standardFloors,
  nonStandardFloors = [],
  scheduleDict = {},
  allCategories = [],
  onUpdateFloor,
  onToggleHotspotAllocation,
  savedDetailSort,
  onChangeDetailSort,
}) => {
  const [activeSheetTab, setActiveSheetTab] = useState<'summary' | string>('summary');
  const [hotspotOpen, setHotspotOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<BillingItemConfig | null>(null);
  const [showDisabledItems, setShowDisabledItems] = useState(false);
  const [pendingSwitchTemplate, setPendingSwitchTemplate] = useState<QuoteTemplate | null>(null);
  const [syncingPriceToTemplate, setSyncingPriceToTemplate] = useState(false);
  const [pendingDeleteItem, setPendingDeleteItem] = useState<BillingItemConfig | null>(null);
  const [showAddBillingForm, setShowAddBillingForm] = useState(false);
  const [newBillName, setNewBillName] = useState('');
  const [newBillUnit, setNewBillUnit] = useState('M');
  const [newBillPrice, setNewBillPrice] = useState(50);
  const [newBillNote, setNewBillNote] = useState('');

  // Persistent per-project detail sheet sort preference
  const [detailSort, setDetailSort] = useState<{
    col: BillingDetailSortCol;
    dir: 'asc' | 'desc';
  }>(() => normalizeBillingDetailSort(savedDetailSort));

  useEffect(() => {
    const next = normalizeBillingDetailSort(savedDetailSort);
    setDetailSort((prev) =>
      prev.col === next.col && prev.dir === next.dir ? prev : next
    );
  }, [savedDetailSort?.col, savedDetailSort?.dir]);

  const applyDetailSort = (next: { col: BillingDetailSortCol; dir: 'asc' | 'desc' }) => {
    setDetailSort(next);
    onChangeDetailSort?.(next);
  };

  const toggleDetailSortCol = (col: BillingDetailSortCol) => {
    if (detailSort.col === col) {
      applyDetailSort({ col, dir: detailSort.dir === 'asc' ? 'desc' : 'asc' });
    } else {
      applyDetailSort({ col, dir: col === 'totalQty' || col === 'totalMeasure' ? 'desc' : 'asc' });
    }
  };

  // Single-click code -> read-only distribution detail + 2D preview modal
  const [detailDistModal, setDetailDistModal] = useState<{
    code: string;
    floorIds?: string[];
    groupLabel?: string;
  } | null>(null);

  const activeQuoteTemplate = useMemo(
    () => quoteTemplates.find((t) => t.id === activeQuoteTemplateId) || null,
    [quoteTemplates, activeQuoteTemplateId]
  );

  const residentialUnits = useMemo(
    () => unitsList.filter((u) => !isPublicUnit(u)),
    [unitsList]
  );

  const computedMap = useMemo(() => {
    const map = new Map<string, ComputedBillingRow>();
    for (const r of computed.billing_items) map.set(r.id, r);
    return map;
  }, [computed.billing_items]);

  const enabledItems = useMemo(
    () => billingItems.filter((item) => item.enabled && !isMergedEquipmentItem(item)),
    [billingItems]
  );

  const disabledItems = useMemo(
    () => billingItems.filter((item) => !item.enabled && !isMergedEquipmentItem(item)),
    [billingItems]
  );

  // If the previously selected item sheet no longer exists (e.g. switched quote template), fall back to 'summary'
  const effectiveSheetTab: 'summary' | string =
    activeSheetTab === 'summary' || enabledItems.some((i) => i.id === activeSheetTab)
      ? activeSheetTab
      : 'summary';

  const activeDetailItem =
    effectiveSheetTab !== 'summary'
      ? enabledItems.find((i) => i.id === effectiveSheetTab) || null
      : null;
  const activeDetailSheet =
    activeDetailItem ? computed.item_sheets[activeDetailItem.id] || null : null;

  const sortedDetailCadRows = useMemo(() => {
    const rows = activeDetailSheet?.cadRows || [];
    if (rows.length <= 1) return rows;
    const dirMul = detailSort.dir === 'asc' ? 1 : -1;
    const col = detailSort.col;
    return [...rows].sort((a, b) => {
      let cmp = 0;
      if (col === 'code') {
        cmp = a.code.localeCompare(b.code, 'zh-Hant', { numeric: true });
      } else if (col === 'category') {
        cmp = a.category.localeCompare(b.category, 'zh-Hant');
      } else {
        cmp = Number(a[col] ?? 0) - Number(b[col] ?? 0);
      }
      if (cmp !== 0) return cmp * dirMul;
      const codeCmp = a.code.localeCompare(b.code, 'zh-Hant', { numeric: true });
      if (codeCmp !== 0) return codeCmp;
      const grpCmp = (a.floorGroupLabel || '').localeCompare(b.floorGroupLabel || '', 'zh-Hant');
      if (grpCmp !== 0) return grpCmp;
      const fnCmp = (a.floorNames?.[0] || '').localeCompare(b.floorNames?.[0] || '', 'zh-Hant', {
        numeric: true,
      });
      if (fnCmp !== 0) return fnCmp;
      return a.multiplier - b.multiplier;
    });
  }, [activeDetailSheet?.cadRows, detailSort]);

  const allSourceOptions = useMemo(
    () =>
      getAllBillingSourceOptions(
        computed.space_bases,
        computed.cad_metrics,
        customCategories
      ),
    [computed.space_bases, computed.cad_metrics, customCategories]
  );

  const groupedSourceOptions = useMemo(() => {
    const groups: Array<{
      title: '門窗米數與才數' | '門窗樘數' | '空間基數';
      items: typeof allSourceOptions;
    }> = [
      { title: '門窗米數與才數', items: [] },
      { title: '門窗樘數', items: [] },
      { title: '空間基數', items: [] },
    ];
    for (const opt of allSourceOptions) {
      const g = groups.find((x) => x.title === opt.group);
      if (g) g.items.push(opt);
    }
    return groups;
  }, [allSourceOptions]);

  // [Y3] Live preview for the currently edited item inside the bottom drawer.
  // CAD items read directly from computed.item_sheets (Single Source of Truth with Step 4 & Step 6).
  // Equipment / formula items pass computed.matrix_rows as 5th arg so door-width formulas preview accurately.
  const draftPreview = useMemo(() => {
    if (!editingItem) return null;
    const isCad = editingItem.kind.startsWith('cad_');
    const sheet = computed.item_sheets[editingItem.id];
    if (isCad && sheet && !sheet.isEquipment) {
      const cadSum = roundTo(
        sheet.cadRows.reduce((s, r) => s + r.totalMeasure, 0),
        2
      );
      const mergedSum = roundTo(
        (sheet.mergedEquipmentRows || []).reduce((s, r) => s + r.totalQty, 0),
        2
      );
      const autoRawQty = roundTo(cadSum + mergedSum, 2);
      const rawQty =
        editingItem.manual_qty_override != null &&
        Number.isFinite(editingItem.manual_qty_override)
          ? editingItem.manual_qty_override
          : autoRawQty;
      const lossFactor =
        Number.isFinite(editingItem.loss_factor) && editingItem.loss_factor > 0
          ? editingItem.loss_factor
          : 1;
      const effectiveQty = roundTo(rawQty * lossFactor, 2);
      const unitPrice = editingItem.unit_price || 0;
      const amount = Math.round(effectiveQty * unitPrice);
      return {
        id: editingItem.id,
        name: editingItem.name,
        category_group: editingItem.category_group,
        kind: editingItem.kind,
        unit: editingItem.unit,
        formula: editingItem.formula,
        raw_qty: rawQty,
        loss_factor: lossFactor,
        effective_qty: effectiveQty,
        unit_price: unitPrice,
        amount,
        responsibility: editingItem.responsibility,
        note: editingItem.note || '',
      };
    }
    return evaluateBillingItem(
      editingItem,
      computed.space_bases,
      computed.formula_scope,
      computed.cad_metrics,
      computed.matrix_rows
    );
  }, [
    editingItem,
    computed.item_sheets,
    computed.space_bases,
    computed.formula_scope,
    computed.cad_metrics,
    computed.matrix_rows,
  ]);

  // [Y6] Duplicate enabled billing item name checks
  const isNewBillNameDuplicate = useMemo(() => {
    const clean = newBillName.trim();
    if (!clean) return false;
    return billingItems.some((b) => b.enabled && b.name.trim() === clean);
  }, [billingItems, newBillName]);

  const isEditingNameDuplicate = useMemo(() => {
    if (!editingItem || !editingItem.enabled) return false;
    const clean = editingItem.name.trim();
    if (!clean) return false;
    return billingItems.some(
      (b) => b.id !== editingItem.id && b.enabled && b.name.trim() === clean
    );
  }, [billingItems, editingItem]);

  const { summary, space_bases } = computed;

  const openEditor = (item: BillingItemConfig) => {
    const copy = structuredClone(item);
    // Pre-populate Chinese source_keys for CAD items so checkboxes reflect current logic immediately
    if (copy.kind.startsWith('cad_') && !Array.isArray(copy.source_keys)) {
      copy.source_keys = inferSourceKeysFromItem(copy);
    }
    setEditingItem(copy);
  };

  const toggleSourceKey = (key: string) => {
    if (!editingItem) return;
    const current = Array.isArray(editingItem.source_keys)
      ? editingItem.source_keys
      : inferSourceKeysFromItem(editingItem);
    const next = current.includes(key)
      ? current.filter((k) => k !== key)
      : [...current, key];
    setEditingItem({
      ...editingItem,
      manual_qty_override: null,
      source_keys: next,
    });
  };

  const useChineseSourcesUI =
    editingItem !== null &&
    (editingItem.kind.startsWith('cad_') ||
      (editingItem.kind === 'block' && editingItem.link_mode === 'formula'));

  return (
    <div className="space-y-4 pb-6">
      {/* Top Builder Quote Selector Bar */}
      <div className="rounded-2xl bg-slate-900/90 border border-violet-500/35 p-3 flex flex-wrap items-center justify-between gap-2.5 shadow-md shadow-violet-950/15">
        <div className="flex items-center gap-2 flex-1 min-w-[220px]">
          <span className="text-xs font-extrabold text-violet-300 whitespace-nowrap flex items-center gap-1">
            <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
            📋 目前套用報價單：
          </span>
          <select
            aria-label="目前套用報價單"
            value={activeQuoteTemplateId || ''}
            onChange={(e) => {
              const nextId = e.target.value;
              if (!nextId) return;
              const found = quoteTemplates.find((t) => t.id === nextId);
              if (found && found.id !== activeQuoteTemplateId) {
                setPendingSwitchTemplate(found);
              }
            }}
            className="flex-1 min-w-0 rounded-xl bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs font-bold text-white focus:border-violet-400 focus:outline-none"
          >
            {!activeQuoteTemplateId && (
              <option value="">（預設報價結構 — 選擇建商報價單）</option>
            )}
            {quoteTemplates.map((tpl) => (
              <option key={tpl.id} value={tpl.id}>
                {tpl.name}（{tpl.items.length} 項）
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          {onAddBillingItem && (
            <button
              type="button"
              onClick={() => setShowAddBillingForm((v) => !v)}
              className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-extrabold whitespace-nowrap transition cursor-pointer ${
                showAddBillingForm
                  ? 'bg-slate-800 border border-slate-600 text-slate-200'
                  : 'bg-sky-500 hover:bg-sky-400 text-slate-950 shadow'
              }`}
            >
              {showAddBillingForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
              {showAddBillingForm ? '收合新增' : '新增請款項目'}
            </button>
          )}
          <button
            type="button"
            onClick={onOpenQuoteManager}
            className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-violet-500/20 hover:bg-violet-500/30 border border-violet-500/45 text-violet-200 text-xs font-extrabold whitespace-nowrap transition cursor-pointer"
          >
            <Settings className="w-3.5 h-3.5" />
            報價單
          </button>
        </div>
      </div>

      {/* [Y5 / R7 / R1] Audit Warning Banners */}
      {(computed.unmounted_equipment_warnings?.length || 0) > 0 && (
        <div className="rounded-2xl bg-amber-950/45 border border-amber-500/55 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-100">
          <div className="space-y-0.5 min-w-0">
            <div className="font-extrabold flex items-center gap-1.5 text-amber-200">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
              有 {computed.unmounted_equipment_warnings!.length} 項啟用設備尚未掛載目標（未計入總價）
            </div>
            <p className="text-[11px] text-amber-200/90">
              {computed.unmounted_equipment_warnings!
                .map((w) => `「${w.equipmentName}」(${w.qty.toLocaleString()} ${w.unit})`)
                .join('、')}
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenEquipmentTab}
            className="px-3 py-1.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 text-amber-100 font-bold text-[11px] whitespace-nowrap cursor-pointer"
          >
            前往步驟 5 掛載
          </button>
        </div>
      )}

      {(computed.unmounted_cad_codes?.length || 0) > 0 && (
        <div className="rounded-2xl bg-amber-950/40 border border-amber-500/50 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-100">
          <div className="space-y-0.5 min-w-0">
            <div className="font-extrabold flex items-center gap-1.5 text-amber-200">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
              有 {computed.unmounted_cad_codes!.length} 個啟用門窗編號目前為 0（未計價）
            </div>
            <p className="text-[11px] text-amber-200/90">
              {computed.unmounted_cad_codes!
                .slice(0, 8)
                .map((w) => `${w.code}(${w.category})`)
                .join('、')}
              {computed.unmounted_cad_codes!.length > 8
                ? ` 等 ${computed.unmounted_cad_codes!.length} 項`
                : ''}
            </p>
          </div>
          {onNavigateToSchedule && (
            <button
              type="button"
              onClick={onNavigateToSchedule}
              className="px-3 py-1.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 text-amber-100 font-bold text-[11px] whitespace-nowrap cursor-pointer"
            >
              前往步驟 4 檢查
            </button>
          )}
        </div>
      )}

      {((computed.cad_unit_mismatches?.length || 0) > 0 ||
        (computed.cad_non_cad_target_warnings?.length || 0) > 0) && (
        <div className="rounded-2xl bg-rose-950/50 border border-rose-500/60 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-100">
          <div className="space-y-0.5 min-w-0">
            <div className="font-extrabold flex items-center gap-1.5 text-rose-200">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
              偵測到門窗掛載異常（
              {(computed.cad_unit_mismatches?.length || 0) > 0
                ? `${computed.cad_unit_mismatches!.length} 筆跨單位`
                : ''}
              {(computed.cad_unit_mismatches?.length || 0) > 0 &&
              (computed.cad_non_cad_target_warnings?.length || 0) > 0
                ? '、'
                : ''}
              {(computed.cad_non_cad_target_warnings?.length || 0) > 0
                ? `${computed.cad_non_cad_target_warnings!.length} 筆誤掛純設備工項`
                : ''}
              ）
            </div>
            <p className="text-[11px] text-rose-200/90">
              請至步驟 4 調整不相容計算基準或改掛至對應的門窗請款品項。
            </p>
          </div>
          {onNavigateToSchedule && (
            <button
              type="button"
              onClick={onNavigateToSchedule}
              className="px-3 py-1.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/50 text-rose-100 font-bold text-[11px] whitespace-nowrap cursor-pointer"
            >
              前往步驟 4 修正
            </button>
          )}
        </div>
      )}

      {/* Inline Manual "+ 新增請款項目" Form (syncs immediately to Steps 2/3/4/5) */}
      {showAddBillingForm && onAddBillingItem && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const cleanName = newBillName.trim();
            if (!cleanName || isNewBillNameDuplicate) return;
            const created: BillingItemConfig = {
              id: `bill_manual_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              name: cleanName,
              category_group: 'CAD主體工程',
              kind: 'cad_quote_item',
              is_manual_billing_item: true,
              unit: newBillUnit.trim() || 'M',
              formula: '0',
              source_keys: [],
              unit_price: Math.max(0, newBillPrice),
              loss_factor: 1.0,
              responsibility: 'self',
              note: newBillNote.trim(),
              enabled: true,
              manual_qty_override: null,
            };
            onAddBillingItem(created);
            setNewBillName('');
            setNewBillPrice(50);
            setNewBillNote('');
            setShowAddBillingForm(false);
          }}
          className="rounded-2xl bg-slate-900/95 border border-sky-500/45 p-4 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-extrabold text-sky-300">
                手動新增請款項目（同步至步驟 2～5 可選清單）
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                新增後，步驟 2/3/4 的門窗掛載與步驟 5 的設備併入選單都會立即出現此項目。
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowAddBillingForm(false)}
              className="p-1 rounded-lg text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
            <div className="sm:col-span-5 space-y-1">
              <label className="text-[11px] font-semibold text-slate-400">品項名稱 *</label>
              <input
                type="text"
                required
                autoFocus
                value={newBillName}
                onChange={(e) => setNewBillName(e.target.value)}
                placeholder="例：玄關二次門矽利康、零星補工"
                className={`w-full rounded-xl bg-slate-950 border px-3 py-2 text-xs text-white focus:outline-none ${
                  isNewBillNameDuplicate ? 'border-rose-500' : 'border-slate-700 focus:border-sky-400'
                }`}
              />
              {isNewBillNameDuplicate && (
                <p className="text-[10.5px] text-rose-300">
                  ⚠️ 已存在同名的啟用工項，請改用不重複的名稱
                </p>
              )}
            </div>

            <div className="sm:col-span-3 space-y-1">
              <label className="text-[11px] font-semibold text-slate-400">單位 *</label>
              <div className="flex items-center gap-1">
                <input
                  type="text"
                  required
                  value={newBillUnit}
                  onChange={(e) => setNewBillUnit(e.target.value)}
                  className="w-14 rounded-xl bg-slate-950 border border-slate-700 px-2 py-2 text-xs font-mono font-bold text-center text-white focus:border-sky-400 focus:outline-none"
                />
                <div className="flex flex-wrap gap-1">
                  {['M', '才', '座', '工', '式'].map((u) => (
                    <button
                      key={u}
                      type="button"
                      onClick={() => setNewBillUnit(u)}
                      className={`px-1.5 py-1 rounded text-[10px] font-bold border cursor-pointer ${
                        newBillUnit === u
                          ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                          : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {u}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="sm:col-span-2 space-y-1">
              <label className="text-[11px] font-semibold text-slate-400">未稅單價 ($)</label>
              <NumericInput
                min={0}
                value={newBillPrice}
                onValueChange={setNewBillPrice}
                className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-xs font-mono font-bold text-white focus:border-sky-400 focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2 space-y-1">
              <label className="text-[11px] font-semibold text-slate-400">備註（選填）</label>
              <input
                type="text"
                value={newBillNote}
                onChange={(e) => setNewBillNote(e.target.value)}
                placeholder="選填"
                className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white focus:border-sky-400 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAddBillingForm(false)}
              className="px-3.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold cursor-pointer"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={!newBillName.trim()}
              className="px-4 py-1.5 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-slate-950 text-xs font-extrabold cursor-pointer"
            >
              新增至請款報價台
            </button>
          </div>
        </form>
      )}

      {/* Clean Dual Total Board: 未稅總計 / 含稅總計 */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="rounded-2xl p-4 border bg-gradient-to-br from-slate-900 to-slate-900/90 border-emerald-500/35 shadow-lg shadow-emerald-950/20">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span className="font-bold text-emerald-300">未稅總計</span>
            <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 font-semibold">
              {enabledItems.length} 項工項
            </span>
          </div>
          <div className="text-3xl sm:text-4xl font-mono font-extrabold text-white tracking-tight mt-1.5">
            ${summary.self_total.toLocaleString()}
          </div>
          <div className="text-[11px] text-slate-400 mt-1 flex items-center justify-between">
            <span>
              標準層 {space_bases.standard_floors}F · {space_bases.total_units} 戶 ·{' '}
              {space_bases.total_baths} 浴 · {space_bases.total_kitchens} 廚
            </span>
          </div>
        </div>

        <div className="rounded-2xl p-4 border bg-slate-900/90 border-slate-800">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span className="font-bold text-sky-300">含稅總計（5% 營業稅）</span>
            <span className="px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 font-mono">
              稅額 ${summary.self_tax_5pct.toLocaleString()}
            </span>
          </div>
          <div className="text-3xl sm:text-4xl font-mono font-extrabold text-sky-200 tracking-tight mt-1.5">
            ${summary.self_total_with_tax.toLocaleString()}
          </div>
          <div className="text-[11px] text-slate-500 mt-1 flex items-center justify-between gap-2 flex-wrap">
            <span>所有啟用之門窗與設備品項即時加總</span>
            {onExportExcel && (
              <button
                type="button"
                onClick={onExportExcel}
                disabled={exportingExcel}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-300 text-xs font-bold transition"
                title="匯出活公式 Excel 請款單 (.xlsx)"
              >
                <Download className={`w-4 h-4 ${exportingExcel ? 'animate-bounce' : ''}`} />
                <span>{exportingExcel ? '產出中...' : '請款單'}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Google-Sheet-Style Horizontal Scrollable Sheet Tabs Bar */}
      <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-1.5 flex items-center gap-1.5 overflow-x-auto">
        <button
          type="button"
          role="tab"
          aria-selected={effectiveSheetTab === 'summary'}
          onClick={() => setActiveSheetTab('summary')}
          className={`shrink-0 px-3 py-2 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 whitespace-nowrap transition ${
            effectiveSheetTab === 'summary'
              ? 'bg-emerald-500 text-slate-950 shadow'
              : 'bg-slate-950/60 text-slate-300 hover:text-white border border-slate-800/80'
          }`}
        >
          <Table2 className="w-3.5 h-3.5 shrink-0" />
          1. 總表
        </button>

        {enabledItems.map((item, idx) => {
          const isSelected = effectiveSheetTab === item.id;
          const row = computedMap.get(item.id);
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => setActiveSheetTab(item.id)}
              className={`shrink-0 px-3 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap transition ${
                isSelected
                  ? 'bg-sky-500 text-slate-950 shadow'
                  : 'bg-slate-950/60 text-slate-300 hover:text-white hover:bg-slate-800/80 border border-slate-800/80'
              }`}
            >
              <span
                className={`text-[10px] font-mono ${
                  isSelected ? 'text-slate-900/80' : 'text-slate-500'
                }`}
              >
                {idx + 2}.
              </span>
              <span className="max-w-[140px] truncate" title={item.name}>
                {formatBillingDisplayName(item.name)}
              </span>
              {row && row.effective_qty > 0 && (
                <span
                  className={`text-[10px] font-mono px-1.5 py-0.5 rounded-full ${
                    isSelected
                      ? 'bg-slate-950/20 text-slate-950 font-extrabold'
                      : 'bg-slate-900 text-sky-300'
                  }`}
                >
                  {row.effective_qty.toLocaleString()}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* ================================================================ */}
      {/* SHEET 1: 1. 總表 (Click row -> open item detail sheet)           */}
      {/* ================================================================ */}
      {effectiveSheetTab === 'summary' && (
        <>
          {enabledItems.length > 0 ? (
            <div className="rounded-2xl border border-slate-800 bg-slate-950/80 overflow-hidden shadow-lg shadow-slate-950/30">
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-xs min-w-[460px] sm:min-w-0">
                  <thead>
                    <tr className="bg-slate-900/95 text-[11px] text-slate-400 border-b border-slate-800 whitespace-nowrap">
                      <th className="sticky left-0 z-10 bg-slate-900 text-left py-2.5 pl-3.5 pr-2.5 font-bold text-slate-200 border-r border-slate-800/80 min-w-[160px] sm:min-w-[230px]">
                        項目（點列看明細分頁）
                      </th>
                      <th className="py-2.5 px-2.5 text-right font-semibold text-slate-300">
                        實作數量
                      </th>
                      <th className="py-2.5 px-2 text-center font-semibold text-slate-300">
                        單位
                      </th>
                      <th className="py-2.5 px-2.5 text-right font-semibold text-slate-300">
                        單價
                      </th>
                      <th className="py-2.5 px-2.5 text-right font-bold text-emerald-300">
                        金額
                      </th>
                      <th className="py-2.5 pl-1.5 pr-3 text-center font-semibold text-slate-400 w-10">
                        編輯
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/75">
                    {enabledItems.map((item, idx) => {
                      const row = computedMap.get(item.id);
                      if (!row) return null;
                      const sheet = computed.item_sheets[item.id];
                      const cadRowCount = sheet && !sheet.isEquipment ? sheet.cadRows.length : 0;

                      return (
                        <tr
                          key={item.id}
                          onClick={() => setActiveSheetTab(item.id)}
                          className="group cursor-pointer hover:bg-sky-500/10 active:bg-sky-500/15 transition"
                        >
                          {/* Column 1: 項目 (Sticky Left) */}
                          <td className="sticky left-0 z-10 bg-slate-950 group-hover:bg-[#0d1c2e] py-2.5 pl-3.5 pr-2.5 border-r border-slate-800/80 transition">
                            <div className="space-y-0.5 max-w-[205px] sm:max-w-[330px]">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-mono text-[10px] text-slate-500">
                                  {idx + 1}.
                                </span>
                                <span
                                  className="font-bold text-slate-100 text-xs sm:text-[13px] leading-snug group-hover:text-sky-200 transition"
                                  title={item.name}
                                >
                                  {formatBillingDisplayName(item.name)}
                                </span>
                                {cadRowCount > 0 && (
                                  <span className="text-[9.5px] font-mono px-1.5 py-0.5 rounded-full bg-sky-500/15 text-sky-300 border border-sky-500/30 whitespace-nowrap">
                                    {cadRowCount} 編號
                                  </span>
                                )}
                                {sheet?.isEquipment && (
                                  <span className="text-[9.5px] px-1.5 py-0.5 rounded bg-violet-500/15 text-violet-300 border border-violet-500/30 whitespace-nowrap">
                                    設備
                                  </span>
                                )}
                                {sheet?.mergedEquipmentRows &&
                                  sheet.mergedEquipmentRows.length > 0 && (
                                    <span className="text-[9.5px] font-mono px-1.5 py-0.5 rounded-full bg-violet-500/15 text-violet-300 border border-violet-500/30 whitespace-nowrap">
                                      +{sheet.mergedEquipmentRows.length} 設備
                                    </span>
                                  )}
                                {sheet?.mergedEquipmentRows?.some((e) => e.unitMismatch) && (
                                  <span
                                    className="text-[9.5px] font-bold px-1.5 py-0.5 rounded-full bg-rose-500/20 text-rose-200 border border-rose-400/60 whitespace-nowrap"
                                    title="併入的設備單位與此請款品項單位不同，請前往步驟 5 確認換算"
                                  >
                                    ⚠️ 含跨單位設備
                                  </span>
                                )}
                                {item.manual_qty_override != null && (
                                  <span className="text-[9.5px] font-bold px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40 whitespace-nowrap">
                                    手動
                                  </span>
                                )}
                              </div>
                              {item.note && (
                                <div className="text-[10.5px] text-slate-400 truncate">
                                  {item.note}
                                </div>
                              )}
                            </div>
                          </td>

                          {/* Column 2: 實作數量 */}
                          <td className="py-2.5 px-2.5 text-right font-mono whitespace-nowrap align-middle">
                            <div className="font-bold text-slate-100">
                              {row.effective_qty.toLocaleString()}
                            </div>
                            {row.loss_factor !== 1 && (
                              <div className="text-[10px] text-sky-300/80">
                                損耗×{row.loss_factor}
                              </div>
                            )}
                          </td>

                          {/* Column 3: 單位 */}
                          <td className="py-2.5 px-2 text-center text-slate-400 whitespace-nowrap align-middle">
                            {row.unit}
                          </td>

                          {/* Column 4: 單價 */}
                          <td className="py-2.5 px-2.5 text-right font-mono text-slate-300 whitespace-nowrap align-middle">
                            ${row.unit_price.toLocaleString()}
                          </td>

                          {/* Column 5: 金額 */}
                          <td className="py-2.5 px-2.5 text-right font-mono whitespace-nowrap align-middle">
                            <span className="text-sm font-extrabold text-emerald-300">
                              ${row.amount.toLocaleString()}
                            </span>
                          </td>

                          {/* Column 6: Edit Price/Note Button */}
                          <td className="py-2.5 pl-1.5 pr-3 text-center whitespace-nowrap align-middle">
                            <div className="inline-flex items-center gap-0.5">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openEditor(item);
                                }}
                                aria-label={`編輯 ${item.name}`}
                                title="調整單價、損耗或備註"
                                className="p-1.5 rounded-lg bg-slate-900 hover:bg-sky-500/20 text-slate-400 hover:text-sky-300 border border-slate-800 transition"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <ChevronRight className="w-3.5 h-3.5 text-slate-600 group-hover:text-sky-400 transition hidden sm:inline" />
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot className="border-t-2 border-slate-700/90 bg-slate-900/95">
                    <tr>
                      <td
                        colSpan={4}
                        className="py-2.5 px-3.5 text-right text-xs font-bold text-slate-300 whitespace-nowrap"
                      >
                        未稅總計（共 {enabledItems.length} 項）
                      </td>
                      <td className="py-2.5 px-2.5 text-right font-mono text-base font-extrabold text-emerald-300 whitespace-nowrap">
                        ${summary.self_total.toLocaleString()}
                      </td>
                      <td />
                    </tr>
                    <tr className="border-t border-slate-800/80 bg-slate-900/70">
                      <td
                        colSpan={4}
                        className="py-2 px-3.5 text-right text-xs font-semibold text-slate-400 whitespace-nowrap"
                      >
                        營業稅（5%）
                      </td>
                      <td className="py-2 px-2.5 text-right font-mono text-sm font-bold text-slate-200 whitespace-nowrap">
                        ${summary.self_tax_5pct.toLocaleString()}
                      </td>
                      <td />
                    </tr>
                    <tr className="border-t border-slate-800/90 bg-slate-950/90">
                      <td
                        colSpan={4}
                        className="py-2.5 px-3.5 text-right text-xs font-extrabold text-sky-200 whitespace-nowrap"
                      >
                        含稅總計
                      </td>
                      <td className="py-2.5 px-2.5 text-right font-mono text-base font-extrabold text-white whitespace-nowrap">
                        ${summary.self_total_with_tax.toLocaleString()}
                      </td>
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-slate-800 p-10 text-center text-sm text-slate-500">
              目前尚未啟用任何請款工項
            </div>
          )}

          {/* Disabled Billing Items Toggle & Re-Enable Section */}
          {disabledItems.length > 0 && (
            <div className="rounded-2xl border border-slate-800/90 bg-slate-900/60 overflow-hidden">
              <button
                type="button"
                onClick={() => setShowDisabledItems((prev) => !prev)}
                aria-expanded={showDisabledItems}
                className="w-full px-4 py-3 flex items-center justify-between gap-2 text-xs font-bold text-slate-300 hover:bg-slate-800/60 transition"
              >
                <span className="inline-flex items-center gap-2">
                  {showDisabledItems ? (
                    <EyeOff className="w-4 h-4 text-amber-400" />
                  ) : (
                    <Eye className="w-4 h-4 text-slate-400" />
                  )}
                  <span>
                    {showDisabledItems ? '隱藏已停用工項' : '顯示已停用工項'}
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30 font-mono text-[11px]">
                    {disabledItems.length}
                  </span>
                </span>
                <span className="text-[11px] text-slate-500 font-normal">
                  {showDisabledItems ? '點擊收合' : '點擊檢視或重新啟用'}
                </span>
              </button>

              {showDisabledItems && (
                <div className="border-t border-slate-800/80 divide-y divide-slate-800/70 bg-slate-950/65">
                  {disabledItems.map((item) => (
                    <div
                      key={item.id}
                      className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 opacity-85 hover:opacity-100 transition"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className="text-xs sm:text-[13px] font-bold text-slate-300 line-through decoration-slate-500"
                            title={item.name}
                          >
                            {formatBillingDisplayName(item.name)}
                          </span>
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 border border-slate-700">
                            {item.category_group}
                          </span>
                          <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30 font-semibold">
                            已停用
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono flex items-center gap-2 flex-wrap">
                          <span>
                            單價 ${item.unit_price.toLocaleString()} / {item.unit}
                          </span>
                          {item.note && (
                            <span className="font-sans text-slate-400 truncate max-w-[260px]">
                              · {item.note}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEditor(item)}
                          className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 text-[11px] font-bold inline-flex items-center gap-1 transition"
                        >
                          <Pencil className="w-3 h-3" />
                          編輯
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateBillingItem({ ...item, enabled: true }, false)
                          }
                          className="px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/45 text-emerald-300 text-[11px] font-extrabold inline-flex items-center gap-1 transition"
                        >
                          <RotateCcw className="w-3 h-3" />
                          重新啟用
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* ================================================================ */}
      {/* SHEETS 2..N: [品項名稱] Dedicated Matrix Sheet                    */}
      {/* ================================================================ */}
      {effectiveSheetTab !== 'summary' && activeDetailItem && activeDetailSheet && (
        <div className="space-y-3">
          {/* Detail Sheet Action Header */}
          <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0 flex-wrap">
              <button
                type="button"
                onClick={() => setActiveSheetTab('summary')}
                className="px-2.5 py-1.5 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-700 text-xs font-bold text-slate-200 inline-flex items-center gap-1 transition"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                回總表
              </button>
              <div className="min-w-0">
                <h3 className="text-sm font-extrabold text-white truncate" title={activeDetailSheet.itemName}>
                  {formatBillingDisplayName(activeDetailSheet.itemName)}
                </h3>
                <div className="text-[11px] text-slate-400 font-mono">
                  合計 {activeDetailSheet.effectiveQty.toLocaleString()} {activeDetailSheet.unit} × $
                  {activeDetailSheet.unitPrice.toLocaleString()} ＝{' '}
                  <strong className="text-emerald-300">
                    ${activeDetailSheet.amount.toLocaleString()}
                  </strong>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {!activeDetailSheet.isEquipment &&
                standardFloor &&
                onToggleHotspotAllocation && (
                  <button
                    type="button"
                    onClick={() => setHotspotOpen(true)}
                    className="px-3 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/45 text-emerald-200 text-xs font-extrabold inline-flex items-center gap-1.5 transition"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    樓層分佈熱點
                  </button>
                )}
              {activeDetailSheet.isEquipment && (
                <button
                  type="button"
                  onClick={onOpenEquipmentTab}
                  className="px-3 py-1.5 rounded-xl bg-violet-500/20 hover:bg-violet-500/30 border border-violet-500/45 text-violet-200 text-xs font-extrabold inline-flex items-center gap-1.5 transition"
                >
                  <Wrench className="w-3.5 h-3.5" />
                  前往「設備與其他」微調數量
                </button>
              )}
              <button
                type="button"
                onClick={() => openEditor(activeDetailItem)}
                className="px-3 py-1.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-sky-200 text-xs font-bold inline-flex items-center gap-1 transition"
              >
                <Pencil className="w-3.5 h-3.5" />
                單價／備註
              </button>
            </div>
          </div>

          {/* CAD Door/Window Allocation Matrix Table + Merged Equipment Sources */}
          {!activeDetailSheet.isEquipment ? (
            activeDetailSheet.cadRows.length > 0 ||
            (activeDetailSheet.mergedEquipmentRows?.length ?? 0) > 0 ? (
              <div className="space-y-3">
                {activeDetailSheet.cadRows.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-slate-400">
                      <span>
                        點擊<strong className="text-sky-300">圖面編號</strong>可檢視分布位置與 2D 平面圖（點欄位標題可排序，依案場永久記憶）
                      </span>
                      <div className="inline-flex items-center gap-1.5">
                        <span className="text-slate-500">排序：</span>
                        <select
                          aria-label="選擇明細排序欄位"
                          value={detailSort.col}
                          onChange={(e) =>
                            applyDetailSort({
                              col: e.target.value as BillingDetailSortCol,
                              dir: detailSort.dir,
                            })
                          }
                          className="rounded-lg bg-slate-900 border border-slate-700/80 px-2 py-1 text-[11px] font-bold text-slate-200 focus:outline-none focus:border-sky-400 cursor-pointer"
                        >
                          {BILLING_DETAIL_SORT_OPTIONS.map(([k, label]) => (
                            <option key={k} value={k}>
                              {k === 'totalMeasure' ? `總${activeDetailSheet.unit}` : label}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() =>
                            applyDetailSort({
                              col: detailSort.col,
                              dir: detailSort.dir === 'asc' ? 'desc' : 'asc',
                            })
                          }
                          className="px-2 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-[11px] font-bold text-cyan-300 inline-flex items-center gap-1 cursor-pointer transition"
                          title="切換升冪 / 降冪"
                        >
                          {detailSort.dir === 'asc' ? (
                            <>
                              <ArrowUp className="w-3 h-3" />
                              升冪
                            </>
                          ) : (
                            <>
                              <ArrowDown className="w-3 h-3" />
                              降冪
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                    <div className="rounded-2xl border border-slate-800 bg-slate-950/85 overflow-hidden shadow-lg shadow-slate-950/30">
                      <div className="overflow-auto max-h-[72vh]">
                        <table className="w-full border-collapse text-xs">
                          <thead>
                            <tr className="bg-slate-900 text-[11px] text-slate-400 border-b border-slate-800 whitespace-nowrap">
                              {(() => {
                                const renderSortIcon = (col: BillingDetailSortCol) => {
                                  if (detailSort.col !== col) {
                                    return <ArrowUpDown className="w-3 h-3 text-slate-600 shrink-0" />;
                                  }
                                  return detailSort.dir === 'asc' ? (
                                    <ArrowUp className="w-3 h-3 text-cyan-300 shrink-0" />
                                  ) : (
                                    <ArrowDown className="w-3 h-3 text-cyan-300 shrink-0" />
                                  );
                                };
                                return (
                                  <>
                                    <th className="sticky top-0 left-0 z-30 bg-slate-900 py-2.5 pl-3 pr-2 text-left font-bold text-slate-200 border-r border-slate-800/80 border-b border-slate-800 w-[104px] min-w-[104px] max-w-[104px]">
                                      <button
                                        type="button"
                                        onClick={() => toggleDetailSortCol('code')}
                                        className="inline-flex items-center gap-1 hover:text-cyan-200 cursor-pointer"
                                      >
                                        <span>圖面編號</span>
                                        {renderSortIcon('code')}
                                      </button>
                                    </th>
                                    <th className="sticky top-0 left-[104px] z-30 bg-slate-900 py-2.5 px-2.5 text-left font-bold text-slate-200 border-r border-slate-700/90 border-b border-slate-800 whitespace-nowrap">
                                      <button
                                        type="button"
                                        onClick={() => toggleDetailSortCol('category')}
                                        className="inline-flex items-center gap-1 hover:text-cyan-200 cursor-pointer"
                                      >
                                        <span>分類</span>
                                        {renderSortIcon('category')}
                                      </button>
                                    </th>
                                    <th className="sticky top-0 z-20 bg-slate-900 py-2.5 px-2 text-right font-semibold border-b border-slate-800">
                                      <button
                                        type="button"
                                        onClick={() => toggleDetailSortCol('height')}
                                        className="inline-flex items-center gap-0.5 hover:text-cyan-200 cursor-pointer"
                                      >
                                        <span>高</span>
                                        {renderSortIcon('height')}
                                      </button>
                                    </th>
                                    <th className="sticky top-0 z-20 bg-slate-900 py-2.5 px-2 text-right font-semibold border-b border-slate-800">
                                      <button
                                        type="button"
                                        onClick={() => toggleDetailSortCol('width')}
                                        className="inline-flex items-center gap-0.5 hover:text-cyan-200 cursor-pointer"
                                      >
                                        <span>寬</span>
                                        {renderSortIcon('width')}
                                      </button>
                                    </th>
                                    <th className="sticky top-0 z-20 bg-slate-900 py-2.5 px-2 text-right font-semibold text-sky-300 border-b border-slate-800">
                                      <button
                                        type="button"
                                        onClick={() => toggleDetailSortCol('singleSize')}
                                        className="inline-flex items-center gap-0.5 hover:text-sky-200 cursor-pointer"
                                      >
                                        <span>單次尺寸</span>
                                        {renderSortIcon('singleSize')}
                                      </button>
                                    </th>
                                    <th className="sticky top-0 z-20 bg-slate-900 py-2.5 px-2 text-center font-semibold text-amber-300 border-b border-slate-800">
                                      <button
                                        type="button"
                                        onClick={() => toggleDetailSortCol('multiplier')}
                                        className="inline-flex items-center gap-0.5 hover:text-amber-200 cursor-pointer"
                                      >
                                        <span>次數</span>
                                        {renderSortIcon('multiplier')}
                                      </button>
                                    </th>
                                    {activeDetailSheet.residentialUnits.map((u) => (
                                      <th
                                        key={u}
                                        className="sticky top-0 z-20 bg-slate-900 py-2.5 px-2 text-center font-mono font-bold text-slate-200 border-b border-slate-800"
                                      >
                                        {u}
                                      </th>
                                    ))}
                                    <th className="sticky top-0 z-20 bg-slate-900 py-2.5 px-2 text-center font-semibold text-slate-400 border-b border-slate-800">
                                      公設
                                    </th>
                                    <th className="sticky top-0 z-20 bg-slate-900 py-2.5 px-2 text-center font-semibold text-violet-300 border-b border-slate-800">
                                      非標準層
                                    </th>
                                    <th className="sticky top-0 z-20 bg-slate-900 py-2.5 px-2 text-right font-semibold text-slate-300 border-b border-slate-800">
                                      <button
                                        type="button"
                                        onClick={() => toggleDetailSortCol('perFloorCount')}
                                        className="inline-flex items-center gap-0.5 hover:text-white cursor-pointer"
                                      >
                                        <span>每層數</span>
                                        {renderSortIcon('perFloorCount')}
                                      </button>
                                    </th>
                                    <th className="sticky top-0 z-20 bg-slate-900 py-2.5 px-2 text-right font-semibold text-slate-400 border-b border-slate-800">
                                      <button
                                        type="button"
                                        onClick={() => toggleDetailSortCol('floors')}
                                        className="inline-flex items-center gap-0.5 hover:text-white cursor-pointer"
                                      >
                                        <span>樓層數</span>
                                        {renderSortIcon('floors')}
                                      </button>
                                    </th>
                                    <th className="sticky top-0 z-20 bg-slate-900 py-2.5 px-2 text-right font-bold text-slate-100 border-b border-slate-800">
                                      <button
                                        type="button"
                                        onClick={() => toggleDetailSortCol('totalQty')}
                                        className="inline-flex items-center gap-0.5 hover:text-cyan-200 cursor-pointer"
                                      >
                                        <span>總數</span>
                                        {renderSortIcon('totalQty')}
                                      </button>
                                    </th>
                                    <th className="sticky top-0 z-20 bg-slate-900 py-2.5 pl-2 pr-3 text-right font-bold text-emerald-300 border-b border-slate-800">
                                      <button
                                        type="button"
                                        onClick={() => toggleDetailSortCol('totalMeasure')}
                                        className="inline-flex items-center gap-0.5 hover:text-emerald-200 cursor-pointer"
                                      >
                                        <span>總{activeDetailSheet.unit}</span>
                                        {renderSortIcon('totalMeasure')}
                                      </button>
                                    </th>
                                  </>
                                );
                              })()}
                            </tr>
                          </thead>
                      <tbody className="divide-y divide-slate-800/75">
                        {sortedDetailCadRows.map((r) => {
                          const floorLabel =
                            r.isMultiFloorSplit && r.floorNames?.length
                              ? r.floorNames.join('、')
                              : '';
                          const modalGroupLabel = r.floorGroupLabel
                            ? floorLabel
                              ? `${r.floorGroupLabel} · ${floorLabel}`
                              : r.floorGroupLabel
                            : floorLabel || undefined;
                          return (
                            <tr
                              key={r.key}
                              className="transition hover:bg-slate-900/65 whitespace-nowrap"
                            >
                              <td className="sticky left-0 z-10 py-2 pl-3 pr-2 border-r border-slate-800/80 bg-slate-950 w-[104px] min-w-[104px] max-w-[104px]">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setDetailDistModal({
                                      code: r.code,
                                      floorIds: r.floorIds,
                                      groupLabel: modalGroupLabel,
                                    })
                                  }
                                  title="點擊檢視分布位置明細與 2D 平面圖"
                                  className="flex flex-col items-start leading-tight text-left cursor-pointer group max-w-full"
                                >
                                  <span className="font-mono font-extrabold text-white group-hover:text-cyan-300 group-hover:underline transition">
                                    {r.code}
                                  </span>
                                  {r.floorGroupLabel ? (
                                    <span
                                      className="text-[9px] font-sans font-bold text-cyan-300 truncate max-w-[88px]"
                                      title={r.floorGroupLabel}
                                    >
                                      ({r.floorGroupLabel})
                                    </span>
                                  ) : r.isPerMarkerOverride ? (
                                    <span className="text-[9px] font-sans font-bold text-amber-300">
                                      (局部客製)
                                    </span>
                                  ) : null}
                                  {floorLabel && (
                                    <span
                                      className="text-[9px] font-sans text-slate-400 truncate max-w-[88px]"
                                      title={floorLabel}
                                    >
                                      {floorLabel}
                                    </span>
                                  )}
                                </button>
                              </td>
                              <td className="sticky left-[104px] z-10 py-2 px-2.5 border-r border-slate-700/90 bg-slate-950 whitespace-nowrap">
                                <span
                                  className={`text-[10.5px] font-semibold px-2 py-0.5 rounded-full border whitespace-nowrap ${getCategoryBadgeClass(
                                    r.category,
                                    customCategories
                                  )}`}
                                >
                                  {r.category}
                                </span>
                              </td>
                              <td className="py-2 px-2 text-right font-mono text-slate-300">
                                {r.height.toFixed(2)}
                              </td>
                              <td className="py-2 px-2 text-right font-mono text-slate-300">
                                {r.width.toFixed(2)}
                              </td>
                              <td className="py-2 px-2 text-right font-mono text-sky-300">
                                <div>{r.singleSize}</div>
                                <div className="text-[9.5px] font-sans text-slate-500">
                                  {PERIMETER_MODE_SHORT_LABELS[r.perimeterMode]}
                                </div>
                              </td>
                              <td className="py-2 px-2 text-center font-mono">
                                <span
                                  className={`px-1.5 py-0.5 rounded-md font-extrabold text-[11px] ${
                                    r.multiplier >= 2
                                      ? 'bg-amber-500/20 text-amber-300 border border-amber-500/35'
                                      : 'bg-slate-800 text-slate-200'
                                  }`}
                                >
                                  ×{r.multiplier}
                                </span>
                              </td>
                              {activeDetailSheet.residentialUnits.map((u) => {
                                const cnt = r.unitCounts[u] || 0;
                                return (
                                  <td
                                    key={u}
                                    className={`py-2 px-2 text-center font-mono ${
                                      cnt > 0 ? 'text-white font-bold' : 'text-slate-700'
                                    }`}
                                  >
                                    {cnt > 0 ? cnt : '—'}
                                  </td>
                                );
                              })}
                              <td
                                className={`py-2 px-2 text-center font-mono ${
                                  r.publicCount > 0 ? 'text-cyan-300 font-bold' : 'text-slate-700'
                                }`}
                              >
                                {r.publicCount > 0 ? r.publicCount : '—'}
                              </td>
                              <td
                                className={`py-2 px-2 text-center font-mono ${
                                  r.nonStandardCount > 0
                                    ? 'text-violet-300 font-bold'
                                    : 'text-slate-700'
                                }`}
                              >
                                {r.nonStandardCount > 0 ? r.nonStandardCount : '—'}
                              </td>
                              <td className="py-2 px-2 text-right font-mono text-slate-200 font-semibold">
                                {r.perFloorCount}
                              </td>
                              <td className="py-2 px-2 text-right font-mono text-slate-400">
                                {r.floors}
                              </td>
                              <td className="py-2 px-2 text-right font-mono font-bold text-white">
                                {r.totalQty}
                              </td>
                              <td className="py-2 pl-2 pr-3 text-right font-mono font-extrabold text-emerald-300">
                                {r.totalMeasure.toLocaleString()}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot className="border-t-2 border-slate-700 bg-slate-900/95 whitespace-nowrap">
                        <tr>
                          <td
                            colSpan={6 + activeDetailSheet.residentialUnits.length + 4}
                            className="py-2.5 px-3 text-right text-xs font-bold text-slate-300"
                          >
                            本分頁合計（共 {activeDetailSheet.cadRows.length} 列）
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono font-extrabold text-white">
                            {activeDetailSheet.totalQty.toLocaleString()}
                          </td>
                          <td className="py-2.5 pl-2 pr-3 text-right font-mono text-sm font-extrabold text-sky-300">
                            {activeDetailSheet.totalMeasure.toLocaleString()}{' '}
                            {activeDetailSheet.unit}
                          </td>
                        </tr>
                        <tr className="border-t border-slate-800 bg-slate-950/90">
                          <td
                            colSpan={6 + activeDetailSheet.residentialUnits.length + 4}
                            className="py-2.5 px-3 text-right text-xs text-slate-400 font-mono"
                          >
                            小計：{activeDetailSheet.totalMeasure.toLocaleString()}{' '}
                            {activeDetailSheet.unit} × 損耗 {activeDetailSheet.lossFactor} × $
                            {activeDetailSheet.unitPrice.toLocaleString()}/{activeDetailSheet.unit}
                          </td>
                          <td
                            colSpan={2}
                            className="py-2.5 pl-2 pr-3 text-right font-mono text-base font-extrabold text-emerald-300"
                          >
                            ${activeDetailSheet.amount.toLocaleString()}
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>
                  </div>
                )}

                {activeDetailSheet.mergedEquipmentRows &&
                  activeDetailSheet.mergedEquipmentRows.length > 0 && (
                    <div className="rounded-2xl border border-violet-500/35 bg-slate-950/85 overflow-hidden shadow-lg shadow-slate-950/30">
                      <div className="px-3.5 py-2.5 bg-violet-950/25 border-b border-violet-500/25 flex items-center justify-between gap-2">
                        <div className="text-xs font-extrabold text-violet-200 flex items-center gap-1.5">
                          <Wrench className="w-3.5 h-3.5 text-violet-400" />
                          併入的設備與其他來源（{activeDetailSheet.mergedEquipmentRows.length} 項）
                        </div>
                        <button
                          type="button"
                          onClick={onOpenEquipmentTab}
                          className="text-[11px] font-bold text-violet-300 hover:text-violet-200 hover:underline cursor-pointer"
                        >
                          前往步驟 5 調整 →
                        </button>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full border-collapse text-xs">
                          <thead>
                            <tr className="bg-slate-900/90 text-[11px] text-slate-400 border-b border-slate-800 whitespace-nowrap">
                              <th className="py-2 px-3 text-left font-bold text-slate-200">
                                設備品項名稱
                              </th>
                              <th className="py-2 px-3 text-left font-semibold text-slate-300">
                                計算公式
                              </th>
                              <th className="py-2 px-3 text-right font-bold text-emerald-300">
                                數量
                              </th>
                              <th className="py-2 px-3 text-center font-semibold text-slate-300 w-16">
                                單位
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-800/70">
                            {activeDetailSheet.mergedEquipmentRows.map((eq) => (
                              <tr
                                key={eq.id}
                                className={
                                  eq.unitMismatch
                                    ? 'bg-rose-950/40 border-l-4 border-l-rose-500 hover:bg-rose-950/55'
                                    : 'hover:bg-slate-900/60'
                                }
                              >
                                <td className="py-2 px-3 font-bold text-white">
                                  <div className="flex flex-col gap-0.5">
                                    <span className="inline-flex items-center gap-1.5">
                                      <span className="text-[9.5px] px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-300 border border-violet-500/35">
                                        設備
                                      </span>
                                      <span>{eq.name}</span>
                                    </span>
                                    {eq.unitMismatch && (
                                      <span className="text-[10.5px] font-bold text-rose-300">
                                        ⚠️ 單位不符（設備「{eq.unit}」直接併入「{activeDetailSheet.unit}」），請前往步驟 5 確認換算
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td className="py-2 px-3 font-mono text-[11px] text-slate-300">
                                  {eq.formulaLabel}
                                </td>
                                <td
                                  className={`py-2 px-3 text-right font-mono font-extrabold ${
                                    eq.unitMismatch ? 'text-rose-300' : 'text-emerald-300'
                                  }`}
                                >
                                  {eq.totalQty.toLocaleString()}
                                </td>
                                <td
                                  className={`py-2 px-3 text-center font-bold ${
                                    eq.unitMismatch ? 'text-rose-300' : 'text-slate-300'
                                  }`}
                                >
                                  {eq.unit}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-950/60 p-8 text-center space-y-2">
                <div className="text-sm font-bold text-slate-300">
                  目前沒有門窗掛載「{formatBillingDisplayName(activeDetailSheet.itemName)}」
                </div>
                <p className="text-xs text-slate-500">
                  可至「標準層」點擊任一門窗標點，或至「鋁門窗細項」展開門窗編號列，點擊「＋ 掛載其他請款品項」加入此品項。
                </p>
              </div>
            )
          ) : (
            /* Equipment & Other Matrix Table */
            activeDetailSheet.equipmentRow && (
              <div className="space-y-3">
              <div className="rounded-2xl border border-slate-800 bg-slate-950/85 overflow-hidden shadow-lg shadow-slate-950/30">
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-900/95 text-[11px] text-slate-400 border-b border-slate-800 whitespace-nowrap">
                        <th className="sticky left-0 z-10 bg-slate-900 py-2.5 pl-3 pr-2.5 text-left font-bold text-slate-200 border-r border-slate-800/80 min-w-[160px]">
                          品項說明
                        </th>
                        {activeDetailSheet.residentialUnits.map((u) => (
                          <th
                            key={u}
                            className="py-2.5 px-2 text-center font-mono font-bold text-slate-200 bg-slate-900/70"
                          >
                            {u}
                          </th>
                        ))}
                        <th className="py-2.5 px-2 text-center font-semibold text-violet-300">
                          非標準層／調整
                        </th>
                        <th className="py-2.5 px-2 text-right font-semibold text-slate-300">
                          每層數
                        </th>
                        <th className="py-2.5 px-2 text-right font-semibold text-slate-400">
                          樓層數
                        </th>
                        <th className="py-2.5 px-2 text-right font-bold text-emerald-300">
                          總數
                        </th>
                        <th className="py-2.5 pl-2 pr-3 text-center font-semibold text-slate-300">
                          單位
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr className="whitespace-nowrap">
                        <td className="sticky left-0 z-10 bg-slate-950 py-3 pl-3 pr-2.5 border-r border-slate-800/80">
                          <div className="font-bold text-white" title={activeDetailSheet.equipmentRow.name}>
                            {formatBillingDisplayName(activeDetailSheet.equipmentRow.name)}
                          </div>
                          <div className="text-[10.5px] text-slate-400 mt-0.5">
                            {activeDetailSheet.equipmentRow.description}
                          </div>
                        </td>
                        {activeDetailSheet.residentialUnits.map((u) => {
                          const cnt = activeDetailSheet.equipmentRow!.unitCounts[u] || 0;
                          return (
                            <td
                              key={u}
                              className={`py-3 px-2 text-center font-mono ${
                                cnt > 0 ? 'text-white font-bold' : 'text-slate-700'
                              }`}
                            >
                              {cnt > 0 ? cnt : '—'}
                            </td>
                          );
                        })}
                        <td
                          className={`py-3 px-2 text-center font-mono ${
                            activeDetailSheet.equipmentRow.nonStandardCount !== 0
                              ? 'text-violet-300 font-bold'
                              : 'text-slate-700'
                          }`}
                        >
                          {activeDetailSheet.equipmentRow.nonStandardCount !== 0
                            ? activeDetailSheet.equipmentRow.nonStandardCount
                            : '—'}
                        </td>
                        <td className="py-3 px-2 text-right font-mono text-slate-200 font-semibold">
                          {activeDetailSheet.equipmentRow.perFloorCount}
                        </td>
                        <td className="py-3 px-2 text-right font-mono text-slate-400">
                          {activeDetailSheet.equipmentRow.floors}
                        </td>
                        <td className="py-3 px-2 text-right font-mono text-sm font-extrabold text-emerald-300">
                          {activeDetailSheet.equipmentRow.totalQty.toLocaleString()}
                        </td>
                        <td className="py-3 pl-2 pr-3 text-center text-slate-300">
                          {activeDetailSheet.equipmentRow.unit}
                        </td>
                      </tr>
                    </tbody>
                    <tfoot className="border-t-2 border-slate-700 bg-slate-950/90 whitespace-nowrap">
                      <tr>
                        <td
                          colSpan={1 + activeDetailSheet.residentialUnits.length + 3}
                          className="py-2.5 px-3 text-right text-xs text-slate-400 font-mono"
                        >
                          小計：{activeDetailSheet.totalQty.toLocaleString()}{' '}
                          {activeDetailSheet.unit} × 損耗 {activeDetailSheet.lossFactor} × $
                          {activeDetailSheet.unitPrice.toLocaleString()}/{activeDetailSheet.unit}
                        </td>
                        <td
                          colSpan={2}
                          className="py-2.5 pl-2 pr-3 text-right font-mono text-base font-extrabold text-emerald-300"
                        >
                          ${activeDetailSheet.amount.toLocaleString()}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
              {activeDetailSheet.mergedEquipmentRows &&
                activeDetailSheet.mergedEquipmentRows.length > 0 && (
                  <div className="rounded-2xl border border-violet-500/35 bg-slate-950/85 overflow-hidden">
                    <div className="px-3.5 py-2 bg-violet-950/25 border-b border-violet-500/25 text-xs font-extrabold text-violet-200">
                      另含併入之設備來源（{activeDetailSheet.mergedEquipmentRows.length} 項）
                    </div>
                    <div className="divide-y divide-slate-800/70">
                      {activeDetailSheet.mergedEquipmentRows.map((eq) => (
                        <div
                          key={eq.id}
                          className="px-3.5 py-2 flex items-center justify-between gap-2 text-xs"
                        >
                          <span className="font-bold text-white">{eq.name}</span>
                          <span className="font-mono text-slate-400 text-[11px]">
                            {eq.formulaLabel}
                          </span>
                          <span className="font-mono font-extrabold text-emerald-300">
                            {eq.totalQty.toLocaleString()} {eq.unit}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )
          )}
        </div>
      )}

      {/* ================================================================ */}
      {/* BOTTOM EDIT DRAWER FOR SELECTED BILLING ITEM                      */}
      {/* ================================================================ */}
      {editingItem && draftPreview && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setEditingItem(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-xl rounded-t-3xl sm:rounded-2xl bg-slate-900 border-t sm:border border-slate-700 shadow-2xl max-h-[92vh] flex flex-col overflow-hidden"
          >
            {/* Drawer Header */}
            <div className="px-5 py-4 border-b border-slate-800 flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="text-[11px] text-sky-400 font-semibold">
                  {editingItem.category_group} · 現場即時試算編輯
                </div>
                <input
                  value={formatBillingDisplayName(editingItem.name)}
                  onChange={(e) =>
                    setEditingItem({ ...editingItem, name: e.target.value })
                  }
                  title={editingItem.name}
                  className={`mt-0.5 w-full bg-transparent text-base font-extrabold text-white focus:outline-none focus:border-b ${
                    isEditingNameDuplicate ? 'border-b border-rose-500' : 'focus:border-sky-400'
                  }`}
                />
                {isEditingNameDuplicate && (
                  <p className="text-[11px] text-rose-300 mt-1">
                    ⚠️ 已存在同名的啟用工項，請改用不重複的名稱以免混淆
                  </p>
                )}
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
              <div className="text-xs text-slate-400 flex items-center gap-2 flex-wrap">
                <span>
                  實作數量：
                  <strong className="text-white font-mono text-sm ml-1">
                    {draftPreview.effective_qty.toLocaleString()} {editingItem.unit}
                  </strong>
                  {editingItem.loss_factor !== 1 && (
                    <span className="ml-1.5 text-[11px] text-slate-500">
                      (淨量 {draftPreview.raw_qty} × {editingItem.loss_factor})
                    </span>
                  )}
                </span>
                {!editingItem.enabled && (
                  <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[10.5px] font-bold">
                    已停用・不計入總計
                  </span>
                )}
              </div>
              <div
                className={`font-mono text-xl font-extrabold ${
                  editingItem.enabled
                    ? 'text-emerald-300'
                    : 'text-slate-500 line-through'
                }`}
              >
                ${draftPreview.amount.toLocaleString()}
              </div>
            </div>

            {/* Drawer Scroll Body */}
            <div className="p-5 space-y-5 overflow-y-auto flex-1">
              {/* 1. Price, Loss Factor & Unit */}
              <div className="grid grid-cols-3 gap-2.5">
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-400">單價 ($)</label>
                  <NumericInput
                    min={0}
                    value={editingItem.unit_price}
                    onValueChange={(v) =>
                      setEditingItem({
                        ...editingItem,
                        unit_price: v,
                      })
                    }
                    className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm font-mono font-bold text-white focus:border-sky-400 focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-400">損耗係數</label>
                  <NumericInput
                    min={0.1}
                    value={editingItem.loss_factor}
                    onValueChange={(v) =>
                      setEditingItem({
                        ...editingItem,
                        loss_factor: v,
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

              {/* 1B. Sync Unit Price Back to Builder Quote Template */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-violet-500/10 border border-violet-500/35 px-3 py-2">
                <div className="text-[11px] text-violet-200 min-w-0 truncate">
                  {activeQuoteTemplate
                    ? `歸屬範本：${activeQuoteTemplate.name}`
                    : '尚未套用建商範本（可先於上方選擇）'}
                </div>
                <button
                  type="button"
                  disabled={syncingPriceToTemplate || !activeQuoteTemplate}
                  onClick={async () => {
                    setSyncingPriceToTemplate(true);
                    try {
                      await onSyncPriceToQuoteTemplate(editingItem);
                    } finally {
                      setSyncingPriceToTemplate(false);
                    }
                  }}
                  className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-violet-500 hover:bg-violet-400 disabled:opacity-40 text-slate-950 font-extrabold text-[11px] transition"
                >
                  <RefreshCw
                    className={`w-3 h-3 ${syncingPriceToTemplate ? 'animate-spin' : ''}`}
                  />
                  🔄 同步更新單價回建商範本
                </button>
              </div>

              {/* 2. Simple Plain Note Input (Responsibility UI completely removed) */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-300">備註</label>
                <input
                  type="text"
                  value={editingItem.note}
                  onChange={(e) => setEditingItem({ ...editingItem, note: e.target.value })}
                  placeholder="輸入施工或報價備註（選填）..."
                  className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3.5 py-2 text-xs text-slate-100 placeholder:text-slate-600 focus:border-sky-400 focus:outline-none"
                />
              </div>

              {/* 3A. CAD items use Step 4 Single Source of Truth; non-CAD formula items keep Chinese source checkboxes */}
              {useChineseSourcesUI && (
                <div className="rounded-2xl bg-slate-950 border border-slate-800 p-3.5 space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-xs font-bold text-sky-300 flex items-center gap-1.5">
                      <Calculator className="w-3.5 h-3.5" />
                      {editingItem.kind.startsWith('cad_') ? '數量來源（由步驟 4 統一控管）' : '資料來源勾選（中文）'}
                    </span>
                    <div className="inline-flex rounded-lg bg-slate-900 border border-slate-800 p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() =>
                          setEditingItem({
                            ...editingItem,
                            manual_qty_override: null,
                            source_keys: Array.isArray(editingItem.source_keys)
                              ? editingItem.source_keys
                              : inferSourceKeysFromItem(editingItem),
                          })
                        }
                        className={`px-2.5 py-1 rounded-md font-bold transition ${
                          editingItem.manual_qty_override == null
                            ? 'bg-sky-500 text-slate-950'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {editingItem.kind.startsWith('cad_') ? '依步驟 4 門窗表' : '勾選來源加總'}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setEditingItem({
                            ...editingItem,
                            manual_qty_override: draftPreview.raw_qty,
                          })
                        }
                        className={`px-2.5 py-1 rounded-md font-bold transition ${
                          editingItem.manual_qty_override != null
                            ? 'bg-amber-400 text-slate-950'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        手動固定數量
                      </button>
                    </div>
                  </div>

                  {editingItem.manual_qty_override != null ? (
                    <div className="rounded-xl bg-slate-900 border border-amber-500/40 p-3 space-y-2">
                      <label className="text-xs text-amber-200 font-semibold block">
                        手動指定固定淨數量（{editingItem.unit}）
                      </label>
                      <NumericInput
                        min={0}
                        value={editingItem.manual_qty_override ?? 0}
                        onValueChange={(v) =>
                          setEditingItem({
                            ...editingItem,
                            manual_qty_override: v,
                          })
                        }
                        className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm font-mono font-bold text-white focus:border-amber-400 focus:outline-none"
                      />
                    </div>
                  ) : editingItem.kind.startsWith('cad_') ? (
                    <div className="rounded-xl bg-slate-900/90 border border-sky-500/30 p-3.5 space-y-2.5 text-xs text-slate-300">
                      <p className="leading-relaxed">
                        門窗請款掛載由<strong className="text-sky-300">「步驟 4 門窗表」</strong>統一控管（單一真相來源）。此抽屜僅調整品項名稱、單位、單價、損耗、手動覆寫與啟用狀態，避免雙邊設定衝突。
                      </p>
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <span className="font-mono text-[11px] text-emerald-300">
                          目前明細合計：{draftPreview.raw_qty.toLocaleString()} {editingItem.unit}
                        </span>
                        {onNavigateToSchedule && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingItem(null);
                              onNavigateToSchedule();
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/50 text-sky-200 font-bold text-[11px] cursor-pointer transition"
                          >
                            前往步驟 4 調整門窗掛載
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="space-y-3 max-h-64 overflow-y-auto pr-1">
                        {groupedSourceOptions.map((grp) => (
                          <div key={grp.title} className="space-y-1.5">
                            <div className="text-[11px] font-bold text-slate-400">
                              {grp.title}
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                              {grp.items.map((opt) => {
                                const selectedKeys = Array.isArray(editingItem.source_keys)
                                  ? editingItem.source_keys
                                  : inferSourceKeysFromItem(editingItem);
                                const checked = selectedKeys.includes(opt.key);
                                return (
                                  <label
                                    key={opt.key}
                                    className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl border cursor-pointer text-xs transition ${
                                      checked
                                        ? 'bg-sky-500/15 border-sky-400/70 text-sky-100 font-bold'
                                        : 'bg-slate-900/80 border-slate-800 text-slate-300 hover:border-slate-700'
                                    }`}
                                  >
                                    <span className="flex items-center gap-2 min-w-0">
                                      <input
                                        type="checkbox"
                                        checked={checked}
                                        onChange={() => toggleSourceKey(opt.key)}
                                        className="rounded border-slate-600 bg-slate-950 text-sky-500 shrink-0"
                                      />
                                      <span className="truncate">{opt.label}</span>
                                    </span>
                                    <span className="font-mono text-[11px] text-sky-300 shrink-0">
                                      ({opt.value.toLocaleString()}
                                      {opt.unit})
                                    </span>
                                  </label>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>

                      {/* Live Chinese Sum Formula Preview */}
                      <div className="rounded-xl bg-slate-900 border border-slate-800 px-3 py-2 text-[11px] text-slate-300 leading-relaxed">
                        <span className="text-slate-500 font-semibold mr-1.5">中文加總算式：</span>
                        {(() => {
                          const keys = Array.isArray(editingItem.source_keys)
                            ? editingItem.source_keys
                            : inferSourceKeysFromItem(editingItem);
                          if (keys.length === 0) {
                            return <span className="text-amber-300">尚未勾選任何來源（0）</span>;
                          }
                          return (
                            <>
                              {keys.map((k, idx) => {
                                const val = getBillingSourceValue(
                                  k,
                                  space_bases,
                                  computed.cad_metrics
                                );
                                return (
                                  <React.Fragment key={k}>
                                    {idx > 0 && <span className="text-sky-400 mx-1">＋</span>}
                                    <span>
                                      {getBillingSourceLabel(k)} ({val.toLocaleString()})
                                    </span>
                                  </React.Fragment>
                                );
                              })}
                              <span className="text-emerald-300 font-mono font-extrabold ml-1.5">
                                ＝ {draftPreview.raw_qty.toLocaleString()} {editingItem.unit}
                              </span>
                            </>
                          );
                        })()}
                      </div>
                      <p className="text-[10.5px] text-slate-400">
                        套用後將同步更新門窗請款掛載（只覆蓋請款項目，不影響歸戶、分類與尺寸）
                      </p>
                    </>
                  )}
                </div>
              )}

              {/* 3B. Exhaust Hood Configurator */}
              {editingItem.kind === 'exhaust_hood' && editingItem.exhaust_config && (
                <div className="rounded-2xl bg-slate-950 border border-sky-500/30 p-3.5 space-y-3">
                  <div className="text-xs font-bold text-sky-300">排煙罩配料勾選</div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {(
                      [
                        { key: 'toilet_exhaust', label: '廁所排氣', sub: `+${space_bases.total_baths} 處` },
                        { key: 'range_hood', label: '抽油煙機', sub: `+${space_bases.total_kitchens} 處` },
                        { key: 'water_heater', label: '熱水器強排', sub: `+${space_bases.total_units} 處` },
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
                              manual_qty_override: null,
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
                    <NumericInput
                      integer
                      allowNegative
                      emptyFallback={0}
                      value={editingItem.exhaust_config.floor1_extra}
                      onValueChange={(v) =>
                        setEditingItem({
                          ...editingItem,
                          manual_qty_override: null,
                          exhaust_config: {
                            ...editingItem.exhaust_config!,
                            floor1_extra: v,
                          },
                        })
                      }
                      className="w-24 text-center rounded-lg bg-slate-900 border border-slate-700 py-1.5 text-sm font-mono font-bold text-white"
                    />
                  </div>
                </div>
              )}

              {/* 3C. Sanitary Configurator */}
              {(editingItem.kind === 'toilet_base' || editingItem.kind === 'undermount_basin') &&
                editingItem.sanitary_config && (
                  <div className="rounded-2xl bg-slate-950 border border-cyan-500/30 p-3.5 space-y-3">
                    <div className="text-xs font-bold text-cyan-300">衛浴底座／下崁臉盆配料模式</div>
                    <div className="grid grid-cols-2 gap-2">
                      {(
                        [
                          { id: 'all_dry', label: '全乾式 (=總浴廁)', sub: `${space_bases.total_baths} 座` },
                          { id: 'master_only', label: '僅主浴 (=總戶數)', sub: `${space_bases.total_units} 座` },
                          { id: 'per_unit', label: '各戶自訂', sub: `× ${space_bases.standard_floors} 層` },
                          { id: 'manual', label: '手動輸入', sub: '直接填總數' },
                        ] as { id: SanitaryMode; label: string; sub: string }[]
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() =>
                            setEditingItem({
                              ...editingItem,
                              manual_qty_override: null,
                              sanitary_config: {
                                ...editingItem.sanitary_config!,
                                mode: m.id,
                              },
                            })
                          }
                          className={`p-2.5 rounded-xl border text-left transition ${
                            editingItem.sanitary_config!.mode === m.id
                              ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
                              : 'bg-slate-900 border-slate-800 text-slate-400'
                          }`}
                        >
                          <div className="text-xs font-bold">{m.label}</div>
                          <div className="text-[10px] opacity-75">{m.sub}</div>
                        </button>
                      ))}
                    </div>

                    {editingItem.sanitary_config.mode === 'per_unit' && (
                      <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5 pt-1">
                        {residentialUnits.map((u) => {
                          const val = editingItem.sanitary_config!.per_unit_counts?.[u] ?? 0;
                          return (
                            <div
                              key={u}
                              className="flex items-center justify-between rounded-lg bg-slate-900 border border-slate-800 px-2 py-1"
                            >
                              <span className="text-[11px] font-mono font-bold text-slate-300">{u}</span>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setEditingItem({
                                      ...editingItem,
                                      manual_qty_override: null,
                                      sanitary_config: {
                                        ...editingItem.sanitary_config!,
                                        per_unit_counts: {
                                          ...editingItem.sanitary_config!.per_unit_counts,
                                          [u]: Math.max(0, val - 1),
                                        },
                                      },
                                    })
                                  }
                                  className="w-5 h-5 rounded bg-slate-800 text-xs text-slate-300"
                                >
                                  -
                                </button>
                                <span className="text-[11px] font-mono w-4 text-center text-white font-bold">
                                  {val}
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setEditingItem({
                                      ...editingItem,
                                      manual_qty_override: null,
                                      sanitary_config: {
                                        ...editingItem.sanitary_config!,
                                        per_unit_counts: {
                                          ...editingItem.sanitary_config!.per_unit_counts,
                                          [u]: val + 1,
                                        },
                                      },
                                    })
                                  }
                                  className="w-5 h-5 rounded bg-slate-800 text-xs text-slate-300"
                                >
                                  +
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {editingItem.sanitary_config.mode === 'manual' && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs text-slate-300">手動總數量</span>
                        <NumericInput
                          min={0}
                          value={editingItem.sanitary_config.manual_qty}
                          onValueChange={(v) =>
                            setEditingItem({
                              ...editingItem,
                              manual_qty_override: null,
                              sanitary_config: {
                                ...editingItem.sanitary_config!,
                                manual_qty: v,
                              },
                            })
                          }
                          className="w-28 text-center rounded-lg bg-slate-900 border border-slate-700 py-1.5 text-sm font-mono font-bold text-white"
                        />
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-800">
                      <span className="text-xs text-slate-300">1F 公廁增減數</span>
                      <NumericInput
                        integer
                        allowNegative
                        emptyFallback={0}
                        value={editingItem.sanitary_config.floor1_delta}
                        onValueChange={(v) =>
                          setEditingItem({
                            ...editingItem,
                            manual_qty_override: null,
                            sanitary_config: {
                              ...editingItem.sanitary_config!,
                              floor1_delta: v,
                            },
                          })
                        }
                        className="w-24 text-center rounded-lg bg-slate-900 border border-slate-700 py-1.5 text-sm font-mono font-bold text-white"
                      />
                    </div>
                  </div>
                )}

              {/* 3D. Block Link Mode Configurator */}
              {editingItem.kind === 'block' && editingItem.link_mode !== 'formula' && (
                <div className="rounded-2xl bg-slate-950 border border-slate-800 p-3.5 space-y-3">
                  <div className="text-xs font-bold text-slate-200">數量連動方式</div>
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={editingItem.link_mode || 'manual'}
                      onChange={(e) =>
                        setEditingItem({
                          ...editingItem,
                          manual_qty_override: null,
                          link_mode: e.target.value as BlockLinkMode,
                        })
                      }
                      className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-slate-100"
                    >
                      <option value="manual">手動固定數量</option>
                      <option value="per_unit">連動總戶數 ({space_bases.total_units})</option>
                      <option value="per_bath">連動總浴廁數 ({space_bases.total_baths})</option>
                      <option value="per_kitchen">連動總廚房數 ({space_bases.total_kitchens})</option>
                      <option value="per_floor">
                        連動總樓層數 ({computed.cad_metrics.active_floors_total_mult})
                      </option>
                      <option value="formula">自訂中文來源勾選</option>
                    </select>

                    {editingItem.link_mode === 'manual' ? (
                      <NumericInput
                        min={0}
                        value={editingItem.manual_qty ?? 0}
                        onValueChange={(v) =>
                          setEditingItem({
                            ...editingItem,
                            manual_qty_override: null,
                            manual_qty: v,
                          })
                        }
                        placeholder="手動數量"
                        className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs font-mono font-bold text-white"
                      />
                    ) : (
                      <NumericInput
                        min={0}
                        value={editingItem.base_multiplier ?? 1}
                        onValueChange={(v) =>
                          setEditingItem({
                            ...editingItem,
                            manual_qty_override: null,
                            base_multiplier: v,
                          })
                        }
                        placeholder="倍率"
                        className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs font-mono font-bold text-white"
                      />
                    )}
                  </div>
                </div>
              )}

              {/* Enable / Disable Bidirectional Toggle & Delete actions */}
              <div className="space-y-2.5 pt-1">
                <label
                  className={`flex items-start justify-between gap-3 rounded-2xl border p-3.5 cursor-pointer transition ${
                    !editingItem.enabled
                      ? 'bg-amber-500/15 border-amber-500/50'
                      : 'bg-emerald-500/10 border-emerald-500/35 hover:border-emerald-400/60'
                  }`}
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <input
                      type="checkbox"
                      checked={!editingItem.enabled}
                      onChange={(e) =>
                        setEditingItem({
                          ...editingItem,
                          enabled: !e.target.checked,
                        })
                      }
                      className="mt-0.5 rounded border-slate-600 bg-slate-950 text-amber-400 focus:ring-amber-400 shrink-0"
                    />
                    <div className="space-y-0.5 min-w-0">
                      <div className="text-xs font-extrabold text-white flex items-center gap-2 flex-wrap">
                        <span>停用此工項（暫不計入報價）</span>
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded-full border font-bold ${
                            editingItem.enabled
                              ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                              : 'bg-amber-500/25 text-amber-200 border-amber-400/50'
                          }`}
                        >
                          {editingItem.enabled ? '計入報價（啟用中）' : '已停用'}
                        </span>
                      </div>
                      <p className="text-[11px] leading-relaxed text-slate-300">
                        {editingItem.enabled
                          ? '此工項目前啟用中，計入報價總計。勾選後可暫時停用。'
                          : '已停用（暫不計入報價）— 取消勾選或點擊下方儲存即可重新啟用並重算總計。'}
                      </p>
                    </div>
                  </div>
                </label>

                {editingItem.kind === 'block' && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => setPendingDeleteItem(editingItem)}
                      className="inline-flex items-center gap-1.5 text-xs text-rose-400 hover:text-rose-300"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      永久移除此積木
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Bottom Dual Action Buttons */}
            <div className="p-4 border-t border-slate-800 bg-slate-950/95 grid grid-cols-1 sm:grid-cols-2 gap-2.5 safe-bottom">
              <button
                type="button"
                disabled={isEditingNameDuplicate}
                onClick={() => {
                  if (isEditingNameDuplicate) return;
                  onUpdateBillingItem(editingItem, false);
                  setEditingItem(null);
                }}
                className="py-3 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-45 border border-slate-700 text-slate-100 font-bold text-xs flex items-center justify-center gap-1.5 transition"
              >
                <Check className="w-4 h-4 text-sky-400" />
                套用變更（暫存）
              </button>
              <button
                type="button"
                disabled={isSavingCloud || isEditingNameDuplicate}
                onClick={() => {
                  if (isEditingNameDuplicate) return;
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
      {/* READ-ONLY DISTRIBUTION DETAIL + 2D HIGHLIGHT PREVIEW MODAL       */}
      {/* ================================================================ */}
      {detailDistModal && (
        <CodeDistributionModal
          code={detailDistModal.code}
          floorIds={detailDistModal.floorIds}
          groupLabel={detailDistModal.groupLabel}
          standardFloor={standardFloor}
          standardFloors={standardFloors}
          nonStandardFloors={nonStandardFloors}
          scheduleDict={scheduleDict}
          billingItems={billingItems}
          unitsList={unitsList}
          customCategories={customCategories}
          allCategories={allCategories}
          spaceBases={computed.space_bases}
          onClose={() => setDetailDistModal(null)}
        />
      )}

      {/* ================================================================ */}
      {/* CONFIRMATION MODAL FOR SWITCHING BUILDER QUOTE TEMPLATE          */}
      {/* ================================================================ */}
      {pendingSwitchTemplate && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setPendingSwitchTemplate(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-slate-900 border border-violet-500/60 shadow-2xl p-5 space-y-4 safe-bottom"
          >
            <div className="space-y-1.5">
              <h3 className="text-base font-extrabold text-white flex items-center gap-2">
                <FileSpreadsheet className="w-5 h-5 text-violet-400 shrink-0" />
                切換工地適用建商報價單？
              </h3>
              <p className="text-xs text-slate-300 leading-relaxed">
                確定要將目前案場切換為{' '}
                <strong className="text-violet-300">「{pendingSwitchTemplate.name}」</strong>
                （共 {pendingSwitchTemplate.items.length} 項）嗎？
              </p>
              <div className="rounded-xl bg-slate-950 border border-slate-800 p-3 text-[11px] text-slate-400 space-y-1">
                <div>✅ 完整保留「標準層 / 非標準層 / 鋁門窗細項」的所有分戶與門窗算量</div>
                <div>🔄 自動更新「請款報價台」與「設備與其他」的品項、單位、單價與綁定來源</div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setPendingSwitchTemplate(null)}
                className="py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold transition"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = pendingSwitchTemplate;
                  setPendingSwitchTemplate(null);
                  onApplyQuoteTemplate(target);
                }}
                className="py-2.5 px-4 rounded-xl bg-violet-500 hover:bg-violet-400 text-slate-950 text-xs font-extrabold transition"
              >
                確認切換並重算
              </button>
            </div>
          </div>
        </div>
      )}
      {hotspotOpen &&
        activeDetailItem &&
        standardFloor &&
        onToggleHotspotAllocation && (
          <BillingHotspotDrawer
            open={hotspotOpen}
            billingItem={activeDetailItem}
            billingItems={billingItems}
            computed={computed}
            standardFloor={standardFloor}
            standardFloors={standardFloors}
            nonStandardFloors={nonStandardFloors}
            scheduleDict={scheduleDict}
            unitsList={unitsList}
            allCategories={allCategories}
            customCategories={customCategories}
            onClose={() => setHotspotOpen(false)}
            onUpdateFloor={onUpdateFloor}
            onToggleAllocation={onToggleHotspotAllocation}
          />
        )}
      <ConfirmDeleteModal
        open={Boolean(pendingDeleteItem)}
        title={`刪除「${pendingDeleteItem?.name || ''}」？`}
        description={
          pendingDeleteItem ? (() => {
            const sheet = computed.item_sheets[pendingDeleteItem.id];
            return (
              <>
                確定要永久移除「
                <strong className="text-white" title={pendingDeleteItem.name}>
                  {formatBillingDisplayName(pendingDeleteItem.name)}
                </strong>
                」
                {sheet && (
                  <>
                    （<span className="font-mono font-bold text-amber-300">
                      {sheet.effectiveQty.toLocaleString()} {sheet.unit}
                    </span>{' '}
                    /{' '}
                    <span className="font-mono font-bold text-emerald-300">
                      ${sheet.amount.toLocaleString()}
                    </span>
                    ）
                  </>
                )}
                ？
              </>
            );
          })() : null
        }
        impactNote="移除後將立即重算報價總計（可於頂部點「復原」還原）。"
        onCancel={() => setPendingDeleteItem(null)}
        onConfirm={() => {
          if (!pendingDeleteItem) return;
          const id = pendingDeleteItem.id;
          setPendingDeleteItem(null);
          setEditingItem(null);
          onDeleteBillingItem(id);
        }}
      />
    </div>
  );
};
