import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Circle,
  Eye,
  EyeOff,
  Filter,
  MapPin,
  Plus,
  Ruler,
  Search,
  SlidersHorizontal,
  Sparkles,
  Split,
  Tag,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import type { DimensionCheckResponse } from '../types/audit';
import { AuditCropPreview, resolveCropImageSrc } from './AuditCropPreview';
import { CodeDistributionModal, type DetailFilterMode } from './CodeDistributionModal';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';
import { QuoteAllocationsEditor } from './QuoteAllocationsEditor';
import type {
  AiAuditDecision,
  BillingItemConfig,
  BillingItemSheetData,
  CadUnitMismatchWarning,
  ComputedSpaceBases,
  DoorCategory,
  FloorPlanData,
  PerimeterMode,
  QuoteAllocation,
  MatrixRow,
  ScheduleEntry,
  ScheduleFloorGroup,
  TableSortPref,
} from '../types/project';
import { formatBillingDisplayName } from '../utils/billingSources';
import { getEffectiveMarkerUnit, roundTo } from '../utils/calcEngine';
import { findScheduleEntry, normalizeCode, splitSuffixedCode } from '../utils/codeUtils';
import { clearBrowserSelection } from '../utils/useLongPress';
import {
  allocationMatchesBillingItem,
  buildDefaultAllocationsForCategory,
  computeSingleAllocationMeasure,
  isScheduleEntryWetZone,
} from '../utils/quoteAllocations';
import { getSelectableCadQuoteBillingItems } from '../utils/quoteTemplates';
import {
  ADD_CUSTOM_CATEGORY_SENTINEL,
  DEFAULT_CATEGORY_BADGE_COLORS,
  getCategoryBadgeClass,
  isDefaultCategory,
} from '../utils/categories';

interface MarkerOccurrence {
  floorId: string;
  floorName: string;
  isStandard: boolean;
  multiplier: number;
  markerId: string;
  unit: string;
  x: number;
  y: number;
  ignored: boolean;
}

export interface AggregatedCodeSheetMetric {
  totalMeasure: number;
  byItemId: Record<string, number>;
  totalMeasureByGroup: Record<string, number>;
  byItemIdByGroup: Record<string, Record<string, number>>;
}

/**
 * [R5] Single source of truth helper: aggregates per-code (and per-floorGroup) billed measures
 * directly from `computed.item_sheets[id].cadRows` so Step 4 always reconciles 0 M / $0 with Step 6.
 */
export function aggregateScheduleCodeMetricsFromItemSheets(
  itemSheets?: Record<string, BillingItemSheetData>
): Record<string, AggregatedCodeSheetMetric> {
  const result: Record<string, AggregatedCodeSheetMetric> = {};
  if (!itemSheets) return result;
  for (const sheet of Object.values(itemSheets)) {
    if (sheet.isEquipment) continue;
    for (const r of sheet.cadRows) {
      const code = normalizeCode(r.code) || r.code;
      if (!result[code]) {
        result[code] = {
          totalMeasure: 0,
          byItemId: {},
          totalMeasureByGroup: {},
          byItemIdByGroup: {},
        };
      }
      const entry = result[code];
      entry.totalMeasure = roundTo(entry.totalMeasure + r.totalMeasure, 2);
      entry.byItemId[sheet.itemId] = roundTo(
        (entry.byItemId[sheet.itemId] || 0) + r.totalMeasure,
        2
      );
      const gk = r.floorGroupId || '__base__';
      entry.totalMeasureByGroup[gk] = roundTo(
        (entry.totalMeasureByGroup[gk] || 0) + r.totalMeasure,
        2
      );
      if (!entry.byItemIdByGroup[gk]) entry.byItemIdByGroup[gk] = {};
      entry.byItemIdByGroup[gk][sheet.itemId] = roundTo(
        (entry.byItemIdByGroup[gk][sheet.itemId] || 0) + r.totalMeasure,
        2
      );
    }
  }
  return result;
}

interface ScheduleTabProps {
  scheduleDict: Record<string, ScheduleEntry>;
  matrixRows: MatrixRow[];
  itemSheets?: Record<string, BillingItemSheetData>;
  cadUnitMismatches?: CadUnitMismatchWarning[];
  standardFloor: FloorPlanData;
  standardFloors?: FloorPlanData[];
  nonStandardFloors: FloorPlanData[];
  spaceBases: ComputedSpaceBases;
  unitsList?: string[];
  customCategories: string[];
  allCategories: DoorCategory[];
  usedCategories: Set<string>;
  billingItems?: BillingItemConfig[];
  onUpdateEntry: (code: string, patch: Partial<ScheduleEntry>) => void;
  onClearCodeMarkerOverrides?: (code: string) => void;
  onAddEntry: (entry: ScheduleEntry) => void;
  onAddCustomCategory: (name: string) => DoorCategory | null;
  onDeleteCustomCategory: (name: string) => void;
  onToggleMarkerIgnored: (floorId: string, markerId: string, ignored: boolean) => void;
  onJumpToFloor2D?: (floorId: string, code: string) => void;
  onOpenAuditCenter?: () => void;
  dimensionAuditResult?: DimensionCheckResponse | null;
  aiAuditDecisions?: Record<string, AiAuditDecision>;
  onApplyAiDimension?: (
    code: string,
    widthM: number,
    heightM: number,
    aiWidthM?: number | null,
    aiHeightM?: number | null
  ) => void;
  onSkipAiDimension?: (
    code: string,
    aiWidthM?: number | null,
    aiHeightM?: number | null
  ) => void;
  onResetAiDecision?: (code: string) => void;
  hiddenCodes?: string[];
  onToggleHideCode?: (code: string, hide: boolean) => void;
  onRestoreAllHiddenCodes?: () => void;
  onDeleteEntry?: (code: string) => void;
  onBatchUpdateEntries?: (
    targets: Array<{ code: string; groupId?: string }>,
    action:
      | { kind: 'append_allocs' | 'replace_allocs'; allocations: QuoteAllocation[] }
      | { kind: 'remove_allocs'; quoteItemIds: string[] }
      | {
          kind: 'swap_allocs';
          fromQuoteItemId: string;
          toQuoteItemId: string;
          toQuoteItemName: string;
          overrideMultiplier?: number | null;
        }
      | { kind: 'set_category'; category: DoorCategory }
      | { kind: 'set_reviewed'; reviewed: boolean }
  ) => void;
  onUpdateFloorGroup?: (
    code: string,
    groupId: string,
    patch: Partial<Pick<ScheduleFloorGroup, 'label' | 'category' | 'quoteAllocations' | 'reviewed'>>
  ) => void;
  onSetFloorGroups?: (
    codes: string[],
    groups: Array<{ id?: string; label: string; floorIds: string[] }>
  ) => void;
  onBatchHideCodes?: (codes: string[], hide: boolean) => void;
  onBatchDeleteEntries?: (codes: string[]) => void;
  onCleanupSuffixedCodes?: (
    plan: Array<{ fromCode: string; toCode: string; action: 'merge' | 'rename' }>
  ) => void;
  lastEditedRowId?: string;
  savedSort?: TableSortPref;
  onChangeSort?: (sort: TableSortPref) => void;
  engineBaseUrl?: string;
}

export const CATEGORY_BADGE_COLORS = DEFAULT_CATEGORY_BADGE_COLORS;

const NO_SELECT_STYLE = {
  WebkitUserSelect: 'none',
  userSelect: 'none',
  WebkitTouchCallout: 'none',
  touchAction: 'pan-x pan-y',
} as React.CSSProperties;

const ALLOC_UNIT: Record<PerimeterMode, string> = {
  four_sides: 'M',
  three_sides: 'M',
  area_cai: '才',
  count: '樘',
};
const FORMULA_EXPR: Record<PerimeterMode, string> = {
  four_sides: '(高+寬)*2',
  three_sides: '(高*2+寬)',
  area_cai: '(高*寬*10.89)',
  count: '1',
};
const SWIPE_THRESHOLD_PX = 8;

type ScheduleColKey =
  | 'code'
  | 'category'
  | 'allocItems'
  | 'dimensions'
  | 'aiAudit'
  | 'singleMeasure'
  | 'counts'
  | 'totalMeasure';

const FROZEN_COLS: ReadonlyArray<'code' | 'category' | 'allocItems'> = [
  'code',
  'category',
  'allocItems',
];

const COLUMN_LABELS: Array<[ScheduleColKey, string]> = [
  ['code', '編號'],
  ['category', '分類'],
  ['allocItems', '請款品項'],
  ['dimensions', '尺寸'],
  ['aiAudit', 'AI 核對'],
  ['singleMeasure', '單一個米數'],
  ['counts', '全案 / 忽略 / 實際'],
  ['totalMeasure', '總米數 / 才數'],
];

interface AiAuditCellInfo {
  status: 'green' | 'yellow' | 'red' | 'none';
  label: string;
  pdfWidthM?: number | null;
  pdfHeightM?: number | null;
  sourcePage?: number;
  sourceTile?: string;
  note?: string;
  canApply?: boolean;
  cropImageUrl?: string | null;
}

const VALID_SCHEDULE_SORT_COLS = new Set<ScheduleColKey>([
  'code',
  'category',
  'allocItems',
  'dimensions',
  'aiAudit',
  'singleMeasure',
  'counts',
  'totalMeasure',
]);

function normalizeScheduleSort(pref?: TableSortPref): {
  col: ScheduleColKey;
  dir: 'asc' | 'desc';
} {
  if (
    pref &&
    VALID_SCHEDULE_SORT_COLS.has(pref.col as ScheduleColKey) &&
    (pref.dir === 'asc' || pref.dir === 'desc')
  ) {
    return { col: pref.col as ScheduleColKey, dir: pref.dir };
  }
  return { col: 'code', dir: 'asc' };
}

export const ScheduleTab: React.FC<ScheduleTabProps> = ({
  scheduleDict,
  matrixRows,
  itemSheets,
  cadUnitMismatches,
  standardFloor,
  standardFloors,
  nonStandardFloors,
  spaceBases,
  unitsList = [],
  customCategories,
  allCategories,
  usedCategories,
  billingItems = [],
  onUpdateEntry,
  onClearCodeMarkerOverrides,
  onAddEntry,
  onAddCustomCategory,
  onDeleteCustomCategory,
  onToggleMarkerIgnored,
  onOpenAuditCenter,
  dimensionAuditResult,
  aiAuditDecisions,
  onApplyAiDimension,
  onSkipAiDimension,
  onResetAiDecision,
  hiddenCodes,
  onToggleHideCode,
  onRestoreAllHiddenCodes,
  onDeleteEntry,
  onBatchUpdateEntries,
  onUpdateFloorGroup,
  onSetFloorGroups,
  onBatchHideCodes,
  onBatchDeleteEntries,
  onCleanupSuffixedCodes,
  lastEditedRowId,
  savedSort,
  onChangeSort,
  engineBaseUrl = '',
}) => {
  const [search, setSearch] = useState('');
  const [showSearch, setShowSearch] = useState(false);
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const [sortConfig, setSortConfig] = useState<{
    col: ScheduleColKey;
    dir: 'asc' | 'desc';
  }>(() => normalizeScheduleSort(savedSort));

  useEffect(() => {
    const next = normalizeScheduleSort(savedSort);
    setSortConfig((prev) =>
      prev.col === next.col && prev.dir === next.dir ? prev : next
    );
  }, [savedSort?.col, savedSort?.dir]);

  const applySortConfig = (next: { col: ScheduleColKey; dir: 'asc' | 'desc' }) => {
    setSortConfig(next);
    onChangeSort?.(next);
  };
  const [selectedCodes, setSelectedCodes] = useState<Set<string> | null>(null);
  const [selectedCategories, setSelectedCategories] = useState<Set<string> | null>(null);
  const [selectedAllocItems, setSelectedAllocItems] = useState<Set<string> | null>(null);
  const [headerMenu, setHeaderMenu] = useState<{
    col: ScheduleColKey;
    top: number;
    left: number;
  } | null>(null);
  const [visibleCols, setVisibleCols] = useState<Record<ScheduleColKey, boolean>>({
    code: true,
    category: true,
    allocItems: true,
    dimensions: true,
    aiAudit: true,
    singleMeasure: true,
    counts: true,
    totalMeasure: true,
  });
  const [zeroSectionOpen, setZeroSectionOpen] = useState(false);
  const [hiddenManagerOpen, setHiddenManagerOpen] = useState(false);
  const [reviewFilter, setReviewFilter] = useState<'all' | 'pending' | 'edited' | 'reviewed'>('all');
  const [jumpHighlightRowId, setJumpHighlightRowId] = useState<string | null>(null);
  const [pendingScrollRowId, setPendingScrollRowId] = useState<string | null>(null);
  const [batchMode, setBatchMode] = useState(false);
  const [batchSelectedRowIds, setBatchSelectedRowIds] = useState<Set<string>>(() => new Set());
  const [batchAllocModal, setBatchAllocModal] = useState<{
    mode: 'swap_allocs' | 'remove_allocs' | 'replace_allocs' | 'append_allocs';
    draft: QuoteAllocation[];
    fromQuoteItemId: string;
    toQuoteItemId: string;
    swapMultiplierMode: 'keep' | 'x1' | 'x2';
    removeIds: string[];
  } | null>(null);

  useEffect(() => {
    if (!pendingScrollRowId) return;
    let clearTimer: ReturnType<typeof setTimeout> | undefined;
    const rafId = requestAnimationFrame(() => {
      const escaped = pendingScrollRowId.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      const el = document.querySelector(`tr[data-row-id="${escaped}"]`);
      if (el instanceof HTMLElement) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setJumpHighlightRowId(pendingScrollRowId);
        clearTimer = setTimeout(() => setJumpHighlightRowId(null), 2000);
      }
      setPendingScrollRowId(null);
    });
    return () => {
      cancelAnimationFrame(rafId);
      if (clearTimer) clearTimeout(clearTimer);
    };
  }, [pendingScrollRowId, reviewFilter, zeroSectionOpen, selectedCodes, selectedCategories, selectedAllocItems, search]);
  const [batchCatModalOpen, setBatchCatModalOpen] = useState(false);
  const [batchDeleteConfirmOpen, setBatchDeleteConfirmOpen] = useState(false);
  const [splitModal, setSplitModal] = useState<{
    codes: string[];
    groups: Array<{ id: string; label: string; floorIds: string[] }>;
    isEditingExisting: boolean;
    showAllFloors: boolean;
  } | null>(null);
  const [aiAuditPopover, setAiAuditPopover] = useState<{
    code: string;
    top: number;
    left: number;
    width: number;
    height: number;
    info: AiAuditCellInfo;
  } | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<{
    entry: ScheduleEntry;
    markerCount: number;
  } | null>(null);
  const frozenThRefs = useRef<
    Partial<Record<'code' | 'category' | 'allocItems', HTMLTableCellElement | null>>
  >({});
  const [frozenColWidths, setFrozenColWidths] = useState<
    Record<'code' | 'category' | 'allocItems', number>
  >({
    code: 56,
    category: 96,
    allocItems: 112,
  });
  const [showAddForm, setShowAddForm] = useState(false);
  const [cleanupModalOpen, setCleanupModalOpen] = useState(false);

  const noisyCodeCleanupPlan = useMemo(() => {
    const plan: Array<{
      fromCode: string;
      toCode: string;
      action: 'merge' | 'rename';
      fromDim: string;
      toDim: string;
    }> = [];
    const claimedTargets = new Set<string>();

    for (const entry of Object.values(scheduleDict)) {
      if (!entry) continue;
      const split = splitSuffixedCode(entry.code);
      if (!split.isLongOrNoisySuffix || !split.baseCode) continue;
      const baseNorm = normalizeCode(split.baseCode);
      const existing = findScheduleEntry(scheduleDict, split.baseCode);
      const fromDim = `${entry.width.toFixed(2)}×${entry.height.toFixed(2)}`;

      if (existing && normalizeCode(existing.entry.code) !== normalizeCode(entry.code)) {
        plan.push({
          fromCode: entry.code,
          toCode: existing.entry.code,
          action: 'merge',
          fromDim,
          toDim: `${existing.entry.width.toFixed(2)}×${existing.entry.height.toFixed(2)}`,
        });
      } else if (claimedTargets.has(baseNorm)) {
        plan.push({
          fromCode: entry.code,
          toCode: split.baseCode,
          action: 'merge',
          fromDim,
          toDim: fromDim,
        });
      } else {
        claimedTargets.add(baseNorm);
        plan.push({
          fromCode: entry.code,
          toCode: split.baseCode,
          action: 'rename',
          fromDim,
          toDim: fromDim,
        });
      }
    }
    return plan;
  }, [scheduleDict]);

  // Distribution detail modal state
  const [detailModal, setDetailModal] = useState<{
    code: string;
    filter: DetailFilterMode;
    floorIds?: string[];
    groupLabel?: string;
  } | null>(null);

  // Category manager panel & inline dropdown prompt modal
  const [showCatManager, setShowCatManager] = useState(false);
  const [newCatInput, setNewCatInput] = useState('');
  const [catPromptTarget, setCatPromptTarget] = useState<
    { type: 'entry'; code: string; groupId?: string } | { type: 'newForm' } | null
  >(null);
  const [catPromptDraft, setCatPromptDraft] = useState('');
  const [catPickerTarget, setCatPickerTarget] = useState<{
    code: string;
    groupId?: string;
    groupLabel?: string;
  } | null>(null);
  const [allocManagerTarget, setAllocManagerTarget] = useState<{
    code: string;
    groupId?: string;
    groupLabel?: string;
    draft: QuoteAllocation[];
  } | null>(null);

  const [newCode, setNewCode] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [newW, setNewW] = useState('1.2');
  const [newH, setNewH] = useState('2.1');
  const [newCat, setNewCat] = useState<DoorCategory>('落地窗、房間窗');
  const [newInt, setNewInt] = useState(true);

  // Inline long-press / double-click dimension editor state
  const [editingDim, setEditingDim] = useState<{
    code: string;
    field: 'width' | 'height';
  } | null>(null);
  const [dimDraft, setDimDraft] = useState('');
  const dimInputRef = useRef<HTMLInputElement | null>(null);
  const dimEditCancelledRef = useRef(false);

  const startDimEdit = useCallback(
    (target: { code: string; field: 'width' | 'height'; value: number }) => {
      clearBrowserSelection();
      dimEditCancelledRef.current = false;
      setEditingDim({ code: target.code, field: target.field });
      setDimDraft(target.value.toFixed(2));
    },
    []
  );

  const commitDimEdit = useCallback(() => {
    if (!editingDim) return;
    const parsed = parseFloat(dimDraft.trim());
    if (Number.isFinite(parsed) && parsed > 0) {
      onUpdateEntry(editingDim.code, {
        [editingDim.field]: roundTo(parsed, 2),
      });
    }
    setEditingDim(null);
  }, [editingDim, dimDraft, onUpdateEntry]);

  useEffect(() => {
    if (editingDim && dimInputRef.current) {
      dimInputRef.current.focus();
      dimInputRef.current.select();
    }
  }, [editingDim]);

  // Single-tap on a dimension cell: commit any previous edit, then open + focus + select synchronously
  const openDimEdit = (code: string, field: 'width' | 'height', value: number) => {
    if (editingDim) commitDimEdit();
    flushSync(() => {
      startDimEdit({ code, field, value });
    });
    const el = dimInputRef.current;
    if (el) {
      el.focus();
      el.select();
    }
  };

  // Shared anti-swipe tap guard: ignore click if the pointer moved >= 8px, was cancelled, or list scrolled
  const gestureRef = useRef({ x: 0, y: 0, moved: false });
  const tapProps = (onTap: () => void) => {
    const g = gestureRef.current;
    const begin = (x: number, y: number) => {
      g.x = x;
      g.y = y;
      g.moved = false;
    };
    const track = (x: number, y: number) => {
      if (Math.abs(x - g.x) >= SWIPE_THRESHOLD_PX || Math.abs(y - g.y) >= SWIPE_THRESHOLD_PX) {
        g.moved = true;
      }
    };
    return {
      style: NO_SELECT_STYLE,
      onPointerDown: (e: React.PointerEvent) => begin(e.clientX, e.clientY),
      onPointerMove: (e: React.PointerEvent) => track(e.clientX, e.clientY),
      onPointerCancel: () => {
        g.moved = true;
      },
      onTouchStart: (e: React.TouchEvent) => {
        const t = e.touches[0];
        if (t) begin(t.clientX, t.clientY);
      },
      onTouchMove: (e: React.TouchEvent) => {
        const t = e.touches[0];
        if (t) track(t.clientX, t.clientY);
      },
      onTouchCancel: () => {
        g.moved = true;
      },
      onContextMenu: (e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
      },
      onClick: (e: React.MouseEvent) => {
        e.stopPropagation();
        if (g.moved) {
          g.moved = false;
          return;
        }
        onTap();
      },
    };
  };

  // Aggregate usage metrics & per-marker occurrences (total / ignored / active) across all enabled floors
  const { usageByCode, occurrencesByCode, markerOverridesByCode } = useMemo(() => {
    const map: Record<
      string,
      { totalQty: number; ignoredQty: number; activeQty: number; totalM: number; cai: number }
    > = {};
    const occMap: Record<string, MarkerOccurrence[]> = {};
    const ovMap: Record<
      string,
      { customCount: number; emptyCount: number; byFloor: Record<string, { custom: number; empty: number }> }
    > = {};

    const stdList = standardFloors && standardFloors.length > 0 ? standardFloors : [standardFloor];
    const enabledStdFloors = stdList.filter((fl) => fl.enabled && fl.multiplier > 0);
    const activeFloors: FloorPlanData[] = [...enabledStdFloors];
    for (const fl of nonStandardFloors) {
      if (fl.enabled && fl.multiplier > 0) {
        activeFloors.push(fl);
      }
    }

    for (const fl of activeFloors) {
      const mult = fl.is_standard
        ? enabledStdFloors.length === 1
          ? spaceBases.standard_floors
          : fl.multiplier
        : fl.multiplier;
      if (mult <= 0) continue;
      for (const m of fl.markers) {
        const normCode = normalizeCode(m.code) || m.code;
        if (!map[normCode]) {
          map[normCode] = { totalQty: 0, ignoredQty: 0, activeQty: 0, totalM: 0, cai: 0 };
        }
        map[normCode].totalQty += mult;
        if (m.ignored) {
          map[normCode].ignoredQty += mult;
        } else {
          map[normCode].activeQty += mult;
          const hasEmptyAllocOv =
            Array.isArray(m.override_quote_allocations) &&
            m.override_quote_allocations.length === 0;
          const hasCustomOv =
            (Array.isArray(m.override_quote_allocations) &&
              m.override_quote_allocations.length > 0) ||
            m.override_category !== undefined;
          if (hasEmptyAllocOv || hasCustomOv) {
            if (!ovMap[normCode]) {
              ovMap[normCode] = { customCount: 0, emptyCount: 0, byFloor: {} };
            }
            if (!ovMap[normCode].byFloor[fl.id]) {
              ovMap[normCode].byFloor[fl.id] = { custom: 0, empty: 0 };
            }
            if (hasEmptyAllocOv) {
              ovMap[normCode].emptyCount += mult;
              ovMap[normCode].byFloor[fl.id].empty += mult;
            } else {
              ovMap[normCode].customCount += mult;
              ovMap[normCode].byFloor[fl.id].custom += mult;
            }
          }
        }
        if (!occMap[normCode]) occMap[normCode] = [];
        occMap[normCode].push({
          floorId: fl.id,
          floorName: fl.name,
          isStandard: fl.is_standard,
          multiplier: mult,
          markerId: m.id,
          unit: getEffectiveMarkerUnit(m, fl.zones),
          x: m.x,
          y: m.y,
          ignored: Boolean(m.ignored),
        });
      }
    }

    for (const row of matrixRows) {
      const normCode = normalizeCode(row.code) || row.code;
      if (!map[normCode]) {
        map[normCode] = { totalQty: 0, ignoredQty: 0, activeQty: 0, totalM: 0, cai: 0 };
      }
      map[normCode].totalM = roundTo(map[normCode].totalM + row.total_m, 2);
      map[normCode].cai = roundTo(map[normCode].cai + row.cai, 1);
    }

    return { usageByCode: map, occurrencesByCode: occMap, markerOverridesByCode: ovMap };
  }, [standardFloor, standardFloors, nonStandardFloors, spaceBases.standard_floors, matrixRows]);

  const itemSheetsByCode = useMemo(
    () => aggregateScheduleCodeMetricsFromItemSheets(itemSheets),
    [itemSheets]
  );

  const knownBillingIds = useMemo(
    () => new Set(billingItems.map((b) => b.id)),
    [billingItems]
  );

  // Dynamic multi-column sticky freeze layout (content-adaptive widths via ResizeObserver)
  const visibleFrozenCols = useMemo(
    () => FROZEN_COLS.filter((k) => visibleCols[k]),
    [visibleCols]
  );

  const { frozenLeftMap, lastFrozenCol } = useMemo(() => {
    const leftMap: Partial<Record<'code' | 'category' | 'allocItems', number>> = {};
    let acc = batchMode ? 36 : 0;
    for (const k of visibleFrozenCols) {
      leftMap[k] = acc;
      acc += frozenColWidths[k];
    }
    return {
      frozenLeftMap: leftMap,
      lastFrozenCol: visibleFrozenCols[visibleFrozenCols.length - 1] ?? null,
    };
  }, [visibleFrozenCols, frozenColWidths, batchMode]);

  useLayoutEffect(() => {
    const measure = () => {
      setFrozenColWidths((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const k of FROZEN_COLS) {
          const el = frozenThRefs.current[k];
          if (!el) continue;
          const w = Math.ceil(el.getBoundingClientRect().width);
          if (w > 0 && Math.abs(prev[k] - w) > 0) {
            next[k] = w;
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const obs = new ResizeObserver(measure);
    for (const k of FROZEN_COLS) {
      const el = frozenThRefs.current[k];
      if (el) obs.observe(el);
    }
    return () => obs.disconnect();
  }, [visibleCols, scheduleDict, search, sortConfig, selectedCodes, selectedCategories, selectedAllocItems, batchMode, zeroSectionOpen]);

  const aiAuditByCode = useMemo(() => {
    const map: Record<string, AiAuditCellInfo> = {};
    if (!dimensionAuditResult) return map;

    const issueByNorm = new Map<string, DimensionCheckResponse['issues'][number]>();
    for (const iss of dimensionAuditResult.issues || []) {
      const norm = normalizeCode(iss.normalized_code || iss.code);
      if (!norm) continue;
      const existing = issueByNorm.get(norm);
      if (!existing || iss.severity === 'red') {
        issueByNorm.set(norm, iss);
      }
    }

    const notFoundSet = new Set(
      (dimensionAuditResult.not_found_in_pdf || [])
        .map((nf) => normalizeCode(nf.normalized_code || nf.code))
        .filter(Boolean)
    );

    const previewByNorm = new Map<
      string,
      NonNullable<DimensionCheckResponse['extracted_table_preview']>[number]
    >();
    for (const ent of dimensionAuditResult.extracted_table_preview || []) {
      const norm = normalizeCode(ent.code);
      if (norm && !previewByNorm.has(norm)) {
        previewByNorm.set(norm, ent);
      }
    }

    for (const entry of Object.values(scheduleDict)) {
      const norm = normalizeCode(entry.code) || entry.code;
      const iss = issueByNorm.get(norm);
      const prev = previewByNorm.get(norm);
      if (iss) {
        const cand = iss.pdf_candidates?.[0];
        const pdfW = iss.suggested_action?.to_width_m ?? prev?.width_m ?? cand?.width_m ?? null;
        const pdfH = iss.suggested_action?.to_height_m ?? prev?.height_m ?? cand?.height_m ?? null;
        const isRed = iss.severity === 'red';
        map[norm] = {
          status: isRed ? 'red' : 'yellow',
          label:
            prev?.confidence === 'unreadable'
              ? '解析異常'
              : prev?.conflict
                ? '門窗表衝突'
                : isRed
                  ? '尺寸不符'
                  : '尺寸待確認',
          pdfWidthM: pdfW,
          pdfHeightM: pdfH,
          sourcePage: prev?.page ?? cand?.page,
          sourceTile: prev?.tile ?? cand?.tile,
          note: iss.reason || iss.title,
          canApply: Boolean(iss.suggested_action && pdfW && pdfH),
          cropImageUrl:
            resolveCropImageSrc(engineBaseUrl, iss) ||
            resolveCropImageSrc(engineBaseUrl, prev),
        };
        continue;
      }

      if (notFoundSet.has(norm)) {
        map[norm] = {
          status: 'red',
          label: 'PDF 缺漏',
          note: '門窗表 PDF 中未找到此編號',
          cropImageUrl: null,
        };
        continue;
      }

      if (prev) {
        map[norm] = {
          status: 'green',
          label: '尺寸一致',
          pdfWidthM: prev.width_m,
          pdfHeightM: prev.height_m,
          sourcePage: prev.page,
          sourceTile: prev.tile,
          note: prev.note || '門窗表尺寸與系統一致',
          canApply: Boolean(prev.width_m && prev.height_m),
          cropImageUrl: resolveCropImageSrc(engineBaseUrl, prev),
        };
      }
    }
    return map;
  }, [dimensionAuditResult, scheduleDict, engineBaseUrl]);

  useEffect(() => {
    if (!aiAuditPopover) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAiAuditPopover(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [aiAuditPopover]);

  // Unique filter option lists derived from scheduleDict (including split floorGroups)
  const { codeOptions, categoryOptions, allocItemOptions } = useMemo(() => {
    const allEntries = Object.values(scheduleDict);
    const codes = Array.from(new Set(allEntries.map((e) => e.code))).sort((a, b) =>
      a.localeCompare(b, 'zh-Hant', { numeric: true })
    );
    const catSet = new Set<string>();
    const itemSet = new Set<string>();
    let hasEmpty = false;
    for (const e of allEntries) {
      const hasGroups = Array.isArray(e.floorGroups) && e.floorGroups.length >= 2;
      if (hasGroups) {
        let groupHasAny = false;
        for (const fg of e.floorGroups!) {
          catSet.add(fg.category);
          const fgAllocs = fg.quoteAllocations ?? [];
          if (fgAllocs.length > 0) groupHasAny = true;
          for (const a of fgAllocs) {
            itemSet.add(a.quoteItemName);
          }
        }
        const baseAllocs = e.quoteAllocations ?? [];
        for (const a of baseAllocs) {
          itemSet.add(a.quoteItemName);
        }
        if (!groupHasAny && baseAllocs.length === 0) {
          hasEmpty = true;
        }
      } else {
        catSet.add(e.category);
        const allocs = e.quoteAllocations ?? [];
        if (allocs.length === 0) hasEmpty = true;
        for (const a of allocs) {
          itemSet.add(a.quoteItemName);
        }
      }
    }
    const cats = Array.from(catSet).sort((a, b) => a.localeCompare(b, 'zh-Hant'));
    const items = Array.from(itemSet).sort((a, b) => a.localeCompare(b, 'zh-Hant'));
    if (hasEmpty) items.push('(未掛載)');
    return { codeOptions: codes, categoryOptions: cats, allocItemOptions: items };
  }, [scheduleDict]);

  const hasActiveFilter =
    selectedCodes !== null || selectedCategories !== null || selectedAllocItems !== null;

  const clearAllFilters = () => {
    setSelectedCodes(null);
    setSelectedCategories(null);
    setSelectedAllocItems(null);
  };

  const openHeaderMenu = (col: ScheduleColKey, e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (headerMenu?.col === col) {
      setHeaderMenu(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const menuW = 248;
    const menuH = 340;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
    const left = Math.max(8, Math.min(rect.left, vw - menuW - 8));
    const top = Math.max(8, Math.min(rect.bottom + 4, vh - menuH - 8));
    setHeaderMenu({ col, top, left });
  };

  const hiddenCodeSet = useMemo(
    () => new Set((hiddenCodes || []).map((c) => normalizeCode(c)).filter(Boolean)),
    [hiddenCodes]
  );

  const entries = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = Object.values(scheduleDict).filter((entry) => {
      const norm = normalizeCode(entry.code) || entry.code;
      if (hiddenCodeSet.has(norm)) {
        return false;
      }
      if (selectedCodes !== null && !selectedCodes.has(entry.code)) {
        return false;
      }
      if (selectedCategories !== null) {
        const hasGroups = Array.isArray(entry.floorGroups) && entry.floorGroups.length >= 2;
        const matchedCat = hasGroups
          ? entry.floorGroups!.some((fg) => selectedCategories.has(fg.category)) ||
            selectedCategories.has(entry.category)
          : selectedCategories.has(entry.category);
        if (!matchedCat) return false;
      }
      if (selectedAllocItems !== null) {
        const hasGroups = Array.isArray(entry.floorGroups) && entry.floorGroups.length >= 2;
        const allAllocs = hasGroups
          ? [
              ...entry.floorGroups!.flatMap((fg) => fg.quoteAllocations ?? []),
              ...(entry.quoteAllocations ?? []),
            ]
          : entry.quoteAllocations ?? [];
        if (allAllocs.length === 0) {
          if (!selectedAllocItems.has('(未掛載)')) return false;
        } else if (!allAllocs.some((a) => selectedAllocItems.has(a.quoteItemName))) {
          return false;
        }
      }
      if (!q) return true;
      return (
        entry.code.toLowerCase().includes(q) ||
        (entry.label || '').toLowerCase().includes(q) ||
        entry.category.toLowerCase().includes(q) ||
        (entry.note || '').toLowerCase().includes(q)
      );
    });

    const getPrimarySingle = (e: ScheduleEntry) => {
      const firstAlloc =
        Array.isArray(e.floorGroups) && e.floorGroups.length >= 2
          ? e.floorGroups.find((fg) => fg.quoteAllocations?.length)?.quoteAllocations?.[0] ??
            (e.quoteAllocations ?? [])[0]
          : (e.quoteAllocations ?? [])[0];
      return firstAlloc
        ? computeSingleAllocationMeasure(e.width, e.height, firstAlloc.perimeterMode)
        : roundTo(2 * (e.width + e.height), 2);
    };

    const getRowTotalSum = (e: ScheduleEntry, activeQty: number) => {
      if (Array.isArray(e.floorGroups) && e.floorGroups.length >= 2) {
        const norm = normalizeCode(e.code) || e.code;
        const occs = occurrencesByCode[norm] || [];
        let sumTotal = 0;
        const covered = new Set<string>();
        for (const fg of e.floorGroups) {
          const fgSet = new Set(fg.floorIds);
          fg.floorIds.forEach((fid) => covered.add(fid));
          const fgQty = occs
            .filter((o) => !o.ignored && fgSet.has(o.floorId))
            .reduce((s, o) => s + o.multiplier, 0);
          sumTotal += (fg.quoteAllocations ?? []).reduce(
            (s, a) =>
              s +
              computeSingleAllocationMeasure(e.width, e.height, a.perimeterMode) *
                a.multiplier *
                fgQty,
            0
          );
        }
        const unassignedQty = occs
          .filter((o) => !o.ignored && !covered.has(o.floorId))
          .reduce((s, o) => s + o.multiplier, 0);
        if (unassignedQty > 0) {
          sumTotal += (e.quoteAllocations ?? []).reduce(
            (s, a) =>
              s +
              computeSingleAllocationMeasure(e.width, e.height, a.perimeterMode) *
                a.multiplier *
                unassignedQty,
            0
          );
        }
        return sumTotal;
      }
      const allocs = e.quoteAllocations ?? [];
      if (allocs.length === 0) {
        return usageByCode[normalizeCode(e.code) || e.code]?.totalM ?? 0;
      }
      return allocs.reduce(
        (sum, a) =>
          sum + computeSingleAllocationMeasure(e.width, e.height, a.perimeterMode) * a.multiplier * activeQty,
        0
      );
    };

    const dirSign = sortConfig.dir === 'asc' ? 1 : -1;
    return list.sort((a, b) => {
      let cmp = 0;
      const ua = usageByCode[normalizeCode(a.code) || a.code];
      const ub = usageByCode[normalizeCode(b.code) || b.code];
      switch (sortConfig.col) {
        case 'code':
          cmp = a.code.localeCompare(b.code, 'zh-Hant', { numeric: true });
          break;
        case 'category':
          cmp = a.category.localeCompare(b.category, 'zh-Hant');
          break;
        case 'allocItems': {
          const aa =
            (Array.isArray(a.floorGroups) && a.floorGroups.length >= 2
              ? a.floorGroups.find((fg) => fg.quoteAllocations?.length)?.quoteAllocations?.[0]
                  ?.quoteItemName
              : undefined) ??
            a.quoteAllocations?.[0]?.quoteItemName ??
            '';
          const bb =
            (Array.isArray(b.floorGroups) && b.floorGroups.length >= 2
              ? b.floorGroups.find((fg) => fg.quoteAllocations?.length)?.quoteAllocations?.[0]
                  ?.quoteItemName
              : undefined) ??
            b.quoteAllocations?.[0]?.quoteItemName ??
            '';
          cmp = aa.localeCompare(bb, 'zh-Hant');
          break;
        }
        case 'dimensions':
          cmp = a.width !== b.width ? a.width - b.width : a.height - b.height;
          break;
        case 'aiAudit': {
          const rank: Record<AiAuditCellInfo['status'], number> = {
            red: 0,
            yellow: 1,
            green: 2,
            none: 3,
          };
          const sa = aiAuditByCode[normalizeCode(a.code) || a.code]?.status ?? 'none';
          const sb = aiAuditByCode[normalizeCode(b.code) || b.code]?.status ?? 'none';
          cmp = rank[sa] - rank[sb];
          break;
        }
        case 'singleMeasure':
          cmp = getPrimarySingle(a) - getPrimarySingle(b);
          break;
        case 'counts':
          cmp = (ua?.activeQty ?? 0) - (ub?.activeQty ?? 0);
          break;
        case 'totalMeasure':
          cmp =
            getRowTotalSum(a, ua?.activeQty ?? 0) -
            getRowTotalSum(b, ub?.activeQty ?? 0);
          break;
      }
      if (cmp !== 0) return cmp * dirSign;
      return a.code.localeCompare(b.code, 'zh-Hant', { numeric: true });
    });
  }, [
    scheduleDict,
    search,
    selectedCodes,
    selectedCategories,
    selectedAllocItems,
    sortConfig,
    usageByCode,
    occurrencesByCode,
    aiAuditByCode,
    hiddenCodeSet,
  ]);

  const handleCreateCustomCategoryInline = (e: React.FormEvent) => {
    e.preventDefault();
    const added = onAddCustomCategory(newCatInput);
    if (added) {
      setNewCatInput('');
    }
  };

  const handleConfirmCatPrompt = (e: React.FormEvent) => {
    e.preventDefault();
    const added = onAddCustomCategory(catPromptDraft);
    if (!added) return;
    if (catPromptTarget?.type === 'entry') {
      if (catPromptTarget.groupId && onUpdateFloorGroup) {
        onUpdateFloorGroup(catPromptTarget.code, catPromptTarget.groupId, { category: added });
      } else {
        onUpdateEntry(catPromptTarget.code, { category: added });
      }
    } else if (catPromptTarget?.type === 'newForm') {
      setNewCat(added);
    }
    setCatPromptDraft('');
    setCatPromptTarget(null);
  };

  const handleCreateEntry = (e: React.FormEvent) => {
    e.preventDefault();
    const code = newCode.trim().toUpperCase();
    if (!code) return;
    onAddEntry({
      code,
      label: newLabel.trim() || undefined,
      width: Math.max(0.1, parseFloat(newW) || 1.0),
      height: Math.max(0.1, parseFloat(newH) || 2.1),
      category: newCat,
      need_interior_caulk: newInt,
    });
    setNewCode('');
    setNewLabel('');
    setShowAddForm(false);
  };

  return (
    <div className="space-y-4 pb-6">
      {/* Header & Collapsible Search + View/Sort Controls */}
      <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-3.5 sm:p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-bold text-slate-100 flex items-center gap-2">
              <Ruler className="w-4 h-4 text-sky-400" />
              鋁門窗細項
            </h2>
            {hiddenCodeSet.size > 0 && (
              <button
                type="button"
                onClick={() => setHiddenManagerOpen(true)}
                title="管理並恢復已隱藏的門窗編號"
                className="px-2 py-0.5 rounded-full bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/45 text-[11px] font-bold text-amber-200 inline-flex items-center gap-1 transition cursor-pointer"
              >
                <Eye className="w-3 h-3" />
                已隱藏 {hiddenCodeSet.size} 項
              </button>
            )}
            {noisyCodeCleanupPlan.length > 0 && onCleanupSuffixedCodes && (
              <button
                type="button"
                onClick={() => setCleanupModalOpen(true)}
                title="將冗長檔名後綴編號合併／精簡回乾淨編號，並同步全棟標點"
                className="px-2.5 py-1 rounded-full bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/55 text-[11px] font-extrabold text-amber-200 inline-flex items-center gap-1 transition cursor-pointer"
              >
                <Sparkles className="w-3 h-3 text-amber-300" />
                清理冗長編號 ({noisyCodeCleanupPlan.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowSearch((v) => !v)}
              aria-label="展開或收合編號搜尋"
              title="搜尋門窗編號"
              className={`p-1.5 rounded-lg border text-xs transition ${
                showSearch || search.trim()
                  ? 'bg-sky-500/20 border-sky-400/60 text-sky-300'
                  : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              <Search className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {/* Column Visibility Dropdown (with at-least-1-frozen-col guard) */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setViewMenuOpen((v) => !v)}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-xs font-semibold transition ${
                  viewMenuOpen
                    ? 'bg-slate-800 border-sky-400/60 text-sky-200'
                    : 'bg-slate-950/80 hover:bg-slate-800 border-slate-700/80 text-slate-300'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>顯示欄位</span>
                <ChevronDown className="w-3.5 h-3.5 opacity-70" />
              </button>

              {viewMenuOpen && (
                <>
                  <div
                    className="fixed inset-0 z-30"
                    onClick={() => setViewMenuOpen(false)}
                  />
                  <div className="absolute right-0 mt-1.5 z-40 w-60 rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl p-3 space-y-2">
                    <div className="flex items-center justify-between px-1">
                      <span className="text-[11px] font-bold text-slate-400">
                        顯示欄位
                      </span>
                      <span className="text-[10px] text-slate-500">
                        前三凍結欄至少保留 1 欄
                      </span>
                    </div>
                    <div className="space-y-1">
                      {COLUMN_LABELS.map(([key, label]) => {
                        const isFrozen =
                          key === 'code' || key === 'category' || key === 'allocItems';
                        const lockedLastFrozen =
                          isFrozen &&
                          visibleCols[key] &&
                          visibleFrozenCols.length <= 1;
                        return (
                          <label
                            key={key}
                            className={`flex items-center justify-between px-2 py-1 rounded-lg text-xs ${
                              lockedLastFrozen
                                ? 'opacity-60 cursor-not-allowed text-slate-400'
                                : 'hover:bg-slate-800/80 text-slate-200 cursor-pointer'
                            }`}
                            title={
                              lockedLastFrozen
                                ? '凍結欄位至少需保留 1 欄，不可全部隱藏'
                                : undefined
                            }
                          >
                            <span className="flex items-center gap-1.5">
                              <span>{label}</span>
                              {isFrozen && (
                                <span className="text-[9.5px] px-1 py-0.2 rounded bg-slate-800 text-sky-300">
                                  凍結
                                </span>
                              )}
                            </span>
                            <input
                              type="checkbox"
                              disabled={lockedLastFrozen}
                              checked={visibleCols[key]}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                if (!checked && lockedLastFrozen) return;
                                setVisibleCols((prev) => ({
                                  ...prev,
                                  [key]: checked,
                                }));
                              }}
                              className="rounded border-slate-600 bg-slate-950 text-sky-500"
                            />
                          </label>
                        );
                      })}
                    </div>
                  </div>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                setBatchMode((prev) => {
                  const next = !prev;
                  if (!next) setBatchSelectedRowIds(new Set());
                  return next;
                });
              }}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-xs font-bold transition cursor-pointer ${
                batchMode
                  ? 'bg-cyan-500 text-slate-950 border-cyan-300 shadow'
                  : 'bg-slate-950/80 hover:bg-slate-800 border-slate-700/80 text-slate-200'
              }`}
            >
              {batchMode ? <X className="w-3.5 h-3.5" /> : <CheckSquare className="w-3.5 h-3.5" />}
              <span>{batchMode ? '結束批次選取' : '批次選取'}</span>
            </button>

            {onOpenAuditCenter && (
              <button
                type="button"
                onClick={onOpenAuditCenter}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 border border-cyan-500/35 text-xs font-bold transition"
              >
                <Sparkles className="w-3.5 h-3.5" />
                AI 尺寸核對
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowAddForm((v) => !v)}
              title="新增門窗編號"
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-xl bg-slate-950/70 hover:bg-slate-800 text-slate-400 hover:text-slate-200 border border-slate-800 text-[11px] font-semibold transition"
            >
              <Plus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">新增編號</span>
            </button>
            <button
              type="button"
              onClick={() => setShowCatManager((v) => !v)}
              title="管理自訂工項分類"
              className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-xl border text-[11px] font-semibold transition ${
                showCatManager
                  ? 'bg-orange-500/20 text-orange-200 border-orange-500/50'
                  : 'bg-slate-950/70 hover:bg-slate-800 text-slate-400 hover:text-slate-200 border-slate-800'
              }`}
            >
              <Tag className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">分類</span>
            </button>
          </div>
        </div>

        {(showSearch || search.trim() !== '') && (
          <div className="relative">
            <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              autoFocus={showSearch}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜尋編號（如 W1、D3、FD1）或名稱..."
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

        {/* Category Filter Pills (synced single-source with header category filter) */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
          {(['全部', ...allCategories] as const).map((cat) => {
            const active =
              cat === '全部'
                ? selectedCategories === null
                : selectedCategories !== null && selectedCategories.has(cat);
            const isCustom = cat !== '全部' && !isDefaultCategory(cat);
            return (
              <button
                key={cat}
                type="button"
                onClick={() => {
                  if (cat === '全部') {
                    setSelectedCategories(null);
                  } else if (
                    selectedCategories !== null &&
                    selectedCategories.size === 1 &&
                    selectedCategories.has(cat)
                  ) {
                    setSelectedCategories(null);
                  } else {
                    setSelectedCategories(new Set([cat]));
                  }
                }}
                className={`shrink-0 px-2.5 py-1 rounded-full text-[11px] font-medium border transition ${
                  active
                    ? 'bg-sky-500 text-slate-950 border-sky-400 font-bold'
                    : isCustom
                      ? `${getCategoryBadgeClass(cat, customCategories)} opacity-85 hover:opacity-100`
                      : 'bg-slate-950/70 text-slate-400 border-slate-800 hover:text-slate-200'
                }`}
              >
                {cat}
              </button>
            );
          })}
        </div>

        {/* Inline Review Progress Bar + Quick Status Filter */}
        {(() => {
          let totalActiveCount = 0;
          let reviewedCount = 0;
          let editedOnlyCount = 0;
          let pendingCount = 0;
          let lastRowInfo: { rowId: string; label: string; isZero: boolean } | null = null;

          for (const entry of Object.values(scheduleDict)) {
            const norm = normalizeCode(entry.code) || entry.code;
            if (hiddenCodeSet.has(norm)) continue;
            const occs = occurrencesByCode[norm] || [];
            if (Array.isArray(entry.floorGroups) && entry.floorGroups.length >= 2) {
              for (const fg of entry.floorGroups) {
                const rid = `${entry.code}::${fg.id}`;
                const aQty = occs
                  .filter((o) => !o.ignored && fg.floorIds.includes(o.floorId))
                  .reduce((s, o) => s + o.multiplier, 0);
                if (rid === lastEditedRowId) {
                  lastRowInfo = {
                    rowId: rid,
                    label: `${entry.code}（${fg.label}）`,
                    isZero: aQty === 0,
                  };
                }
                if (aQty <= 0) continue;
                totalActiveCount += 1;
                if (fg.reviewed) reviewedCount += 1;
                else {
                  pendingCount += 1;
                  if (fg.edited_at) editedOnlyCount += 1;
                }
              }
            } else {
              const aQty = usageByCode[norm]?.activeQty ?? 0;
              if (entry.code === lastEditedRowId) {
                lastRowInfo = {
                  rowId: entry.code,
                  label: entry.code,
                  isZero: aQty === 0,
                };
              }
              if (aQty <= 0) continue;
              totalActiveCount += 1;
              if (entry.reviewed) reviewedCount += 1;
              else {
                pendingCount += 1;
                if (entry.edited_at) editedOnlyCount += 1;
              }
            }
          }

          if (totalActiveCount === 0 && !lastRowInfo) return null;
          const pct =
            totalActiveCount > 0 ? Math.round((reviewedCount / totalActiveCount) * 100) : 0;

          return (
            <div className="rounded-xl bg-slate-950/75 border border-slate-800/90 px-3 py-2 flex flex-col sm:flex-row sm:items-center gap-2">
              <div className="flex-1 min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px]">
                  <span className="font-bold text-slate-200 inline-flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                    核對進度：已確認{' '}
                    <strong className="font-mono text-emerald-300">{reviewedCount}</strong> /{' '}
                    <span className="font-mono text-slate-300">{totalActiveCount}</span> 列
                    <span className="font-mono text-slate-500">({pct}%)</span>
                  </span>
                  {editedOnlyCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-500/35 text-[10px] font-bold text-sky-300">
                      已修改待確認 {editedOnlyCount} 列
                    </span>
                  )}
                  {lastRowInfo && (
                    <button
                      type="button"
                      onClick={() => {
                        setReviewFilter('all');
                        clearAllFilters();
                        setSearch('');
                        if (lastRowInfo!.isZero) setZeroSectionOpen(true);
                        setPendingScrollRowId(lastRowInfo!.rowId);
                      }}
                      className="px-2 py-0.5 rounded-full bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/40 text-[10px] font-bold text-cyan-200 inline-flex items-center gap-1 cursor-pointer transition"
                      title="清除篩選並捲動至上次最後編輯的項目"
                    >
                      <MapPin className="w-3 h-3" />
                      定位上次編輯：{lastRowInfo.label}
                    </button>
                  )}
                </div>
                <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-sky-500 to-emerald-400 transition-all duration-300"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1 shrink-0">
                {(
                  [
                    ['all', `全部 ${totalActiveCount}`],
                    ['pending', `待核對 ${pendingCount}`],
                    ['edited', `已修改 ${editedOnlyCount}`],
                    ['reviewed', `已確認 ${reviewedCount}`],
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
          );
        })()}

        {/* Inline Custom Category Manager Panel */}
        {showCatManager && (
          <div className="rounded-xl bg-slate-950 border border-orange-500/40 p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-bold text-orange-300 flex items-center gap-1.5">
                <Tag className="w-3.5 h-3.5" />
                管理自訂工項分類（同步至標準層明細、請款報價台與雲端存檔）
              </div>
              <button
                type="button"
                onClick={() => setShowCatManager(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-white"
                aria-label="關閉分類管理"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <form onSubmit={handleCreateCustomCategoryInline} className="flex gap-2">
              <input
                type="text"
                value={newCatInput}
                onChange={(e) => setNewCatInput(e.target.value)}
                placeholder="輸入新分類名稱（例如：廚房門、儲藏室門）"
                className="flex-1 min-w-0 rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-orange-400 focus:outline-none"
              />
              <button
                type="submit"
                disabled={!newCatInput.trim()}
                className="shrink-0 px-3.5 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 disabled:opacity-40 text-slate-950 font-extrabold text-xs transition"
              >
                ＋ 新增
              </button>
            </form>

            {customCategories.length > 0 ? (
              <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-800/80">
                {customCategories.map((cat) => {
                  const inUse = usedCategories.has(cat);
                  return (
                    <span
                      key={cat}
                      className={`inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-full text-xs font-semibold border ${getCategoryBadgeClass(
                        cat,
                        customCategories
                      )}`}
                    >
                      <span>{cat}</span>
                      {inUse ? (
                        <span className="text-[10px] opacity-75 px-1">使用中</span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            if (selectedCategories?.has(cat)) setSelectedCategories(null);
                            onDeleteCustomCategory(cat);
                          }}
                          title={`刪除未使用的自訂分類「${cat}」`}
                          aria-label={`刪除分類 ${cat}`}
                          className="p-0.5 rounded-full hover:bg-black/30 transition"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </span>
                  );
                })}
              </div>
            ) : (
              <p className="text-[11px] text-slate-500">
                尚未建立自訂分類。新增後可刪除尚未使用的自訂分類；原有 7 個預設分類將永久保留。
              </p>
            )}
          </div>
        )}

        {/* Quick Add Form */}
        {showAddForm && (
          <form
            onSubmit={handleCreateEntry}
            className="rounded-xl bg-slate-950 border border-sky-500/40 p-3.5 space-y-3"
          >
            <div className="text-xs font-bold text-sky-300 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5" />
              新增門窗編號至字典
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <input
                required
                value={newCode}
                onChange={(e) => setNewCode(e.target.value)}
                placeholder="編號 (如 W5)"
                className="rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-sm text-slate-100"
              />
              <input
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
                placeholder="名稱說明"
                className="rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-sm text-slate-100"
              />
              <input
                type="number"
                step="0.01"
                value={newW}
                onChange={(e) => setNewW(e.target.value)}
                placeholder="寬 (m)"
                className="rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-sm text-slate-100"
              />
              <input
                type="number"
                step="0.01"
                value={newH}
                onChange={(e) => setNewH(e.target.value)}
                placeholder="高 (m)"
                className="rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-sm text-slate-100"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <select
                value={newCat}
                onChange={(e) => {
                  if (e.target.value === ADD_CUSTOM_CATEGORY_SENTINEL) {
                    setCatPromptDraft('');
                    setCatPromptTarget({ type: 'newForm' });
                  } else {
                    setNewCat(e.target.value as DoorCategory);
                  }
                }}
                className="rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-slate-100"
              >
                {allCategories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
                <option value={ADD_CUSTOM_CATEGORY_SENTINEL}>＋ 新增自訂分類...</option>
              </select>
              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newInt}
                  onChange={(e) => setNewInt(e.target.checked)}
                  className="rounded border-slate-600 bg-slate-900 text-sky-500"
                />
                施作室內側矽膠
              </label>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddForm(false)}
                  className="px-3 py-1.5 rounded-lg text-xs text-slate-400 hover:text-white"
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-lg bg-sky-500 text-slate-950 font-bold text-xs"
                >
                  建立
                </button>
              </div>
            </div>
          </form>
        )}
      </div>

      {/* [R7] Cross-Unit Mismatch Warning Banner */}
      {(cadUnitMismatches?.length || 0) > 0 && (
        <div className="rounded-xl bg-rose-950/50 border border-rose-500/60 px-3 py-2.5 text-xs text-rose-100 space-y-1">
          <div className="font-extrabold flex items-center gap-1.5 text-rose-200">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            偵測到 {cadUnitMismatches!.length} 筆舊案「跨單位掛載」異常（計算基準與請款品項單位不相容）
          </div>
          <p className="text-[11px] text-rose-200/90 leading-relaxed">
            為避免誤改既有報價，舊案數值暫保留計算，請盡快開啟該編號掛載視窗改選相容基準：
            {' '}
            {cadUnitMismatches!
              .slice(0, 6)
              .map((w) => `${w.code} → ${formatBillingDisplayName(w.itemName)}(${w.targetUnit})`)
              .join('、')}
            {cadUnitMismatches!.length > 6 ? ` 等 ${cadUnitMismatches!.length} 筆` : ''}
          </p>
        </div>
      )}

      {/* Active Filter Status Bar */}
      {hasActiveFilter && (
        <div className="rounded-xl bg-cyan-950/35 border border-cyan-500/40 px-3 py-2 flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1.5 flex-wrap text-cyan-200">
            <Filter className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            <span className="font-bold">已啟用篩選：</span>
            {selectedCodes !== null && (
              <span className="px-2 py-0.5 rounded-full bg-cyan-500/20 border border-cyan-400/40 text-[11px]">
                編號 ({selectedCodes.size})
              </span>
            )}
            {selectedCategories !== null && (
              <span className="px-2 py-0.5 rounded-full bg-cyan-500/20 border border-cyan-400/40 text-[11px]">
                分類 ({selectedCategories.size})
              </span>
            )}
            {selectedAllocItems !== null && (
              <span className="px-2 py-0.5 rounded-full bg-cyan-500/20 border border-cyan-400/40 text-[11px]">
                請款品項 ({selectedAllocItems.size})
              </span>
            )}
            <span className="text-slate-400 text-[11px]">
              顯示 {entries.length} 筆
            </span>
          </div>
          <button
            type="button"
            onClick={clearAllFilters}
            className="shrink-0 px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-cyan-300 text-[11px] font-bold"
          >
            一鍵清除篩選
          </button>
        </div>
      )}

      {/* Expandable Dictionary Matrix Table (Sticky Headers + Dynamic 3-Col Freeze + Auto Zero-Qty Drawer) */}
      {(() => {
        interface DisplayRow {
          rowId: string;
          entry: ScheduleEntry;
          group?: ScheduleFloorGroup;
          groupFloorIds?: string[];
          isFallbackUnassigned?: boolean;
          category: DoorCategory;
          allocs: QuoteAllocation[];
          reviewed: boolean;
          editedAt?: string;
          isLastEdited: boolean;
          usage: {
            totalQty: number;
            ignoredQty: number;
            activeQty: number;
            totalM: number;
            cai: number;
          };
        }

        const displayRows: DisplayRow[] = [];
        const allEnabledFloorList = [
          ...(standardFloors && standardFloors.length > 0
            ? standardFloors
            : [standardFloor]
          ).filter((f) => f.enabled && f.multiplier > 0),
          ...nonStandardFloors.filter((f) => f.enabled && f.multiplier > 0),
        ];

        for (const entry of entries) {
          const norm = normalizeCode(entry.code) || entry.code;
          const baseUsage = usageByCode[norm] || {
            totalQty: 0,
            ignoredQty: 0,
            activeQty: 0,
            totalM: 0,
            cai: 0,
          };
          const fgs = entry.floorGroups;
          if (!Array.isArray(fgs) || fgs.length < 2) {
            displayRows.push({
              rowId: entry.code,
              entry,
              category: entry.category,
              allocs: entry.quoteAllocations ?? [],
              reviewed: Boolean(entry.reviewed),
              editedAt: entry.edited_at,
              isLastEdited: entry.code === lastEditedRowId,
              usage: baseUsage,
            });
            continue;
          }

          const occs = occurrencesByCode[norm] || [];
          const coveredFloorIds = new Set<string>();
          for (const fg of fgs) {
            const fgSet = new Set(fg.floorIds);
            fg.floorIds.forEach((fid) => coveredFloorIds.add(fid));
            let tQty = 0;
            let iQty = 0;
            let aQty = 0;
            for (const o of occs) {
              if (!fgSet.has(o.floorId)) continue;
              tQty += o.multiplier;
              if (o.ignored) iQty += o.multiplier;
              else aQty += o.multiplier;
            }
            const gAllocs = fg.quoteAllocations ?? [];
            const gTotalM = gAllocs.reduce(
              (sum, a) =>
                sum +
                computeSingleAllocationMeasure(entry.width, entry.height, a.perimeterMode) *
                  a.multiplier *
                  aQty,
              0
            );
            const rid = `${entry.code}::${fg.id}`;
            displayRows.push({
              rowId: rid,
              entry,
              group: fg,
              groupFloorIds: fg.floorIds,
              category: fg.category,
              allocs: gAllocs,
              reviewed: Boolean(fg.reviewed),
              editedAt: fg.edited_at,
              isLastEdited: rid === lastEditedRowId,
              usage: {
                totalQty: tQty,
                ignoredQty: iQty,
                activeQty: aQty,
                totalM: roundTo(gTotalM, 2),
                cai: roundTo(entry.width * entry.height * 10.89 * aQty, 1),
              },
            });
          }

          // Fallback row if enabled floors exist that aren't assigned to any group yet
          const unassignedOccs = occs.filter((o) => !coveredFloorIds.has(o.floorId));
          if (unassignedOccs.length > 0) {
            let tQty = 0;
            let iQty = 0;
            let aQty = 0;
            const uFloorIds = new Set<string>();
            for (const o of unassignedOccs) {
              uFloorIds.add(o.floorId);
              tQty += o.multiplier;
              if (o.ignored) iQty += o.multiplier;
              else aQty += o.multiplier;
            }
            const uAllocs = entry.quoteAllocations ?? [];
            const uTotalM = uAllocs.reduce(
              (sum, a) =>
                sum +
                computeSingleAllocationMeasure(entry.width, entry.height, a.perimeterMode) *
                  a.multiplier *
                  aQty,
              0
            );
            const rid = `${entry.code}::__unassigned__`;
            displayRows.push({
              rowId: rid,
              entry,
              groupFloorIds: Array.from(uFloorIds),
              isFallbackUnassigned: true,
              category: entry.category,
              allocs: uAllocs,
              reviewed: Boolean(entry.reviewed),
              editedAt: entry.edited_at,
              isLastEdited: rid === lastEditedRowId,
              usage: {
                totalQty: tQty,
                ignoredQty: iQty,
                activeQty: aQty,
                totalM: roundTo(uTotalM, 2),
                cai: roundTo(entry.width * entry.height * 10.89 * aQty, 1),
              },
            });
          }
        }

        const matchesReviewFilter = (r: DisplayRow): boolean => {
          if (reviewFilter === 'pending') return !r.reviewed;
          if (reviewFilter === 'edited') return !r.reviewed && Boolean(r.editedAt);
          if (reviewFilter === 'reviewed') return r.reviewed;
          return true;
        };

        const matchesColumnFiltersOnRow = (r: DisplayRow): boolean => {
          if (selectedCategories !== null && !selectedCategories.has(r.category)) {
            return false;
          }
          if (selectedAllocItems !== null) {
            if (r.allocs.length === 0) {
              if (!selectedAllocItems.has('(未掛載)')) return false;
            } else if (!r.allocs.some((a) => selectedAllocItems.has(a.quoteItemName))) {
              return false;
            }
          }
          return true;
        };

        const filteredDisplayRows = displayRows.filter(
          (r) => matchesReviewFilter(r) && matchesColumnFiltersOnRow(r)
        );
        const activeRows = filteredDisplayRows.filter((r) => r.usage.activeQty > 0);
        const zeroRows = filteredDisplayRows.filter((r) => r.usage.activeQty === 0);
        const selectableRows = zeroSectionOpen ? filteredDisplayRows : activeRows;
        const allSelectableChecked =
          selectableRows.length > 0 &&
          selectableRows.every((r) => batchSelectedRowIds.has(r.rowId));

        const toggleBatchRow = (rowId: string) => {
          setBatchSelectedRowIds((prev) => {
            const next = new Set(prev);
            if (next.has(rowId)) next.delete(rowId);
            else next.add(rowId);
            return next;
          });
        };

        const toggleSelectAll = () => {
          if (allSelectableChecked) {
            setBatchSelectedRowIds(new Set());
          } else {
            setBatchSelectedRowIds(new Set(selectableRows.map((r) => r.rowId)));
          }
        };

        const openSplitForCode = (entry: ScheduleEntry) => {
          const norm = normalizeCode(entry.code) || entry.code;
          const occs = occurrencesByCode[norm] || [];
          const occFloorIds = Array.from(new Set(occs.map((o) => o.floorId)));
          const baseFloorIds =
            occFloorIds.length >= 2
              ? occFloorIds
              : allEnabledFloorList.map((f) => f.id);
          if (Array.isArray(entry.floorGroups) && entry.floorGroups.length >= 2) {
            const existingAssigned = new Set(entry.floorGroups.flatMap((g) => g.floorIds));
            const clonedGroups = entry.floorGroups.map((g) => ({
              id: g.id,
              label: g.label,
              floorIds: [...g.floorIds],
            }));
            for (const fid of baseFloorIds) {
              if (!existingAssigned.has(fid)) {
                clonedGroups[0].floorIds.push(fid);
              }
            }
            setSplitModal({
              codes: [entry.code],
              groups: clonedGroups,
              isEditingExisting: true,
              showAllFloors: false,
            });
          } else {
            setSplitModal({
              codes: [entry.code],
              groups: [
                { id: 'grp_1', label: '低樓層', floorIds: [...baseFloorIds] },
                { id: 'grp_2', label: '高樓層', floorIds: [] },
              ],
              isEditingExisting: false,
              showAllFloors: occFloorIds.length < 2,
            });
          }
        };

        const renderTableHeader = (attachRefs: boolean) => (
          <thead>
            <tr className="bg-slate-900 border-b border-slate-800 text-[11px] font-semibold text-slate-400">
              {batchMode && (
                <th
                  style={{ left: 0, width: 36, minWidth: 36 }}
                  className="sticky top-0 z-30 bg-slate-900 px-1.5 py-2 text-center border-r border-slate-800/70"
                >
                  <input
                    type="checkbox"
                    checked={allSelectableChecked}
                    onChange={toggleSelectAll}
                    aria-label="全選目前顯示編號"
                    className="rounded border-slate-600 bg-slate-950 text-cyan-400 cursor-pointer"
                  />
                </th>
              )}
              {(
                [
                  ['code', '編號', 'left'],
                  ['category', '分類', 'left'],
                  ['allocItems', '請款品項', 'left'],
                  ['dimensions', '尺寸 (m)', 'left'],
                  ['aiAudit', 'AI 核對', 'center'],
                  ['singleMeasure', '單一個米數', 'right'],
                  ['counts', '全案 / 忽略 / 實際', 'left'],
                  ['totalMeasure', '總米數 / 才數', 'right'],
                ] as Array<[ScheduleColKey, string, 'left' | 'right' | 'center']>
              ).map(([colKey, colTitle, align]) => {
                if (!visibleCols[colKey]) return null;
                const isFrozen =
                  colKey === 'code' ||
                  colKey === 'category' ||
                  colKey === 'allocItems';
                const isLastFrozen = lastFrozenCol === colKey;
                const frozenLeft = isFrozen ? frozenLeftMap[colKey] : undefined;
                const isSorted = sortConfig.col === colKey;
                const isFiltered =
                  (colKey === 'code' && selectedCodes !== null) ||
                  (colKey === 'category' && selectedCategories !== null) ||
                  (colKey === 'allocItems' && selectedAllocItems !== null);

                return (
                  <th
                    key={colKey}
                    ref={(el) => {
                      if (attachRefs && isFrozen) frozenThRefs.current[colKey] = el;
                    }}
                    style={isFrozen ? { left: frozenLeft } : undefined}
                    className={`sticky top-0 ${
                      isFrozen ? 'z-30 px-1.5 py-2' : 'z-20 px-2 py-2.5'
                    } bg-slate-900 whitespace-nowrap ${
                      align === 'right'
                        ? 'text-right'
                        : align === 'center'
                          ? 'text-center'
                          : 'text-left'
                    } ${
                      isLastFrozen
                        ? 'border-r border-slate-700/90 shadow-[4px_0_12px_-4px_rgba(2,6,23,0.9)]'
                        : isFrozen
                          ? 'border-r border-slate-800/70'
                          : ''
                    }`}
                  >
                    <button
                      type="button"
                      onClick={(e) => openHeaderMenu(colKey, e)}
                      className={`inline-flex items-center gap-1 rounded px-1 py-0.5 transition hover:bg-slate-800 ${
                        isFiltered || isSorted ? 'text-cyan-300' : 'text-slate-300'
                      }`}
                    >
                      <span>{colTitle}</span>
                      {isSorted &&
                        (sortConfig.dir === 'asc' ? (
                          <ArrowUp className="w-3 h-3 text-cyan-400" />
                        ) : (
                          <ArrowDown className="w-3 h-3 text-cyan-400" />
                        ))}
                      {isFiltered ? (
                        <Filter className="w-3 h-3 text-cyan-400 fill-cyan-400/20" />
                      ) : (
                        <ChevronDown className="w-3 h-3 opacity-60" />
                      )}
                    </button>
                  </th>
                );
              })}
              <th className="sticky top-0 z-20 px-2 py-2.5 bg-slate-900 whitespace-nowrap text-center text-slate-300">
                操作
              </th>
            </tr>
          </thead>
        );

        const renderEntryRow = (row: DisplayRow, isZeroRow = false) => {
          const { entry, group, groupFloorIds, isFallbackUnassigned, category, allocs, usage } = row;
          const normEntryCode = normalizeCode(entry.code);
          const isHot = editingDim?.code === entry.code;
          const isJumpHighlight = jumpHighlightRowId === row.rowId;
          const isBatchChecked = batchSelectedRowIds.has(row.rowId);
          const ovStats = (() => {
            const raw = markerOverridesByCode[normEntryCode];
            if (!raw) return { customCount: 0, emptyCount: 0 };
            if (!groupFloorIds) return { customCount: raw.customCount, emptyCount: raw.emptyCount };
            let customCount = 0;
            let emptyCount = 0;
            for (const fid of groupFloorIds) {
              const f = raw.byFloor[fid];
              if (f) {
                customCount += f.custom;
                emptyCount += f.empty;
              }
            }
            return { customCount, emptyCount };
          })();
          const sheetCodeMetric = itemSheetsByCode[normEntryCode];
          const sheetRowTotalMeasure = itemSheets
            ? group
              ? (sheetCodeMetric?.totalMeasureByGroup[group.id] ?? 0)
              : isFallbackUnassigned
                ? (sheetCodeMetric?.totalMeasureByGroup['__base__'] ?? 0)
                : (sheetCodeMetric?.totalMeasure ?? 0)
            : null;
          const resolveMatchedBilling = (a: QuoteAllocation) =>
            billingItems.find((b) => allocationMatchesBillingItem(a, b, knownBillingIds));
          const getAllocSheetMeasure = (a: QuoteAllocation): number => {
            const matched = resolveMatchedBilling(a);
            if (!matched || !matched.enabled) return 0;
            if (!itemSheets) {
              const single = computeSingleAllocationMeasure(entry.width, entry.height, a.perimeterMode);
              return roundTo(single * a.multiplier * usage.activeQty, 2);
            }
            if (group) {
              return sheetCodeMetric?.byItemIdByGroup[group.id]?.[matched.id] ?? 0;
            }
            if (isFallbackUnassigned) {
              return sheetCodeMetric?.byItemIdByGroup['__base__']?.[matched.id] ?? 0;
            }
            return sheetCodeMetric?.byItemId[matched.id] ?? 0;
          };
          const stickyBg =
            isJumpHighlight || isHot || isBatchChecked
              ? 'bg-[#083344] group-hover:bg-[#0a3f54]'
              : row.reviewed
                ? 'bg-[#04241b] group-hover:bg-[#073024]'
                : 'bg-slate-950 group-hover:bg-slate-900';
          const showCai =
            category === '落地窗、房間窗' ||
            category === '工作陽台二次窗' ||
            category === '廁所窗' ||
            category === '梯廳排煙窗' ||
            category === '工作陽台三合一門';
          const singleCai = roundTo(entry.width * entry.height * 10.89, 1);

          return (
            <tr
              key={row.rowId}
              data-row-id={row.rowId}
              className={`group transition-colors ${
                isJumpHighlight
                  ? 'bg-cyan-500/20 ring-2 ring-inset ring-cyan-400'
                  : isHot
                    ? 'bg-cyan-500/15 ring-1 ring-inset ring-cyan-400/50'
                    : isBatchChecked
                      ? 'bg-cyan-500/10'
                      : row.reviewed
                        ? 'bg-emerald-950/20 hover:bg-emerald-950/30'
                        : 'hover:bg-slate-900/70'
              } ${isZeroRow ? 'text-slate-400' : ''}`}
            >
              {batchMode && (
                <td
                  style={{ left: 0, width: 36, minWidth: 36 }}
                  className={`sticky z-[15] px-1.5 py-1.5 text-center align-top border-r border-slate-800/70 ${stickyBg}`}
                >
                  <div className="h-6 flex items-center justify-center">
                    <input
                      type="checkbox"
                      disabled={Boolean(isFallbackUnassigned)}
                      checked={!isFallbackUnassigned && isBatchChecked}
                      onChange={() => {
                        if (isFallbackUnassigned) return;
                        toggleBatchRow(row.rowId);
                      }}
                      title={
                        isFallbackUnassigned
                          ? '未歸組樓層不支援批次修改，請先點開樓層拆分視窗將樓層加入分組'
                          : undefined
                      }
                      aria-label={`選取編號 ${entry.code}${group ? ` (${group.label})` : ''}`}
                      className="rounded border-slate-600 bg-slate-900 text-cyan-400 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                    />
                  </div>
                </td>
              )}

              {/* 1. 編號 (dynamic sticky freeze + review toggle + floor-group badge + single-click distribution/2D modal) */}
              {visibleCols.code && (
                <td
                  style={{
                    left: frozenLeftMap.code,
                  }}
                  onClick={() => {
                    setDetailModal({
                      code: entry.code,
                      filter: 'all',
                      ...(group ? { floorIds: group.floorIds, groupLabel: group.label } : {}),
                    });
                  }}
                  className={`sticky z-[15] px-1.5 py-1.5 whitespace-nowrap align-top cursor-pointer transition-colors ${stickyBg} ${
                    row.reviewed ? 'border-l-2 border-l-emerald-400/80' : ''
                  } ${
                    lastFrozenCol === 'code'
                      ? 'border-r border-slate-700/90 shadow-[4px_0_12px_-4px_rgba(2,6,23,0.9)]'
                      : 'border-r border-slate-800/70'
                  }`}
                  title="點擊編號檢視分布位置明細與 2D 平面圖"
                >
                  <div className="min-h-6 flex items-start gap-1 max-w-[162px]">
                    <button
                      type="button"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (group && onUpdateFloorGroup) {
                          onUpdateFloorGroup(entry.code, group.id, { reviewed: !row.reviewed });
                        } else {
                          onUpdateEntry(entry.code, { reviewed: !row.reviewed });
                        }
                      }}
                      title={row.reviewed ? '已確認（點擊取消標記）' : '點擊標記此列為已確認'}
                      aria-label={`${entry.code}${group ? ` (${group.label})` : ''} ${row.reviewed ? '取消已確認' : '標記已確認'}`}
                      className={`mt-0.5 shrink-0 p-0.5 rounded-full transition cursor-pointer ${
                        row.reviewed
                          ? 'text-emerald-400 hover:text-emerald-300'
                          : 'text-slate-600 hover:text-emerald-400'
                      }`}
                    >
                      {row.reviewed ? (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      ) : (
                        <Circle className="w-3.5 h-3.5" />
                      )}
                    </button>
                    <div className="min-w-0 flex flex-col justify-center">
                      {(() => {
                        const split = splitSuffixedCode(entry.code);
                        return (
                          <>
                            <div className="flex items-center gap-1 flex-wrap">
                              <span
                                className={`font-mono text-xs sm:text-sm font-extrabold leading-tight select-none ${
                                  row.reviewed ? 'text-emerald-100' : 'text-white'
                                }`}
                              >
                                {split.baseCode || entry.code}
                              </span>
                              {group && (
                                <span
                                  className="px-1 py-0.2 rounded bg-cyan-500/20 border border-cyan-400/45 text-[9.5px] font-sans font-bold text-cyan-200 leading-tight truncate max-w-[64px]"
                                  title={`樓層分組：${group.label}（${group.floorIds.length} 張樓層圖）`}
                                >
                                  {group.label}
                                </span>
                              )}
                              {isFallbackUnassigned && (
                                <span className="px-1 py-0.2 rounded bg-amber-500/20 border border-amber-400/45 text-[9.5px] font-sans font-bold text-amber-200 leading-tight">
                                  其他樓層（待歸組）
                                </span>
                              )}
                              {ovStats.emptyCount > 0 && (
                                <span
                                  className="px-1 py-0.2 rounded bg-rose-500/20 border border-rose-400/50 text-[9px] font-sans font-bold text-rose-200 leading-tight"
                                  title={`有 ${ovStats.emptyCount} 處標點被設為空覆寫（不計價）`}
                                >
                                  局部未計價
                                </span>
                              )}
                              {ovStats.emptyCount === 0 && ovStats.customCount > 0 && (
                                <span
                                  className="px-1 py-0.2 rounded bg-amber-500/20 border border-amber-400/45 text-[9px] font-sans font-bold text-amber-200 leading-tight"
                                  title={`有 ${ovStats.customCount} 處標點使用局部客製覆寫`}
                                >
                                  含局部客製
                                </span>
                              )}
                              {!row.reviewed && row.editedAt && (
                                <span
                                  className="px-1 py-0.2 rounded bg-sky-500/20 border border-sky-400/40 text-[9px] font-sans font-bold text-sky-300 leading-tight"
                                  title="已修改過，點左側圓圈標記為已確認"
                                >
                                  已改
                                </span>
                              )}
                              {row.isLastEdited && (
                                <span
                                  className="px-1 py-0.2 rounded bg-cyan-500/20 border border-cyan-400/50 text-[9px] font-sans font-bold text-cyan-200 leading-tight"
                                  title="上次最後編輯的位置"
                                >
                                  上次
                                </span>
                              )}
                            </div>
                            {split.suffix && (
                              <span
                                title={entry.code}
                                className="font-mono text-[9.5px] text-slate-400 leading-tight truncate select-none"
                              >
                                -{split.suffix}
                              </span>
                            )}
                            {group && (
                              <span className="text-[9px] text-slate-500 font-mono leading-tight">
                                {group.floorIds.length} 層圖
                              </span>
                            )}
                          </>
                        );
                      })()}
                    </div>
                  </div>
                </td>
              )}

              {/* 2. 分類 (dynamic sticky freeze) */}
              {visibleCols.category && (
                <td
                  style={{ left: frozenLeftMap.category }}
                  className={`sticky z-[15] px-1.5 py-1.5 whitespace-nowrap align-top ${stickyBg} ${
                    lastFrozenCol === 'category'
                      ? 'border-r border-slate-700/90 shadow-[4px_0_12px_-4px_rgba(2,6,23,0.9)]'
                      : 'border-r border-slate-800/70'
                  }`}
                >
                  <div className="h-6 flex items-center">
                    <button
                      type="button"
                      {...tapProps(() => {
                        if (isFallbackUnassigned && onSetFloorGroups) {
                          openSplitForCode(entry);
                          return;
                        }
                        setCatPickerTarget({
                          code: entry.code,
                          groupId: group?.id,
                          groupLabel: group?.label,
                        });
                      })}
                      className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full border whitespace-nowrap cursor-pointer hover:ring-1 hover:ring-cyan-400/70 transition ${getCategoryBadgeClass(
                        category,
                        customCategories
                      )}`}
                      title={
                        isFallbackUnassigned
                          ? '此列為未歸組樓層，請先開啟樓層拆分視窗歸入分組（避免覆蓋已拆好的分組）'
                          : group
                            ? `點擊切換「${entry.code}（${group.label}）」門窗分類`
                            : `點擊切換「${entry.code}」門窗分類（自動同步請款品項）`
                      }
                    >
                      {category}
                    </button>
                  </div>
                </td>
              )}

              {/* 3. 請款品項 (merged with formula pills; clicking opens full modal) */}
              {visibleCols.allocItems && (
                <td
                  style={{ left: frozenLeftMap.allocItems }}
                  className={`sticky z-[15] px-1.5 py-1.5 whitespace-nowrap align-top ${stickyBg} ${
                    lastFrozenCol === 'allocItems'
                      ? 'border-r border-slate-700/90 shadow-[4px_0_12px_-4px_rgba(2,6,23,0.9)]'
                      : 'border-r border-slate-800/70'
                  }`}
                >
                  {isFallbackUnassigned ? (
                    <button
                      type="button"
                      {...tapProps(() => {
                        if (onSetFloorGroups) openSplitForCode(entry);
                      })}
                      className="h-6 leading-6 px-2 rounded-md bg-amber-500/15 hover:bg-amber-500/25 border border-dashed border-amber-400/60 text-[10.5px] text-amber-200 flex items-center gap-1 transition cursor-pointer"
                      title="請先將這些未歸組樓層加入既有分組或新分組，以免覆蓋已拆好的設定"
                    >
                      先歸入分組
                    </button>
                  ) : allocs.length === 0 ? (
                    <button
                      type="button"
                      {...tapProps(() =>
                        setAllocManagerTarget({
                          code: entry.code,
                          groupId: group?.id,
                          groupLabel: group?.label,
                          draft: [],
                        })
                      )}
                      className="h-6 leading-6 px-2 rounded-md bg-slate-900/90 hover:bg-sky-500/15 border border-dashed border-slate-700 hover:border-sky-400/60 text-[10.5px] text-slate-400 hover:text-sky-200 flex items-center gap-1 transition cursor-pointer"
                      title={`點擊掛載「${entry.code}${group ? `（${group.label}）` : ''}」的請款品項與公式`}
                    >
                      ＋ 掛載請款品項
                    </button>
                  ) : (
                    <div className="space-y-1">
                      {allocs.map((a) => {
                        const matchedItem = resolveMatchedBilling(a);
                        const isDisabledAlloc = Boolean(matchedItem && !matchedItem.enabled);
                        return (
                          <button
                            key={a.id}
                            type="button"
                            {...tapProps(() =>
                              setAllocManagerTarget({
                                code: entry.code,
                                groupId: group?.id,
                                groupLabel: group?.label,
                                draft: structuredClone(allocs),
                              })
                            )}
                            className={`h-6 leading-6 px-2 rounded-md border font-mono text-[10.5px] flex items-center gap-1 transition select-none cursor-pointer ${
                              isDisabledAlloc
                                ? 'bg-slate-900/50 border-slate-700/70 text-slate-500 line-through opacity-75'
                                : 'bg-slate-900/90 hover:bg-cyan-500/15 border-slate-800 hover:border-cyan-400/50 text-cyan-200'
                            }`}
                            title={
                              isDisabledAlloc
                                ? `該品項已停用（掛載已保留，重新啟用後自動恢復計價）`
                                : `點擊編輯「${entry.code}${group ? `（${group.label}）` : ''}」請款品項與公式`
                            }
                          >
                            <span
                              className={`font-sans font-semibold truncate max-w-[140px] ${
                                isDisabledAlloc ? 'text-slate-400' : 'text-slate-200'
                              }`}
                              title={a.quoteItemName}
                            >
                              {formatBillingDisplayName(a.quoteItemName)}：
                            </span>
                            <span>
                              {FORMULA_EXPR[a.perimeterMode]}×{a.multiplier}
                            </span>
                            {isDisabledAlloc && (
                              <span className="no-underline ml-0.5 px-1 rounded bg-slate-800 text-[9px] font-sans text-slate-400">
                                已停用
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </td>
              )}

                      {/* 4. 尺寸 (單次點擊編輯) */}
                      {visibleCols.dimensions && (
                        <td className="px-2 py-1.5 whitespace-nowrap align-top">
                          <div className="inline-flex items-center gap-1">
                            {(['width', 'height'] as const).map((field, idx) => {
                              const val = field === 'width' ? entry.width : entry.height;
                              const isEditing =
                                editingDim?.code === entry.code && editingDim?.field === field;
                              const label = field === 'width' ? '寬度' : '高度';

                              return (
                                <React.Fragment key={field}>
                                  {idx === 1 && (
                                    <span
                                      className="text-slate-500 text-[11px] font-mono select-none px-0.5"
                                      style={NO_SELECT_STYLE}
                                    >
                                      ×
                                    </span>
                                  )}
                                  {isEditing ? (
                                    <input
                                      ref={dimInputRef}
                                      type="text"
                                      inputMode="decimal"
                                      value={dimDraft}
                                      aria-label={`${entry.code} ${label}`}
                                      onChange={(e) => setDimDraft(e.target.value)}
                                      onClick={(e) => e.stopPropagation()}
                                      onPointerDown={(e) => e.stopPropagation()}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                          e.preventDefault();
                                          commitDimEdit();
                                        } else if (e.key === 'Escape') {
                                          e.preventDefault();
                                          dimEditCancelledRef.current = true;
                                          setEditingDim(null);
                                        }
                                      }}
                                      onBlur={() => {
                                        if (!dimEditCancelledRef.current) {
                                          commitDimEdit();
                                        }
                                        dimEditCancelledRef.current = false;
                                      }}
                                      className="w-[52px] sm:w-[58px] h-6 px-1 text-center rounded-lg bg-slate-950 border border-slate-700 ring-2 ring-cyan-400 font-mono text-xs font-bold text-white tabular-nums focus:outline-none"
                                    />
                                  ) : (
                                    <span
                                      role="button"
                                      tabIndex={0}
                                      title={`點擊編輯${label}`}
                                      aria-label={`${entry.code} ${label} ${val.toFixed(2)} 公尺`}
                                      {...tapProps(() => openDimEdit(entry.code, field, val))}
                                      className={`inline-flex items-center justify-center w-[52px] sm:w-[58px] h-6 px-1 rounded-lg border font-mono text-xs font-bold tabular-nums select-none transition cursor-text ${
                                        field === 'height' && val <= 0
                                          ? 'bg-rose-950/60 border-rose-500/80 text-rose-200 hover:border-rose-400'
                                          : 'bg-slate-900/90 border-slate-700/80 text-slate-100 hover:border-cyan-400/60'
                                      }`}
                                    >
                                      {val.toFixed(2)}
                                    </span>
                                  )}
                                </React.Fragment>
                              );
                            })}
                          </div>
                          {entry.height <= 0 && (
                            <div className="mt-1 text-[10px] font-medium text-rose-300 leading-tight whitespace-normal max-w-[160px]">
                              ⚠ 待補高度（請點擊輸入）
                            </div>
                          )}
                          {(() => {
                            const mismatchMsg =
                              entry.review_reasons?.find((r) => r.includes('不符')) ||
                              (entry.note && entry.note.includes('不符') ? entry.note.split('｜').find((s) => s.includes('不符')) : '');
                            if (!mismatchMsg) return null;
                            return (
                              <div className="mt-1 text-[10px] font-medium text-amber-300 leading-tight whitespace-normal max-w-[180px]">
                                ⚠ {mismatchMsg}
                              </div>
                            );
                          })()}
                        </td>
                      )}

                      {/* 4b. AI 核對 (分離比對結果與套用/略過狀態) */}
                      {visibleCols.aiAudit && (() => {
                        const auditInfo: AiAuditCellInfo = aiAuditByCode[normEntryCode] ?? {
                          status: 'none',
                          label: '尚未核對',
                        };
                        const decision = aiAuditDecisions?.[normEntryCode];
                        const actionStatus = decision?.status ?? 'pending';
                        const openPopover = (e: React.MouseEvent<HTMLButtonElement>) => {
                          e.stopPropagation();
                          const rect = e.currentTarget.getBoundingClientRect();
                          const popW = 272;
                          const popH = 240;
                          const left = Math.min(
                            Math.max(8, rect.left - popW / 2 + rect.width / 2),
                            window.innerWidth - popW - 8
                          );
                          const top =
                            rect.bottom + 6 + popH > window.innerHeight
                              ? Math.max(8, rect.top - popH - 6)
                              : rect.bottom + 6;
                          setAiAuditPopover({
                            code: entry.code,
                            top,
                            left,
                            width: entry.width,
                            height: entry.height,
                            info: auditInfo,
                          });
                        };
                        return (
                          <td className="px-1.5 py-1.5 whitespace-nowrap align-top text-center">
                            <div className="h-6 flex items-center justify-center">
                              {actionStatus === 'applied' ? (
                                <button
                                  type="button"
                                  onClick={openPopover}
                                  title="已套用 AI 尺寸（點擊檢視或重設）"
                                  className="px-2 py-0.5 rounded-full bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/50 text-emerald-300 text-[10.5px] font-extrabold transition"
                                >
                                  套用
                                </button>
                              ) : actionStatus === 'skipped' ? (
                                <button
                                  type="button"
                                  onClick={openPopover}
                                  title="已略過此項（點擊檢視或重設）"
                                  className="px-2 py-0.5 rounded-full bg-slate-800 hover:bg-slate-700 border border-slate-600/80 text-slate-300 text-[10.5px] font-bold transition"
                                >
                                  略過
                                </button>
                              ) : auditInfo.status === 'none' ? (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onOpenAuditCenter?.();
                                  }}
                                  title="尚未執行 AI 門窗表核對，點擊開啟核對中心"
                                  className="px-2 py-0.5 rounded text-[11px] text-slate-500 hover:text-slate-300 hover:bg-slate-800/80 transition"
                                >
                                  -
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={openPopover}
                                  title={`${auditInfo.label}（點擊檢視詳情或套用/略過）`}
                                  className={`inline-flex items-center justify-center w-6 h-6 rounded-full border transition ${
                                    auditInfo.status === 'green'
                                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/25'
                                      : auditInfo.status === 'yellow'
                                        ? 'bg-amber-500/15 border-amber-500/40 text-amber-400 hover:bg-amber-500/25'
                                        : 'bg-rose-500/15 border-rose-500/40 text-rose-400 hover:bg-rose-500/25'
                                  }`}
                                >
                                  {auditInfo.status === 'green' ? (
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                  ) : auditInfo.status === 'yellow' ? (
                                    <AlertTriangle className="w-3.5 h-3.5" />
                                  ) : (
                                    <XCircle className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              )}
                            </div>
                          </td>
                        );
                      })()}

                      {/* 6. 單一個米數 (line-by-line aligned) */}
                      {visibleCols.singleMeasure && (
                        <td className="px-2 py-2 text-right font-mono whitespace-nowrap align-top">
                          {allocs.length === 0 ? (
                            <div className="h-6 flex items-center justify-end text-[11px] text-slate-400 tabular-nums">
                              {roundTo(2 * (entry.width + entry.height), 2).toFixed(2)} M
                            </div>
                          ) : (
                            <div className="space-y-1">
                              {allocs.map((a) => {
                                const single = computeSingleAllocationMeasure(
                                  entry.width,
                                  entry.height,
                                  a.perimeterMode
                                );
                                return (
                                  <div
                                    key={a.id}
                                    className="h-6 leading-6 flex items-center justify-end gap-1.5 text-[11px] text-slate-200 tabular-nums"
                                  >
                                    <span>
                                      {single.toFixed(2)} {ALLOC_UNIT[a.perimeterMode]}
                                    </span>
                                    {showCai && a.perimeterMode !== 'area_cai' && /拆紙/.test(a.quoteItemName) && (
                                      <span className="text-[10px] text-amber-300/90">
                                        ({singleCai} 才)
                                      </span>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </td>
                      )}

                      {/* 7. 全案 / 忽略 / 實際 (Clickable Pills) */}
                      {visibleCols.counts && (
                        <td className="px-2 py-2 whitespace-nowrap align-top">
                          <div className="h-6 inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setDetailModal({
                                  code: entry.code,
                                  filter: 'all',
                                  floorIds: groupFloorIds,
                                  groupLabel: group?.label,
                                });
                              }}
                              aria-label={`${entry.code} 全案明細`}
                              className="px-2 py-0.5 rounded-full bg-slate-900 hover:bg-slate-800 border border-slate-700/90 text-[10px] font-semibold text-slate-200 inline-flex items-center gap-1 transition"
                            >
                              <span className="text-slate-400">全案</span>
                              <strong className="font-mono text-white">{usage.totalQty}</strong>
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setDetailModal({
                                  code: entry.code,
                                  filter: 'ignored',
                                  floorIds: groupFloorIds,
                                  groupLabel: group?.label,
                                });
                              }}
                              aria-label={`${entry.code} 忽略明細`}
                              className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold inline-flex items-center gap-1 transition ${
                                usage.ignoredQty > 0
                                  ? 'bg-rose-500/20 hover:bg-rose-500/30 border-rose-500/50 text-rose-200'
                                  : 'bg-slate-950/60 hover:bg-slate-900 border-slate-800 text-slate-500'
                              }`}
                            >
                              <span>忽略</span>
                              <strong className="font-mono">{usage.ignoredQty}</strong>
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setDetailModal({
                                  code: entry.code,
                                  filter: 'active',
                                  floorIds: groupFloorIds,
                                  groupLabel: group?.label,
                                });
                              }}
                              aria-label={`${entry.code} 實際總數明細`}
                              className="px-2 py-0.5 rounded-full bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-[10px] font-semibold text-emerald-200 inline-flex items-center gap-1 transition"
                            >
                              <span>實際</span>
                              <strong className="font-mono text-emerald-300">{usage.activeQty}</strong>
                            </button>
                          </div>
                        </td>
                      )}

                      {/* 8. 總米數 / 才數 (single source of truth from item_sheets — 0 M / $0 vs Step 6) */}
                      {visibleCols.totalMeasure && (
                        <td className="px-2.5 py-2 text-right font-mono whitespace-nowrap align-top">
                          <div className="space-y-1">
                            {allocs.length === 0 ? (
                              <div className="h-6 flex items-center justify-end gap-1.5 tabular-nums">
                                <span
                                  className={`font-bold ${
                                    (sheetRowTotalMeasure ?? 0) > 0
                                      ? 'text-sky-300'
                                      : 'text-rose-400'
                                  }`}
                                >
                                  {(sheetRowTotalMeasure ?? 0) > 0
                                    ? `${(sheetRowTotalMeasure ?? 0).toLocaleString()} M`
                                    : '0 (未計價)'}
                                </span>
                              </div>
                            ) : (
                              allocs.map((a) => {
                                const matchedItem = resolveMatchedBilling(a);
                                const isDisabledAlloc = Boolean(matchedItem && !matchedItem.enabled);
                                const rowTotal = getAllocSheetMeasure(a);
                                return (
                                  <div
                                    key={a.id}
                                    className={`h-6 leading-6 flex items-center justify-end font-bold tabular-nums ${
                                      isDisabledAlloc
                                        ? 'text-slate-500'
                                        : rowTotal <= 0 && usage.activeQty > 0
                                          ? 'text-rose-400'
                                          : a.perimeterMode === 'area_cai'
                                            ? 'text-amber-300'
                                            : 'text-sky-300'
                                    }`}
                                  >
                                    {isDisabledAlloc
                                      ? '0 (已停用)'
                                      : `${rowTotal.toLocaleString()} ${ALLOC_UNIT[a.perimeterMode]}`}
                                  </div>
                                );
                              })
                            )}
                            {itemSheets &&
                              sheetRowTotalMeasure !== null &&
                              (ovStats.emptyCount > 0 || ovStats.customCount > 0) && (
                                <div className="flex items-center justify-end gap-1 text-[9.5px] font-sans">
                                  <span
                                    className={
                                      ovStats.emptyCount > 0 ? 'text-rose-300' : 'text-amber-300'
                                    }
                                  >
                                    實際計價 {sheetRowTotalMeasure.toLocaleString()}
                                  </span>
                                  {onClearCodeMarkerOverrides && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onClearCodeMarkerOverrides(entry.code);
                                      }}
                                      className="px-1.5 py-0.5 rounded bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/45 text-rose-100 font-bold cursor-pointer"
                                      title={`清除「${entry.code}」所有標點的局部覆寫，恢復套用門窗表掛載`}
                                    >
                                      清除局部覆寫
                                    </button>
                                  )}
                                </div>
                              )}
                          </div>
                        </td>
                      )}

                      {/* 操作：拆分／隱藏／刪除 */}
                      <td className="px-2 py-1.5 whitespace-nowrap align-top text-center">
                        <div className="h-6 inline-flex items-center gap-1">
                          {onSetFloorGroups && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openSplitForCode(entry);
                              }}
                              title={
                                group
                                  ? `編輯「${entry.code}」樓層分組或合併`
                                  : `依樓層卡片拆分「${entry.code}」打法（單面／雙面或不同品項）`
                              }
                              aria-label={`拆分 ${entry.code}`}
                              className={`p-1 rounded-md border transition cursor-pointer ${
                                group
                                  ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/50 hover:bg-cyan-500/30'
                                  : 'bg-slate-900 hover:bg-cyan-500/20 text-slate-400 hover:text-cyan-200 border-slate-800 hover:border-cyan-500/45'
                              }`}
                            >
                              <Split className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleHideCode?.(entry.code, true);
                            }}
                            title={`隱藏編號 ${entry.code}`}
                            aria-label={`隱藏 ${entry.code}`}
                            className="p-1 rounded-md bg-slate-900 hover:bg-amber-500/20 text-slate-400 hover:text-amber-300 border border-slate-800 hover:border-amber-500/45 transition cursor-pointer"
                          >
                            <EyeOff className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setDeleteConfirm({ entry, markerCount: usage.totalQty });
                            }}
                            title={`刪除編號 ${entry.code}`}
                            aria-label={`刪除 ${entry.code}`}
                            className="p-1 rounded-md bg-slate-900 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 border border-slate-800 hover:border-rose-500/45 transition cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
        };

        return (
          <div className="rounded-2xl border border-slate-800 bg-slate-950 overflow-hidden shadow-lg shadow-slate-950/40">
            {displayRows.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500 space-y-2">
                <div>找不到符合條件的門窗編號</div>
                {hasActiveFilter && (
                  <button
                    type="button"
                    onClick={clearAllFilters}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 text-cyan-300 text-xs font-bold"
                  >
                    清除篩選條件
                  </button>
                )}
              </div>
            ) : (
              <>
                {activeRows.length > 0 ? (
                  <div
                    className="overflow-auto max-h-[70vh]"
                    onScroll={() => {
                      gestureRef.current.moved = true;
                    }}
                  >
                    <table className="w-full border-collapse text-xs min-w-[680px] sm:min-w-0">
                      {renderTableHeader(true)}
                      <tbody className="divide-y divide-slate-800/70">
                        {activeRows.map((r) => renderEntryRow(r, false))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="p-6 text-center text-xs text-slate-400">
                    目前篩選結果沒有實際數量大於 0 的編號（請展開下方「實際為 0 / 未使用編號」檢視）。
                  </div>
                )}

                {zeroRows.length > 0 && (
                  <div className="border-t border-slate-800 bg-slate-950/80">
                    <div className="px-3.5 py-2.5 bg-slate-900/80 flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setZeroSectionOpen((v) => !v)}
                        className="inline-flex items-center gap-2 text-left cursor-pointer group min-w-0"
                      >
                        {zeroSectionOpen ? (
                          <ChevronDown className="w-4 h-4 text-slate-400 group-hover:text-cyan-300 shrink-0" />
                        ) : (
                          <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-cyan-300 shrink-0" />
                        )}
                        <span className="text-xs font-extrabold text-slate-200 group-hover:text-white">
                          實際為 0 / 未使用編號（{zeroRows.length} 項）
                        </span>
                        <span className="text-[11px] text-slate-500 hidden sm:inline">
                          開關樓層時自動歸類，不會遺失門窗規格
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          const codes = Array.from(new Set(zeroRows.map((r) => r.entry.code)));
                          if (onBatchHideCodes) {
                            onBatchHideCodes(codes, true);
                          } else {
                            for (const c of codes) onToggleHideCode?.(c, true);
                          }
                        }}
                        className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-amber-500/20 border border-slate-700 hover:border-amber-500/45 text-amber-200 text-[11px] font-bold inline-flex items-center gap-1 transition cursor-pointer shrink-0"
                      >
                        <EyeOff className="w-3 h-3" />
                        隱藏全部 0 數量（{zeroRows.length}）
                      </button>
                    </div>

                    {zeroSectionOpen && (
                      <div
                        className="overflow-auto max-h-[50vh] border-t border-slate-800/80"
                        onScroll={() => {
                          gestureRef.current.moved = true;
                        }}
                      >
                        <table className="w-full border-collapse text-xs min-w-[680px] sm:min-w-0">
                          {renderTableHeader(activeRows.length === 0)}
                          <tbody className="divide-y divide-slate-800/70">
                            {zeroRows.map((r) => renderEntryRow(r, true))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        );
      })()}

      {/* Portal Header Sort & Checkbox Filter Menu */}
      {headerMenu &&
        typeof document !== 'undefined' &&
        createPortal(
          <>
            <div
              className="fixed inset-0 z-50"
              onClick={() => setHeaderMenu(null)}
            />
            <div
              style={{ top: headerMenu.top, left: headerMenu.left }}
              onClick={(e) => e.stopPropagation()}
              className="fixed z-50 w-64 rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl p-3 space-y-2.5 text-xs"
            >
              <div className="space-y-1">
                <div className="text-[10.5px] font-bold text-slate-400 px-1">
                  排序方式
                </div>
                <button
                  type="button"
                  onClick={() => {
                    applySortConfig({ col: headerMenu.col, dir: 'asc' });
                    setHeaderMenu(null);
                  }}
                  className={`w-full px-2.5 py-1.5 rounded-lg flex items-center gap-2 transition ${
                    sortConfig.col === headerMenu.col && sortConfig.dir === 'asc'
                      ? 'bg-cyan-500/20 text-cyan-200 font-bold'
                      : 'text-slate-200 hover:bg-slate-800'
                  }`}
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                  升冪排序（小 → 大 / A → Z）
                </button>
                <button
                  type="button"
                  onClick={() => {
                    applySortConfig({ col: headerMenu.col, dir: 'desc' });
                    setHeaderMenu(null);
                  }}
                  className={`w-full px-2.5 py-1.5 rounded-lg flex items-center gap-2 transition ${
                    sortConfig.col === headerMenu.col && sortConfig.dir === 'desc'
                      ? 'bg-cyan-500/20 text-cyan-200 font-bold'
                      : 'text-slate-200 hover:bg-slate-800'
                  }`}
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                  降冪排序（大 → 小 / Z → A）
                </button>
              </div>

              {(headerMenu.col === 'code' ||
                headerMenu.col === 'category' ||
                headerMenu.col === 'allocItems') && (() => {
                const col = headerMenu.col;
                const options =
                  col === 'code'
                    ? codeOptions
                    : col === 'category'
                      ? categoryOptions
                      : allocItemOptions;
                const activeSet =
                  col === 'code'
                    ? selectedCodes
                    : col === 'category'
                      ? selectedCategories
                      : selectedAllocItems;
                const setFn =
                  col === 'code'
                    ? setSelectedCodes
                    : col === 'category'
                      ? setSelectedCategories
                      : setSelectedAllocItems;

                return (
                  <div className="border-t border-slate-800 pt-2 space-y-1.5">
                    <div className="flex items-center justify-between px-1">
                      <span className="text-[10.5px] font-bold text-slate-400">
                        顯示項目勾選
                      </span>
                      <div className="flex items-center gap-2 text-[11px]">
                        <button
                          type="button"
                          onClick={() => setFn(null)}
                          className="text-sky-400 hover:underline font-semibold"
                        >
                          全選
                        </button>
                        <button
                          type="button"
                          onClick={() => setFn(new Set())}
                          className="text-rose-300 hover:underline font-semibold"
                        >
                          清除
                        </button>
                      </div>
                    </div>
                    <div className="max-h-44 overflow-y-auto space-y-0.5 pr-1">
                      {options.map((opt) => {
                        const checked = activeSet === null || activeSet.has(opt);
                        return (
                          <label
                            key={opt}
                            className="flex items-center gap-2 px-2 py-1 rounded-lg hover:bg-slate-800/80 text-slate-200 cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                const isChecked = e.target.checked;
                                setFn((prev) => {
                                  const next =
                                    prev === null ? new Set(options) : new Set(prev);
                                  if (isChecked) next.add(opt);
                                  else next.delete(opt);
                                  return next.size === options.length ? null : next;
                                });
                              }}
                              className="rounded border-slate-600 bg-slate-950 text-cyan-500"
                            />
                            <span className="truncate">{opt}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}
            </div>
          </>,
          document.body
        )}

      {/* Modal: Per-Code Distribution Detail (全案 / 忽略 / 實際總數) + pure 2D preview */}
      {detailModal && (
        <CodeDistributionModal
          code={detailModal.code}
          initialFilter={detailModal.filter}
          floorIds={detailModal.floorIds}
          groupLabel={detailModal.groupLabel}
          standardFloor={standardFloor}
          standardFloors={standardFloors}
          nonStandardFloors={nonStandardFloors}
          scheduleDict={scheduleDict}
          billingItems={billingItems}
          unitsList={unitsList}
          customCategories={customCategories}
          allCategories={allCategories}
          spaceBases={spaceBases}
          onToggleMarkerIgnored={onToggleMarkerIgnored}
          onClose={() => setDetailModal(null)}
        />
      )}

      {/* Modal: Quick Switch Category for a Schedule Code (or specific FloorGroup) */}
      {catPickerTarget &&
        (() => {
          const targetEntry = findScheduleEntry(scheduleDict, catPickerTarget.code)?.entry;
          if (!targetEntry) return null;
          const activeGroup = catPickerTarget.groupId
            ? targetEntry.floorGroups?.find((g) => g.id === catPickerTarget.groupId)
            : undefined;
          const currentCat = activeGroup?.category ?? targetEntry.category;
          return (
            <div
              className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-0 sm:p-4"
              onClick={() => setCatPickerTarget(null)}
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-slate-900 border border-cyan-500/45 shadow-2xl p-5 space-y-3.5 safe-bottom"
              >
                <div className="flex items-center justify-between">
                  <div className="min-w-0">
                    <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                      <Tag className="w-4 h-4 text-cyan-400 shrink-0" />
                      切換「{targetEntry.code}
                      {catPickerTarget.groupLabel ? `（${catPickerTarget.groupLabel}）` : ''}」門窗分類
                    </h3>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      切換後將自動依目前報價單同步重算{activeGroup ? '此分組' : ''}請款品項（不動歸戶與尺寸）
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCatPickerTarget(null)}
                    className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex flex-wrap gap-2 max-h-64 overflow-y-auto py-1">
                  {allCategories.map((cat) => {
                    const isCur = currentCat === cat;
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => {
                          if (activeGroup && onUpdateFloorGroup) {
                            onUpdateFloorGroup(targetEntry.code, activeGroup.id, { category: cat });
                          } else {
                            onUpdateEntry(targetEntry.code, { category: cat });
                          }
                          setCatPickerTarget(null);
                        }}
                        className={`px-3 py-1.5 rounded-xl border text-xs font-bold transition cursor-pointer ${
                          isCur
                            ? 'bg-cyan-500 border-cyan-400 text-slate-950 shadow'
                            : `${getCategoryBadgeClass(cat, customCategories)} hover:ring-1 hover:ring-cyan-400/70`
                        }`}
                      >
                        {isCur ? `✓ ${cat}` : cat}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => {
                      const code = targetEntry.code;
                      const groupId = activeGroup?.id;
                      setCatPickerTarget(null);
                      setCatPromptDraft('');
                      setCatPromptTarget({ type: 'entry', code, groupId });
                    }}
                    className="px-3 py-1.5 rounded-xl border border-dashed border-orange-500/60 bg-orange-500/10 hover:bg-orange-500/20 text-orange-300 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    新增自訂分類
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

      {/* Modal: Direct Quote Allocations Editor for a Schedule Code (or FloorGroup) */}
      {allocManagerTarget &&
        (() => {
          const targetEntry = findScheduleEntry(scheduleDict, allocManagerTarget.code)?.entry;
          if (!targetEntry) return null;
          const activeGroup = allocManagerTarget.groupId
            ? targetEntry.floorGroups?.find((g) => g.id === allocManagerTarget.groupId)
            : undefined;
          const effCat = activeGroup?.category ?? targetEntry.category;
          return (
            <div
              className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
              onClick={() => setAllocManagerTarget(null)}
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-slate-900 border border-sky-500/50 shadow-2xl p-5 space-y-4 max-h-[88vh] flex flex-col safe-bottom"
              >
                <div className="flex items-start justify-between gap-2 shrink-0">
                  <div className="min-w-0">
                    <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                      <SlidersHorizontal className="w-4 h-4 text-sky-400 shrink-0" />
                      編輯「{targetEntry.code}
                      {allocManagerTarget.groupLabel ? `（${allocManagerTarget.groupLabel}）` : ''}
                      」請款品項
                    </h3>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      分類：{effCat}・尺寸 {targetEntry.width.toFixed(2)} ×{' '}
                      {targetEntry.height.toFixed(2)} m（僅更新{activeGroup ? '此樓層分組' : ''}請款項目，不動歸戶與分類）
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAllocManagerTarget(null)}
                    className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {allocManagerTarget.draft.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <span className="text-[11px] font-bold text-slate-400 mr-1">快速單／雙面：</span>
                    <button
                      type="button"
                      onClick={() =>
                        setAllocManagerTarget((prev) =>
                          prev
                            ? {
                                ...prev,
                                draft: prev.draft.map((a) => ({ ...a, multiplier: 1 })),
                              }
                            : null
                        )
                      }
                      className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-sky-500/20 border border-slate-700 hover:border-sky-400/50 text-[11px] font-bold text-sky-200 cursor-pointer"
                    >
                      全部設為單面 ×1
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setAllocManagerTarget((prev) =>
                          prev
                            ? {
                                ...prev,
                                draft: prev.draft.map((a) => ({ ...a, multiplier: 2 })),
                              }
                            : null
                        )
                      }
                      className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-amber-500/20 border border-slate-700 hover:border-amber-400/50 text-[11px] font-bold text-amber-200 cursor-pointer"
                    >
                      全部設為雙面 ×2
                    </button>
                  </div>
                )}

                <div className="flex-1 overflow-y-auto pr-0.5">
                  <QuoteAllocationsEditor
                    allocations={allocManagerTarget.draft}
                    width={targetEntry.width}
                    height={targetEntry.height}
                    category={effCat}
                    billingItems={billingItems}
                    mode="full"
                    onChange={(next) =>
                      setAllocManagerTarget((prev) => (prev ? { ...prev, draft: next } : null))
                    }
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      const defaults = buildDefaultAllocationsForCategory(
                        effCat,
                        billingItems,
                        {
                          isWetZone: isScheduleEntryWetZone({ ...targetEntry, category: effCat }),
                          codePrefix: `alloc_${targetEntry.code}`,
                        }
                      );
                      setAllocManagerTarget((prev) =>
                        prev ? { ...prev, draft: defaults } : null
                      );
                    }}
                    className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-cyan-200 text-xs font-bold cursor-pointer"
                  >
                    重設為報價單預設
                  </button>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setAllocManagerTarget(null)}
                      className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold cursor-pointer"
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (activeGroup && onUpdateFloorGroup) {
                          onUpdateFloorGroup(targetEntry.code, activeGroup.id, {
                            quoteAllocations: allocManagerTarget.draft,
                          });
                        } else {
                          onUpdateEntry(targetEntry.code, {
                            quoteAllocations: allocManagerTarget.draft,
                          });
                        }
                        setAllocManagerTarget(null);
                      }}
                      className="px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-extrabold cursor-pointer"
                    >
                      套用請款品項
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        })()}

      {/* Modal: Quick Add Custom Category from Dropdown */}
      {catPromptTarget && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setCatPromptTarget(null)}
        >
          <form
            onSubmit={handleConfirmCatPrompt}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-sm rounded-t-3xl sm:rounded-2xl bg-slate-900 border border-orange-500/50 shadow-2xl p-5 space-y-4 safe-bottom"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                <Tag className="w-4 h-4 text-orange-400" />
                ＋ 新增自訂工項分類
              </h3>
              <button
                type="button"
                onClick={() => setCatPromptTarget(null)}
                className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-400">
              {catPromptTarget.type === 'entry'
                ? `建立後將立即套用至門窗編號「${catPromptTarget.code}」${catPromptTarget.groupId ? '（該樓層分組）' : ''}，並同步連動標準層明細與請款報價台。`
                : '建立後將立即選用至新門窗表單，並同步至全站分類選單。'}
            </p>
            <input
              type="text"
              autoFocus
              required
              value={catPromptDraft}
              onChange={(e) => setCatPromptDraft(e.target.value)}
              placeholder="輸入分類名稱（如：廚房門）"
              className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-orange-400 focus:outline-none"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setCatPromptTarget(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-400 hover:text-white"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={!catPromptDraft.trim()}
                className="px-4 py-2 rounded-xl bg-orange-500 hover:bg-orange-400 disabled:opacity-40 text-slate-950 font-extrabold text-xs transition"
              >
                確認新增並套用
              </button>
            </div>
          </form>
        </div>
      )}
      {/* Portal Popover: AI 核對詳情與套用／略過 */}
      {aiAuditPopover &&
        typeof document !== 'undefined' &&
        (() => {
          const normCode = normalizeCode(aiAuditPopover.code) || aiAuditPopover.code;
          const decStatus = aiAuditDecisions?.[normCode]?.status ?? 'pending';
          const canApplyDim = Boolean(
            aiAuditPopover.info.pdfWidthM &&
              aiAuditPopover.info.pdfHeightM &&
              aiAuditPopover.info.canApply
          );
          return createPortal(
            <>
              <div
                className="fixed inset-0 z-[70]"
                onClick={() => setAiAuditPopover(null)}
              />
              <div
                style={{ top: aiAuditPopover.top, left: aiAuditPopover.left }}
                onClick={(e) => e.stopPropagation()}
                className="fixed z-[80] w-[272px] rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl p-3 space-y-2.5 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                    <span className="font-mono font-extrabold text-white">
                      {aiAuditPopover.code}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold border ${
                        aiAuditPopover.info.status === 'green'
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                          : aiAuditPopover.info.status === 'yellow'
                            ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                            : 'bg-rose-500/15 text-rose-300 border-rose-500/40'
                      }`}
                    >
                      {aiAuditPopover.info.label}
                    </span>
                    {decStatus !== 'pending' && (
                      <span
                        className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold border ${
                          decStatus === 'applied'
                            ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/50'
                            : 'bg-slate-800 text-slate-300 border-slate-600'
                        }`}
                      >
                        {decStatus === 'applied' ? '套用' : '略過'}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setAiAuditPopover(null)}
                    className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="rounded-xl bg-slate-950/90 border border-slate-800 p-2 space-y-1 text-[11px]">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">目前尺寸</span>
                    <span className="font-mono font-bold text-slate-200 tabular-nums">
                      {aiAuditPopover.width.toFixed(2)} × {aiAuditPopover.height.toFixed(2)} m
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">AI 辨識尺寸</span>
                    <span className="font-mono font-bold text-cyan-300 tabular-nums">
                      {aiAuditPopover.info.pdfWidthM && aiAuditPopover.info.pdfHeightM
                        ? `${aiAuditPopover.info.pdfWidthM.toFixed(2)} × ${aiAuditPopover.info.pdfHeightM.toFixed(2)} m`
                        : '未辨識／缺漏'}
                    </span>
                  </div>
                </div>

                {(aiAuditPopover.info.sourcePage || aiAuditPopover.info.note) && (
                  <div className="text-[10.5px] text-slate-400 leading-relaxed">
                    {aiAuditPopover.info.sourcePage && (
                      <span className="text-slate-300 font-semibold mr-1">
                        第 {aiAuditPopover.info.sourcePage} 頁
                        {aiAuditPopover.info.sourceTile ? ` (${aiAuditPopover.info.sourceTile})` : ''}：
                      </span>
                    )}
                    <span>{aiAuditPopover.info.note}</span>
                  </div>
                )}

                <AuditCropPreview
                  compact
                  code={aiAuditPopover.code}
                  imageUrl={aiAuditPopover.info.cropImageUrl ?? null}
                  page={aiAuditPopover.info.sourcePage}
                  tile={aiAuditPopover.info.sourceTile}
                />

                <div className="flex items-center gap-1.5">
                  {canApplyDim && (
                    <button
                      type="button"
                      onClick={() => {
                        const w = roundTo(aiAuditPopover.info.pdfWidthM!, 2);
                        const h = roundTo(aiAuditPopover.info.pdfHeightM!, 2);
                        if (onApplyAiDimension) {
                          onApplyAiDimension(
                            aiAuditPopover.code,
                            w,
                            h,
                            aiAuditPopover.info.pdfWidthM,
                            aiAuditPopover.info.pdfHeightM
                          );
                        } else {
                          onUpdateEntry(aiAuditPopover.code, { width: w, height: h });
                        }
                        setAiAuditPopover(null);
                      }}
                      className="flex-1 py-1.5 px-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-[11px] transition"
                    >
                      套用
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      onSkipAiDimension?.(
                        aiAuditPopover.code,
                        aiAuditPopover.info.pdfWidthM,
                        aiAuditPopover.info.pdfHeightM
                      );
                      setAiAuditPopover(null);
                    }}
                    className="flex-1 py-1.5 px-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 font-bold text-[11px] transition"
                  >
                    略過
                  </button>
                </div>

                {decStatus !== 'pending' && onResetAiDecision && (
                  <button
                    type="button"
                    onClick={() => {
                      onResetAiDecision(aiAuditPopover.code);
                      setAiAuditPopover(null);
                    }}
                    className="w-full py-1 rounded-lg text-[10.5px] text-slate-400 hover:text-slate-200 hover:bg-slate-800/80 transition"
                  >
                    重設為待確認
                  </button>
                )}
              </div>
            </>,
            document.body
          );
        })()}

      {/* Modal: 刪除編號二次確認與平面圖殘留標點檢查 */}
      <ConfirmDeleteModal
        open={Boolean(deleteConfirm)}
        title={`確認刪除編號「${deleteConfirm?.entry.code || ''}」？`}
        description={
          deleteConfirm ? (
            deleteConfirm.markerCount > 0 ? (
              <>
                平面圖目前仍有{' '}
                <strong className="font-mono text-rose-300">
                  {deleteConfirm.markerCount}
                </strong>{' '}
                處殘留標點，確認刪除後將一併清理圖面標點。
              </>
            ) : (
              '平面圖目前無殘留標點，刪除後將立即從細項清單移除。'
            )
          ) : null
        }
        impactNote="刪除後將立即重算全案米數與報價總計（可於頂部點「復原」還原）。"
        onCancel={() => setDeleteConfirm(null)}
        onConfirm={() => {
          if (!deleteConfirm) return;
          const targetCode = deleteConfirm.entry.code;
          setDeleteConfirm(null);
          onDeleteEntry?.(targetCode);
        }}
      />

      {/* Modal: 已隱藏編號管理 */}
      {hiddenManagerOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
            onClick={() => setHiddenManagerOpen(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-slate-900 border border-amber-500/45 shadow-2xl p-5 space-y-4 max-h-[82vh] flex flex-col safe-bottom"
            >
              <div className="flex items-start justify-between gap-2 shrink-0">
                <div>
                  <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                    <Eye className="w-4 h-4 text-amber-400" />
                    已隱藏編號（{hiddenCodeSet.size} 項）
                  </h3>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    隱藏僅影響此清單顯示，不會刪除圖面標點與算量資料。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setHiddenManagerOpen(false)}
                  className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto space-y-1.5 pr-0.5">
                {Array.from(hiddenCodeSet)
                  .sort((a, b) => a.localeCompare(b, 'zh-Hant', { numeric: true }))
                  .map((normCode) => (
                    <div
                      key={normCode}
                      className="rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 flex items-center justify-between gap-2"
                    >
                      <span className="font-mono text-xs font-extrabold text-slate-200">
                        {normCode}
                      </span>
                      <button
                        type="button"
                        onClick={() => onToggleHideCode?.(normCode, false)}
                        className="px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/45 text-amber-200 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Eye className="w-3 h-3" />
                        恢復顯示
                      </button>
                    </div>
                  ))}
              </div>

              <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-800 shrink-0">
                <button
                  type="button"
                  onClick={() => setHiddenManagerOpen(false)}
                  className="py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold cursor-pointer"
                >
                  關閉
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onRestoreAllHiddenCodes?.();
                    setHiddenManagerOpen(false);
                  }}
                  className="py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold cursor-pointer"
                >
                  全部恢復顯示
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Floating Batch Action Bar */}
      {batchMode &&
        batchSelectedRowIds.size > 0 &&
        typeof document !== 'undefined' &&
        (() => {
          const allRowLookup = new Map<string, { code: string; groupId?: string }>();
          const allSelectableIds: string[] = [];
          const activeList: FloorPlanData[] = [
            ...(standardFloors && standardFloors.length > 0 ? standardFloors : [standardFloor]),
            ...nonStandardFloors,
          ];
          for (const e of entries) {
            const norm = normalizeCode(e.code) || e.code;
            const baseActiveQty = usageByCode[norm]?.activeQty ?? 0;
            if (Array.isArray(e.floorGroups) && e.floorGroups.length >= 2) {
              const occs = occurrencesByCode[norm] || [];
              for (const fg of e.floorGroups) {
                const rid = `${e.code}::${fg.id}`;
                allRowLookup.set(rid, { code: e.code, groupId: fg.id });
                const fgActive = occs
                  .filter((o) => !o.ignored && fg.floorIds.includes(o.floorId))
                  .reduce((s, o) => s + o.multiplier, 0);
                if (zeroSectionOpen || fgActive > 0) allSelectableIds.push(rid);
              }
            } else {
              allRowLookup.set(e.code, { code: e.code });
              if (zeroSectionOpen || baseActiveQty > 0) allSelectableIds.push(e.code);
            }
          }
          const selectedTargets = Array.from(batchSelectedRowIds)
            .map((rid) => allRowLookup.get(rid))
            .filter((x): x is { code: string; groupId?: string } => Boolean(x));
          const uniqueSelectedCodes = Array.from(new Set(selectedTargets.map((t) => t.code)));

          // Summarize quote items currently attached across the selected rows
          const attachedSummaryMap = new Map<
            string,
            { quoteItemId: string; quoteItemName: string; count: number }
          >();
          let firstTargetAllocs: QuoteAllocation[] = [];
          selectedTargets.forEach((tgt, idx) => {
            const found = findScheduleEntry(scheduleDict, tgt.code);
            if (!found) return;
            const grp =
              tgt.groupId && Array.isArray(found.entry.floorGroups)
                ? found.entry.floorGroups.find((g) => g.id === tgt.groupId)
                : undefined;
            const allocs = grp ? grp.quoteAllocations || [] : found.entry.quoteAllocations || [];
            if (idx === 0) firstTargetAllocs = allocs;
            const seenInRow = new Set<string>();
            for (const a of allocs) {
              if (!a.quoteItemId || seenInRow.has(a.quoteItemId)) continue;
              seenInRow.add(a.quoteItemId);
              const prev = attachedSummaryMap.get(a.quoteItemId);
              if (prev) {
                prev.count += 1;
              } else {
                attachedSummaryMap.set(a.quoteItemId, {
                  quoteItemId: a.quoteItemId,
                  quoteItemName: a.quoteItemName,
                  count: 1,
                });
              }
            }
          });
          const attachedSummary = Array.from(attachedSummaryMap.values()).sort(
            (a, b) => b.count - a.count || a.quoteItemName.localeCompare(b.quoteItemName, 'zh-Hant')
          );

          const openBatchAllocModal = () => {
            setBatchAllocModal({
              mode: attachedSummary.length > 0 ? 'swap_allocs' : 'replace_allocs',
              draft: [],
              fromQuoteItemId: attachedSummary[0]?.quoteItemId ?? '',
              toQuoteItemId: '',
              swapMultiplierMode: 'keep',
              removeIds: [],
            });
          };

          const enabledSwapCandidates = getSelectableCadQuoteBillingItems(billingItems).filter(
            (b) => b.id !== batchAllocModal?.fromQuoteItemId
          );

          return (
            <>
              {createPortal(
                <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40 w-[min(96vw,920px)] rounded-2xl bg-slate-900/95 backdrop-blur border border-cyan-500/50 shadow-2xl shadow-slate-950/90 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 safe-bottom">
                  <div className="flex items-center gap-2">
                    <span className="px-2.5 py-1 rounded-full bg-cyan-500/20 border border-cyan-400/50 text-xs font-extrabold text-cyan-200 font-mono">
                      已選 {batchSelectedRowIds.size} 列
                    </span>
                    <button
                      type="button"
                      onClick={() => setBatchSelectedRowIds(new Set(allSelectableIds))}
                      className="text-[11px] font-bold text-slate-300 hover:text-cyan-200 cursor-pointer"
                    >
                      全選目前
                    </button>
                    <button
                      type="button"
                      onClick={() => setBatchSelectedRowIds(new Set())}
                      className="text-[11px] font-bold text-slate-400 hover:text-white cursor-pointer"
                    >
                      取消全選
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={openBatchAllocModal}
                      className="px-3 py-1.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-extrabold cursor-pointer"
                    >
                      批次請款品項
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onBatchUpdateEntries?.(selectedTargets, {
                          kind: 'set_reviewed',
                          reviewed: true,
                        });
                        setBatchSelectedRowIds(new Set());
                      }}
                      className="px-2.5 py-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/50 text-emerald-200 text-xs font-bold cursor-pointer"
                    >
                      標記已確認
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onBatchUpdateEntries?.(selectedTargets, {
                          kind: 'set_reviewed',
                          reviewed: false,
                        });
                        setBatchSelectedRowIds(new Set());
                      }}
                      className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 text-xs font-bold cursor-pointer"
                    >
                      取消確認
                    </button>
                    {onSetFloorGroups && (
                      <button
                        type="button"
                        onClick={() => {
                          const enabledIds = activeList
                            .filter((f) => f.enabled && f.multiplier > 0)
                            .map((f) => f.id);
                          setSplitModal({
                            codes: uniqueSelectedCodes,
                            groups: [
                              { id: 'grp_1', label: '低樓層', floorIds: [...enabledIds] },
                              { id: 'grp_2', label: '高樓層', floorIds: [] },
                            ],
                            isEditingExisting: false,
                            showAllFloors: false,
                          });
                        }}
                        className="px-3 py-1.5 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/50 text-cyan-200 text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Split className="w-3.5 h-3.5" />
                        批次拆分
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setBatchCatModalOpen(true)}
                      className="px-3 py-1.5 rounded-xl bg-indigo-500/25 hover:bg-indigo-500/35 border border-indigo-400/50 text-indigo-100 text-xs font-bold cursor-pointer"
                    >
                      批次改分類
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (onBatchHideCodes) {
                          onBatchHideCodes(uniqueSelectedCodes, true);
                        } else {
                          for (const c of uniqueSelectedCodes) onToggleHideCode?.(c, true);
                        }
                        setBatchSelectedRowIds(new Set());
                      }}
                      className="px-3 py-1.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 text-amber-200 text-xs font-bold cursor-pointer"
                    >
                      批次隱藏
                    </button>
                    <button
                      type="button"
                      onClick={() => setBatchDeleteConfirmOpen(true)}
                      className="px-3 py-1.5 rounded-xl bg-rose-500/25 hover:bg-rose-500/35 border border-rose-400/50 text-rose-200 text-xs font-bold cursor-pointer"
                    >
                      批次刪除
                    </button>
                  </div>
                </div>,
                document.body
              )}

              {/* Modal: Batch Quote Allocations Editor (Swap / Remove / Replace / Append) */}
              {batchAllocModal &&
                createPortal(
                  <div
                    className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
                    onClick={() => setBatchAllocModal(null)}
                  >
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="w-full sm:max-w-xl rounded-t-3xl sm:rounded-2xl bg-slate-900 border border-sky-500/50 shadow-2xl p-5 space-y-4 max-h-[88vh] flex flex-col safe-bottom"
                    >
                      <div className="flex items-start justify-between gap-2 shrink-0">
                        <div>
                          <h3 className="text-sm font-extrabold text-white">
                            批次管理請款品項（已選 {selectedTargets.length} 列）
                          </h3>
                          <p className="text-[11px] text-slate-400 mt-0.5">
                            可直接把「防霉」一鍵替換為「一般」、批次移除特定品項、整批覆蓋或追加品項。
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setBatchAllocModal(null)}
                          className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            setBatchAllocModal((prev) =>
                              prev ? { ...prev, mode: 'swap_allocs' } : null
                            )
                          }
                          className={`py-2 px-1.5 rounded-xl border text-[11px] font-extrabold cursor-pointer transition ${
                            batchAllocModal.mode === 'swap_allocs'
                              ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                              : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          品項替換 (A→B)
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setBatchAllocModal((prev) =>
                              prev ? { ...prev, mode: 'remove_allocs' } : null
                            )
                          }
                          className={`py-2 px-1.5 rounded-xl border text-[11px] font-extrabold cursor-pointer transition ${
                            batchAllocModal.mode === 'remove_allocs'
                              ? 'bg-rose-500/20 border-rose-400 text-rose-200'
                              : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          批次刪除品項
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setBatchAllocModal((prev) =>
                              prev ? { ...prev, mode: 'replace_allocs' } : null
                            )
                          }
                          className={`py-2 px-1.5 rounded-xl border text-[11px] font-extrabold cursor-pointer transition ${
                            batchAllocModal.mode === 'replace_allocs'
                              ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                              : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          整批覆蓋
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setBatchAllocModal((prev) =>
                              prev ? { ...prev, mode: 'append_allocs' } : null
                            )
                          }
                          className={`py-2 px-1.5 rounded-xl border text-[11px] font-extrabold cursor-pointer transition ${
                            batchAllocModal.mode === 'append_allocs'
                              ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                              : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          追加品項
                        </button>
                      </div>

                      {batchAllocModal.mode === 'swap_allocs' && (
                        <div className="flex-1 overflow-y-auto space-y-3.5 pr-0.5">
                          <div className="space-y-1.5">
                            <div className="text-[11px] font-bold text-emerald-300">
                              1. 選擇原品項（要被換掉的）
                            </div>
                            {attachedSummary.length === 0 ? (
                              <div className="rounded-xl border border-dashed border-slate-800 bg-slate-950/60 px-3 py-3 text-[11px] text-slate-500 text-center">
                                所選列目前都沒有掛載任何請款品項，請改用「整批覆蓋」或「追加品項」。
                              </div>
                            ) : (
                              <div className="flex flex-wrap gap-1.5">
                                {attachedSummary.map((item) => {
                                  const active = batchAllocModal.fromQuoteItemId === item.quoteItemId;
                                  return (
                                    <button
                                      key={item.quoteItemId}
                                      type="button"
                                      onClick={() =>
                                        setBatchAllocModal((prev) =>
                                          prev
                                            ? {
                                                ...prev,
                                                fromQuoteItemId: item.quoteItemId,
                                                toQuoteItemId:
                                                  prev.toQuoteItemId === item.quoteItemId
                                                    ? ''
                                                    : prev.toQuoteItemId,
                                              }
                                            : null
                                        )
                                      }
                                      className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-bold text-left cursor-pointer transition ${
                                        active
                                          ? 'bg-emerald-500/20 border-emerald-400 text-emerald-100'
                                          : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-600'
                                      }`}
                                    >
                                      <span>{formatBillingDisplayName(item.quoteItemName)}</span>
                                      <span className="ml-1.5 text-[10px] font-mono text-emerald-300/90">
                                        ({item.count}列)
                                      </span>
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>

                          <div className="space-y-1.5">
                            <div className="text-[11px] font-bold text-emerald-300">
                              2. 改為新品項
                            </div>
                            <select
                              aria-label="選擇替換後的新品項"
                              value={batchAllocModal.toQuoteItemId}
                              onChange={(e) =>
                                setBatchAllocModal((prev) =>
                                  prev ? { ...prev, toQuoteItemId: e.target.value } : null
                                )
                              }
                              className="w-full h-9 rounded-xl bg-slate-950 border border-slate-700 px-3 text-xs text-white focus:border-emerald-400 focus:outline-none"
                            >
                              <option value="">-- 請選擇要替換成的請款品項 --</option>
                              {enabledSwapCandidates.map((b) => (
                                <option key={b.id} value={b.id}>
                                  {formatBillingDisplayName(b.name)}（${b.unit_price}/{b.unit}）
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="space-y-1.5">
                            <div className="text-[11px] font-bold text-slate-400">
                              3. 倍率與公式處理
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {(
                                [
                                  ['keep', '保留原倍率與公式'],
                                  ['x1', '統一改為單面 ×1'],
                                  ['x2', '統一改為雙面 ×2'],
                                ] as const
                              ).map(([k, lbl]) => (
                                <button
                                  key={k}
                                  type="button"
                                  onClick={() =>
                                    setBatchAllocModal((prev) =>
                                      prev ? { ...prev, swapMultiplierMode: k } : null
                                    )
                                  }
                                  className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-bold cursor-pointer transition ${
                                    batchAllocModal.swapMultiplierMode === k
                                      ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                                  }`}
                                >
                                  {lbl}
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>
                      )}

                      {batchAllocModal.mode === 'remove_allocs' && (
                        <div className="flex-1 overflow-y-auto space-y-2.5 pr-0.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-bold text-rose-300">
                              勾選要從所選列移除的請款品項
                            </span>
                            {attachedSummary.length > 0 && (
                              <div className="flex items-center gap-2 text-[11px]">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setBatchAllocModal((prev) =>
                                      prev
                                        ? {
                                            ...prev,
                                            removeIds: attachedSummary.map((i) => i.quoteItemId),
                                          }
                                        : null
                                    )
                                  }
                                  className="font-bold text-rose-300 hover:text-rose-200 cursor-pointer"
                                >
                                  全選（清空全部）
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setBatchAllocModal((prev) =>
                                      prev ? { ...prev, removeIds: [] } : null
                                    )
                                  }
                                  className="font-bold text-slate-400 hover:text-white cursor-pointer"
                                >
                                  取消勾選
                                </button>
                              </div>
                            )}
                          </div>

                          {attachedSummary.length === 0 ? (
                            <div className="rounded-xl border border-dashed border-slate-800 bg-slate-950/60 px-3 py-4 text-[11px] text-slate-500 text-center">
                              所選列目前都沒有掛載任何請款品項。
                            </div>
                          ) : (
                            <div className="space-y-1.5">
                              {attachedSummary.map((item) => {
                                const checked = batchAllocModal.removeIds.includes(
                                  item.quoteItemId
                                );
                                return (
                                  <label
                                    key={item.quoteItemId}
                                    className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border cursor-pointer transition ${
                                      checked
                                        ? 'bg-rose-500/15 border-rose-400/70 text-rose-100'
                                        : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                                    }`}
                                  >
                                    <span className="flex items-center gap-2 min-w-0">
                                      <input
                                        type="checkbox"
                                        checked={checked}
                                        onChange={() =>
                                          setBatchAllocModal((prev) => {
                                            if (!prev) return null;
                                            const set = new Set(prev.removeIds);
                                            if (set.has(item.quoteItemId)) {
                                              set.delete(item.quoteItemId);
                                            } else {
                                              set.add(item.quoteItemId);
                                            }
                                            return { ...prev, removeIds: Array.from(set) };
                                          })
                                        }
                                        className="rounded border-slate-600 bg-slate-900 text-rose-400 cursor-pointer shrink-0"
                                      />
                                      <span className="text-xs font-bold truncate">
                                        {formatBillingDisplayName(item.quoteItemName)}
                                      </span>
                                    </span>
                                    <span className="text-[10.5px] font-mono text-rose-300 shrink-0">
                                      存在於 {item.count} 列
                                    </span>
                                  </label>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}

                      {(batchAllocModal.mode === 'replace_allocs' ||
                        batchAllocModal.mode === 'append_allocs') && (
                        <>
                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            {batchAllocModal.mode === 'replace_allocs' &&
                              firstTargetAllocs.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setBatchAllocModal((prev) =>
                                      prev
                                        ? {
                                            ...prev,
                                            draft: firstTargetAllocs.map((a, idx) => ({
                                              ...a,
                                              id: `draft_${Date.now()}_${idx}`,
                                            })),
                                          }
                                        : null
                                    )
                                  }
                                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-emerald-500/20 border border-slate-700 text-[11px] font-bold text-emerald-200 cursor-pointer"
                                >
                                  帶入第一列現有品項
                                </button>
                              )}
                            {batchAllocModal.draft.length > 0 && (
                              <>
                                <span className="text-[11px] font-bold text-slate-400 ml-1">
                                  快速單／雙面：
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setBatchAllocModal((prev) =>
                                      prev
                                        ? {
                                            ...prev,
                                            draft: prev.draft.map((a) => ({
                                              ...a,
                                              multiplier: 1,
                                            })),
                                          }
                                        : null
                                    )
                                  }
                                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-sky-500/20 border border-slate-700 text-[11px] font-bold text-sky-200 cursor-pointer"
                                >
                                  全部設為單面 ×1
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setBatchAllocModal((prev) =>
                                      prev
                                        ? {
                                            ...prev,
                                            draft: prev.draft.map((a) => ({
                                              ...a,
                                              multiplier: 2,
                                            })),
                                          }
                                        : null
                                    )
                                  }
                                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-amber-500/20 border border-slate-700 text-[11px] font-bold text-amber-200 cursor-pointer"
                                >
                                  全部設為雙面 ×2
                                </button>
                              </>
                            )}
                          </div>

                          <div className="flex-1 overflow-y-auto pr-0.5">
                            <QuoteAllocationsEditor
                              allocations={batchAllocModal.draft}
                              width={1}
                              height={2}
                              category={allCategories[0] || '落地窗、房間窗'}
                              billingItems={billingItems}
                              mode="full"
                              onChange={(next) =>
                                setBatchAllocModal((prev) =>
                                  prev ? { ...prev, draft: next } : null
                                )
                              }
                            />
                          </div>
                        </>
                      )}

                      <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800 shrink-0">
                        <button
                          type="button"
                          onClick={() => setBatchAllocModal(null)}
                          className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold cursor-pointer"
                        >
                          取消
                        </button>
                        {batchAllocModal.mode === 'swap_allocs' && (
                          <button
                            type="button"
                            disabled={
                              !batchAllocModal.fromQuoteItemId || !batchAllocModal.toQuoteItemId
                            }
                            onClick={() => {
                              const toItem = billingItems.find(
                                (b) => b.id === batchAllocModal.toQuoteItemId
                              );
                              if (!toItem || !batchAllocModal.fromQuoteItemId) return;
                              onBatchUpdateEntries?.(selectedTargets, {
                                kind: 'swap_allocs',
                                fromQuoteItemId: batchAllocModal.fromQuoteItemId,
                                toQuoteItemId: toItem.id,
                                toQuoteItemName: toItem.name,
                                overrideMultiplier:
                                  batchAllocModal.swapMultiplierMode === 'x1'
                                    ? 1
                                    : batchAllocModal.swapMultiplierMode === 'x2'
                                      ? 2
                                      : null,
                              });
                              setBatchAllocModal(null);
                              setBatchSelectedRowIds(new Set());
                            }}
                            className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 text-xs font-extrabold cursor-pointer"
                          >
                            替換這 {selectedTargets.length} 列
                          </button>
                        )}
                        {batchAllocModal.mode === 'remove_allocs' && (
                          <button
                            type="button"
                            disabled={batchAllocModal.removeIds.length === 0}
                            onClick={() => {
                              onBatchUpdateEntries?.(selectedTargets, {
                                kind: 'remove_allocs',
                                quoteItemIds: batchAllocModal.removeIds,
                              });
                              setBatchAllocModal(null);
                              setBatchSelectedRowIds(new Set());
                            }}
                            className="px-4 py-2 rounded-xl bg-rose-500 hover:bg-rose-400 disabled:opacity-40 text-white text-xs font-extrabold cursor-pointer"
                          >
                            從這 {selectedTargets.length} 列移除 {batchAllocModal.removeIds.length}{' '}
                            項品項
                          </button>
                        )}
                        {batchAllocModal.mode === 'replace_allocs' && (
                          <button
                            type="button"
                            onClick={() => {
                              onBatchUpdateEntries?.(selectedTargets, {
                                kind: 'replace_allocs',
                                allocations: batchAllocModal.draft,
                              });
                              setBatchAllocModal(null);
                              setBatchSelectedRowIds(new Set());
                            }}
                            className={`px-4 py-2 rounded-xl text-xs font-extrabold cursor-pointer ${
                              batchAllocModal.draft.length === 0
                                ? 'bg-rose-500 hover:bg-rose-400 text-white'
                                : 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                            }`}
                          >
                            {batchAllocModal.draft.length === 0
                              ? `確認清空這 ${selectedTargets.length} 列請款品項`
                              : `覆蓋至這 ${selectedTargets.length} 列`}
                          </button>
                        )}
                        {batchAllocModal.mode === 'append_allocs' && (
                          <button
                            type="button"
                            disabled={batchAllocModal.draft.length === 0}
                            onClick={() => {
                              onBatchUpdateEntries?.(selectedTargets, {
                                kind: 'append_allocs',
                                allocations: batchAllocModal.draft,
                              });
                              setBatchAllocModal(null);
                              setBatchSelectedRowIds(new Set());
                            }}
                            className="px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-slate-950 text-xs font-extrabold cursor-pointer"
                          >
                            追加至這 {selectedTargets.length} 列
                          </button>
                        )}
                      </div>
                    </div>
                  </div>,
                  document.body
                )}

              {/* Modal: Batch Category Picker */}
              {batchCatModalOpen &&
                createPortal(
                  <div
                    className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
                    onClick={() => setBatchCatModalOpen(false)}
                  >
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-slate-900 border border-indigo-500/50 shadow-2xl p-5 space-y-3 safe-bottom"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 className="text-sm font-extrabold text-white">
                            批次更改分類（已選 {selectedTargets.length} 列）
                          </h3>
                          <p className="text-[11px] text-slate-400 mt-0.5">
                            將依目前報價單自動重建對應的請款品項（不動歸戶與尺寸）。
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setBatchCatModalOpen(false)}
                          className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        {allCategories.map((cat) => (
                          <button
                            key={cat}
                            type="button"
                            onClick={() => {
                              onBatchUpdateEntries?.(selectedTargets, {
                                kind: 'set_category',
                                category: cat,
                              });
                              setBatchCatModalOpen(false);
                              setBatchSelectedRowIds(new Set());
                            }}
                            className={`px-3 py-1.5 rounded-full border text-xs font-bold hover:ring-2 hover:ring-cyan-400/70 transition cursor-pointer ${getCategoryBadgeClass(
                              cat,
                              customCategories
                            )}`}
                          >
                            {cat}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>,
                  document.body
                )}

              {/* Modal: Batch Delete Confirmation */}
              <ConfirmDeleteModal
                open={batchDeleteConfirmOpen}
                title={`確認批次刪除 ${uniqueSelectedCodes.length} 項門窗編號？`}
                description="刪除後將一併清理各樓層圖面上對應的殘留標點。"
                impactNote="刪除後將立即重算全案米數與報價總計（可於頂部點「復原」一次還原）。"
                onCancel={() => setBatchDeleteConfirmOpen(false)}
                onConfirm={() => {
                  setBatchDeleteConfirmOpen(false);
                  if (onBatchDeleteEntries) {
                    onBatchDeleteEntries(uniqueSelectedCodes);
                  } else {
                    for (const c of uniqueSelectedCodes) onDeleteEntry?.(c);
                  }
                  setBatchSelectedRowIds(new Set());
                }}
              />
            </>
          );
        })()}

      {/* Modal: 依樓層卡片拆分／合併門窗打法 */}
      {splitModal &&
        typeof document !== 'undefined' &&
        (() => {
          const allFloorsCombined = [
            ...(standardFloors && standardFloors.length > 0 ? standardFloors : [standardFloor]),
            ...nonStandardFloors,
          ];
          const isSingle = splitModal.codes.length === 1;
          const singleNorm = isSingle ? normalizeCode(splitModal.codes[0]) || splitModal.codes[0] : '';
          const occCountByFloor = new Map<string, number>();
          if (isSingle) {
            for (const o of occurrencesByCode[singleNorm] || []) {
              if (!o.ignored) {
                occCountByFloor.set(o.floorId, (occCountByFloor.get(o.floorId) || 0) + 1);
              }
            }
          }
          const candidateFloors = splitModal.showAllFloors
            ? allFloorsCombined
            : allFloorsCombined.filter(
                (fl) =>
                  (fl.enabled && fl.multiplier > 0) ||
                  splitModal.groups.some((g) => g.floorIds.includes(fl.id))
              );
          const displayFloors = isSingle && !splitModal.showAllFloors
            ? candidateFloors.filter(
                (fl) =>
                  occCountByFloor.has(fl.id) ||
                  splitModal.groups.some((g) => g.floorIds.includes(fl.id))
              )
            : candidateFloors;
          const effectiveDisplayFloors =
            displayFloors.length > 0 ? displayFloors : candidateFloors;

          const nonEmptyGroups = splitModal.groups.filter((g) => g.floorIds.length > 0);
          const canConfirm = nonEmptyGroups.length >= 2;

          const assignFloorToGroup = (groupIdx: number, floorId: string) => {
            setSplitModal((prev) => {
              if (!prev) return null;
              return {
                ...prev,
                groups: prev.groups.map((g, idx) => {
                  if (idx === groupIdx) {
                    return g.floorIds.includes(floorId)
                      ? g
                      : { ...g, floorIds: [...g.floorIds, floorId] };
                  }
                  return { ...g, floorIds: g.floorIds.filter((id) => id !== floorId) };
                }),
              };
            });
          };

          return createPortal(
            <div
              className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
              onClick={() => setSplitModal(null)}
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="w-full sm:max-w-xl rounded-t-3xl sm:rounded-2xl bg-slate-900 border border-cyan-500/50 shadow-2xl p-5 space-y-4 max-h-[88vh] flex flex-col safe-bottom"
              >
                <div className="flex items-start justify-between gap-2 shrink-0">
                  <div>
                    <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                      <Split className="w-4 h-4 text-cyan-400" />
                      {isSingle
                        ? `依樓層拆分「${splitModal.codes[0]}」打法`
                        : `批次依樓層拆分（${splitModal.codes.length} 筆編號）`}
                    </h3>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      2D 圖面仍維持原編號，寬高尺寸全案共用；拆完後各組可分別設定請款品項、公式與單／雙面。
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSplitModal(null)}
                    className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto space-y-3 pr-0.5">
                  {splitModal.groups.map((grp, gIdx) => (
                    <div
                      key={grp.id}
                      className="rounded-xl bg-slate-950/90 border border-slate-800 p-3 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 flex-1 min-w-0">
                          <span className="px-2 py-0.5 rounded bg-cyan-500/20 text-cyan-200 text-[10px] font-bold shrink-0">
                            分組 {gIdx + 1}
                          </span>
                          <input
                            type="text"
                            value={grp.label}
                            onChange={(e) => {
                              const val = e.target.value;
                              setSplitModal((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      groups: prev.groups.map((x, idx) =>
                                        idx === gIdx ? { ...x, label: val } : x
                                      ),
                                    }
                                  : null
                              );
                            }}
                            placeholder="例：低樓層 / 高樓層"
                            className="flex-1 min-w-0 rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1 text-xs font-bold text-white focus:border-cyan-400 focus:outline-none"
                          />
                        </div>
                        <span className="text-[10.5px] font-mono text-slate-400 shrink-0">
                          {grp.floorIds.length} 層圖
                        </span>
                        {splitModal.groups.length > 2 && (
                          <button
                            type="button"
                            onClick={() =>
                              setSplitModal((prev) => {
                                if (!prev || prev.groups.length <= 2) return prev;
                                const removed = prev.groups[gIdx];
                                const rest = prev.groups.filter((_, idx) => idx !== gIdx);
                                rest[0] = {
                                  ...rest[0],
                                  floorIds: Array.from(
                                    new Set([...rest[0].floorIds, ...removed.floorIds])
                                  ),
                                };
                                return { ...prev, groups: rest };
                              })
                            }
                            aria-label="移除此分組"
                            className="p-1 rounded-lg bg-slate-900 hover:bg-rose-950/60 text-slate-400 hover:text-rose-300 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {effectiveDisplayFloors.map((fl) => {
                          const inThis = grp.floorIds.includes(fl.id);
                          const cnt = occCountByFloor.get(fl.id);
                          return (
                            <button
                              key={fl.id}
                              type="button"
                              onClick={() => assignFloorToGroup(gIdx, fl.id)}
                              className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold transition cursor-pointer ${
                                inThis
                                  ? 'bg-cyan-500 text-slate-950 border-cyan-300 shadow-sm'
                                  : 'bg-slate-900 text-slate-400 border-slate-700 hover:border-slate-500 hover:text-slate-200'
                              }`}
                            >
                              {fl.name}
                              <span className="ml-1 font-mono text-[10px] opacity-80">
                                ×{fl.multiplier}
                              </span>
                              {cnt != null && (
                                <span className="ml-1 font-mono text-[10px] opacity-80">
                                  ({cnt})
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}

                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setSplitModal((prev) =>
                          prev
                            ? {
                                ...prev,
                                groups: [
                                  ...prev.groups,
                                  {
                                    id: `grp_${Date.now().toString(36)}`,
                                    label: `分組 ${prev.groups.length + 1}`,
                                    floorIds: [],
                                  },
                                ],
                              }
                            : null
                        )
                      }
                      className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-cyan-200 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      新增分組
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setSplitModal((prev) =>
                          prev ? { ...prev, showAllFloors: !prev.showAllFloors } : null
                        )
                      }
                      className="text-[11px] font-bold text-slate-400 hover:text-cyan-300 cursor-pointer"
                    >
                      {splitModal.showAllFloors ? '只顯示有出現的樓層' : '顯示全部樓層卡片'}
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800 shrink-0">
                  <div>
                    {splitModal.isEditingExisting && (
                      <button
                        type="button"
                        onClick={() => {
                          onSetFloorGroups?.(splitModal.codes, []);
                          setSplitModal(null);
                        }}
                        className="px-3 py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 text-amber-200 text-xs font-bold cursor-pointer"
                      >
                        合併回單列
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setSplitModal(null)}
                      className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold cursor-pointer"
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      disabled={!canConfirm}
                      onClick={() => {
                        onSetFloorGroups?.(splitModal.codes, nonEmptyGroups);
                        setSplitModal(null);
                        setBatchSelectedRowIds(new Set());
                      }}
                      className="px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 disabled:opacity-40 text-slate-950 text-xs font-extrabold cursor-pointer"
                    >
                      {splitModal.isEditingExisting
                        ? '儲存分組設定'
                        : `確認拆分為 ${nonEmptyGroups.length} 組`}
                    </button>
                  </div>
                </div>
              </div>
            </div>,
            document.body
          );
        })()}

      {/* Modal: 一鍵清理冗長編號預覽確認 */}
      {cleanupModalOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[105] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
            onClick={() => setCleanupModalOpen(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-slate-900 border border-amber-500/50 shadow-2xl p-5 space-y-4 max-h-[88vh] flex flex-col"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="p-2 rounded-xl bg-amber-500/20 text-amber-300 shrink-0">
                    <Sparkles className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-extrabold text-white">
                      一鍵清理冗長編號並合併同名項目（共 {noisyCodeCleanupPlan.length} 筆）
                    </h3>
                    <p className="text-[11px] text-slate-400">
                      將把多餘檔名後綴合併回主編號（保留主編號門窗表尺寸），並同步更新全棟各樓層標點。
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setCleanupModalOpen(false)}
                  className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto rounded-xl bg-slate-950 border border-slate-800 p-3 space-y-1.5 text-xs">
                {noisyCodeCleanupPlan.map((item) => (
                  <div
                    key={item.fromCode}
                    className="flex items-center justify-between gap-2 py-1 border-b border-slate-800/70 last:border-b-0"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-mono text-[11px] text-slate-400 truncate" title={item.fromCode}>
                        {item.fromCode} <span className="text-slate-500">({item.fromDim})</span>
                      </div>
                    </div>
                    <span className="text-slate-500 shrink-0">→</span>
                    <div className="shrink-0 text-right">
                      <span className="font-mono font-extrabold text-emerald-300">
                        {item.toCode}
                      </span>{' '}
                      <span className="text-[10.5px] font-mono text-slate-400">
                        ({item.action === 'merge' ? `保留 ${item.toDim}` : item.toDim})
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setCleanupModalOpen(false)}
                  className="py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const plan = noisyCodeCleanupPlan.map((p) => ({
                      fromCode: p.fromCode,
                      toCode: p.toCode,
                      action: p.action,
                    }));
                    setCleanupModalOpen(false);
                    onCleanupSuffixedCodes?.(plan);
                  }}
                  className="py-2.5 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold"
                >
                  確認一鍵清理並合併
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

    </div>
  );
};
