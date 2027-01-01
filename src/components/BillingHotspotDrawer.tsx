import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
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
  getEffectiveMarkerAllocations,
  inferDefaultPerimeterModeForBillingItem,
  PERIMETER_MODE_SHORT_LABELS,
} from '../utils/quoteAllocations';
import { FloorPlanTab, type FloorPlanHotspotConfig } from './FloorPlanTab';

export interface HotspotAllocationToggleParams {
  action: 'mount' | 'unmount';
  /** Strictly bounded to `floorId`:
   * - 'floor_code': all markers with matching code on this floor
   * - 'floor_slot': this specific marker slot across standard floor layers
   * - 'single': this single marker on a non-standard floor
   */
  scope: 'floor_code' | 'floor_slot' | 'single';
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
  standardFloors?: FloorPlanData[];
  nonStandardFloors: FloorPlanData[];
  scheduleDict: Record<string, ScheduleEntry>;
  unitsList: string[];
  allCategories: DoorCategory[];
  customCategories?: string[];
  onClose: () => void;
  onUpdateFloor?: (floorId: string, updater: (prev: FloorPlanData) => FloorPlanData) => void;
  onToggleAllocation: (params: HotspotAllocationToggleParams) => void;
}

interface AnalyzedMarker {
  marker: FloorMarker;
  normCode: string;
  effUnit: string;
  category: string;
  width: number;
  height: number;
  isMounted: boolean;
  matchedAlloc: QuoteAllocation | null;
}

interface FloorAnalysis {
  floor: FloorPlanData;
  effectiveMult: number;
  mountedMarkerIds: Record<string, boolean>;
  analyzedByMarkerId: Record<string, AnalyzedMarker>;
  codeMarkerCountOnFloor: Record<string, number>;
  mountedCount: number;
  mountedTotalQty: number;
  mountedCodeChips: Array<{ code: string; perFloor: number; total: number }>;
}

export const BillingHotspotDrawer: React.FC<BillingHotspotDrawerProps> = ({
  open,
  billingItem,
  billingItems,
  computed,
  standardFloor,
  standardFloors,
  nonStandardFloors,
  scheduleDict,
  unitsList,
  allCategories,
  customCategories = [],
  onClose,
  onUpdateFloor,
  onToggleAllocation,
}) => {
  const [activeFloorId, setActiveFloorId] = useState<string>(standardFloor.id);
  const [chipsExpanded, setChipsExpanded] = useState(false);
  const [selectedMarkerPop, setSelectedMarkerPop] = useState<{
    floorId: string;
    floorName: string;
    isStandard: boolean;
    effectiveMult: number;
    sameCodeCountOnFloor: number;
    am: AnalyzedMarker;
    top: number;
    left: number;
  } | null>(null);
  const [popScope, setPopScope] = useState<'floor_code' | 'floor_slot' | 'single'>('floor_code');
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

  const enabledNonStandardFloors = useMemo(
    () => nonStandardFloors.filter((fl) => fl.enabled),
    [nonStandardFloors]
  );

  const { floorAnalyses, totalMountedMarkers } = useMemo(() => {
    const stdList =
      standardFloors && standardFloors.length > 0 ? standardFloors : [standardFloor];
    const enabledStdFloors = stdList.filter((fl) => fl.enabled && fl.multiplier > 0);
    const allFloors = [...enabledStdFloors, ...enabledNonStandardFloors];
    const matchesItem = (a: QuoteAllocation) =>
      allocationMatchesBillingItem(a, billingItem);

    let totalMounted = 0;

    const analyses: FloorAnalysis[] = allFloors.map((fl) => {
      const effectiveMult = fl.is_standard
        ? enabledStdFloors.length === 1
          ? Math.max(1, computed.space_bases.standard_floors || 1)
          : Math.max(1, fl.multiplier || 1)
        : Math.max(1, fl.multiplier || 1);
      const chipCounts = new Map<string, number>();
      const codeMarkerCountOnFloor: Record<string, number> = {};
      let mountedCount = 0;

      const mountedMarkerIds: Record<string, boolean> = {};
      const analyzedByMarkerId: Record<string, AnalyzedMarker> = {};

      for (const m of fl.markers) {
        if (m.ignored) continue;
        const normCode = normalizeCode(m.code) || m.code;
        codeMarkerCountOnFloor[normCode] = (codeMarkerCountOnFloor[normCode] || 0) + 1;

        const spec = getEffectiveMarkerSchedule(m, scheduleDict, fl.id);
        const effUnit = getEffectiveMarkerUnit(m, fl.zones);
        const effRes = getEffectiveMarkerAllocations(m, scheduleDict, fl.id);
        const matchedAlloc = effRes.allocations.find(matchesItem) ?? null;
        const isMounted = Boolean(matchedAlloc);

        if (isMounted) {
          mountedCount += 1;
          chipCounts.set(normCode, (chipCounts.get(normCode) || 0) + 1);
        }

        mountedMarkerIds[m.id] = isMounted;
        analyzedByMarkerId[m.id] = {
          marker: m,
          normCode,
          effUnit,
          category: spec.category,
          width: spec.width,
          height: spec.height,
          isMounted,
          matchedAlloc,
        };
      }

      totalMounted += mountedCount * effectiveMult;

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
        mountedMarkerIds,
        analyzedByMarkerId,
        codeMarkerCountOnFloor,
        mountedCount,
        mountedTotalQty: mountedCount * effectiveMult,
        mountedCodeChips,
      };
    });

    return {
      floorAnalyses: analyses,
      totalMountedMarkers: totalMounted,
    };
  }, [
    standardFloor,
    standardFloors,
    enabledNonStandardFloors,
    scheduleDict,
    billingItem,
    computed.space_bases.standard_floors,
  ]);

  const activeAnalysis = useMemo(
    () =>
      floorAnalyses.find((a) => a.floor.id === activeFloorId) ||
      floorAnalyses[0] ||
      null,
    [floorAnalyses, activeFloorId]
  );

  // Reset scope when switching floors so previous floor's scope state never leaks
  useEffect(() => {
    setPopScope('floor_code');
    setSelectedMarkerPop(null);
  }, [activeFloorId]);

  const hotspotConfig = useMemo<FloorPlanHotspotConfig | undefined>(() => {
    if (!activeAnalysis) return undefined;
    return {
      mountedMarkerIds: activeAnalysis.mountedMarkerIds,
      onClickMarker: (marker, clientX, clientY) => {
        const am = activeAnalysis.analyzedByMarkerId[marker.id];
        if (!am) return;
        const popW = 296;
        const popH = 330;
        const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
        const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
        const left = Math.max(8, Math.min(clientX - popW / 2, vw - popW - 8));
        const top =
          clientY + 12 + popH > vh
            ? Math.max(8, clientY - popH - 12)
            : clientY + 12;
        const sameCodeCountOnFloor =
          activeAnalysis.codeMarkerCountOnFloor[am.normCode] || 1;
        setPopScope('floor_code');
        setPopMode(
          am.matchedAlloc?.perimeterMode ??
            inferDefaultPerimeterModeForBillingItem(billingItem)
        );
        setPopMult(am.matchedAlloc?.multiplier ?? 1);
        setSelectedMarkerPop({
          floorId: activeAnalysis.floor.id,
          floorName: activeAnalysis.floor.name,
          isStandard: activeAnalysis.floor.is_standard,
          effectiveMult: activeAnalysis.effectiveMult,
          sameCodeCountOnFloor,
          am,
          top,
          left,
        });
      },
    };
  }, [activeAnalysis, billingItem]);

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

        {/* Binary Legend & Floor Switcher */}
        <div className="px-3 sm:px-4 py-2 border-b border-slate-800/80 bg-slate-900/95 space-y-2 shrink-0">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-3 text-[11px] text-slate-300">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 border border-emerald-200" />
                已掛載（點擊可移除）
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-slate-800 border border-slate-500" />
                未掛載灰暗（點擊可掛載）
              </span>
            </div>
            <span className="text-[10.5px] text-slate-400">
              可雙指縮放與拖曳平移 · 修改僅作用於目前切換的圖面
            </span>
          </div>

          {/* Horizontal Floor Switcher (All floors always listed) */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {floorAnalyses.map((a) => {
              const isActive = activeAnalysis?.floor.id === a.floor.id;
              return (
                <button
                  key={a.floor.id}
                  type="button"
                  onClick={() => setActiveFloorId(a.floor.id)}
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
                allFloors={[standardFloor, ...enabledNonStandardFloors]}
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

      {/* Portal Popover: Bidirectional Mount / Unmount (Strictly Bounded to Current Floor) */}
      {selectedMarkerPop &&
        typeof document !== 'undefined' &&
        (() => {
          const {
            floorId,
            floorName,
            isStandard,
            effectiveMult,
            sameCodeCountOnFloor,
            am,
            top,
            left,
          } = selectedMarkerPop;
          const isStdMulti = isStandard && effectiveMult > 1;
          const floorCodeAffected = sameCodeCountOnFloor * effectiveMult;
          const activeScope: 'floor_code' | 'floor_slot' | 'single' =
            isStdMulti
              ? popScope === 'floor_slot'
                ? 'floor_slot'
                : 'floor_code'
              : popScope === 'single'
                ? 'single'
                : 'floor_code';

          const scopeSummaryText =
            activeScope === 'floor_code'
              ? isStdMulti
                ? `將套用至標準層內所有 ${am.normCode}（${sameCodeCountOnFloor} 處 × ${effectiveMult} 層 = ${floorCodeAffected} 個），不影響非標準層。`
                : `將套用至「${floorName}」內所有 ${am.normCode}（共 ${floorCodeAffected} 個），不影響其他樓層。`
              : activeScope === 'floor_slot'
                ? `僅套用至標準層「${am.effUnit}」此點位（對應 ${effectiveMult} 層），不影響同層其他 ${am.normCode} 與非標準層。`
                : `僅修改「${floorName}」此單一標點（${am.effUnit}，1 個）。`;

          return createPortal(
            <>
              <div
                className="fixed inset-0 z-[70]"
                onPointerDown={() => setSelectedMarkerPop(null)}
              />
              <div
                style={{ top, left }}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
                className="fixed z-[80] w-[296px] rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl p-3.5 space-y-3 text-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono text-sm font-extrabold text-white">
                        {am.normCode}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold border ${
                          am.isMounted
                            ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/45'
                            : 'bg-slate-800 text-slate-300 border-slate-600'
                        }`}
                      >
                        {am.isMounted ? '已掛載' : '未掛載'}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400 flex items-center gap-1.5 flex-wrap">
                      <span className="inline-flex items-center gap-0.5">
                        <MapPin className="w-3 h-3" />
                        {floorName} · {am.effUnit}
                      </span>
                      <span className="font-mono">
                        {am.width.toFixed(2)}×{am.height.toFixed(2)}m
                      </span>
                    </div>
                    <span
                      className={`inline-block text-[10px] font-semibold px-1.5 py-0.5 rounded-full border ${getCategoryBadgeClass(
                        am.category,
                        customCategories
                      )}`}
                    >
                      {am.category}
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

                {/* Per-Floor Dynamic Scope Selector */}
                <div className="space-y-1.5">
                  <div className="text-[10.5px] text-slate-400 font-semibold">
                    套用範圍（限目前圖層）
                  </div>
                  <div className="rounded-xl bg-slate-950 border border-slate-800 p-0.5 grid grid-cols-2 gap-1">
                    <button
                      type="button"
                      onClick={() => setPopScope('floor_code')}
                      className={`py-1.5 px-2 rounded-lg text-[10.5px] font-extrabold transition ${
                        activeScope === 'floor_code'
                          ? 'bg-sky-500 text-slate-950'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {isStdMulti ? '套用本圖層' : '套用本層'}（{floorCodeAffected} 個）
                    </button>
                    <button
                      type="button"
                      onClick={() => setPopScope(isStdMulti ? 'floor_slot' : 'single')}
                      className={`py-1.5 px-2 rounded-lg text-[10.5px] font-extrabold transition ${
                        activeScope !== 'floor_code'
                          ? 'bg-amber-400 text-slate-950'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {isStdMulti
                        ? `套用至該點位（${effectiveMult} 個）`
                        : '僅此單點（1 個）'}
                    </button>
                  </div>
                  <div className="text-[10.5px] text-slate-300 bg-slate-950/75 border border-slate-800/80 rounded-lg px-2.5 py-1.5 leading-relaxed">
                    {scopeSummaryText}
                  </div>
                </div>

                {!am.isMounted ? (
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
                          scope: activeScope,
                          floorId,
                          markerId: am.marker.id,
                          code: am.marker.code,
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
                      掛載至此工項
                    </button>
                  </>
                ) : (
                  <>
                    {am.matchedAlloc && (
                      <div className="rounded-xl bg-slate-950 border border-slate-800 px-2.5 py-2 text-[11px] text-slate-300 flex items-center justify-between">
                        <span>目前公式</span>
                        <span className="font-mono font-bold text-emerald-300">
                          {PERIMETER_MODE_SHORT_LABELS[am.matchedAlloc.perimeterMode]} ×
                          {am.matchedAlloc.multiplier}
                        </span>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        onToggleAllocation({
                          action: 'unmount',
                          scope: activeScope,
                          floorId,
                          markerId: am.marker.id,
                          code: am.marker.code,
                          billingItemId: billingItem.id,
                          billingItemName: billingItem.name,
                        });
                        setSelectedMarkerPop(null);
                      }}
                      className="w-full py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/50 text-rose-200 font-extrabold text-xs inline-flex items-center justify-center gap-1 transition"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      從此工項移除（取消掛載）
                    </button>
                  </>
                )}
              </div>
            </>,
            document.body
          );
        })()}
    </div>
  );
};
