import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Layers,
  MapPin,
  Minus,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import type {
  BillingItemConfig,
  ComputedProjectResult,
  FloorMarker,
  FloorPlanData,
  PerimeterMode,
  QuoteAllocation,
  ScheduleEntry,
} from '../types/project';
import { getEffectiveMarkerSchedule, getEffectiveMarkerUnit, roundTo } from '../utils/calcEngine';
import { renderCadBasemapToCanvas } from '../utils/cadCanvasRenderer';
import {
  computeVisibleFloorBounds,
  getInitialHiddenLayerNames,
} from '../utils/cadLayerGeometry';
import { getCategoryBadgeClass } from '../utils/categories';
import { normalizeCode } from '../utils/codeUtils';
import { computeAdaptiveLabelScale } from '../utils/labelLayout';
import {
  allocationMatchesBillingItem,
  buildDefaultAllocationsForCategory,
  getEffectiveMarkerAllocations,
  inferDefaultPerimeterModeForBillingItem,
  PERIMETER_MODE_SHORT_LABELS,
} from '../utils/quoteAllocations';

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
  customCategories?: string[];
  onClose: () => void;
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
  analyzedMarkers: AnalyzedMarker[];
  mountedCount: number;
  unmountedCount: number;
  anomalyCount: number;
  mountedTotalQty: number;
  mountedCodeChips: Array<{ code: string; perFloor: number; total: number }>;
}

const HOTSPOT_MIN_ZOOM = 1;
const HOTSPOT_MAX_ZOOM = 6;

interface FloorHotspotCardProps {
  analysis: FloorAnalysis;
  expanded: boolean;
  filterMode: 'all' | 'anomaly';
  onToggleExpand: () => void;
  onSelectMarker: (am: AnalyzedMarker, clientX: number, clientY: number) => void;
}

const FloorHotspotCard: React.FC<FloorHotspotCardProps> = ({
  analysis,
  expanded,
  filterMode,
  onToggleExpand,
  onSelectMarker,
}) => {
  const { floor, effectiveMult, analyzedMarkers, mountedCount, anomalyCount, mountedTotalQty, mountedCodeChips } =
    analysis;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [size, setSize] = useState({ width: 600, height: 320 });
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{
    active: boolean;
    pointerId: number | null;
    startX: number;
    startY: number;
    startPanX: number;
    startPanY: number;
    moved: boolean;
  }>({
    active: false,
    pointerId: null,
    startX: 0,
    startY: 0,
    startPanX: 0,
    startPanY: 0,
    moved: false,
  });

  const yUp = floor.y_up !== false;

  const orderedVisibleCadLayers = useMemo(() => {
    const layers = floor.cadLayers || [];
    if (layers.length === 0) return [];
    const hiddenSet = new Set(floor.hiddenLayers ?? getInitialHiddenLayerNames(floor));
    return layers.filter((l) => !hiddenSet.has(l.name) && l.lines.length > 0);
  }, [floor]);

  const paddedBounds = useMemo(() => {
    const visibleLayerSet = new Set(orderedVisibleCadLayers.map((l) => l.name));
    const vis = computeVisibleFloorBounds(floor, visibleLayerSet);
    const spanX = Math.max(10, vis.maxX - vis.minX);
    const spanY = Math.max(10, vis.maxY - vis.minY);
    const padX = spanX * 0.04;
    const padY = spanY * 0.04;
    return {
      minX: vis.minX - padX,
      maxX: vis.maxX + padX,
      minY: vis.minY - padY,
      maxY: vis.maxY + padY,
    };
  }, [floor, orderedVisibleCadLayers]);

  const vbWidth = Math.max(10, paddedBounds.maxX - paddedBounds.minX);
  const vbHeight = Math.max(10, paddedBounds.maxY - paddedBounds.minY);
  const baseScale = Math.min(size.width / vbWidth, size.height / vbHeight) || 1;
  const unitScale = Math.max(vbWidth, vbHeight) / 920;

  const curW = vbWidth / zoom;
  const curH = vbHeight / zoom;
  const curMinX = paddedBounds.minX + (vbWidth - curW) / 2 - pan.x;
  const curMinY = paddedBounds.minY + (vbHeight - curH) / 2 - pan.y;

  const { structuralWalls, detailWalls, legacyWalls } = useMemo(() => {
    const structural: typeof floor.walls = [];
    const detail: typeof floor.walls = [];
    const legacy: typeof floor.walls = [];
    for (const w of floor.walls) {
      if (w.layerType === 'wall') structural.push(w);
      else if (w.layerType === 'detail') detail.push(w);
      else legacy.push(w);
    }
    return { structuralWalls: structural, detailWalls: detail, legacyWalls: legacy };
  }, [floor.walls]);

  useEffect(() => {
    if (!expanded) return;
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setSize({ width: rect.width, height: rect.height });
      }
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const obs = new ResizeObserver(measure);
    obs.observe(el);
    return () => obs.disconnect();
  }, [expanded]);

  useEffect(() => {
    if (!expanded) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    renderCadBasemapToCanvas({
      canvas,
      cssWidth: size.width,
      cssHeight: size.height,
      curMinX,
      curMinY,
      curW,
      curH,
      yUp,
      paddedMinY: paddedBounds.minY,
      paddedMaxY: paddedBounds.maxY,
      hasCadLayers: (floor.cadLayers?.length ?? 0) > 0,
      orderedVisibleCadLayers,
      showDetailWalls: true,
      detailWalls,
      structuralWalls,
      legacyWalls,
    });
  }, [
    expanded,
    size,
    curMinX,
    curMinY,
    curW,
    curH,
    yUp,
    paddedBounds.minY,
    paddedBounds.maxY,
    floor.cadLayers,
    orderedVisibleCadLayers,
    detailWalls,
    structuralWalls,
    legacyWalls,
  ]);

  const toSvgY = useCallback(
    (cadY: number) => (yUp ? paddedBounds.maxY - cadY + paddedBounds.minY : cadY),
    [yUp, paddedBounds.maxY, paddedBounds.minY]
  );

  const labelScale = computeAdaptiveLabelScale(unitScale, zoom);
  const noMarkersAtAll = analyzedMarkers.length === 0;
  const noMountedInFloor = mountedCount === 0;

  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-950/90 overflow-hidden">
      {/* Floor Summary Header (always visible) */}
      <button
        type="button"
        onClick={onToggleExpand}
        className="w-full px-3 py-2.5 flex items-center justify-between gap-2 hover:bg-slate-900/70 transition text-left"
      >
        <div className="flex items-center gap-2 min-w-0 flex-wrap">
          {expanded ? (
            <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
          ) : (
            <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
          )}
          <span className="text-xs sm:text-sm font-extrabold text-white truncate">
            {floor.name}
          </span>
          {floor.is_standard && (
            <span className="px-1.5 py-0.5 rounded bg-sky-500/20 border border-sky-500/40 text-sky-300 text-[10px] font-bold">
              標準層合併 ×{effectiveMult}
            </span>
          )}
          {!floor.is_standard && (
            <span className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300 text-[10px] font-mono font-bold">
              ×{effectiveMult} 層
            </span>
          )}
          {!floor.enabled && (
            <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-500 text-[10px]">
              未啟用
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {noMarkersAtAll ? (
            <span className="px-2 py-0.5 rounded-full bg-slate-900 border border-slate-700 text-slate-400 text-[10.5px] font-semibold">
              無此編號
            </span>
          ) : noMountedInFloor ? (
            <span className="px-2 py-0.5 rounded-full bg-slate-900 border border-slate-700 text-slate-400 text-[10.5px] font-semibold">
              無此編號（本層未掛載）
            </span>
          ) : (
            <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-[10.5px] font-bold font-mono">
              已掛載 {mountedCount} 點 · {mountedTotalQty} 樘
            </span>
          )}
          {anomalyCount > 0 && (
            <span className="px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-500/45 text-amber-300 text-[10.5px] font-bold">
              異常 {anomalyCount}
            </span>
          )}
        </div>
      </button>

      {/* Lazy-rendered Floor Map & Chips */}
      {expanded && (
        <div className="border-t border-slate-800/80 p-2.5 space-y-2">
          {/* Zoom Controls */}
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="text-slate-400">
              點擊亮色或灰暗標點可直接掛載／移除 · 可拖曳平移
            </span>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(HOTSPOT_MIN_ZOOM, roundTo(z / 1.35, 2)))}
                className="p-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200"
                title="縮小"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <span className="px-1.5 font-mono text-slate-300 min-w-[44px] text-center">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(HOTSPOT_MAX_ZOOM, roundTo(z * 1.35, 2)))}
                className="p-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200"
                title="放大"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                }}
                className="p-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300"
                title="重置視角"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Mini Interactive Viewport */}
          <div
            ref={containerRef}
            onPointerDown={(e) => {
              if (e.button !== 0 && e.pointerType === 'mouse') return;
              dragRef.current = {
                active: true,
                pointerId: e.pointerId,
                startX: e.clientX,
                startY: e.clientY,
                startPanX: pan.x,
                startPanY: pan.y,
                moved: false,
              };
            }}
            onPointerMove={(e) => {
              const d = dragRef.current;
              if (!d.active || d.pointerId !== e.pointerId) return;
              const dx = e.clientX - d.startX;
              const dy = e.clientY - d.startY;
              if (Math.hypot(dx, dy) > 5) d.moved = true;
              if (d.moved) {
                const effScale = baseScale * zoom;
                setPan({
                  x: d.startPanX + dx / effScale,
                  y: d.startPanY + dy / effScale,
                });
              }
            }}
            onPointerUp={(e) => {
              if (dragRef.current.pointerId === e.pointerId) {
                dragRef.current.active = false;
                dragRef.current.pointerId = null;
              }
            }}
            onPointerCancel={() => {
              dragRef.current.active = false;
              dragRef.current.pointerId = null;
            }}
            onWheel={(e) => {
              e.preventDefault();
              const factor = e.deltaY < 0 ? 1.2 : 0.84;
              setZoom((z) =>
                Math.min(HOTSPOT_MAX_ZOOM, Math.max(HOTSPOT_MIN_ZOOM, roundTo(z * factor, 2)))
              );
            }}
            style={{ touchAction: 'none' }}
            className="relative w-full h-[280px] sm:h-[340px] rounded-xl bg-slate-950 border border-slate-800 overflow-hidden select-none cursor-grab active:cursor-grabbing"
          >
            <canvas
              ref={canvasRef}
              className="absolute inset-0 w-full h-full pointer-events-none"
            />
            <svg
              viewBox={`${curMinX} ${curMinY} ${curW} ${curH}`}
              preserveAspectRatio="xMidYMid meet"
              className="absolute inset-0 w-full h-full"
            >
              {analyzedMarkers.map((am) => {
                const px = am.marker.x;
                const py = toSvgY(am.marker.y);
                const r = (am.isMounted ? 11.5 : 9.5) * labelScale;
                const isAnomaly = am.anomaly !== null;
                const dimmedOpacity =
                  filterMode === 'anomaly' && !isAnomaly ? 0.25 : am.isMounted ? 1 : 0.68;

                const fill = am.isMounted ? '#10b981' : '#1e293b';
                const stroke =
                  am.anomaly === 'missed'
                    ? '#f59e0b'
                    : am.anomaly === 'mis_mounted'
                      ? '#f43f5e'
                      : am.isMounted
                        ? '#a7f3d0'
                        : '#64748b';
                const textColor = am.isMounted ? '#022c22' : '#cbd5e1';

                return (
                  <g
                    key={am.marker.id}
                    transform={`translate(${px}, ${py})`}
                    opacity={dimmedOpacity}
                    onClick={(e) => {
                      if (dragRef.current.moved) return;
                      e.stopPropagation();
                      onSelectMarker(am, e.clientX, e.clientY);
                    }}
                    className="cursor-pointer"
                  >
                    <circle
                      r={Math.max(r * 1.25, (16 * unitScale) / Math.max(zoom, 1))}
                      fill="transparent"
                    />
                    {am.isMounted && (
                      <circle
                        r={r * 1.55}
                        fill="#10b981"
                        fillOpacity={0.22}
                        stroke="#34d399"
                        strokeWidth={1.3 * labelScale}
                      />
                    )}
                    {isAnomaly && (
                      <circle
                        r={r * 1.75}
                        fill="none"
                        stroke={am.anomaly === 'missed' ? '#f59e0b' : '#f43f5e'}
                        strokeWidth={2 * labelScale}
                        strokeDasharray={`${3 * labelScale} ${2 * labelScale}`}
                      />
                    )}
                    <circle
                      r={r}
                      fill={fill}
                      stroke={stroke}
                      strokeWidth={(am.isMounted || isAnomaly ? 2.2 : 1.5) * labelScale}
                    />
                    <text
                      y={0.5 * labelScale}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fill={textColor}
                      fontSize={7.8 * labelScale}
                      fontWeight={am.isMounted ? 800 : 600}
                      fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    >
                      {am.normCode}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>

          {/* Mounted Code Counts & Multiplier Summary */}
          {mountedCodeChips.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {mountedCodeChips.map((c) => (
                <span
                  key={c.code}
                  className="px-2 py-0.5 rounded-lg bg-emerald-500/10 border border-emerald-500/35 text-[10.5px] font-mono text-emerald-200"
                >
                  <strong className="text-white">{c.code}</strong> ×{c.perFloor}
                  {effectiveMult > 1 ? ` (×${effectiveMult}=${c.total})` : ''}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export const BillingHotspotDrawer: React.FC<BillingHotspotDrawerProps> = ({
  open,
  billingItem,
  billingItems,
  computed,
  standardFloor,
  nonStandardFloors,
  scheduleDict,
  customCategories = [],
  onClose,
  onToggleAllocation,
}) => {
  const [filterMode, setFilterMode] = useState<'all' | 'anomaly'>('all');
  const [expandedFloorIds, setExpandedFloorIds] = useState<Set<string>>(
    () => new Set([standardFloor.id])
  );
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

      const analyzedMarkers: AnalyzedMarker[] = [];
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

        analyzedMarkers.push({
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
        });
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
        analyzedMarkers,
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
  }, [standardFloor, nonStandardFloors, scheduleDict, billingItem, billingItems, computed.space_bases.standard_floors]);

  const visibleAnalyses = useMemo(() => {
    if (filterMode === 'all') return floorAnalyses;
    return floorAnalyses.filter((a) => a.anomalyCount > 0 || a.mountedCount === 0);
  }, [floorAnalyses, filterMode]);

  if (!open) return null;

  const sheet = computed.item_sheets[billingItem.id];

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/65 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <aside
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl h-full bg-slate-900 border-l border-slate-800 shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between gap-2 bg-slate-950/70">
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

        {/* Filter & Legend Bar */}
        <div className="px-4 py-2.5 border-b border-slate-800/80 bg-slate-900/90 space-y-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="inline-flex rounded-xl bg-slate-950 border border-slate-800 p-0.5">
              <button
                type="button"
                onClick={() => setFilterMode('all')}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition ${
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
                className={`px-3 py-1 rounded-lg text-xs font-bold transition inline-flex items-center gap-1 ${
                  filterMode === 'anomaly'
                    ? 'bg-amber-400 text-slate-950'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                僅異常（疑似漏掛／誤掛 {totalAnomalies}）
              </button>
            </div>
            <span className="text-[10.5px] text-slate-400">
              標準層合併 1 張 · 非標準層各自 1 張（展開即載入）
            </span>
          </div>

          <div className="flex items-center gap-3 flex-wrap text-[10.5px] text-slate-300">
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 border border-emerald-200" />
              已掛載高亮
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-full bg-slate-800 border border-slate-500" />
              未掛載灰暗（可點選補掛）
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

        {/* Scrollable Floor Cards */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-2.5">
          {visibleAnalyses.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-800 py-12 text-center text-xs text-slate-400">
              目前沒有偵測到疑似漏掛或不一致的樓層。
            </div>
          ) : (
            visibleAnalyses.map((analysis) => {
              const isExpanded = expandedFloorIds.has(analysis.floor.id);
              return (
                <FloorHotspotCard
                  key={analysis.floor.id}
                  analysis={analysis}
                  expanded={isExpanded}
                  filterMode={filterMode}
                  onToggleExpand={() => {
                    setExpandedFloorIds((prev) => {
                      const next = new Set(prev);
                      if (next.has(analysis.floor.id)) next.delete(analysis.floor.id);
                      else next.add(analysis.floor.id);
                      return next;
                    });
                  }}
                  onSelectMarker={(am, clientX, clientY) => {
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
                      floorId: analysis.floor.id,
                      floorName: analysis.floor.name,
                      am,
                      top,
                      left,
                    });
                  }}
                />
              );
            })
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
