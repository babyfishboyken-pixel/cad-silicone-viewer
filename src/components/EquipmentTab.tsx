import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  closestCenter,
  defaultDropAnimationSideEffects,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
  type DropAnimation,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Circle,
  GripVertical,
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
  DoorCategory,
  SpaceBaseOverrides,
} from '../types/project';
import { formatBillingDisplayName } from '../utils/billingSources';
import {
  areBillingUnitsCompatible,
  computeDoorLinkStats,
  describeEquipmentFormula,
  evaluateBillingItem,
  evaluateManualFormula,
  getCustomEquipmentNote,
  roundTo,
} from '../utils/calcEngine';
import { normalizeCode } from '../utils/codeUtils';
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
  enabledStdFloorsCount?: number;
  lastEditedEquipmentId?: string;
  onUpdateSpaceBaseOverrides: (overrides: SpaceBaseOverrides) => void;
  onUpdateBillingItem: (item: BillingItemConfig, saveCloudImmediately?: boolean) => void;
  onAddBillingItem: (item: BillingItemConfig) => void;
  onDeleteBillingItem: (itemId: string) => void;
  onReorderEquipmentItems?: (orderedIds: string[]) => void;
  onCreateCustomBlock?: (block: BlockDefinition) => Promise<void>;
}

const dropAnimationConfig: DropAnimation = {
  sideEffects: defaultDropAnimationSideEffects({
    styles: {
      active: {
        opacity: '0.25',
      },
    },
  }),
  duration: 220,
  easing: 'cubic-bezier(0.25, 1, 0.5, 1)',
};

const stopDragProps = {
  onPointerDown: (e: React.PointerEvent) => e.stopPropagation(),
  onMouseDown: (e: React.MouseEvent) => e.stopPropagation(),
  onTouchStart: (e: React.TouchEvent) => e.stopPropagation(),
};

interface SortableEquipmentRowProps {
  id: string;
  disabled: boolean;
  className: string;
  children: React.ReactNode;
}

const SortableEquipmentRow: React.FC<SortableEquipmentRowProps> = ({
  id,
  disabled,
  className,
  children,
}) => {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
    disabled,
  });

  const style: React.CSSProperties = {
    transform: CSS.Translate.toString(transform),
    transition: transition || 'transform 220ms cubic-bezier(0.25, 1, 0.5, 1)',
    touchAction: isDragging ? 'none' : 'pan-y',
  };

  return (
    <tr
      ref={setNodeRef}
      style={style}
      data-equip-id={id}
      {...attributes}
      {...(disabled ? {} : listeners)}
      onContextMenu={(e) => {
        if (isDragging) e.preventDefault();
      }}
      className={`${className} ${
        isDragging
          ? 'opacity-25 bg-cyan-950/30 ring-1 ring-inset ring-dashed ring-cyan-500/60'
          : ''
      } ${!disabled ? 'select-none cursor-grab active:cursor-grabbing' : ''}`}
    >
      {children}
    </tr>
  );
};

type EditableLinkMode = Exclude<BlockLinkMode, 'formula' | 'per_floor'>;

const UNIT_PRESETS = ['M', '座', '組', '處', '樘', '式', '才', '間', '工'];

const LINK_MODE_OPTIONS: Array<{
  value: EditableLinkMode;
  label: string;
}> = [
  { value: 'per_bath', label: '依總浴廁數' },
  { value: 'per_unit', label: '依總戶數' },
  { value: 'per_kitchen', label: '依總廚房數' },
  { value: 'per_all_floors', label: '依全案啟用樓層數' },
  { value: 'per_std_floors', label: '依僅標準層數' },
  { value: 'by_door_code', label: '依指定門窗編號（如 D12）' },
  { value: 'by_door_category', label: '依門窗分類（如 玄關門）' },
  { value: 'manual', label: '手動固定數量' },
];

function isDoorLinkMode(mode: BlockLinkMode | undefined): boolean {
  return mode === 'by_door_code' || mode === 'by_door_category';
}

function normalizeLinkMode(item: BillingItemConfig): EditableLinkMode {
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
    m === 'by_door_code' ||
    m === 'by_door_category' ||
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
  enabledStdFloorsCount = 1,
  lastEditedEquipmentId,
  onUpdateSpaceBaseOverrides,
  onUpdateBillingItem,
  onAddBillingItem,
  onDeleteBillingItem,
  onReorderEquipmentItems,
}) => {
  const [basesExpanded, setBasesExpanded] = useState(false);
  const [templateSectionOpen, setTemplateSectionOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [showSearch, setShowSearch] = useState(false);
  const [reviewFilter, setReviewFilter] = useState<'all' | 'pending' | 'edited' | 'reviewed'>('all');
  const [jumpHighlightId, setJumpHighlightId] = useState<string | null>(null);
  const [pendingScrollId, setPendingScrollId] = useState<string | null>(null);
  const [activeDragId, setActiveDragId] = useState<string | null>(null);

  const sensors = useSensors(
    useSensor(MouseSensor, {
      activationConstraint: {
        distance: 6,
      },
    }),
    useSensor(TouchSensor, {
      activationConstraint: {
        delay: 280,
        tolerance: 8,
      },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  // Inline "+ 新增品項" form state
  const [showAddForm, setShowAddForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newUnit, setNewUnit] = useState('M');
  const [newLinkMode, setNewLinkMode] = useState<EditableLinkMode>('per_bath');
  const [newDelta, setNewDelta] = useState(0);
  const [newMult, setNewMult] = useState(1);
  const [newManualFormula, setNewManualFormula] = useState('');
  const [newNote, setNewNote] = useState('');
  const [newDoorCode, setNewDoorCode] = useState('');
  const [newDoorCat, setNewDoorCat] = useState<DoorCategory>('玄關門');
  const [newDoorMetric, setNewDoorMetric] = useState<'width' | 'count'>('width');
  const [newDoorExtraDepth, setNewDoorExtraDepth] = useState(0.15);
  const [newMode, setNewMode] = useState<'merge' | 'standalone'>('merge');
  const [newTargetIds, setNewTargetIds] = useState<string[]>([]);

  // Per-row modals / inline editors
  const [editingNameId, setEditingNameId] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [targetModalItemId, setTargetModalItemId] = useState<string | null>(null);
  const [qtyModalItemId, setQtyModalItemId] = useState<string | null>(null);
  const [qtyFormulaDraft, setQtyFormulaDraft] = useState('');
  const [unitModalItemId, setUnitModalItemId] = useState<string | null>(null);
  const [customUnitDraft, setCustomUnitDraft] = useState('');
  const [pendingDeleteItem, setPendingDeleteItem] = useState<{
    item: BillingItemConfig;
    qty: number;
  } | null>(null);

  const { space_bases, cad_metrics, formula_scope, matrix_rows } = computed;
  const totalAllFloors = formula_scope.total_floors ?? 0;

  // Derive live door code & category options from computed.matrix_rows
  const { doorCodeOptions, doorCategoryOptions } = useMemo(() => {
    const codeMap = new Map<
      string,
      { code: string; totalQty: number; widths: Set<number>; category: string }
    >();
    const catMap = new Map<string, { category: DoorCategory; totalQty: number }>();

    for (const r of matrix_rows) {
      const code = normalizeCode(r.code) || r.code;
      const existing = codeMap.get(code);
      if (existing) {
        existing.totalQty += r.total_qty;
        existing.widths.add(roundTo(r.width, 2));
      } else {
        codeMap.set(code, {
          code,
          totalQty: r.total_qty,
          widths: new Set([roundTo(r.width, 2)]),
          category: r.category,
        });
      }

      const catEntry = catMap.get(r.category);
      if (catEntry) {
        catEntry.totalQty += r.total_qty;
      } else {
        catMap.set(r.category, { category: r.category, totalQty: r.total_qty });
      }
    }

    const codes = Array.from(codeMap.values())
      .map((c) => ({
        code: c.code,
        totalQty: roundTo(c.totalQty, 2),
        widths: Array.from(c.widths).sort((a, b) => a - b),
        category: c.category,
      }))
      .sort((a, b) => a.code.localeCompare(b.code, 'zh-Hant', { numeric: true }));

    const cats = Array.from(catMap.values())
      .map((c) => ({ category: c.category, totalQty: roundTo(c.totalQty, 2) }))
      .sort((a, b) => a.category.localeCompare(b.category, 'zh-Hant'));

    return { doorCodeOptions: codes, doorCategoryOptions: cats };
  }, [matrix_rows]);

  // Split non-CAD items: user's pure Step 5 sources vs quote-template built-in items
  const allEquipmentItems = useMemo(
    () => billingItems.filter((item) => !item.kind.startsWith('cad_')),
    [billingItems]
  );
  const customEquipmentItems = useMemo(
    () => allEquipmentItems.filter((item) => !isQuoteTemplateBillingItem(item)),
    [allEquipmentItems]
  );
  const templateEquipmentItems = useMemo(
    () => allEquipmentItems.filter((item) => isQuoteTemplateBillingItem(item)),
    [allEquipmentItems]
  );

  // Valid Step 6 billing items that equipment can merge into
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
  }, [pendingScrollId, reviewFilter, search, templateSectionOpen]);

  // Review progress stats track ONLY user's pure Step 5 custom items
  const progressStats = useMemo(() => {
    const total = customEquipmentItems.length;
    let enabled = 0;
    let reviewed = 0;
    let editedOnly = 0;
    let pending = 0;
    for (const it of customEquipmentItems) {
      if (it.enabled) enabled += 1;
      if (it.reviewed) reviewed += 1;
      else {
        pending += 1;
        if (it.edited_at) editedOnly += 1;
      }
    }
    const lastItem = lastEditedEquipmentId
      ? allEquipmentItems.find((i) => i.id === lastEditedEquipmentId) ?? null
      : null;
    const lastIsTemplate = lastItem ? isQuoteTemplateBillingItem(lastItem) : false;
    const pct = total > 0 ? Math.round((reviewed / total) * 100) : 0;
    return { total, enabled, reviewed, editedOnly, pending, pct, lastItem, lastIsTemplate };
  }, [customEquipmentItems, allEquipmentItems, lastEditedEquipmentId]);

  const filteredCustomItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customEquipmentItems.filter((item) => {
      if (reviewFilter === 'pending' && item.reviewed) return false;
      if (reviewFilter === 'edited' && (item.reviewed || !item.edited_at)) return false;
      if (reviewFilter === 'reviewed' && !item.reviewed) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.unit.toLowerCase().includes(q) ||
        (item.link_door_code || '').toLowerCase().includes(q) ||
        (item.link_door_category || '').toLowerCase().includes(q) ||
        (item.note || '').toLowerCase().includes(q)
      );
    });
  }, [customEquipmentItems, reviewFilter, search]);

  const canReorder = Boolean(
    onReorderEquipmentItems &&
      customEquipmentItems.length > 1 &&
      search.trim() === '' &&
      reviewFilter === 'all'
  );

  const activeDragItem = useMemo(
    () => (activeDragId ? customEquipmentItems.find((i) => i.id === activeDragId) ?? null : null),
    [activeDragId, customEquipmentItems]
  );

  const handleDragStart = (event: DragStartEvent) => {
    setActiveDragId(String(event.active.id));
    try {
      navigator.vibrate?.(15);
    } catch {
      // ignore unsupported vibrate
    }
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    setActiveDragId(null);
    if (!over || active.id === over.id || !onReorderEquipmentItems) return;
    const ids = customEquipmentItems.map((i) => i.id);
    const oldIndex = ids.indexOf(String(active.id));
    const newIndex = ids.indexOf(String(over.id));
    if (oldIndex < 0 || newIndex < 0 || oldIndex === newIndex) return;
    onReorderEquipmentItems(arrayMove(ids, oldIndex, newIndex));
  };

  const handleDragCancel = () => {
    setActiveDragId(null);
  };

  const draftDoorStats = useMemo(() => {
    if (!isDoorLinkMode(newLinkMode)) return null;
    return computeDoorLinkStats(
      {
        link_mode: newLinkMode,
        link_door_code: newDoorCode || doorCodeOptions[0]?.code,
        link_door_category: newDoorCat || doorCategoryOptions[0]?.category,
      },
      matrix_rows
    );
  }, [newLinkMode, newDoorCode, newDoorCat, doorCodeOptions, doorCategoryOptions, matrix_rows]);

  const newManualEval = useMemo(
    () => evaluateManualFormula(newManualFormula),
    [newManualFormula]
  );

  const newPreviewQty = useMemo(() => {
    if (newLinkMode === 'manual') return newManualEval.value ?? 0;
    if (isDoorLinkMode(newLinkMode) && draftDoorStats) {
      if (newDoorMetric === 'width') {
        return roundTo(
          Math.max(0, draftDoorStats.sumWidth + newDoorExtraDepth * draftDoorStats.totalQty) *
            newMult,
          2
        );
      }
      return roundTo(Math.max(0, draftDoorStats.totalQty + newDelta) * newMult, 2);
    }
    const base = getBaseValue(newLinkMode, space_bases, totalAllFloors);
    return roundTo(Math.max(0, base + newDelta) * newMult, 2);
  }, [
    newLinkMode,
    newManualEval.value,
    newDelta,
    newMult,
    newDoorMetric,
    newDoorExtraDepth,
    draftDoorStats,
    space_bases,
    totalAllFloors,
  ]);

  const handleApplyExample = (blockId: string) => {
    const blk = allExampleBlocks.find((b) => b.id === blockId);
    if (!blk) return;
    setNewName(blk.name);
    setNewUnit(blk.unit || 'M');
    const lm: EditableLinkMode =
      blk.link_mode === 'per_floor'
        ? 'per_all_floors'
        : blk.link_mode === 'per_bath' ||
            blk.link_mode === 'per_unit' ||
            blk.link_mode === 'per_kitchen' ||
            blk.link_mode === 'per_all_floors' ||
            blk.link_mode === 'per_std_floors' ||
            blk.link_mode === 'by_door_code' ||
            blk.link_mode === 'by_door_category' ||
            blk.link_mode === 'manual'
          ? blk.link_mode
          : 'manual';
    setNewLinkMode(lm);
    setNewDelta(0);
    setNewMult(blk.base_multiplier ?? 1);
    setNewManualFormula(blk.manual_qty ? String(blk.manual_qty) : '');
  };

  const handleCreateEquipment = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = newName.trim();
    if (!cleanName) return;
    if (newLinkMode === 'manual' && newManualFormula.trim() && newManualEval.value == null) {
      return;
    }

    const nowIso = new Date().toISOString();
    const effDoorCode = newDoorCode || doorCodeOptions[0]?.code || '';
    const effDoorCat = (newDoorCat || doorCategoryOptions[0]?.category || '玄關門') as DoorCategory;
    const cleanFormula = newLinkMode === 'manual' ? newManualFormula.trim() : '';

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
      note: newNote.trim(),
      enabled: true,
      equipment_mode: newMode,
      ...(newMode === 'merge' ? { target_billing_item_ids: newTargetIds } : {}),
      link_mode: newLinkMode,
      base_delta: newLinkMode === 'manual' ? 0 : newDelta,
      base_multiplier: newLinkMode === 'manual' ? 1 : newMult,
      manual_qty: newLinkMode === 'manual' ? (newManualEval.value ?? 0) : 0,
      ...(cleanFormula ? { manual_formula: cleanFormula } : {}),
      ...(newLinkMode === 'by_door_code' ? { link_door_code: effDoorCode } : {}),
      ...(newLinkMode === 'by_door_category' ? { link_door_category: effDoorCat } : {}),
      ...(isDoorLinkMode(newLinkMode)
        ? {
            link_door_metric: newDoorMetric,
            ...(newDoorMetric === 'width' ? { door_extra_depth: newDoorExtraDepth } : {}),
          }
        : {}),
      edited_at: nowIso,
    };

    onAddBillingItem(newItem);
    setNewName('');
    setNewDelta(0);
    setNewMult(1);
    setNewManualFormula('');
    setNewNote('');
    setNewTargetIds([]);
    setShowAddForm(false);
  };

  const targetModalItem = targetModalItemId
    ? allEquipmentItems.find((i) => i.id === targetModalItemId) ?? null
    : null;
  const qtyModalItem = qtyModalItemId
    ? allEquipmentItems.find((i) => i.id === qtyModalItemId) ?? null
    : null;
  const unitModalItem = unitModalItemId
    ? allEquipmentItems.find((i) => i.id === unitModalItemId) ?? null
    : null;

  useEffect(() => {
    if (!qtyModalItemId) {
      setQtyFormulaDraft('');
      return;
    }
    const target = allEquipmentItems.find((i) => i.id === qtyModalItemId);
    if (!target) return;
    const effManualVal = target.manual_qty_override ?? target.manual_qty ?? 0;
    setQtyFormulaDraft(
      target.manual_formula?.trim()
        ? target.manual_formula
        : effManualVal
          ? String(effManualVal)
          : ''
    );
    // Sync draft only when opening or switching modal target item
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qtyModalItemId]);

  const renderEquipmentRow = (item: BillingItemConfig, isTemplateRow = false) => {
    const preview = evaluateBillingItem(
      item,
      space_bases,
      formula_scope,
      cad_metrics,
      matrix_rows
    );
    const formulaDesc = describeEquipmentFormula(
      item,
      space_bases,
      formula_scope,
      matrix_rows
    );
    const customNote = getCustomEquipmentNote(item.note);
    const isMerged = isMergedEquipmentItem(item);
    const targetIds = item.target_billing_item_ids || [];
    const isLastEdited = item.id === lastEditedEquipmentId;
    const isJumpHighlight = jumpHighlightId === item.id;
    const isEditingName = editingNameId === item.id;
    const showGrip = !isTemplateRow && canReorder;

    const stickyBg = isJumpHighlight
      ? 'bg-cyan-950'
      : item.reviewed
        ? 'bg-emerald-950/40'
        : 'bg-slate-950';

    const rowClassName = `group transition-colors ${!item.enabled ? 'opacity-50' : ''} ${
      isJumpHighlight
        ? 'bg-cyan-500/20 ring-2 ring-inset ring-cyan-400'
        : item.reviewed
          ? 'bg-emerald-950/20 hover:bg-emerald-950/30'
          : 'hover:bg-slate-900/70'
    }`;

    const cells = (
      <>
        {/* 1. 品項名稱 (sticky left + compact width) */}
        <td
          className={`sticky left-0 z-10 py-1.5 pl-2 pr-1.5 align-middle border-r border-slate-700/90 shadow-[3px_0_10px_-4px_rgba(2,6,23,0.9)] w-[148px] max-w-[160px] sm:w-[195px] sm:max-w-[215px] ${stickyBg} ${
            item.reviewed ? 'border-l-2 border-l-emerald-400/80' : ''
          }`}
        >
          <div className="flex items-center gap-1 min-w-0">
            {showGrip && (
              <GripVertical
                className="w-3.5 h-3.5 text-slate-600 group-hover:text-slate-400 shrink-0"
                aria-hidden="true"
              />
            )}
            <button
              type="button"
              {...stopDragProps}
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
                <CheckCircle2 className="w-3.5 h-3.5" />
              ) : (
                <Circle className="w-3.5 h-3.5" />
              )}
            </button>

            <div className="min-w-0 flex-1">
              {isEditingName ? (
                <input
                  type="text"
                  autoFocus
                  {...stopDragProps}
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
                  className="w-full rounded-lg bg-slate-900 border border-cyan-400 px-1.5 py-0.5 text-xs font-bold text-white focus:outline-none"
                />
              ) : (
                <div className="flex items-center gap-1 flex-wrap">
                  <button
                    type="button"
                    onClick={() => {
                      if (isTemplateRow) return;
                      setEditingNameId(item.id);
                      setNameDraft(item.name);
                    }}
                    title={isTemplateRow ? item.name : '點擊修改品項名稱'}
                    className={`text-left text-xs font-bold leading-tight truncate max-w-[112px] sm:max-w-[150px] ${
                      isTemplateRow ? 'cursor-default' : 'hover:text-cyan-200 cursor-text'
                    } ${item.reviewed ? 'text-emerald-100' : 'text-white'}`}
                  >
                    {item.name}
                  </button>
                  {isTemplateRow && (
                    <span className="px-1 rounded bg-violet-500/20 border border-violet-400/40 text-[9px] font-bold text-violet-200">
                      報價單
                    </span>
                  )}
                  {!item.reviewed && item.edited_at && (
                    <span className="px-1 rounded bg-sky-500/20 border border-sky-400/40 text-[8.5px] font-bold text-sky-300">
                      已改
                    </span>
                  )}
                  {isLastEdited && (
                    <span className="px-1 rounded bg-cyan-500/20 border border-cyan-400/50 text-[8.5px] font-bold text-cyan-200">
                      上次
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>
        </td>

        {/* 2. 請款品項 (compact pill column) */}
        <td className="py-1.5 px-2 align-middle w-[142px] max-w-[165px] sm:w-[190px] sm:max-w-[215px]">
          <button
            type="button"
            onClick={() => setTargetModalItemId(item.id)}
            className="text-left inline-flex flex-wrap items-center gap-1 cursor-pointer group max-w-full"
            title="點擊設定併入步驟 6 請款品項或切換為獨立請款項"
          >
            {isMerged ? (
              targetIds.length === 0 ? (
                <span className="px-1.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/50 text-[10px] font-bold text-amber-200 group-hover:bg-amber-500/25 whitespace-nowrap">
                  未掛載
                </span>
              ) : (
                targetIds.map((tid) => {
                  const target = billingById.get(tid);
                  const isUnitMismatch = Boolean(
                    target && !areBillingUnitsCompatible(item.unit, target.unit)
                  );
                  return (
                    <span
                      key={tid}
                      className={`px-1.5 py-0.5 rounded-full border text-[10px] font-semibold max-w-[165px] sm:max-w-[205px] truncate ${
                        isUnitMismatch
                          ? 'bg-rose-500/20 border-rose-400/70 text-rose-200 font-bold'
                          : 'bg-sky-500/15 border-sky-500/40 text-sky-200 group-hover:border-sky-300'
                      }`}
                      title={
                        isUnitMismatch && target
                          ? `跨單位混加警告：設備「${item.unit}」直接併入「${target.name}（${target.unit}）」`
                          : undefined
                      }
                    >
                      {isUnitMismatch && target
                        ? `⚠️ 跨單位(${item.unit}→${target.unit}) ${formatBillingDisplayName(target.name)}`
                        : target
                          ? formatBillingDisplayName(target.name)
                          : tid}
                    </span>
                  );
                })
              )
            ) : (
              <span className="px-1.5 py-0.5 rounded-full bg-violet-500/15 border border-violet-500/40 text-[10px] font-bold text-violet-200 group-hover:border-violet-300 whitespace-nowrap">
                獨立請款項
              </span>
            )}
          </button>
        </td>

        {/* 3. 數量 / 尺寸公式 */}
        <td className="py-1.5 px-2 text-right align-middle whitespace-nowrap">
          <button
            type="button"
            onClick={() => setQtyModalItemId(item.id)}
            className="inline-flex flex-col items-end hover:bg-slate-800/70 px-1.5 py-0.5 rounded-lg transition cursor-pointer"
            title={
              customNote
                ? `${customNote}（算式：${formulaDesc}）— 點擊調整連動對象、公式與備註`
                : '點擊調整連動對象（空間基數／門窗編號／門窗分類）、公式與備註'
            }
          >
            <span className="font-mono text-xs sm:text-sm font-extrabold text-emerald-300 tabular-nums leading-tight">
              {preview.raw_qty.toLocaleString()}
            </span>
            <span
              className={`text-[9.5px] leading-tight max-w-[175px] truncate ${
                customNote ? 'font-sans text-sky-200/85' : 'font-mono text-slate-400'
              }`}
            >
              {customNote || formulaDesc}
            </span>
          </button>
        </td>

        {/* 4. 單位 */}
        <td className="py-1.5 px-1 text-center align-middle whitespace-nowrap w-12">
          <button
            type="button"
            onClick={() => {
              setUnitModalItemId(item.id);
              setCustomUnitDraft(item.unit);
            }}
            className="px-2 py-0.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-[11px] font-bold text-slate-200 cursor-pointer transition"
            title="點擊修改計價單位"
          >
            {item.unit}
          </button>
        </td>

        {/* 5. 操作 */}
        <td
          {...stopDragProps}
          className="py-1.5 px-1.5 text-center align-middle whitespace-nowrap w-20"
        >
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              onClick={() =>
                onUpdateBillingItem({
                  ...item,
                  enabled: !item.enabled,
                })
              }
              aria-label={`${item.name} ${item.enabled ? '停用' : '啟用'}`}
              className={`px-1.5 py-0.5 rounded-lg text-[10px] font-bold border transition cursor-pointer ${
                item.enabled
                  ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-200 hover:bg-emerald-500/30'
                  : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-slate-200'
              }`}
            >
              {item.enabled ? '啟用' : '停用'}
            </button>
            {!isTemplateRow && (
              <button
                type="button"
                onClick={() => setPendingDeleteItem({ item, qty: preview.raw_qty })}
                title={`刪除「${item.name}」`}
                aria-label={`刪除 ${item.name}`}
                className="p-1 rounded-lg bg-slate-900 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 border border-slate-800 hover:border-rose-500/45 transition cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            )}
          </div>
        </td>
      </>
    );

    if (!isTemplateRow) {
      return (
        <SortableEquipmentRow
          key={item.id}
          id={item.id}
          disabled={!canReorder || isEditingName}
          className={rowClassName}
        >
          {cells}
        </SortableEquipmentRow>
      );
    }

    return (
      <tr key={item.id} data-equip-id={item.id} className={rowClassName}>
        {cells}
      </tr>
    );
  };

  return (
    <div className="space-y-3 pb-6">
      {/* Header Card */}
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
            onClick={() => {
              if (!showAddForm && !newDoorCode && doorCodeOptions[0]) {
                setNewDoorCode(doorCodeOptions[0].code);
              }
              if (!showAddForm && doorCategoryOptions[0]) {
                setNewDoorCat(doorCategoryOptions[0].category);
              }
              setShowAddForm((v) => !v);
            }}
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

        {customEquipmentItems.length > 1 && (
          <p className="text-[11px] text-slate-400 leading-snug">
            {canReorder
              ? '電腦可直接拖曳列、平板／手機長按約 0.3 秒浮起後可自由調整順序'
              : '清除搜尋或篩選條件後即可拖曳調整排序'}
          </p>
        )}

        {(showSearch || search.trim() !== '') && (
          <div className="relative">
            <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              autoFocus={showSearch}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜尋設備名稱、門窗編號或單位（如 馬桶、D12、門檻、M）..."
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

        {/* [Y7] Legacy Multi-Target Merge Warning Banner */}
        {(computed.multi_target_merge_warnings?.length || 0) > 0 && (
          <div className="rounded-xl bg-rose-950/50 border border-rose-500/60 px-3 py-2.5 text-xs text-rose-100 space-y-1">
            <div className="font-extrabold flex items-center gap-1.5 text-rose-200">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
              偵測到 {computed.multi_target_merge_warnings!.length} 項舊案設備原本「多選併入多個請款目標」
            </div>
            <p className="text-[11px] text-rose-200/90 leading-relaxed">
              系統已自動僅計入「第一個有效目標」以防重複請款。請點選該設備的「併入目標」確認改為單一目標：
              {' '}
              {computed.multi_target_merge_warnings!
                .map((w) => `「${w.equipmentName}」（原：${w.targetNames.map(formatBillingDisplayName).join('、')}）`)
                .join('；')}
            </p>
          </div>
        )}

        {/* [Y5] Unmounted Merged Equipment Warning Banner */}
        {(computed.unmounted_equipment_warnings?.length || 0) > 0 && (
          <div className="rounded-xl bg-amber-950/45 border border-amber-500/55 px-3 py-2.5 text-xs text-amber-100 space-y-1">
            <div className="font-extrabold flex items-center gap-1.5 text-amber-200">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
              有 {computed.unmounted_equipment_warnings!.length} 項啟用設備尚未掛載請款目標（目前未計入總價）
            </div>
            <p className="text-[11px] text-amber-200/90 leading-relaxed">
              切換建商報價單範本後請重新指定併入目標或改為獨立請款：
              {' '}
              {computed.unmounted_equipment_warnings!
                .map((w) => `「${w.equipmentName}」(${w.qty.toLocaleString()} ${w.unit})`)
                .join('、')}
            </p>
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
                  const isMultiStdLocked =
                    field.key === 'standard_floors' && enabledStdFloorsCount > 1;
                  return (
                    <div
                      key={field.key}
                      className={`rounded-xl p-2 border ${
                        overridden
                          ? 'bg-amber-500/10 border-amber-500/40'
                          : isMultiStdLocked
                            ? 'bg-slate-900/60 border-slate-800/80'
                            : 'bg-slate-900 border-slate-800'
                      }`}
                    >
                      <div className="flex items-center justify-between text-[10.5px] text-slate-400 mb-1">
                        <span>{field.label}</span>
                        <span className="text-[10px] text-slate-500">自動:{field.auto}</span>
                      </div>
                      {isMultiStdLocked ? (
                        <div className="space-y-1">
                          <div className="w-full rounded-lg bg-slate-950/60 border border-slate-800 px-2.5 py-1 text-xs font-mono font-bold text-slate-400">
                            {field.cur}（已鎖定）
                          </div>
                          <div className="text-[10px] text-sky-300/90 leading-tight">
                            本案有多個標準層樣板，請至「步驟 1 樓層設定」個別調整倍率。
                          </div>
                          {overridden && (
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateSpaceBaseOverrides({
                                  ...spaceBaseOverrides,
                                  standard_floors: null,
                                })
                              }
                              className="text-[10px] font-bold text-amber-300 hover:underline cursor-pointer"
                            >
                              清除舊覆寫 ({spaceBaseOverrides.standard_floors})
                            </button>
                          )}
                        </div>
                      ) : (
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
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Review Progress Bar + Quick Filter */}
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
                      if (progressStats.lastIsTemplate) setTemplateSectionOpen(true);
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

        {/* Inline "+ 新增品項" Form */}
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
                  placeholder="例：D12 門檻、馬桶周圈、電梯框、消防箱"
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
                    className="w-14 rounded-lg bg-slate-900 border border-slate-700 px-2 py-2 text-xs font-mono font-bold text-center text-white focus:border-sky-400 focus:outline-none"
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
                  onChange={(e) => setNewLinkMode(e.target.value as EditableLinkMode)}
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

            {/* Door-Code / Door-Category Linkage Controls */}
            {isDoorLinkMode(newLinkMode) && (
              <div className="rounded-xl bg-cyan-950/20 border border-cyan-500/35 p-2.5 space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-cyan-200">
                      {newLinkMode === 'by_door_code' ? '選擇門窗編號' : '選擇門窗分類'}
                    </label>
                    {newLinkMode === 'by_door_code' ? (
                      <select
                        value={newDoorCode || doorCodeOptions[0]?.code || ''}
                        onChange={(e) => setNewDoorCode(e.target.value)}
                        className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-white focus:border-cyan-400 focus:outline-none"
                      >
                        {doorCodeOptions.map((c) => (
                          <option key={c.code} value={c.code}>
                            {c.code}（{c.widths.length === 1 ? `寬 ${c.widths[0]}m · ` : ''}{c.totalQty} 樘）
                          </option>
                        ))}
                      </select>
                    ) : (
                      <select
                        value={newDoorCat || doorCategoryOptions[0]?.category || ''}
                        onChange={(e) => setNewDoorCat(e.target.value as DoorCategory)}
                        className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-white focus:border-cyan-400 focus:outline-none"
                      >
                        {doorCategoryOptions.map((c) => (
                          <option key={c.category} value={c.category}>
                            {c.category}（{c.totalQty} 樘）
                          </option>
                        ))}
                      </select>
                    )}
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-cyan-200">計算方式</label>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => setNewDoorMetric('width')}
                        className={`py-1.5 px-2 rounded-lg border text-[11px] font-bold cursor-pointer ${
                          newDoorMetric === 'width'
                            ? 'bg-cyan-500/25 border-cyan-400 text-cyan-100'
                            : 'bg-slate-950 border-slate-800 text-slate-400'
                        }`}
                      >
                        依門寬 (+ 深度)
                      </button>
                      <button
                        type="button"
                        onClick={() => setNewDoorMetric('count')}
                        className={`py-1.5 px-2 rounded-lg border text-[11px] font-bold cursor-pointer ${
                          newDoorMetric === 'count'
                            ? 'bg-cyan-500/25 border-cyan-400 text-cyan-100'
                            : 'bg-slate-950 border-slate-800 text-slate-400'
                        }`}
                      >
                        依樘數 × 倍數
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Linked Adjustment & Multiplier / Manual Qty */}
            <div className="flex flex-wrap items-end gap-3 rounded-xl bg-slate-900/70 border border-slate-800 p-2.5">
              {newLinkMode === 'manual' ? (
                <div className="flex-1 min-w-[210px] space-y-1">
                  <label className="text-[11px] font-semibold text-slate-400">
                    手動公式／固定數量（支援數字、括號 ( ) 及 + - * /）
                  </label>
                  <input
                    type="text"
                    value={newManualFormula}
                    onChange={(e) => setNewManualFormula(e.target.value)}
                    placeholder="例：120 或 (1.2+0.8)*2*34"
                    className={`w-full rounded-lg bg-slate-950 border px-2.5 py-1.5 text-xs font-mono font-bold text-white placeholder:text-slate-500 focus:outline-none ${
                      newManualEval.error
                        ? 'border-amber-500/70 focus:border-amber-400'
                        : 'border-slate-700 focus:border-sky-400'
                    }`}
                  />
                  {newManualEval.error && (
                    <p className="text-[10.5px] text-amber-300">{newManualEval.error}</p>
                  )}
                </div>
              ) : isDoorLinkMode(newLinkMode) && newDoorMetric === 'width' ? (
                <>
                  <div className="text-xs text-slate-300 pb-1.5">
                    自動帶入：
                    <strong className="font-mono text-cyan-300 ml-1">
                      {draftDoorStats?.uniqueWidths.length === 1
                        ? `寬 ${draftDoorStats.uniqueWidths[0]}m`
                        : '各門寬'}
                      {' · '}
                      {draftDoorStats?.totalQty ?? 0} 樘
                    </strong>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-slate-400">
                      深度／加長 (m)
                    </label>
                    <NumericInput
                      min={0}
                      value={newDoorExtraDepth}
                      onValueChange={setNewDoorExtraDepth}
                      className="w-24 text-center rounded-lg bg-slate-950 border border-slate-700 px-2 py-1.5 text-xs font-mono font-bold text-white focus:border-cyan-400 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-slate-400">
                      倍數（例 2）
                    </label>
                    <NumericInput
                      min={0}
                      value={newMult}
                      onValueChange={setNewMult}
                      className="w-20 text-center rounded-lg bg-slate-950 border border-slate-700 px-2 py-1.5 text-xs font-mono font-bold text-white focus:border-cyan-400 focus:outline-none"
                    />
                  </div>
                </>
              ) : (
                <>
                  <div className="text-xs text-slate-300 pb-1.5">
                    基數：
                    <strong className="font-mono text-sky-300 ml-1">
                      {isDoorLinkMode(newLinkMode)
                        ? `${draftDoorStats?.totalQty ?? 0} 樘`
                        : getBaseValue(newLinkMode, space_bases, totalAllFloors)}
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

            {/* Universal Note Field (replaces subtext under qty when filled) */}
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-400">
                備註（選填）
              </label>
              <input
                type="text"
                value={newNote}
                onChange={(e) => setNewNote(e.target.value)}
                placeholder="填寫後會取代數量下方小字，留空則維持系統算式"
                className="w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
              />
            </div>

            {/* Target Billing Item Selection */}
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
                <div className="space-y-2">
                  <div className="flex flex-wrap gap-1.5">
                    {targetBillingCandidates.length === 0 ? (
                      <span className="text-[11px] text-slate-500">
                        目前步驟 6 沒有可用的請款品項，可切換為「獨立請款項」。
                      </span>
                    ) : (
                      targetBillingCandidates.map((b) => {
                        const selected = newTargetIds.includes(b.id);
                        const compatible = areBillingUnitsCompatible(newUnit, b.unit);
                        const blocked = !selected && !compatible;
                        return (
                          <button
                            key={b.id}
                            type="button"
                            disabled={blocked}
                            onClick={() =>
                              setNewTargetIds((prev) =>
                                prev.includes(b.id)
                                  ? []
                                  : compatible
                                    ? [b.id]
                                    : prev
                              )
                            }
                            title={
                              blocked
                                ? `單位不符（設備：${newUnit || '未填'} ≠ 工項：${b.unit}），禁止直接混加`
                                : undefined
                            }
                            className={`px-2.5 py-1 rounded-full border text-[11px] font-semibold transition ${
                              selected
                                ? compatible
                                  ? 'bg-sky-500/20 border-sky-400 text-sky-100 font-bold cursor-pointer'
                                  : 'bg-rose-500/20 border-rose-400 text-rose-200 font-bold cursor-pointer'
                                : blocked
                                  ? 'bg-slate-950/60 border-rose-500/35 text-rose-300/65 cursor-not-allowed'
                                  : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200 cursor-pointer'
                            }`}
                          >
                            {formatBillingDisplayName(b.name)}（{b.unit}）
                            {blocked ? ` · 需為 ${b.unit}` : selected && !compatible ? ' ⚠️跨單位' : ''}
                          </button>
                        );
                      })
                    )}
                  </div>
                  {targetBillingCandidates.some(
                    (b) => !areBillingUnitsCompatible(newUnit, b.unit)
                  ) && (
                    <div className="rounded-lg bg-rose-950/40 border border-rose-500/40 px-2.5 py-2 text-[11px] text-rose-200 flex flex-wrap items-center justify-between gap-2">
                      <span>
                        ⚠️ 單位不同（目前為「{newUnit || '未填'}」）不可直接併入「M／才」工項，以免把數量當公尺算錯錢。
                      </span>
                      {targetBillingCandidates.some((b) =>
                        areBillingUnitsCompatible('M', b.unit)
                      ) && (
                        <button
                          type="button"
                          onClick={() => {
                            setNewUnit('M');
                            setNewNote((prev) =>
                              prev.trim() ? prev : '請在倍率欄輸入每座折算米數'
                            );
                          }}
                          className="shrink-0 px-2 py-1 rounded-md bg-rose-500/25 hover:bg-rose-500/35 border border-rose-400/50 text-rose-100 font-bold cursor-pointer"
                        >
                          切為 M（改填每座折算米數）
                        </button>
                      )}
                    </div>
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
                disabled={
                  !newName.trim() ||
                  (newLinkMode === 'manual' &&
                    newManualFormula.trim() !== '' &&
                    newManualEval.value == null)
                }
                className="px-4 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-slate-950 text-xs font-extrabold cursor-pointer"
              >
                加入清單
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Main Equipment Matrix Table (Pure non-window items — compact iPad layout) */}
      <div className="rounded-2xl border border-slate-800 bg-slate-950 overflow-hidden shadow-lg shadow-slate-950/40">
        {filteredCustomItems.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500 space-y-2">
            <div>
              {customEquipmentItems.length === 0
                ? '目前尚無自訂設備與其他品項，請點擊上方「新增品項」建立'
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
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragStart={handleDragStart}
            onDragEnd={handleDragEnd}
            onDragCancel={handleDragCancel}
          >
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-900 border-b border-slate-800 text-[11px] font-semibold text-slate-400 whitespace-nowrap">
                    <th className="sticky left-0 z-20 bg-slate-900 py-2 pl-2.5 pr-1.5 text-left font-bold text-slate-200 border-r border-slate-700/90 w-[148px] max-w-[160px] sm:w-[195px] sm:max-w-[215px]">
                      品項名稱
                    </th>
                    <th className="py-2 px-2 text-left font-bold text-slate-200 w-[142px] max-w-[165px] sm:w-[190px] sm:max-w-[215px]">
                      請款品項
                    </th>
                    <th className="py-2 px-2 text-right font-bold text-emerald-300">
                      數量 / 尺寸公式
                    </th>
                    <th className="py-2 px-1 text-center font-semibold text-slate-300 w-12">
                      單位
                    </th>
                    <th className="py-2 px-1.5 text-center font-semibold text-slate-300 w-20">
                      操作
                    </th>
                  </tr>
                </thead>
                <SortableContext
                  items={filteredCustomItems.map((item) => item.id)}
                  strategy={verticalListSortingStrategy}
                >
                  <tbody className="divide-y divide-slate-800/75">
                    {filteredCustomItems.map((item) => renderEquipmentRow(item, false))}
                  </tbody>
                </SortableContext>
              </table>
            </div>

            <DragOverlay dropAnimation={dropAnimationConfig}>
              {activeDragItem ? (() => {
                const ovPreview = evaluateBillingItem(
                  activeDragItem,
                  space_bases,
                  formula_scope,
                  cad_metrics,
                  matrix_rows
                );
                const ovFormula = describeEquipmentFormula(
                  activeDragItem,
                  space_bases,
                  formula_scope,
                  matrix_rows
                );
                const ovNote = getCustomEquipmentNote(activeDragItem.note);
                const ovMerged = isMergedEquipmentItem(activeDragItem);
                const ovTargetIds = activeDragItem.target_billing_item_ids || [];
                return (
                  <div className="rounded-xl border px-3.5 py-2.5 bg-slate-900/95 border-cyan-400 ring-2 ring-cyan-400/55 shadow-2xl shadow-cyan-950/80 scale-[1.03] z-50 cursor-grabbing select-none flex items-center justify-between gap-3 max-w-[92vw]">
                    <div className="flex items-center gap-2 min-w-0">
                      <GripVertical className="w-4 h-4 text-cyan-300 shrink-0" />
                      {activeDragItem.reviewed ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      ) : (
                        <Circle className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      )}
                      <span className="text-xs font-bold text-white truncate max-w-[160px] sm:max-w-[220px]">
                        {activeDragItem.name}
                      </span>
                      {ovMerged ? (
                        ovTargetIds.length === 0 ? (
                          <span className="hidden sm:inline-flex px-1.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/50 text-[10px] font-bold text-amber-200 whitespace-nowrap">
                            未掛載
                          </span>
                        ) : (
                          ovTargetIds.slice(0, 2).map((tid) => {
                            const target = billingById.get(tid);
                            return (
                              <span
                                key={tid}
                                className="hidden sm:inline-flex px-1.5 py-0.5 rounded-full bg-sky-500/15 border border-sky-500/40 text-[10px] font-semibold text-sky-200 max-w-[140px] truncate"
                              >
                                {target ? formatBillingDisplayName(target.name) : tid}
                              </span>
                            );
                          })
                        )
                      ) : (
                        <span className="hidden sm:inline-flex px-1.5 py-0.5 rounded-full bg-violet-500/15 border border-violet-500/40 text-[10px] font-bold text-violet-200 whitespace-nowrap">
                          獨立請款項
                        </span>
                      )}
                    </div>
                    <div className="flex flex-col items-end shrink-0">
                      <span className="font-mono text-xs sm:text-sm font-extrabold text-emerald-300 tabular-nums leading-tight">
                        {ovPreview.raw_qty.toLocaleString()}{' '}
                        <span className="text-[11px] font-bold text-slate-200">
                          {activeDragItem.unit}
                        </span>
                      </span>
                      <span
                        className={`text-[9.5px] leading-tight max-w-[160px] truncate ${
                          ovNote ? 'font-sans text-sky-200/85' : 'font-mono text-slate-400'
                        }`}
                      >
                        {ovNote || ovFormula}
                      </span>
                    </div>
                  </div>
                );
              })() : null}
            </DragOverlay>
          </DndContext>
        )}

        {/* Collapsed-by-default drawer for Quote Template Built-in Items (keeps main table 100% pure!) */}
        {templateEquipmentItems.length > 0 && (
          <div className="border-t border-slate-800 bg-slate-950/80">
            <button
              type="button"
              onClick={() => setTemplateSectionOpen((v) => !v)}
              className="w-full px-3.5 py-2.5 bg-slate-900/75 hover:bg-slate-900 flex items-center justify-between gap-2 text-left cursor-pointer transition"
            >
              <span className="inline-flex items-center gap-2 text-xs font-bold text-slate-300">
                {templateSectionOpen ? (
                  <ChevronDown className="w-4 h-4 text-slate-400" />
                ) : (
                  <ChevronRight className="w-4 h-4 text-slate-400" />
                )}
                <span>報價單內建項目（{templateEquipmentItems.length} 項）</span>
                <span className="text-[10.5px] font-normal text-slate-500 hidden sm:inline">
                  固定列於步驟 6 報價台，需要調整數量時再展開
                </span>
              </span>
              <span className="text-[10.5px] text-violet-300 font-semibold">
                {templateSectionOpen ? '收合' : '展開'}
              </span>
            </button>
            {templateSectionOpen && (
              <div className="overflow-x-auto border-t border-slate-800/80">
                <table className="w-full border-collapse text-xs">
                  <tbody className="divide-y divide-slate-800/75">
                    {templateEquipmentItems.map((item) => renderEquipmentRow(item, true))}
                  </tbody>
                </table>
              </div>
            )}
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
                        {(targetModalItem.target_billing_item_ids || []).length > 1 && (
                          <div className="rounded-xl bg-rose-950/55 border border-rose-500/70 px-3 py-2 text-[11px] text-rose-100 mb-2">
                            ⚠️ 此舊案設備原有多選併入目標（目前系統僅計入第一個有效目標以防重複請款），請點選下方單一目標確認！
                          </div>
                        )}
                        <div className="flex items-center justify-between text-[11px] text-slate-400 px-0.5 mb-1">
                          <span>單選併入目標（每項設備僅能併入 1 個請款工項）</span>
                          {(targetModalItem.target_billing_item_ids || []).length > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateBillingItem({
                                  ...targetModalItem,
                                  equipment_mode: 'merge',
                                  target_billing_item_ids: [],
                                })
                              }
                              className="text-rose-300 hover:underline font-bold cursor-pointer"
                            >
                              取消併入
                            </button>
                          )}
                        </div>
                        {targetBillingCandidates.some(
                          (b) =>
                            b.id !== targetModalItem.id &&
                            !areBillingUnitsCompatible(targetModalItem.unit, b.unit)
                        ) && (
                          <div className="rounded-xl bg-rose-950/40 border border-rose-500/45 px-3 py-2 text-[11px] text-rose-200 space-y-1.5 mb-2">
                            <div>
                              ⚠️ 跨單位防呆：此設備單位為「<strong>{targetModalItem.unit}</strong>」，單位不相容的工項已禁止新勾選（舊案已勾選項目仍可取消）。
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                const firstMismatch = targetBillingCandidates.find(
                                  (b) =>
                                    b.id !== targetModalItem.id &&
                                    !areBillingUnitsCompatible(targetModalItem.unit, b.unit)
                                );
                                const nextUnit = firstMismatch?.unit || 'M';
                                onUpdateBillingItem({
                                  ...targetModalItem,
                                  unit: nextUnit,
                                });
                                const editId = targetModalItem.id;
                                setTargetModalItemId(null);
                                setQtyModalItemId(editId);
                              }}
                              className="px-2.5 py-1 rounded-lg bg-rose-500/25 hover:bg-rose-500/35 border border-rose-400/50 text-rose-100 font-bold cursor-pointer"
                            >
                              一鍵切換設備單位為 M 並調整每座折算米數
                            </button>
                          </div>
                        )}
                        {targetBillingCandidates
                          .filter((b) => b.id !== targetModalItem.id)
                          .map((b) => {
                            const checked = (targetModalItem.target_billing_item_ids || []).includes(
                              b.id
                            );
                            const compatible = areBillingUnitsCompatible(
                              targetModalItem.unit,
                              b.unit
                            );
                            const blocked = !checked && !compatible;
                            return (
                              <label
                                key={b.id}
                                className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl border transition ${
                                  checked
                                    ? compatible
                                      ? 'bg-sky-500/15 border-sky-400/70 text-sky-100 cursor-pointer'
                                      : 'bg-rose-500/15 border-rose-400/70 text-rose-100 cursor-pointer'
                                    : blocked
                                      ? 'bg-slate-950/60 border-rose-500/30 text-slate-500 cursor-not-allowed'
                                      : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700 cursor-pointer'
                                }`}
                              >
                                <span className="flex items-center gap-2 min-w-0">
                                  <input
                                    type="radio"
                                    name={`eq_target_${targetModalItem.id}`}
                                    checked={checked}
                                    disabled={blocked}
                                    onChange={() => {
                                      if (blocked) return;
                                      onUpdateBillingItem({
                                        ...targetModalItem,
                                        equipment_mode: 'merge',
                                        target_billing_item_ids: [b.id],
                                      });
                                    }}
                                    className="border-slate-600 bg-slate-900 text-sky-400 cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
                                  />
                                  <span className="min-w-0 flex flex-col">
                                    <span className="text-xs font-bold truncate">
                                      {formatBillingDisplayName(b.name)}
                                    </span>
                                    {!compatible && (
                                      <span className="text-[10px] text-rose-300 font-semibold">
                                        {checked
                                          ? `⚠️ 舊案跨單位混加（${targetModalItem.unit} → ${b.unit}），建議取消或改單位`
                                          : `單位不符（設備：${targetModalItem.unit} ≠ 工項：${b.unit}），請先改單位或改為獨立請款項`}
                                      </span>
                                    )}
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

      {/* Modal 2: Linked Quantity & Door-Width/Depth Editor */}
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
                    可連動空間基數（浴廁／戶數／廚房／樓層），或指定門窗編號／分類（依門寬+深度或依樘數）。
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
                const effDoorMetric = qtyModalItem.link_door_metric ?? 'width';
                const effDoorDepth = qtyModalItem.door_extra_depth ?? 0;
                const manualEval = evaluateManualFormula(qtyFormulaDraft);
                const modalCustomNote = getCustomEquipmentNote(qtyModalItem.note);
                const doorStats = isDoorLinkMode(effMode)
                  ? computeDoorLinkStats(qtyModalItem, matrix_rows)
                  : null;
                const previewRes = evaluateBillingItem(
                  qtyModalItem,
                  space_bases,
                  formula_scope,
                  cad_metrics,
                  matrix_rows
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
                          const nextMode = e.target.value as EditableLinkMode;
                          onUpdateBillingItem({
                            ...qtyModalItem,
                            kind: 'block',
                            manual_qty_override: null,
                            link_mode: nextMode,
                            base_multiplier: qtyModalItem.base_multiplier ?? 1,
                            base_delta: qtyModalItem.base_delta ?? 0,
                            ...(nextMode === 'by_door_code'
                              ? {
                                  link_door_code:
                                    qtyModalItem.link_door_code || doorCodeOptions[0]?.code || '',
                                  link_door_metric: qtyModalItem.link_door_metric ?? 'width',
                                  door_extra_depth: qtyModalItem.door_extra_depth ?? 0.15,
                                }
                              : {}),
                            ...(nextMode === 'by_door_category'
                              ? {
                                  link_door_category:
                                    qtyModalItem.link_door_category ||
                                    doorCategoryOptions[0]?.category ||
                                    '玄關門',
                                  link_door_metric: qtyModalItem.link_door_metric ?? 'width',
                                  door_extra_depth: qtyModalItem.door_extra_depth ?? 0.15,
                                }
                              : {}),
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

                    {isDoorLinkMode(effMode) && (
                      <div className="space-y-2.5 rounded-xl bg-cyan-950/20 border border-cyan-500/35 p-3">
                        <div className="space-y-1">
                          <label className="text-[11px] font-semibold text-cyan-200">
                            {effMode === 'by_door_code' ? '指定門窗編號' : '指定門窗分類'}
                          </label>
                          {effMode === 'by_door_code' ? (
                            <select
                              value={qtyModalItem.link_door_code || doorCodeOptions[0]?.code || ''}
                              onChange={(e) =>
                                onUpdateBillingItem({
                                  ...qtyModalItem,
                                  kind: 'block',
                                  link_mode: 'by_door_code',
                                  link_door_code: e.target.value,
                                })
                              }
                              className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                            >
                              {doorCodeOptions.map((c) => (
                                <option key={c.code} value={c.code}>
                                  {c.code}（{c.widths.length === 1 ? `寬 ${c.widths[0]}m · ` : ''}{c.totalQty} 樘）
                                </option>
                              ))}
                            </select>
                          ) : (
                            <select
                              value={
                                qtyModalItem.link_door_category ||
                                doorCategoryOptions[0]?.category ||
                                ''
                              }
                              onChange={(e) =>
                                onUpdateBillingItem({
                                  ...qtyModalItem,
                                  kind: 'block',
                                  link_mode: 'by_door_category',
                                  link_door_category: e.target.value as DoorCategory,
                                })
                              }
                              className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                            >
                              {doorCategoryOptions.map((c) => (
                                <option key={c.category} value={c.category}>
                                  {c.category}（{c.totalQty} 樘）
                                </option>
                              ))}
                            </select>
                          )}
                        </div>

                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateBillingItem({
                                ...qtyModalItem,
                                kind: 'block',
                                link_mode: effMode,
                                link_door_metric: 'width',
                              })
                            }
                            className={`py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer ${
                              effDoorMetric === 'width'
                                ? 'bg-cyan-500/25 border-cyan-400 text-cyan-100'
                                : 'bg-slate-950 border-slate-800 text-slate-400'
                            }`}
                          >
                            依門寬 (+ 深度)
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateBillingItem({
                                ...qtyModalItem,
                                kind: 'block',
                                link_mode: effMode,
                                link_door_metric: 'count',
                              })
                            }
                            className={`py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer ${
                              effDoorMetric === 'count'
                                ? 'bg-cyan-500/25 border-cyan-400 text-cyan-100'
                                : 'bg-slate-950 border-slate-800 text-slate-400'
                            }`}
                          >
                            依樘數 × 倍數
                          </button>
                        </div>
                      </div>
                    )}

                    {effMode === 'manual' ? (
                      <div className="space-y-3">
                        <div className="space-y-1">
                          <label className="text-[11px] font-semibold text-slate-400">
                            手動公式／固定數量（支援括號 ( ) 與 + - * /）
                          </label>
                          <input
                            type="text"
                            value={qtyFormulaDraft}
                            onChange={(e) => {
                              const val = e.target.value;
                              setQtyFormulaDraft(val);
                              const parsed = evaluateManualFormula(val);
                              if (parsed.value != null) {
                                onUpdateBillingItem({
                                  ...qtyModalItem,
                                  kind: 'block',
                                  link_mode: 'manual',
                                  manual_qty_override: null,
                                  manual_formula: val.trim() || undefined,
                                  manual_qty: parsed.value,
                                });
                              }
                            }}
                            placeholder="例：120 或 (1.2+0.8)*2*34"
                            className={`w-full rounded-xl bg-slate-950 border px-3 py-2 text-sm font-mono font-bold text-white placeholder:text-slate-500 focus:outline-none ${
                              manualEval.error
                                ? 'border-amber-500/70 focus:border-amber-400'
                                : 'border-slate-700 focus:border-emerald-400'
                            }`}
                          />
                          {manualEval.error ? (
                            <p className="text-[11px] text-amber-300">{manualEval.error}</p>
                          ) : qtyFormulaDraft.trim() ? (
                            <p className="text-[10.5px] font-mono text-slate-400">
                              計算式：{manualEval.normalized} ＝ {manualEval.value?.toLocaleString()}{' '}
                              {qtyModalItem.unit}
                            </p>
                          ) : null}
                        </div>

                        <div className="space-y-1.5">
                          <label className="text-[11px] font-semibold text-slate-400">
                            計價單位
                          </label>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <input
                              type="text"
                              value={qtyModalItem.unit}
                              onChange={(e) => {
                                const v = e.target.value;
                                onUpdateBillingItem({ ...qtyModalItem, unit: v });
                              }}
                              placeholder="M"
                              className="w-16 rounded-lg bg-slate-950 border border-slate-700 px-2 py-1.5 text-xs font-mono font-bold text-center text-white focus:border-emerald-400 focus:outline-none"
                            />
                            {UNIT_PRESETS.map((u) => (
                              <button
                                key={u}
                                type="button"
                                onClick={() =>
                                  onUpdateBillingItem({ ...qtyModalItem, unit: u })
                                }
                                className={`px-2 py-1 rounded-lg border text-[11px] font-bold cursor-pointer transition ${
                                  qtyModalItem.unit === u
                                    ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                                    : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                                }`}
                              >
                                {u}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    ) : isDoorLinkMode(effMode) && effDoorMetric === 'width' ? (
                      <div className="grid grid-cols-3 gap-2.5">
                        <div className="rounded-xl bg-slate-950 border border-slate-800 p-2.5">
                          <div className="text-[10px] text-slate-400">門寬 / 樘數</div>
                          <div className="text-xs font-mono font-extrabold text-cyan-300 mt-1">
                            {doorStats?.uniqueWidths.length === 1
                              ? `${doorStats.uniqueWidths[0]}m`
                              : '多寬度'}
                          </div>
                          <div className="text-[10px] font-mono text-slate-400">
                            {doorStats?.totalQty ?? 0} 樘
                          </div>
                        </div>
                        <div className="space-y-1">
                          <label className="text-[11px] font-semibold text-slate-400">
                            深度/加長 (m)
                          </label>
                          <NumericInput
                            min={0}
                            value={effDoorDepth}
                            onValueChange={(v) =>
                              onUpdateBillingItem({
                                ...qtyModalItem,
                                kind: 'block',
                                manual_qty_override: null,
                                link_mode: effMode,
                                link_door_metric: 'width',
                                door_extra_depth: v,
                              })
                            }
                            className="w-full text-center rounded-xl bg-slate-950 border border-slate-700 py-2 text-sm font-mono font-bold text-white focus:border-cyan-400 focus:outline-none"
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
                            className="w-full text-center rounded-xl bg-slate-950 border border-slate-700 py-2 text-sm font-mono font-bold text-white focus:border-cyan-400 focus:outline-none"
                          />
                        </div>
                      </div>
                    ) : (
                      <div className="grid grid-cols-3 gap-2.5">
                        <div className="rounded-xl bg-slate-950 border border-slate-800 p-2.5">
                          <div className="text-[10.5px] text-slate-400">目前基數</div>
                          <div className="text-base font-mono font-extrabold text-sky-300 mt-1">
                            {isDoorLinkMode(effMode)
                              ? doorStats?.totalQty ?? 0
                              : getBaseValue(effMode, space_bases, totalAllFloors)}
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

                    {/* Universal Note Field (all link modes) */}
                    <div className="space-y-1">
                      <label className="text-[11px] font-semibold text-slate-400">
                        備註（選填）
                      </label>
                      <div className="relative">
                        <input
                          type="text"
                          value={qtyModalItem.note === '自訂設備品項' ? '' : qtyModalItem.note || ''}
                          onChange={(e) =>
                            onUpdateBillingItem({
                              ...qtyModalItem,
                              note: e.target.value,
                            })
                          }
                          placeholder="留空則顯示系統算式；填寫後取代列表數量下方小字"
                          className="w-full rounded-xl bg-slate-950 border border-slate-700 pl-3 pr-8 py-2 text-xs text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
                        />
                        {modalCustomNote && (
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateBillingItem({
                                ...qtyModalItem,
                                note: '',
                              })
                            }
                            aria-label="清除備註"
                            className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-200 cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="rounded-xl bg-emerald-950/25 border border-emerald-500/30 px-3 py-2.5 flex items-center justify-between gap-2 text-xs">
                      <span
                        className={`truncate ${
                          modalCustomNote
                            ? 'text-sky-200 font-sans'
                            : 'text-slate-300 font-mono'
                        }`}
                      >
                        {modalCustomNote ||
                          describeEquipmentFormula(
                            qtyModalItem,
                            space_bases,
                            formula_scope,
                            matrix_rows
                          )}
                      </span>
                      <strong className="font-mono text-base font-extrabold text-emerald-300 shrink-0">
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
