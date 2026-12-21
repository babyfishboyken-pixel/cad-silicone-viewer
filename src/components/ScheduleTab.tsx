import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  MapPin,
  Plus,
  Ruler,
  Search,
  Sparkles,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ComputedSpaceBases,
  DoorCategory,
  FloorPlanData,
  PerimeterMode,
  QuoteAllocation,
  MatrixRow,
  ScheduleEntry,
} from '../types/project';
import { getEffectiveMarkerUnit, roundTo } from '../utils/calcEngine';
import { findScheduleEntry, normalizeCode } from '../utils/codeUtils';
import { clearBrowserSelection } from '../utils/useLongPress';
import {
  PERIMETER_MODE_LABELS,
  computeSingleAllocationMeasure,
} from '../utils/quoteAllocations';
import {
  ADD_CUSTOM_CATEGORY_SENTINEL,
  DEFAULT_CATEGORY_BADGE_COLORS,
  getCategoryBadgeClass,
  isDefaultCategory,
} from '../utils/categories';

type DetailFilterMode = 'all' | 'ignored' | 'active';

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

interface ScheduleTabProps {
  scheduleDict: Record<string, ScheduleEntry>;
  matrixRows: MatrixRow[];
  standardFloor: FloorPlanData;
  nonStandardFloors: FloorPlanData[];
  spaceBases: ComputedSpaceBases;
  customCategories: string[];
  allCategories: DoorCategory[];
  usedCategories: Set<string>;
  onUpdateEntry: (code: string, patch: Partial<ScheduleEntry>) => void;
  onAddEntry: (entry: ScheduleEntry) => void;
  onAddCustomCategory: (name: string) => DoorCategory | null;
  onDeleteCustomCategory: (name: string) => void;
  onToggleMarkerIgnored: (floorId: string, markerId: string, ignored: boolean) => void;
  onJumpToFloor2D: (floorId: string, code: string) => void;
  onOpenAuditCenter?: () => void;
}

export const CATEGORY_BADGE_COLORS = DEFAULT_CATEGORY_BADGE_COLORS;

const NO_SELECT_STYLE = {
  WebkitUserSelect: 'none',
  userSelect: 'none',
  WebkitTouchCallout: 'none',
  touchAction: 'pan-x pan-y',
} as React.CSSProperties;

const ALLOC_MODES: PerimeterMode[] = ['four_sides', 'three_sides', 'area_cai', 'count'];
const ALLOC_UNIT: Record<PerimeterMode, string> = {
  four_sides: 'M',
  three_sides: 'M',
  area_cai: '才',
  count: '樘',
};
const SWIPE_THRESHOLD_PX = 8;

export const ScheduleTab: React.FC<ScheduleTabProps> = ({
  scheduleDict,
  matrixRows,
  standardFloor,
  nonStandardFloors,
  spaceBases,
  customCategories,
  allCategories,
  usedCategories,
  onUpdateEntry,
  onAddEntry,
  onAddCustomCategory,
  onDeleteCustomCategory,
  onToggleMarkerIgnored,
  onJumpToFloor2D,
  onOpenAuditCenter,
}) => {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'全部' | DoorCategory>('全部');
  const [expandedCode, setExpandedCode] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);

  // Distribution detail modal state
  const [detailModal, setDetailModal] = useState<{
    code: string;
    filter: DetailFilterMode;
  } | null>(null);

  // Category manager panel & inline dropdown prompt modal
  const [showCatManager, setShowCatManager] = useState(false);
  const [newCatInput, setNewCatInput] = useState('');
  const [catPromptTarget, setCatPromptTarget] = useState<
    { type: 'entry'; code: string } | { type: 'newForm' } | null
  >(null);
  const [catPromptDraft, setCatPromptDraft] = useState('');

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

  // Formula editor for a mounted quote allocation (per schedule entry)
  const [editingAlloc, setEditingAlloc] = useState<{
    code: string;
    allocId: string;
    mode: PerimeterMode;
    multDraft: string;
  } | null>(null);

  const toggleAllocEdit = (code: string, a: QuoteAllocation) => {
    setEditingAlloc((prev) =>
      prev && prev.code === code && prev.allocId === a.id
        ? null
        : { code, allocId: a.id, mode: a.perimeterMode, multDraft: String(a.multiplier) }
    );
  };

  const applyAllocEdit = (entry: ScheduleEntry) => {
    if (!editingAlloc) return;
    const mult = parseFloat(editingAlloc.multDraft);
    if (!Number.isFinite(mult) || mult < 0) return;
    onUpdateEntry(entry.code, {
      quoteAllocations: (entry.quoteAllocations ?? []).map((a) =>
        a.id === editingAlloc.allocId
          ? { ...a, perimeterMode: editingAlloc.mode, multiplier: mult }
          : a
      ),
    });
    setEditingAlloc(null);
  };

  useEffect(() => {
    if (!editingAlloc) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setEditingAlloc(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editingAlloc]);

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
  const { usageByCode, occurrencesByCode } = useMemo(() => {
    const map: Record<
      string,
      { totalQty: number; ignoredQty: number; activeQty: number; totalM: number; cai: number }
    > = {};
    const occMap: Record<string, MarkerOccurrence[]> = {};

    const activeFloors: FloorPlanData[] = [];
    if (standardFloor.enabled && spaceBases.standard_floors > 0) {
      activeFloors.push(standardFloor);
    }
    for (const fl of nonStandardFloors) {
      if (fl.enabled && fl.multiplier > 0) {
        activeFloors.push(fl);
      }
    }

    for (const fl of activeFloors) {
      const mult = fl.is_standard ? spaceBases.standard_floors : fl.multiplier;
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

    return { usageByCode: map, occurrencesByCode: occMap };
  }, [standardFloor, nonStandardFloors, spaceBases.standard_floors, matrixRows]);

  const entries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return Object.values(scheduleDict)
      .filter((entry) => {
        if (categoryFilter !== '全部' && entry.category !== categoryFilter) {
          return false;
        }
        if (!q) return true;
        return (
          entry.code.toLowerCase().includes(q) ||
          (entry.label || '').toLowerCase().includes(q) ||
          entry.category.toLowerCase().includes(q) ||
          (entry.note || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.code.localeCompare(b.code, 'zh-Hant', { numeric: true }));
  }, [scheduleDict, search, categoryFilter]);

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
      onUpdateEntry(catPromptTarget.code, { category: added });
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
    setExpandedCode(code);
  };

  return (
    <div className="space-y-4 pb-6">
      {/* Header & Search */}
      <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-100 flex items-center gap-2">
              <Ruler className="w-4 h-4 text-sky-400" />
              鋁門窗細項
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              修改門窗寬高、工項分類或室內側開關，即時連動重算全案米數、才數與請款金額
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {onOpenAuditCenter && (
              <button
                type="button"
                onClick={onOpenAuditCenter}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 border border-cyan-500/35 text-xs font-bold transition"
              >
                <Sparkles className="w-4 h-4" />
                AI 尺寸核對
              </button>
            )}
            <button
              onClick={() => setShowAddForm((v) => !v)}
              className="shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/30 text-xs font-semibold transition"
            >
              <Plus className="w-4 h-4" />
              新增編號
            </button>
          </div>
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜尋編號（如 W1、D3、FD1）或名稱..."
            className="w-full rounded-xl bg-slate-950 border border-slate-800 pl-10 pr-4 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
          />
        </div>

        {/* Category Filter Pills + Add Custom Category Button */}
        <div className="flex items-center gap-1.5">
          <div className="flex-1 min-w-0 flex gap-1.5 overflow-x-auto pb-1 no-scrollbar">
            {(['全部', ...allCategories] as const).map((cat) => {
              const active = categoryFilter === cat;
              const isCustom = cat !== '全部' && !isDefaultCategory(cat);
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-medium border transition ${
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
          <button
            type="button"
            onClick={() => setShowCatManager((v) => !v)}
            className={`shrink-0 px-2.5 py-1.5 rounded-full text-xs font-bold border inline-flex items-center gap-1 transition mb-1 ${
              showCatManager
                ? 'bg-orange-500 text-slate-950 border-orange-300'
                : 'bg-orange-500/15 hover:bg-orange-500/25 text-orange-300 border-orange-500/40'
            }`}
          >
            <Plus className="w-3.5 h-3.5" />
            新增分類
          </button>
        </div>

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
                            if (categoryFilter === cat) setCategoryFilter('全部');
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

      {/* Expandable Dictionary Matrix Table */}
      <div className="rounded-2xl border border-slate-800 bg-slate-950/80 overflow-hidden shadow-lg shadow-slate-950/40">
        {entries.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            找不到符合條件的門窗編號
          </div>
        ) : (
          <div
            className="overflow-x-auto"
            onScroll={() => {
              gestureRef.current.moved = true;
            }}
          >
            <table className="w-full border-collapse text-xs min-w-[540px] sm:min-w-0">
              <thead>
                <tr className="bg-slate-900/95 border-b border-slate-800 text-[11px] font-semibold text-slate-400">
                  <th className="sticky left-0 z-10 bg-slate-900 px-3 py-2.5 text-left whitespace-nowrap border-r border-slate-800/70">
                    編號
                  </th>
                  <th className="px-2.5 py-2.5 text-left whitespace-nowrap">寬 × 高 (m)</th>
                  <th className="px-2.5 py-2.5 text-left whitespace-nowrap">工項分類</th>
                  <th className="px-2.5 py-2.5 text-left whitespace-nowrap">全案 / 忽略 / 實際</th>
                  <th className="px-3 py-2.5 text-right whitespace-nowrap">總米數 / 才數</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {entries.map((entry) => {
                  const isOpen = expandedCode === entry.code;
                  const normEntryCode = normalizeCode(entry.code) || entry.code;
                  const usage = usageByCode[normEntryCode] || {
                    totalQty: 0,
                    ignoredQty: 0,
                    activeQty: 0,
                    totalM: 0,
                    cai: 0,
                  };
                  const allocs = entry.quoteAllocations ?? [];
                  const isHot = isOpen || editingDim?.code === entry.code;
                  const showCai =
                    entry.category === '落地窗、房間窗' ||
                    entry.category === '工作陽台二次窗' ||
                    entry.category === '廁所窗' ||
                    entry.category === '梯廳排煙窗' ||
                    entry.category === '工作陽台三合一門';

                  return (
                    <React.Fragment key={entry.code}>
                      <tr
                        {...tapProps(() => {
                          setEditingAlloc(null);
                          setExpandedCode(isOpen ? null : entry.code);
                        })}
                        className={`cursor-pointer select-none transition-colors ${
                          isHot
                            ? 'bg-cyan-500/15 ring-1 ring-inset ring-cyan-400/50'
                            : 'hover:bg-slate-900/70'
                        }`}
                      >
                        {/* 編號 (sticky left) */}
                        <td
                          className={`sticky left-0 z-10 px-3 py-2.5 border-r border-slate-800/70 whitespace-nowrap ${
                            isHot ? 'bg-cyan-950' : 'bg-slate-950/95'
                          }`}
                        >
                          <div className="flex items-center gap-1.5">
                            <span className="text-slate-400 shrink-0">
                              {isOpen ? (
                                <ChevronDown className="w-3.5 h-3.5 text-sky-400" />
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5" />
                              )}
                            </span>
                            <span className="font-mono text-sm font-extrabold text-white leading-tight">
                              {entry.code}
                            </span>
                          </div>
                        </td>

                        {/* 寬 × 高 (m) 獨立雙格 (單次點擊編輯) */}
                        <td className="px-2.5 py-2 whitespace-nowrap">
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
                                      className="w-[56px] sm:w-[62px] h-7 px-1.5 text-center rounded-lg bg-slate-950 border border-slate-700 ring-2 ring-cyan-400 font-mono text-xs font-bold text-white tabular-nums focus:outline-none"
                                    />
                                  ) : (
                                    <span
                                      role="button"
                                      tabIndex={0}
                                      title={`點擊編輯${label}`}
                                      aria-label={`${entry.code} ${label} ${val.toFixed(2)} 公尺`}
                                      {...tapProps(() => openDimEdit(entry.code, field, val))}
                                      className="inline-flex items-center justify-center w-[56px] sm:w-[62px] h-7 px-1.5 rounded-lg border bg-slate-900/90 border-slate-700/80 text-slate-100 hover:border-cyan-400/60 font-mono text-xs font-bold tabular-nums select-none transition cursor-text"
                                    >
                                      {val.toFixed(2)}
                                    </span>
                                  )}
                                </React.Fragment>
                              );
                            })}
                          </div>
                        </td>

                        {/* 工項分類 + 掛載品項摘要 */}
                        <td className="px-2.5 py-2.5 whitespace-nowrap">
                          <div className="flex items-center gap-1 flex-wrap">
                            <span
                              className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${getCategoryBadgeClass(
                                entry.category,
                                customCategories
                              )}`}
                            >
                              {entry.category}
                            </span>
                            {(entry.quoteAllocations?.length ?? 0) > 0 && (
                              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-sky-500/15 text-sky-300 border border-sky-500/30">
                                掛載 {entry.quoteAllocations!.length} 項
                              </span>
                            )}
                          </div>
                        </td>

                        {/* 全案 / 忽略 / 實際 (Clickable Pills) */}
                        <td className="px-2.5 py-2.5 whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setDetailModal({ code: entry.code, filter: 'all' });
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
                                setDetailModal({ code: entry.code, filter: 'ignored' });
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
                                setDetailModal({ code: entry.code, filter: 'active' });
                              }}
                              aria-label={`${entry.code} 實際總數明細`}
                              className="px-2 py-0.5 rounded-full bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-[10px] font-semibold text-emerald-200 inline-flex items-center gap-1 transition"
                            >
                              <span>實際</span>
                              <strong className="font-mono text-emerald-300">{usage.activeQty}</strong>
                            </button>
                          </div>
                        </td>

                        {/* 總米數 / 才數 */}
                        <td className="px-3 py-2.5 text-right font-mono whitespace-nowrap">
                          <div className="font-bold text-sky-300">
                            {usage.totalM.toLocaleString()} M
                          </div>
                          {showCai && (
                            <div className="text-[10px] text-amber-300/90 mt-0.5">
                              {usage.cai.toLocaleString()} 才
                            </div>
                          )}
                        </td>
                      </tr>

                      {/* 展開抽屜：掛載項目公式設定 */}
                      {isOpen && (
                        <tr className="bg-slate-900/95">
                          <td colSpan={5} className="p-0 border-t border-cyan-500/30">
                            <div
                              className="sticky left-0 max-w-[calc(100vw-2rem)] sm:max-w-none px-3.5 py-3.5 space-y-2.5 bg-slate-900/95 select-none"
                              style={NO_SELECT_STYLE}
                              onContextMenu={(e) => e.preventDefault()}
                            >
                              <div className="text-[11px] font-bold text-slate-300">
                                掛載項目公式設定
                              </div>
                              {allocs.length === 0 ? (
                                <div className="rounded-lg border border-dashed border-slate-700 px-3 py-3 text-[11px] text-slate-500">
                                  此門窗尚未掛載任何請款工項
                                </div>
                              ) : (
                                allocs.map((a) => {
                                  const isEd =
                                    editingAlloc?.code === entry.code &&
                                    editingAlloc.allocId === a.id;
                                  const single = computeSingleAllocationMeasure(
                                    entry.width,
                                    entry.height,
                                    a.perimeterMode
                                  );
                                  const totalAlloc = roundTo(
                                    single * a.multiplier * usage.activeQty,
                                    2
                                  );
                                  return (
                                    <div
                                      key={a.id}
                                      className={`rounded-xl border transition-colors ${
                                        isEd
                                          ? 'border-cyan-400/60 bg-slate-950'
                                          : 'border-slate-800 bg-slate-950/70'
                                      }`}
                                    >
                                      <div
                                        role="button"
                                        tabIndex={0}
                                        aria-label={`${a.quoteItemName} 公式設定`}
                                        {...tapProps(() => toggleAllocEdit(entry.code, a))}
                                        className="flex items-center justify-between gap-2 px-3 py-2 cursor-pointer select-none"
                                      >
                                        <div className="min-w-0">
                                          <div className="text-[11px] font-bold text-slate-100 truncate">
                                            {a.quoteItemName}
                                          </div>
                                          <div className="text-[10.5px] text-slate-400 font-mono">
                                            {PERIMETER_MODE_LABELS[a.perimeterMode]} × {a.multiplier} 次
                                          </div>
                                        </div>
                                        <div className="text-right shrink-0 font-mono text-[11px] tabular-nums">
                                          <div className="text-slate-500">單樘 {single}</div>
                                          <div className="font-bold text-emerald-300">
                                            {totalAlloc.toLocaleString()} {ALLOC_UNIT[a.perimeterMode]}
                                          </div>
                                        </div>
                                      </div>

                                      {isEd && editingAlloc && (
                                        <div
                                          className="px-3 pb-3 pt-1 space-y-2 border-t border-slate-800"
                                          onClick={(e) => e.stopPropagation()}
                                        >
                                          <div className="grid grid-cols-1 gap-1">
                                            {ALLOC_MODES.map((m) => (
                                              <button
                                                key={m}
                                                type="button"
                                                onClick={() =>
                                                  setEditingAlloc({ ...editingAlloc, mode: m })
                                                }
                                                className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-bold flex items-center justify-between transition ${
                                                  editingAlloc.mode === m
                                                    ? 'bg-cyan-500/20 border-cyan-400 text-cyan-100'
                                                    : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-600'
                                                }`}
                                              >
                                                <span>{PERIMETER_MODE_LABELS[m]}</span>
                                                <span className="font-mono text-cyan-300 tabular-nums">
                                                  單次{' '}
                                                  {computeSingleAllocationMeasure(
                                                    entry.width,
                                                    entry.height,
                                                    m
                                                  )}
                                                </span>
                                              </button>
                                            ))}
                                          </div>
                                          <div className="flex items-center gap-1.5">
                                            <span className="text-[11px] text-slate-400">施作次數</span>
                                            {[1, 2].map((n) => (
                                              <button
                                                key={n}
                                                type="button"
                                                onClick={() =>
                                                  setEditingAlloc({
                                                    ...editingAlloc,
                                                    multDraft: String(n),
                                                  })
                                                }
                                                className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold ${
                                                  parseFloat(editingAlloc.multDraft) === n
                                                    ? 'bg-cyan-500 text-slate-950 border-cyan-300'
                                                    : 'bg-slate-900 text-slate-300 border-slate-800'
                                                }`}
                                              >
                                                ×{n}
                                              </button>
                                            ))}
                                            <input
                                              type="text"
                                              inputMode="decimal"
                                              aria-label="自訂施作次數"
                                              value={editingAlloc.multDraft}
                                              onChange={(e) =>
                                                setEditingAlloc({
                                                  ...editingAlloc,
                                                  multDraft: e.target.value,
                                                })
                                              }
                                              className="w-14 h-7 text-center rounded-lg bg-slate-900 border border-slate-700 font-mono text-xs font-bold text-white tabular-nums focus:outline-none focus:ring-2 focus:ring-cyan-400"
                                            />
                                          </div>
                                          <div className="grid grid-cols-2 gap-2">
                                            <button
                                              type="button"
                                              onClick={() => setEditingAlloc(null)}
                                              className="py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold"
                                            >
                                              取消
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => applyAllocEdit(entry)}
                                              className="py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-extrabold"
                                            >
                                              套用並即時重算
                                            </button>
                                          </div>
                                        </div>
                                      )}
                                    </div>
                                  );
                                })
                              )}
                              <div className="text-[10.5px] text-slate-500">
                                公式僅套用至編號「{entry.code}」的全部掛載標點（其他編號不受影響；該編號標點的個別客製公式將一併覆蓋）
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modal: Per-Code Distribution Detail (全案 / 忽略 / 實際總數) */}
      {detailModal && (() => {
        const normModalCode = normalizeCode(detailModal.code) || detailModal.code;
        const entry = findScheduleEntry(scheduleDict, detailModal.code)?.entry;
        const occs = occurrencesByCode[normModalCode] || [];
        const usage = usageByCode[normModalCode] || {
          totalQty: 0,
          ignoredQty: 0,
          activeQty: 0,
          totalM: 0,
          cai: 0,
        };
        const filteredOccs = occs.filter((o) => {
          if (detailModal.filter === 'ignored') return o.ignored;
          if (detailModal.filter === 'active') return !o.ignored;
          return true;
        });

        return (
          <div
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
            onClick={() => setDetailModal(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-xl rounded-t-3xl sm:rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl max-h-[88vh] flex flex-col overflow-hidden"
            >
              {/* Modal Header */}
              <div className="px-5 py-4 border-b border-slate-800 flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono text-base font-extrabold text-white">
                      {detailModal.code}
                    </span>
                    <span className="text-sm font-bold text-slate-300">分布位置明細</span>
                    {entry && (
                      <span
                        className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${getCategoryBadgeClass(
                          entry.category,
                          customCategories
                        )}`}
                      >
                        {entry.category}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-400">
                    {entry?.label || '門窗項目'} · 全案 {usage.totalQty} 樘（忽略{' '}
                    {usage.ignoredQty} / 實際計入 {usage.activeQty}）
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDetailModal(null)}
                  className="p-2 rounded-xl bg-slate-800 text-slate-400 hover:text-white shrink-0"
                  aria-label="關閉分布位置明細"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Filter Tabs */}
              <div className="px-5 py-2.5 border-b border-slate-800 bg-slate-950/60 flex items-center gap-1.5">
                {(
                  [
                    { id: 'all', label: `全部 (${usage.totalQty})` },
                    { id: 'ignored', label: `僅看忽略 (${usage.ignoredQty})` },
                    { id: 'active', label: `實際計入 (${usage.activeQty})` },
                  ] as const
                ).map((tab) => {
                  const active = detailModal.filter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setDetailModal({ ...detailModal, filter: tab.id })}
                      className={`px-3 py-1.5 rounded-full text-xs font-bold border transition ${
                        active
                          ? 'bg-sky-500 text-slate-950 border-sky-400'
                          : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              {/* Occurrences List */}
              <div className="p-4 space-y-2 overflow-y-auto flex-1 safe-bottom">
                {filteredOccs.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-800 py-10 text-center text-xs text-slate-500">
                    {detailModal.filter === 'ignored'
                      ? '目前沒有被忽略的位置'
                      : '此篩選條件下無分布位置'}
                  </div>
                ) : (
                  filteredOccs.map((occ) => (
                    <div
                      key={`${occ.floorId}_${occ.markerId}`}
                      className={`rounded-xl border p-3 flex flex-wrap items-center justify-between gap-2.5 transition ${
                        occ.ignored
                          ? 'bg-rose-950/15 border-rose-500/35'
                          : 'bg-slate-950/80 border-slate-800'
                      }`}
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-xs font-bold text-slate-100">
                            {occ.floorName}
                          </span>
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-sky-300 font-bold">
                            ×{occ.multiplier} 層
                          </span>
                          <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded-md bg-slate-900 border border-slate-700 text-white">
                            {occ.unit}
                          </span>
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                              occ.ignored
                                ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                                : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                            }`}
                          >
                            {occ.ignored ? '已忽略' : '實際計入'}
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-500 font-mono">
                          座標 ({Math.round(occ.x)}, {Math.round(occ.y)}) · 折合 {occ.multiplier} 樘
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            onToggleMarkerIgnored(occ.floorId, occ.markerId, !occ.ignored)
                          }
                          className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border inline-flex items-center gap-1 transition ${
                            occ.ignored
                              ? 'bg-emerald-500/20 hover:bg-emerald-500/30 border-emerald-500/45 text-emerald-200'
                              : 'bg-rose-500/15 hover:bg-rose-500/25 border-rose-500/40 text-rose-200'
                          }`}
                        >
                          {occ.ignored ? (
                            <>
                              <Eye className="w-3.5 h-3.5" />
                              還原
                            </>
                          ) : (
                            <>
                              <EyeOff className="w-3.5 h-3.5" />
                              忽略
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const targetFloorId = occ.floorId;
                            const targetCode = detailModal.code;
                            setDetailModal(null);
                            onJumpToFloor2D(targetFloorId, targetCode);
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sky-300 text-[11px] font-bold inline-flex items-center gap-1 transition"
                        >
                          <MapPin className="w-3.5 h-3.5" />
                          2D 檢視
                        </button>
                      </div>
                    </div>
                  ))
                )}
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
                ? `建立後將立即套用至門窗編號「${catPromptTarget.code}」，並同步連動標準層明細與請款報價台。`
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
    </div>
  );
};
