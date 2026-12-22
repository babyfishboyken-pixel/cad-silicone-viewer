import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Layers,
  MapPin,
  Trash2,
  X,
} from 'lucide-react';
import type {
  BillingItemConfig,
  ComputedProjectResult,
  DoorCategory,
  FloorMarker,
  FloorPlanData,
  PerimeterMode,
  QuoteAllocation,
  ScheduleEntry,
} from '../types/project';
import { getEffectiveMarkerSchedule, getEffectiveMarkerUnit } from '../utils/calcEngine';
import { getCategoryBadgeClass } from '../utils/categories';
import { normalizeCode } from '../utils/codeUtils';
import {
  allocationMatchesBillingItem,
  buildDefaultAllocationsForCategory,
  getEffectiveMarkerAllocations,
  inferDefaultPerimeterModeForBillingItem,
  PERIMETER_MODE_SHORT_LABELS,
} from '../utils/quoteAllocations';
import { FloorPlanTab, type FloorPlanHotspotConfig } from './FloorPlanTab';

export interface HotspotAllocationToggleParams {
  action: 'mount' | 'unmount';
  scope: 'code' | 'single';
  floorId: string;
  markerId: string;
  code: string;
  billingItemId: string;
  billingItemName: string;
  perimeterMode?: PerimeterMode;
  multiplier?: number;
}

interface BillingHotspotDrawerProps {
  open: boolean;
  billingItem: BillingItemConfig;
  billingItems: BillingItemConfig[];
  computed: ComputedProjectResult;
  standardFloor: FloorPlanData;
  nonStandardFloors: FloorPlanData[];
  scheduleDict: Record<string, ScheduleEntry>;
  unitsList: string[];
  allCategories: DoorCategory[];
  customCategories?: string[];
  onClose: () => void;
  onUpdateFloor?: (floorId: string, updater: (prev: FloorPlanData) => FloorPlanData) => void;
  onToggleAllocation: (params: HotspotAllocationToggleParams) => void;
}

type AnomalyKind = 'missed' | 'mis_mounted' | null;

interface AnalyzedMarker {
  marker: FloorMarker;
  normCode: string;
  effUnit: string;
  category: string;
  width: number;
  height: number;
  isMounted: boolean;
  matchedAlloc: QuoteAllocation | null;
  isLocalOverride: boolean;
  anomaly: AnomalyKind;
}

interface FloorAnalysis {
  floor: FloorPlanData;
  effectiveMult: number;
  markerStates: FloorPlanHotspotConfig['markerStates'];
  analyzedByMarkerId: Record<string, AnalyzedMarker>;
  mountedCount: number;
  unmountedCount: number;
  anomalyCount: number;
  mountedTotalQty: number;
  mountedCodeChips: Array<{ code: string; perFloor: number; total: number }>;
}

export const BillingHotspotDrawer: React.FC<BillingHotspotDrawerProps> = ({
  open,
  billingItem,
  billingItems,
  computed,
  standardFloor,
  nonStandardFloors,
  scheduleDict,
  unitsList,
  allCategories,
  customCategories = [],
  onClose,
  onUpdateFloor,
  onToggleAllocation,
}) => {
  const [filterMode, setFilterMode] = useState<'all' | 'anomaly'>('all');
  const [activeFloorId, setActiveFloorId] = useState<string>(standardFloor.id);
  const [chipsExpanded, setChipsExpanded] = useState(false);
  const [selectedMarkerPop, setSelectedMarkerPop] = useState<{
    floorId: string;
    floorName: string;
    am: AnalyzedMarker;
    top: number;
    left: number;
  } | null>(null);
  const [popScope, setPopScope] = useState<'code' | 'single'>('code');
  const [popMode, setPopMode] = useState<PerimeterMode>(() =>
    inferDefaultPerimeterModeForBillingItem(billingItem)
  );
  const [popMult, setPopMult] = useState<number>(1);

  useEffect(() => {
    setPopMode(inferDefaultPerimeterModeForBillingItem(billingItem));
    setSelectedMarkerPop(null);
  }, [billingItem.id, billingItem]);

  useEffect(() => {
    if (!open) {
      setSelectedMarkerPop(null);
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (selectedMarkerPop) setSelectedMarkerPop(null);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, selectedMarkerPop, onClose]);

  const { floorAnalyses, totalMountedMarkers, totalAnomalies } = useMemo(() => {
    const allFloors = [standardFloor, ...nonStandardFloors];
    const matchesItem = (a: QuoteAllocation) =>
      allocationMatchesBillingItem(a, billingItem);

    const mountedCodesSet = new Set<string>();
    const unmountedCodesSet = new Set<string>();
    const mountedCategoriesSet = new Set<string>();

    for (const fl of allFloors) {
      for (const m of fl.markers) {
        if (m.ignored) continue;
        const norm = normalizeCode(m.code) || m.code;
        const spec = getEffectiveMarkerSchedule(m, scheduleDict);
        const effAllocs = getEffectiveMarkerAllocations(m, scheduleDict).allocations;
        if (effAllocs.some(matchesItem)) {
          mountedCodesSet.add(norm);
          mountedCategoriesSet.add(spec.category);
        } else {
          unmountedCodesSet.add(norm);
        }
      }
    }

    let totalMounted = 0;
    let totalAnom = 0;

    const analyses: FloorAnalysis[] = allFloors.map((fl) => {
      const effectiveMult = fl.is_standard
        ? Math.max(1, computed.space_bases.standard_floors || 1)
        : Math.max(1, fl.multiplier || 1);
      const chipCounts = new Map<string, number>();
      let mountedCount = 0;
      let unmountedCount = 0;
      let anomalyCount = 0;

      const markerStates: FloorPlanHotspotConfig['markerStates'] = {};
      const analyzedByMarkerId: Record<string, AnalyzedMarker> = {};

      for (const m of fl.markers) {
        if (m.ignored) continue;
        const normCode = normalizeCode(m.code) || m.code;
        const spec = getEffectiveMarkerSchedule(m, scheduleDict);
        const effUnit = getEffectiveMarkerUnit(m, fl.zones);
        const effRes = getEffectiveMarkerAllocations(m, scheduleDict);
        const matchedAlloc = effRes.allocations.find(matchesItem) ?? null;
        const isMounted = Boolean(matchedAlloc);
        const isLocalOverride = Array.isArray(m.override_quote_allocations);

        let anomaly: AnomalyKind = null;
        if (!isMounted) {
          const defaultHasItem = buildDefaultAllocationsForCategory(
            spec.category,
            billingItems
          ).some(matchesItem);
          if (
            mountedCodesSet.has(normCode) ||
            mountedCategoriesSet.has(spec.category) ||
            defaultHasItem
          ) {
            anomaly = 'missed';
          }
          unmountedCount += 1;
        } else {
          const dictEntry = scheduleDict[normCode];
          const dictMounted = Boolean(dictEntry?.quoteAllocations?.some(matchesItem));
          if ((isLocalOverride && !dictMounted) || unmountedCodesSet.has(normCode)) {
            anomaly = 'mis_mounted';
          }
          mountedCount += 1;
          chipCounts.set(normCode, (chipCounts.get(normCode) || 0) + 1);
        }

        if (anomaly !== null) anomalyCount += 1;

        markerStates[m.id] = { isMounted, anomaly };
        analyzedByMarkerId[m.id] = {
          marker: m,
          normCode,
          effUnit,
          category: spec.category,
          width: spec.width,
          height: spec.height,
          isMounted,
          matchedAlloc,
          isLocalOverride,
          anomaly,
        };
      }

      totalMounted += mountedCount * effectiveMult;
      totalAnom += anomalyCount;

      const mountedCodeChips = Array.from(chipCounts.entries())
        .sort((a, b) => a[0].localeCompare(b[0], 'zh-Hant', { numeric: true }))
        .map(([code, perFloor]) => ({
          code,
          perFloor,
          total: perFloor * effectiveMult,
        }));

      return {
        floor: fl,
        effectiveMult,
        markerStates,
        analyzedByMarkerId,
        mountedCount,
        unmountedCount,
        anomalyCount,
        mountedTotalQty: mountedCount * effectiveMult,
        mountedCodeChips,
      };
    });

    return {
      floorAnalyses: analyses,
      totalMountedMarkers: totalMounted,
      totalAnomalies: totalAnom,
    };
  }, [
    standardFloor,
    nonStandardFloors,
    scheduleDict,
    billingItem,
    billingItems,
    computed.space_bases.standard_floors,
  ]);

  const activeAnalysis = useMemo(
    () =>
      floorAnalyses.find((a) => a.floor.id === activeFloorId) ||
      floorAnalyses[0] ||
      null,
    [floorAnalyses, activeFloorId]
  );

  const switcherAnalyses = useMemo(() => {
    if (filterMode === 'all') return floorAnalyses;
    const filtered = floorAnalyses.filter(
      (a) => a.anomalyCount > 0 || a.mountedCount === 0
    );
    return filtered.length > 0 ? filtered : floorAnalyses;
  }, [floorAnalyses, filterMode]);

  const hotspotConfig = useMemo<FloorPlanHotspotConfig | undefined>(() => {
    if (!activeAnalysis) return undefined;
    return {
      markerStates: activeAnalysis.markerStates,
      filterMode,
      onClickMarker: (marker, clientX, clientY) => {
        const am = activeAnalysis.analyzedByMarkerId[marker.id];
        if (!am) return;
        const popW = 280;
        const popH = 290;
        const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
        const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
        const left = Math.max(8, Math.min(clientX - popW / 2, vw - popW - 8));
        const top =
          clientY + 12 + popH > vh
            ? Math.max(8, clientY - popH - 12)
            : clientY + 12;
        setPopScope(am.isLocalOverride ? 'single' : 'code');
        setPopMode(
          am.matchedAlloc?.perimeterMode ??
            inferDefaultPerimeterModeForBillingItem(billingItem)
        );
        setPopMult(am.matchedAlloc?.multiplier ?? 1);
        setSelectedMarkerPop({
          floorId: activeAnalysis.floor.id,
          floorName: activeAnalysis.floor.name,
          am,
          top,
          left,
        });
      },
    };
  }, [activeAnalysis, filterMode, billingItem]);

  if (!open) return null;

  const sheet = computed.item_sheets[billingItem.id];

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <aside
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-4xl h-full bg-slate-900 border-l border-slate-800 shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between gap-2 bg-slate-950/80 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-emerald-400 shrink-0" />
              <h3 className="text-sm sm:text-base font-extrabold text-white truncate">
                工項樓層分佈熱點 · {billingItem.name}
              </h3>
            </div>
            <div className="text-[11px] text-slate-400 font-mono mt-0.5 flex items-center gap-2 flex-wrap">
              <span>已掛載總計 {totalMountedMarkers} 樘</span>
              {sheet && (
                <span>
                  · {sheet.effectiveQty.toLocaleString()} {sheet.unit} ＝{' '}
                  <strong className="text-emerald-300">${sheet.amount.toLocaleString()}</strong>
                </span>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Filter, Legend & Floor Switcher */}
        <div className="px-3 sm:px-4 py-2 border-b border-slate-800/80 bg-slate-900/95 space-y-2 shrink-0">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="inline-flex rounded-xl bg-slate-950 border border-slate-800 p-0.5">
              <button
                type="button"
                onClick={() => setFilterMode('all')}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold transition ${
                  filterMode === 'all'
                    ? 'bg-sky-500 text-slate-950'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                全部樓層 ({floorAnalyses.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('anomaly')}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold transition inline-flex items-center gap-1 ${
                  filterMode === 'anomaly'
                    ? 'bg-amber-400 text-slate-950'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                僅異常（{totalAnomalies}）
              </button>
            </div>

            <div className="flex items-center gap-2.5 flex-wrap text-[10.5px] text-slate-300">
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 border border-emerald-200" />
                已掛載
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-full bg-slate-800 border border-slate-500" />
                未掛載（灰暗）
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-full border-2 border-dashed border-amber-400" />
                疑似漏掛
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-full border-2 border-dashed border-rose-400" />
                局部／不一致
              </span>
            </div>
          </div>

          {/* Horizontal Floor Switcher (All floors always listed) */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {switcherAnalyses.map((a) => {
              const isActive = activeAnalysis?.floor.id === a.floor.id;
              return (
                <button
                  key={a.floor.id}
                  type="button"
                  onClick={() => {
                    setActiveFloorId(a.floor.id);
                    setSelectedMarkerPop(null);
                  }}
                  className={`shrink-0 px-2.5 py-1.5 rounded-xl border text-xs font-bold transition flex items-center gap-1.5 ${
                    isActive
                      ? 'bg-emerald-500/20 border-emerald-400 text-white shadow'
                      : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-600'
                  }`}
                >
                  <span>{a.floor.is_standard ? '標準層' : a.floor.name}</span>
                  <span className="text-[10px] font-mono text-slate-400">
                    ×{a.effectiveMult}
                  </span>
                  {a.mountedCount === 0 ? (
                    <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 text-[9.5px]">
                      無此編號
                    </span>
                  ) : (
                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[9.5px] font-mono">
                      {a.mountedCount}點
                    </span>
                  )}
                  {a.anomalyCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[9.5px] font-mono">
                      異常{a.anomalyCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Single Active Floor Map (Reuses FloorPlanTab directly for sharp vector basemap + pinch-zoom + pan + CAD layers) */}
        <div className="flex-1 min-h-0 overflow-y-auto p-2.5 sm:p-3 space-y-2">
          {activeAnalysis && hotspotConfig && (
            <>
              <FloorPlanTab
                key={activeAnalysis.floor.id}
                floor={activeAnalysis.floor}
                allFloors={[standardFloor, ...nonStandardFloors]}
                unitsList={unitsList}
                scheduleDict={scheduleDict}
                billingItems={billingItems}
                customCategories={customCategories}
                allCategories={allCategories}
                spaceBases={computed.space_bases}
                onUpdateFloor={(updater) =>
                  onUpdateFloor?.(activeAnalysis.floor.id, updater)
                }
                onAddUnit={() => {}}
                hotspotConfig={hotspotConfig}
              />

              {/* Collapsible Mounted Code Chips */}
              <div className="rounded-xl border border-slate-800 bg-slate-950/90 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setChipsExpanded((v) => !v)}
                  className="w-full px-3 py-2 flex items-center justify-between text-xs font-bold text-slate-200 hover:bg-slate-900/70 transition"
                >
                  <span className="flex items-center gap-2">
                    <span>
                      本層（{activeAnalysis.floor.name}）已掛載編號：
                      {activeAnalysis.mountedCodeChips.length} 種 · 共{' '}
                      {activeAnalysis.mountedTotalQty} 樘
                    </span>
                    {activeAnalysis.mountedCount === 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 text-[10px]">
                        無此編號
                      </span>
                    )}
                  </span>
                  {chipsExpanded ? (
                    <ChevronUp className="w-4 h-4 text-slate-400" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-slate-400" />
                  )}
                </button>
                {chipsExpanded && (
                  <div className="px-3 pb-2.5 pt-1 border-t border-slate-800/80 flex flex-wrap gap-1.5">
                    {activeAnalysis.mountedCodeChips.length === 0 ? (
                      <span className="text-[11px] text-slate-500">
                        本層目前沒有掛載此請款工項的編號（可點擊圖面灰暗標點補掛）。
                      </span>
                    ) : (
                      activeAnalysis.mountedCodeChips.map((c) => (
                        <span
                          key={c.code}
                          className="px-2 py-0.5 rounded-lg bg-emerald-500/10 border border-emerald-500/35 text-[10.5px] font-mono text-emerald-200"
                        >
                          <strong className="text-white">{c.code}</strong> ×{c.perFloor}
                          {activeAnalysis.effectiveMult > 1
                            ? ` (×${activeAnalysis.effectiveMult}=${c.total})`
                            : ''}
                        </span>
                      ))
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </aside>

      {/* Portal Popover: Bidirectional Mount / Unmount */}
      {selectedMarkerPop &&
        typeof document !== 'undefined' &&
        createPortal(
          <>
            <div
              className="fixed inset-0 z-[70]"
              onClick={() => setSelectedMarkerPop(null)}
            />
            <div
              style={{ top: selectedMarkerPop.top, left: selectedMarkerPop.left }}
              onClick={(e) => e.stopPropagation()}
              className="fixed z-[80] w-[280px] rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl p-3.5 space-y-3 text-xs"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-mono text-sm font-extrabold text-white">
                      {selectedMarkerPop.am.normCode}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold border ${
                        selectedMarkerPop.am.isMounted
                          ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/45'
                          : 'bg-slate-800 text-slate-300 border-slate-600'
                      }`}
                    >
                      {selectedMarkerPop.am.isMounted ? '已掛載' : '未掛載'}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-400 flex items-center gap-1.5 flex-wrap">
                    <span className="inline-flex items-center gap-0.5">
                      <MapPin className="w-3 h-3" />
                      {selectedMarkerPop.floorName} · {selectedMarkerPop.am.effUnit}
                    </span>
                    <span className="font-mono">
                      {selectedMarkerPop.am.width.toFixed(2)}×{selectedMarkerPop.am.height.toFixed(2)}m
                    </span>
                  </div>
                  <span
                    className={`inline-block text-[10px] font-semibold px-1.5 py-0.5 rounded-full border ${getCategoryBadgeClass(
                      selectedMarkerPop.am.category,
                      customCategories
                    )}`}
                  >
                    {selectedMarkerPop.am.category}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedMarkerPop(null)}
                  className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Scope Toggle */}
              <div className="rounded-xl bg-slate-950 border border-slate-800 p-0.5 grid grid-cols-2 gap-1">
                <button
                  type="button"
                  onClick={() => setPopScope('code')}
                  className={`py-1.5 px-2 rounded-lg text-[10.5px] font-extrabold transition ${
                    popScope === 'code'
                      ? 'bg-sky-500 text-slate-950'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  🌐 套用全案
                </button>
                <button
                  type="button"
                  onClick={() => setPopScope('single')}
                  className={`py-1.5 px-2 rounded-lg text-[10.5px] font-extrabold transition ${
                    popScope === 'single'
                      ? 'bg-amber-400 text-slate-950'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  📍 僅此標點
                </button>
              </div>

              {!selectedMarkerPop.am.isMounted ? (
                <>
                  <div className="space-y-1.5">
                    <div className="text-[10.5px] text-slate-400 font-semibold">
                      掛載計算公式與次數
                    </div>
                    <div className="grid grid-cols-2 gap-1">
                      {(['four_sides', 'three_sides', 'area_cai', 'count'] as PerimeterMode[]).map(
                        (mode) => (
                          <button
                            key={mode}
                            type="button"
                            onClick={() => setPopMode(mode)}
                            className={`py-1 px-2 rounded-lg border text-[10.5px] font-bold transition ${
                              popMode === mode
                                ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
                                : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            {PERIMETER_MODE_SHORT_LABELS[mode]}
                          </button>
                        )
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10.5px] text-slate-400">次數：</span>
                      {[1, 2].map((mult) => (
                        <button
                          key={mult}
                          type="button"
                          onClick={() => setPopMult(mult)}
                          className={`px-2.5 py-0.5 rounded-lg border text-[11px] font-mono font-bold transition ${
                            popMult === mult
                              ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
                              : 'bg-slate-950 border-slate-800 text-slate-400'
                          }`}
                        >
                          ×{mult}
                        </button>
                      ))}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onToggleAllocation({
                        action: 'mount',
                        scope: popScope,
                        floorId: selectedMarkerPop.floorId,
                        markerId: selectedMarkerPop.am.marker.id,
                        code: selectedMarkerPop.am.marker.code,
                        billingItemId: billingItem.id,
                        billingItemName: billingItem.name,
                        perimeterMode: popMode,
                        multiplier: popMult,
                      });
                      setSelectedMarkerPop(null);
                    }}
                    className="w-full py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs inline-flex items-center justify-center gap-1 transition"
                  >
                    <Check className="w-3.5 h-3.5" />
                    掛載至此請款項目（{popScope === 'code' ? '套用全案' : '僅此標點'}）
                  </button>
                </>
              ) : (
                <>
                  {selectedMarkerPop.am.matchedAlloc && (
                    <div className="rounded-xl bg-slate-950 border border-slate-800 px-2.5 py-2 text-[11px] text-slate-300 flex items-center justify-between">
                      <span>目前公式</span>
                      <span className="font-mono font-bold text-emerald-300">
                        {PERIMETER_MODE_SHORT_LABELS[selectedMarkerPop.am.matchedAlloc.perimeterMode]} ×
                        {selectedMarkerPop.am.matchedAlloc.multiplier}
                      </span>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      onToggleAllocation({
                        action: 'unmount',
                        scope: popScope,
                        floorId: selectedMarkerPop.floorId,
                        markerId: selectedMarkerPop.am.marker.id,
                        code: selectedMarkerPop.am.marker.code,
                        billingItemId: billingItem.id,
                        billingItemName: billingItem.name,
                      });
                      setSelectedMarkerPop(null);
                    }}
                    className="w-full py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/50 text-rose-200 font-extrabold text-xs inline-flex items-center justify-center gap-1 transition"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    從此請款項目移除（{popScope === 'code' ? '套用全案' : '僅此標點'}）
                  </button>
                </>
              )}
            </div>
          </>,
          document.body
        )}
    </div>
  );
};
