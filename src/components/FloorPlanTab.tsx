import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  Hand,
  Layers,
  Maximize2,
  Minimize2,
  Minus,
  Pentagon,
  Plus,
  RotateCcw,
  Search,
  Square,
  Trash2,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  DOOR_CATEGORIES,
  type BathroomMarker,
  type ComputedSpaceBases,
  type DoorCategory,
  type FloorMarker,
  type FloorPlanData,
  type Point2D,
  type ScheduleEntry,
  type ZoneShape,
} from '../types/project';
import {
  getEffectiveBathroomUnit,
  getEffectiveMarkerSchedule,
  getEffectiveMarkerUnit,
  roundTo,
} from '../utils/calcEngine';
import {
  getPolygonCentroid,
  getUnitColor,
  isPointInPolygon,
  rectToPolygon,
} from '../utils/geometry';
import { CATEGORY_BADGE_COLORS } from './ScheduleTab';

type ToolMode = 'browse' | 'rect' | 'polygon';

interface FloorPlanTabProps {
  floor: FloorPlanData;
  unitsList: string[];
  scheduleDict: Record<string, ScheduleEntry>;
  spaceBases: ComputedSpaceBases;
  onUpdateFloor: (updater: (prev: FloorPlanData) => FloorPlanData) => void;
  onAddUnit: (unitName: string) => void;
  onChangeStdFloors?: (floors: number) => void;
  headerBadge?: string;
  onCloseModal?: () => void;
}

export const FloorPlanTab: React.FC<FloorPlanTabProps> = ({
  floor,
  unitsList,
  scheduleDict,
  spaceBases,
  onUpdateFloor,
  onAddUnit,
  onChangeStdFloors,
  headerBadge,
  onCloseModal,
}) => {
  const [toolMode, setToolMode] = useState<ToolMode>('browse');
  const [targetUnit, setTargetUnit] = useState<string>(unitsList[0] || 'A1');
  const [fullscreen, setFullscreen] = useState(false);
  const [showZones, setShowZones] = useState(true);
  const [showDeletedBaths, setShowDeletedBaths] = useState(false);

  // Add unit inline state
  const [addingUnit, setAddingUnit] = useState(false);
  const [newUnitName, setNewUnitName] = useState('');

  // Search & highlight
  const [summarySearch, setSummarySearch] = useState('');
  const [highlightedCode, setHighlightedCode] = useState<string | null>(null);

  // Selected entity for quick-edit bottom drawer
  const [selectedMarkerId, setSelectedMarkerId] = useState<string | null>(null);
  const [selectedBathId, setSelectedBathId] = useState<string | null>(null);

  // Viewport transform (pan/zoom in SVG viewBox space) with dynamic CAD scale + Y-up support
  const { bounds } = floor;
  const rawSpanX = Math.max(10, bounds.maxX - bounds.minX);
  const rawSpanY = Math.max(10, bounds.maxY - bounds.minY);
  const padX = rawSpanX * 0.06;
  const padY = rawSpanY * 0.06;
  const paddedBounds = useMemo(
    () => ({
      minX: bounds.minX - padX,
      minY: bounds.minY - padY,
      maxX: bounds.maxX + padX,
      maxY: bounds.maxY + padY,
    }),
    [bounds.minX, bounds.minY, bounds.maxX, bounds.maxY, padX, padY]
  );
  const vbWidth = Math.max(10, paddedBounds.maxX - paddedBounds.minX);
  const vbHeight = Math.max(10, paddedBounds.maxY - paddedBounds.minY);
  const unitScale = Math.max(vbWidth, vbHeight) / 1000;
  const yUp = Boolean(floor.y_up);
  const toSvgY = (cadY: number) =>
    yUp ? paddedBounds.maxY - (cadY - paddedBounds.minY) : cadY;
  const toCadY = (svgY: number) =>
    yUp ? paddedBounds.maxY - svgY + paddedBounds.minY : svgY;

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<Point2D>({ x: 0, y: 0 });

  // Reset pan/zoom when switching floors or loading a new project
  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setPolyPoints([]);
    setRectDraft(null);
  }, [floor.id, bounds.minX, bounds.maxX, bounds.minY, bounds.maxY]);

  // Drawing states
  const [rectDraft, setRectDraft] = useState<{ start: Point2D; current: Point2D } | null>(null);
  const [polyPoints, setPolyPoints] = useState<Point2D[]>([]);

  // Pointer tracking for smooth touch pan & pinch zoom
  const svgRef = useRef<SVGSVGElement | null>(null);
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const gestureRef = useRef<{
    type: 'none' | 'pan' | 'pinch' | 'rect';
    startPan: Point2D;
    startZoom: number;
    startCenter: Point2D;
    startDist: number;
    moved: boolean;
  }>({
    type: 'none',
    startPan: { x: 0, y: 0 },
    startZoom: 1,
    startCenter: { x: 0, y: 0 },
    startDist: 0,
    moved: false,
  });

  // Convert client pointer coordinates to CAD world coordinates (respecting y_up)
  const clientToWorld = (clientX: number, clientY: number): Point2D => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const rect = svg.getBoundingClientRect();
    const curW = vbWidth / zoom;
    const curH = vbHeight / zoom;
    const curMinX = paddedBounds.minX + (vbWidth - curW) / 2 - pan.x;
    const curMinY = paddedBounds.minY + (vbHeight - curH) / 2 - pan.y;

    // Account for preserveAspectRatio="xMidYMid meet"
    const scaleX = rect.width / curW;
    const scaleY = rect.height / curH;
    const scale = Math.min(scaleX, scaleY);
    const renderedW = curW * scale;
    const renderedH = curH * scale;
    const offsetX = (rect.width - renderedW) / 2;
    const offsetY = (rect.height - renderedH) / 2;

    const svgX = curMinX + (clientX - rect.left - offsetX) / scale;
    const svgY = curMinY + (clientY - rect.top - offsetY) / scale;
    return { x: roundTo(svgX, 1), y: roundTo(toCadY(svgY), 1) };
  };

  // Current live candidate polygon for real-time highlighting
  const activeDraftPolygon = useMemo<Point2D[] | null>(() => {
    if (toolMode === 'rect' && rectDraft) {
      return rectToPolygon(rectDraft.start, rectDraft.current);
    }
    if (toolMode === 'polygon' && polyPoints.length >= 3) {
      return polyPoints;
    }
    return null;
  }, [toolMode, rectDraft, polyPoints]);

  // Precompute which markers & bathrooms are inside the active draft shape
  const draftHighlightIds = useMemo(() => {
    const markerIds = new Set<string>();
    const bathIds = new Set<string>();
    if (!activeDraftPolygon) return { markerIds, bathIds };
    for (const m of floor.markers) {
      if (!m.ignored && isPointInPolygon({ x: m.x, y: m.y }, activeDraftPolygon)) {
        markerIds.add(m.id);
      }
    }
    for (const b of floor.bathrooms) {
      if (!b.deleted && isPointInPolygon({ x: b.x, y: b.y }, activeDraftPolygon)) {
        bathIds.add(b.id);
      }
    }
    return { markerIds, bathIds };
  }, [activeDraftPolygon, floor.markers, floor.bathrooms]);

  const commitZonePolygon = (type: 'rect' | 'polygon', points: Point2D[]) => {
    if (points.length < 3) return;
    const newZone: ZoneShape = {
      id: `z_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      unit: targetUnit,
      type,
      points,
    };

    onUpdateFloor((prev) => ({
      ...prev,
      zones: [...prev.zones, newZone],
      // Clear stale manual overrides for items inside the newly drawn zone so the zone wins immediately
      markers: prev.markers.map((m) =>
        isPointInPolygon({ x: m.x, y: m.y }, points)
          ? { ...m, override_unit: undefined }
          : m
      ),
      bathrooms: prev.bathrooms.map((b) =>
        isPointInPolygon({ x: b.x, y: b.y }, points)
          ? { ...b, override_unit: undefined }
          : b
      ),
    }));
  };

  // Pointer handlers on SVG
  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2) {
      // Two-finger pinch zoom always works in browse mode (and cancels stray pan)
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const center = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      gestureRef.current = {
        type: 'pinch',
        startPan: { ...pan },
        startZoom: zoom,
        startCenter: center,
        startDist: Math.max(10, dist),
        moved: true,
      };
      setRectDraft(null);
      return;
    }

    if (toolMode === 'browse') {
      gestureRef.current = {
        type: 'pan',
        startPan: { ...pan },
        startZoom: zoom,
        startCenter: { x: e.clientX, y: e.clientY },
        startDist: 0,
        moved: false,
      };
    } else if (toolMode === 'rect') {
      const wPt = clientToWorld(e.clientX, e.clientY);
      gestureRef.current = {
        type: 'rect',
        startPan: { ...pan },
        startZoom: zoom,
        startCenter: { x: e.clientX, y: e.clientY },
        startDist: 0,
        moved: false,
      };
      setRectDraft({ start: wPt, current: wPt });
    } else if (toolMode === 'polygon') {
      // Tap-to-place vertex: no drag required, zero hand-shake!
      const wPt = clientToWorld(e.clientX, e.clientY);
      setPolyPoints((prev) => [...prev, wPt]);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();

    if (gestureRef.current.type === 'pinch' && pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const center = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      const ratio = dist / gestureRef.current.startDist;
      const nextZoom = Math.min(5, Math.max(0.7, gestureRef.current.startZoom * ratio));

      const curW = vbWidth / nextZoom;
      const curH = vbHeight / nextZoom;
      const scale = Math.min(rect.width / curW, rect.height / curH);
      const dx = (center.x - gestureRef.current.startCenter.x) / scale;
      const dy = (center.y - gestureRef.current.startCenter.y) / scale;

      setZoom(nextZoom);
      setPan({
        x: gestureRef.current.startPan.x + dx,
        y: gestureRef.current.startPan.y + dy,
      });
      return;
    }

    if (gestureRef.current.type === 'pan' && pointersRef.current.size === 1) {
      const distPx = Math.hypot(
        e.clientX - gestureRef.current.startCenter.x,
        e.clientY - gestureRef.current.startCenter.y
      );
      if (distPx > 6) {
        gestureRef.current.moved = true;
      }
      if (gestureRef.current.moved) {
        const curW = vbWidth / zoom;
        const curH = vbHeight / zoom;
        const scale = Math.min(rect.width / curW, rect.height / curH);
        const dx = (e.clientX - gestureRef.current.startCenter.x) / scale;
        const dy = (e.clientY - gestureRef.current.startCenter.y) / scale;
        setPan({
          x: gestureRef.current.startPan.x + dx,
          y: gestureRef.current.startPan.y + dy,
        });
      }
      return;
    }

    if (gestureRef.current.type === 'rect' && rectDraft) {
      const wPt = clientToWorld(e.clientX, e.clientY);
      gestureRef.current.moved = true;
      setRectDraft((prev) => (prev ? { ...prev, current: wPt } : null));
    }
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    pointersRef.current.delete(e.pointerId);

    if (gestureRef.current.type === 'rect' && rectDraft) {
      const w = Math.abs(rectDraft.current.x - rectDraft.start.x);
      const h = Math.abs(rectDraft.current.y - rectDraft.start.y);
      const minDrag = 12 * unitScale;
      if (w > minDrag && h > minDrag) {
        commitZonePolygon('rect', rectToPolygon(rectDraft.start, rectDraft.current));
      }
      setRectDraft(null);
    }

    if (pointersRef.current.size === 0) {
      gestureRef.current.type = 'none';
    }
  };

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.15 : 0.87;
      setZoom((z) => Math.min(5, Math.max(0.7, roundTo(z * factor, 2))));
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, []);

  const resetView = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  // Compute current SVG viewBox
  const curW = vbWidth / zoom;
  const curH = vbHeight / zoom;
  const curMinX = paddedBounds.minX + (vbWidth - curW) / 2 - pan.x;
  const curMinY = paddedBounds.minY + (vbHeight - curH) / 2 - pan.y;

  // Aggregated summary cards for bottom panel
  const summaryCards = useMemo(() => {
    const map = new Map<
      string,
      {
        code: string;
        category: DoorCategory;
        label: string;
        width: number;
        height: number;
        count: number;
        ignoredCount: number;
        units: Record<string, number>;
        singlePerimM: number;
      }
    >();

    for (const m of floor.markers) {
      const entry = scheduleDict[m.code];
      const spec = getEffectiveMarkerSchedule(m, scheduleDict);
      const effUnit = getEffectiveMarkerUnit(m, floor.zones);
      const existing = map.get(m.code);
      if (!existing) {
        map.set(m.code, {
          code: m.code,
          category: spec.category,
          label: entry?.label || '',
          width: spec.width,
          height: spec.height,
          count: m.ignored ? 0 : 1,
          ignoredCount: m.ignored ? 1 : 0,
          units: m.ignored ? {} : { [effUnit]: 1 },
          singlePerimM: roundTo(2 * (spec.width + spec.height), 2),
        });
      } else {
        if (m.ignored) {
          existing.ignoredCount += 1;
        } else {
          existing.count += 1;
          existing.units[effUnit] = (existing.units[effUnit] || 0) + 1;
        }
      }
    }

    const q = summarySearch.trim().toLowerCase();
    return Array.from(map.values())
      .filter(
        (c) =>
          !q ||
          c.code.toLowerCase().includes(q) ||
          c.category.toLowerCase().includes(q) ||
          c.label.toLowerCase().includes(q)
      )
      .sort((a, b) => a.code.localeCompare(b.code, 'zh-Hant', { numeric: true }));
  }, [floor.markers, floor.zones, scheduleDict, summarySearch]);

  const selectedMarker: FloorMarker | null = useMemo(
    () => floor.markers.find((m) => m.id === selectedMarkerId) || null,
    [floor.markers, selectedMarkerId]
  );

  const selectedBath: BathroomMarker | null = useMemo(
    () => floor.bathrooms.find((b) => b.id === selectedBathId) || null,
    [floor.bathrooms, selectedBathId]
  );

  const deletedBathsCount = useMemo(
    () => floor.bathrooms.filter((b) => b.deleted).length,
    [floor.bathrooms]
  );

  // Sanity check counts for this floor
  const activeBathsCount = floor.bathrooms.filter((b) => !b.deleted).length;
  const activeToiletDoorsCount = floor.markers.filter((m) => {
    if (m.ignored) return false;
    return getEffectiveMarkerSchedule(m, scheduleDict).category === '廁所木門';
  }).length;
  const bathParityMatch = activeBathsCount === activeToiletDoorsCount;

  const updateMarker = (markerId: string, patch: Partial<FloorMarker>) => {
    onUpdateFloor((prev) => ({
      ...prev,
      markers: prev.markers.map((m) => (m.id === markerId ? { ...m, ...patch } : m)),
    }));
  };

  const updateBath = (bathId: string, patch: Partial<BathroomMarker>) => {
    onUpdateFloor((prev) => ({
      ...prev,
      bathrooms: prev.bathrooms.map((b) => (b.id === bathId ? { ...b, ...patch } : b)),
    }));
  };

  const handleAddUnitSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newUnitName.trim().toUpperCase();
    if (!cleaned) return;
    onAddUnit(cleaned);
    setTargetUnit(cleaned);
    setNewUnitName('');
    setAddingUnit(false);
  };

  return (
    <div
      className={
        fullscreen
          ? 'fixed inset-0 z-40 bg-slate-950 flex flex-col p-2.5 sm:p-4 overflow-hidden'
          : 'space-y-3 pb-6'
      }
    >
      {/* Optional Non-Standard Modal Header */}
      {onCloseModal && (
        <div className="flex items-center justify-between bg-slate-900 border border-slate-800 rounded-2xl px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 rounded-md bg-sky-500/20 text-sky-300 text-xs font-bold">
              {headerBadge || '樓層 2D 微調'}
            </span>
            <h3 className="text-sm font-bold text-white">{floor.name}</h3>
          </div>
          <button
            onClick={onCloseModal}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Standard Floor Sanity Bar */}
      {!fullscreen && (
        <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            {/* Parity Verification Light */}
            <div
              className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-bold ${
                bathParityMatch
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                  : 'bg-amber-500/15 border-amber-500/45 text-amber-300'
              }`}
            >
              {bathParityMatch ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
              )}
              <span>
                浴廁 {activeBathsCount} 間 vs. 廁所木門 {activeToiletDoorsCount} 樘
              </span>
              <span className="text-[11px] opacity-90">
                {bathParityMatch
                  ? '核對一致'
                  : `差 ${Math.abs(activeBathsCount - activeToiletDoorsCount)}`}
              </span>
            </div>

            {/* Standard Floor Count Stepper */}
            {floor.is_standard && onChangeStdFloors && (
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-400">標準層數</span>
                <div className="flex items-center rounded-xl bg-slate-950 border border-slate-700 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => onChangeStdFloors(Math.max(1, floor.multiplier - 1))}
                    className="w-8 h-8 flex items-center justify-center text-slate-200 hover:bg-slate-800 active:bg-slate-700"
                    aria-label="減少標準層數"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <span className="px-2.5 font-mono text-sm font-extrabold text-sky-300">
                    {floor.multiplier} 層
                  </span>
                  <button
                    type="button"
                    onClick={() => onChangeStdFloors(floor.multiplier + 1)}
                    className="w-8 h-8 flex items-center justify-center text-slate-200 hover:bg-slate-800 active:bg-slate-700"
                    aria-label="增加標準層數"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Per-unit bathroom distribution pills */}
          {floor.is_standard && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              <span className="text-[11px] text-slate-500 shrink-0 mr-1">各戶浴廁：</span>
              {Object.entries(spaceBases.unit_bath_distribution).map(([unit, cnt]) => (
                <span
                  key={unit}
                  className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-950 border border-slate-800 text-[11px]"
                >
                  <span
                    className="w-2 h-2 rounded-full"
                    style={{ backgroundColor: getUnitColor(unit) }}
                  />
                  <span className="font-mono font-bold text-slate-200">{unit}</span>
                  <span className="text-cyan-300 font-semibold">{cnt}浴</span>
                </span>
              ))}
              {deletedBathsCount > 0 && (
                <button
                  type="button"
                  onClick={() => setShowDeletedBaths((v) => !v)}
                  className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-rose-500/15 border border-rose-500/35 text-[11px] text-rose-300 font-semibold"
                >
                  {showDeletedBaths ? '隱藏已刪浴廁' : `顯示已刪 (${deletedBathsCount})`}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Main Split Container (Stacked on Mobile, Adaptive 2-Col on Large Screens when not fullscreen) */}
      <div
        className={
          fullscreen
            ? 'flex-1 flex flex-col min-h-0 gap-2'
            : 'grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-start'
        }
      >
        {/* LEFT / TOP: 2D Interactive Canvas Column */}
        <div
          className={
            fullscreen
              ? 'flex-1 flex flex-col min-h-0 min-w-0 gap-2'
              : 'lg:col-span-8 flex flex-col min-w-0 gap-2.5'
          }
        >
          {/* Mode Switcher Capsule Bar */}
          <div className="rounded-2xl bg-slate-900/95 border border-slate-800 p-2 flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex p-1 rounded-xl bg-slate-950 border border-slate-800 gap-1">
              <button
                type="button"
                onClick={() => {
                  setToolMode('browse');
                  setRectDraft(null);
                  setPolyPoints([]);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition ${
                  toolMode === 'browse'
                    ? 'bg-sky-500 text-slate-950 shadow'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Hand className="w-3.5 h-3.5" />
                瀏覽點選
              </button>
              <button
                type="button"
                onClick={() => {
                  setToolMode('rect');
                  setPolyPoints([]);
                  setSelectedMarkerId(null);
                  setSelectedBathId(null);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition ${
                  toolMode === 'rect'
                    ? 'bg-amber-400 text-slate-950 shadow'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Square className="w-3.5 h-3.5" />
                矩形分戶
              </button>
              <button
                type="button"
                onClick={() => {
                  setToolMode('polygon');
                  setRectDraft(null);
                  setSelectedMarkerId(null);
                  setSelectedBathId(null);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition ${
                  toolMode === 'polygon'
                    ? 'bg-emerald-400 text-slate-950 shadow'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Pentagon className="w-3.5 h-3.5" />
                逐點多邊形
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowZones((v) => !v)}
                className={`p-2 rounded-xl border text-xs flex items-center gap-1 transition ${
                  showZones
                    ? 'bg-slate-800 border-slate-700 text-sky-300'
                    : 'bg-slate-950 border-slate-800 text-slate-500'
                }`}
                title="切換顯示分戶框"
              >
                <Layers className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">框線</span>
              </button>

              {floor.zones.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    onUpdateFloor((prev) => ({
                      ...prev,
                      zones: prev.zones.slice(0, -1),
                    }))
                  }
                  className="p-2 rounded-xl bg-slate-950 border border-slate-800 text-slate-400 hover:text-amber-300 text-xs flex items-center gap-1"
                  title="復原上一個分戶框"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                </button>
              )}

              <button
                type="button"
                onClick={() => setFullscreen((v) => !v)}
                className="px-2.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-xs font-semibold flex items-center gap-1.5"
              >
                {fullscreen ? (
                  <>
                    <Minimize2 className="w-3.5 h-3.5" />
                    退出全螢幕
                  </>
                ) : (
                  <>
                    <Maximize2 className="w-3.5 h-3.5" />
                    全螢幕
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Target Unit Picker Strip (Visible in Rect or Polygon zoning mode) */}
          {toolMode !== 'browse' && (
            <div className="rounded-2xl bg-slate-900 border border-amber-500/35 px-3 py-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-slate-300 font-semibold">
                  {toolMode === 'rect'
                    ? '⬜ 選擇目標戶別，在圖上按住拖曳拉出矩形框：'
                    : '⬠ 選擇目標戶別，在圖上「點一下放一個頂點」（免拖曳防手抖）：'}
                </span>
                {activeDraftPolygon && (
                  <span className="shrink-0 px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-bold">
                    框內 {draftHighlightIds.markerIds.size} 門窗 / {draftHighlightIds.bathIds.size} 浴廁
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                {unitsList.map((u) => {
                  const active = targetUnit === u;
                  const col = getUnitColor(u);
                  return (
                    <button
                      key={u}
                      type="button"
                      onClick={() => setTargetUnit(u)}
                      className={`shrink-0 px-3 py-1.5 rounded-xl text-xs font-bold border transition flex items-center gap-1.5 ${
                        active
                          ? 'bg-slate-100 text-slate-950 border-white shadow'
                          : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-600'
                      }`}
                    >
                      <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: col }} />
                      {u}
                    </button>
                  );
                })}

                {!addingUnit ? (
                  <button
                    type="button"
                    onClick={() => setAddingUnit(true)}
                    className="shrink-0 px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-sky-500/15 text-sky-300 border border-sky-500/35 flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    新增戶別
                  </button>
                ) : (
                  <form onSubmit={handleAddUnitSubmit} className="shrink-0 flex items-center gap-1">
                    <input
                      autoFocus
                      value={newUnitName}
                      onChange={(e) => setNewUnitName(e.target.value)}
                      placeholder="如 A8"
                      className="w-20 rounded-lg bg-slate-950 border border-sky-400 px-2 py-1 text-xs text-white focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="px-2 py-1 rounded-lg bg-sky-500 text-slate-950 text-xs font-bold"
                    >
                      加入
                    </button>
                    <button
                      type="button"
                      onClick={() => setAddingUnit(false)}
                      className="p-1 text-slate-400"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </form>
                )}
              </div>
            </div>
          )}

          {/* 2D SVG Architectural Canvas */}
          <div
            className={`relative rounded-2xl bg-[#070d19] border border-slate-800 overflow-hidden select-none ${
              fullscreen ? 'flex-1 min-h-0' : 'h-[380px] sm:h-[460px] lg:h-[560px]'
            }`}
          >
            <svg
              ref={svgRef}
              viewBox={`${curMinX} ${curMinY} ${curW} ${curH}`}
              preserveAspectRatio="xMidYMid meet"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              style={{ touchAction: 'none' }}
              className={`w-full h-full ${
                toolMode === 'browse' ? 'cursor-grab active:cursor-grabbing' : 'cursor-crosshair'
              }`}
            >
              {/* Subtle CAD Engineering Grid */}
              <defs>
                <pattern
                  id="cadGrid"
                  width={50 * unitScale}
                  height={50 * unitScale}
                  patternUnits="userSpaceOnUse"
                >
                  <path
                    d={`M ${50 * unitScale} 0 L 0 0 0 ${50 * unitScale}`}
                    fill="none"
                    stroke="rgba(51, 65, 85, 0.28)"
                    strokeWidth={0.8 * unitScale}
                  />
                </pattern>
              </defs>
              <rect
                x={paddedBounds.minX - vbWidth}
                y={paddedBounds.minY - vbHeight}
                width={vbWidth * 3}
                height={vbHeight * 3}
                fill="url(#cadGrid)"
              />

              {/* Existing Unit Zone Shapes */}
              {showZones &&
                floor.zones.map((z) => {
                  const col = getUnitColor(z.unit);
                  const centroid = getPolygonCentroid(z.points);
                  const ptsStr = z.points.map((p) => `${p.x},${toSvgY(p.y)}`).join(' ');
                  return (
                    <g key={z.id}>
                      <polygon
                        points={ptsStr}
                        fill={col}
                        fillOpacity={0.09}
                        stroke={col}
                        strokeOpacity={0.5}
                        strokeWidth={(1.6 * unitScale) / zoom}
                        strokeDasharray={`${(6 * unitScale) / zoom} ${(4 * unitScale) / zoom}`}
                      />
                      <text
                        x={centroid.x}
                        y={toSvgY(centroid.y)}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fill={col}
                        fillOpacity={0.45}
                        fontSize={(24 * unitScale) / Math.sqrt(zoom)}
                        fontWeight="800"
                        className="pointer-events-none select-none"
                      >
                        {z.unit}
                      </text>
                    </g>
                  );
                })}

              {/* Architectural Walls */}
              {floor.walls.map((w, idx) => {
                const stroke =
                  w.layer === 'balcony'
                    ? '#475569'
                    : w.layer === 'core'
                      ? '#38bdf8'
                      : w.layer === 'partition'
                        ? '#64748b'
                        : '#e2e8f0';
                const sw =
                  (w.layer === 'wall' ? 2.4 : w.layer === 'core' ? 2.0 : 1.3) * unitScale;
                return (
                  <line
                    key={idx}
                    x1={w.x1}
                    y1={toSvgY(w.y1)}
                    x2={w.x2}
                    y2={toSvgY(w.y2)}
                    stroke={stroke}
                    strokeWidth={sw}
                    strokeLinecap="round"
                    strokeDasharray={
                      w.layer === 'balcony' ? `${6 * unitScale} ${5 * unitScale}` : undefined
                    }
                    className="pointer-events-none"
                  />
                );
              })}

              {/* CAD Space Labels (if provided by desktop parser) */}
              {(floor.spaces || []).map((sp, idx) => (
                <text
                  key={`sp_${idx}`}
                  x={sp.x}
                  y={toSvgY(sp.y)}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fill="#64748b"
                  fillOpacity={0.7}
                  fontSize={(9.5 * unitScale) / Math.sqrt(zoom)}
                  fontWeight="600"
                  className="pointer-events-none select-none"
                >
                  {sp.name}
                </text>
              ))}

              {/* Live Draft Rectangle or Polygon */}
              {activeDraftPolygon && (
                <polygon
                  points={activeDraftPolygon.map((p) => `${p.x},${toSvgY(p.y)}`).join(' ')}
                  fill={getUnitColor(targetUnit)}
                  fillOpacity={0.22}
                  stroke={getUnitColor(targetUnit)}
                  strokeWidth={(2.5 * unitScale) / zoom}
                  strokeDasharray={`${(7 * unitScale) / zoom} ${(4 * unitScale) / zoom}`}
                  className="pointer-events-none"
                />
              )}

              {/* Polygon Vertices & Edges while drawing */}
              {toolMode === 'polygon' && polyPoints.length > 0 && (
                <g className="pointer-events-none">
                  {polyPoints.length >= 2 && (
                    <polyline
                      points={polyPoints.map((p) => `${p.x},${toSvgY(p.y)}`).join(' ')}
                      fill="none"
                      stroke="#34d399"
                      strokeWidth={(2.5 * unitScale) / zoom}
                    />
                  )}
                  {polyPoints.map((p, idx) => (
                    <g key={idx}>
                      <circle
                        cx={p.x}
                        cy={toSvgY(p.y)}
                        r={(7 * unitScale) / Math.sqrt(zoom)}
                        fill="#10b981"
                        stroke="#022c22"
                        strokeWidth={(2 * unitScale) / Math.sqrt(zoom)}
                      />
                      <text
                        x={p.x}
                        y={toSvgY(p.y) - (11 * unitScale) / Math.sqrt(zoom)}
                        textAnchor="middle"
                        fill="#6ee7b7"
                        fontSize={(11 * unitScale) / Math.sqrt(zoom)}
                        fontWeight="bold"
                      >
                        {idx + 1}
                      </text>
                    </g>
                  ))}
                </g>
              )}

              {/* Cyan Bathroom Markers */}
              {floor.bathrooms.map((b) => {
                if (b.deleted && !showDeletedBaths) return null;
                const effUnit = getEffectiveBathroomUnit(b, floor.zones);
                const isSelected = selectedBathId === b.id;
                const isDraftGlow = draftHighlightIds.bathIds.has(b.id);
                const scaleInv = unitScale / Math.sqrt(zoom);
                const r = (isSelected || isDraftGlow ? 16 : 13) * scaleInv;

                return (
                  <g
                    key={b.id}
                    transform={`translate(${b.x}, ${toSvgY(b.y)})`}
                    onClick={(ev) => {
                      if (toolMode !== 'browse' || gestureRef.current.moved) return;
                      ev.stopPropagation();
                      setSelectedMarkerId(null);
                      setSelectedBathId(b.id);
                    }}
                    className={toolMode === 'browse' ? 'cursor-pointer' : 'pointer-events-none'}
                  >
                    {isDraftGlow && (
                      <circle
                        r={r * 1.6}
                        fill="#22d3ee"
                        fillOpacity={0.35}
                        stroke="#67e8f9"
                        strokeWidth={1.8 * scaleInv}
                      />
                    )}
                    <rect
                      x={-r}
                      y={-r * 0.72}
                      width={r * 2}
                      height={r * 1.44}
                      rx={r * 0.45}
                      fill={b.deleted ? '#475569' : '#0891b2'}
                      fillOpacity={b.deleted ? 0.55 : 0.92}
                      stroke={isSelected ? '#ffffff' : isDraftGlow ? '#fde047' : '#67e8f9'}
                      strokeWidth={(isSelected || isDraftGlow ? 2.6 : 1.4) * scaleInv}
                    />
                    <text
                      y={1 * scaleInv}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fill="#ecfeff"
                      fontSize={9.5 * scaleInv}
                      fontWeight="800"
                      textDecoration={b.deleted ? 'line-through' : undefined}
                    >
                      {b.label}
                    </text>
                    <text
                      y={r * 1.25}
                      textAnchor="middle"
                      fill={getUnitColor(effUnit)}
                      fontSize={7.5 * scaleInv}
                      fontWeight="700"
                    >
                      {effUnit}
                    </text>
                  </g>
                );
              })}

              {/* Door & Window Markers */}
              {floor.markers.map((m) => {
                const effUnit = getEffectiveMarkerUnit(m, floor.zones);
                const unitCol = getUnitColor(effUnit);
                const isSelected = selectedMarkerId === m.id;
                const isCodeHighlighted = highlightedCode === m.code;
                const isDraftGlow = draftHighlightIds.markerIds.has(m.id);
                const scaleInv = unitScale / Math.sqrt(zoom);
                const r = (isSelected || isCodeHighlighted || isDraftGlow ? 13.5 : 10.5) * scaleInv;

                return (
                  <g
                    key={m.id}
                    transform={`translate(${m.x}, ${toSvgY(m.y)})`}
                    onClick={(ev) => {
                      if (toolMode !== 'browse' || gestureRef.current.moved) return;
                      ev.stopPropagation();
                      setSelectedBathId(null);
                      setSelectedMarkerId(m.id);
                    }}
                    className={toolMode === 'browse' ? 'cursor-pointer' : 'pointer-events-none'}
                    opacity={m.ignored ? 0.38 : 1}
                  >
                    {(isCodeHighlighted || isDraftGlow || isSelected) && (
                      <circle
                        r={r * 1.65}
                        fill={isDraftGlow ? '#fde047' : '#38bdf8'}
                        fillOpacity={0.32}
                        stroke={isDraftGlow ? '#fde047' : '#38bdf8'}
                        strokeWidth={1.6 * scaleInv}
                      />
                    )}
                    <circle
                      r={r}
                      fill={m.ignored ? '#334155' : '#0f172a'}
                      stroke={isSelected ? '#ffffff' : isDraftGlow ? '#fde047' : unitCol}
                      strokeWidth={(isSelected || isDraftGlow ? 2.8 : 2.1) * scaleInv}
                    />
                    <text
                      y={0.5 * scaleInv}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fill={m.ignored ? '#94a3b8' : '#f8fafc'}
                      fontSize={8.2 * scaleInv}
                      fontWeight="800"
                      fontFamily="monospace"
                    >
                      {m.code}
                    </text>
                  </g>
                );
              })}
            </svg>

            {/* Floating Zoom Controls (Top Right) */}
            <div className="absolute top-3 right-3 flex flex-col gap-1.5">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(5, roundTo(z * 1.25, 2)))}
                className="w-9 h-9 rounded-xl bg-slate-900/90 hover:bg-slate-800 border border-slate-700 text-slate-200 flex items-center justify-center shadow-lg"
                aria-label="放大"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.7, roundTo(z * 0.8, 2)))}
                className="w-9 h-9 rounded-xl bg-slate-900/90 hover:bg-slate-800 border border-slate-700 text-slate-200 flex items-center justify-center shadow-lg"
                aria-label="縮小"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={resetView}
                className="w-9 h-9 rounded-xl bg-slate-900/90 hover:bg-slate-800 border border-slate-700 text-slate-200 flex items-center justify-center shadow-lg"
                aria-label="重設視角"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            </div>

            {/* Mode Helper Badge (Top Left) */}
            <div className="absolute top-3 left-3 pointer-events-none flex items-center gap-1.5">
              <span className="px-2.5 py-1 rounded-lg bg-slate-950/85 border border-slate-800 text-[11px] font-semibold text-slate-300 backdrop-blur">
                {toolMode === 'browse' && '🖐️ 單指平移 · 雙指縮放 · 點選標點修改'}
                {toolMode === 'rect' && `⬜ 拖曳框選歸入「${targetUnit}」`}
                {toolMode === 'polygon' &&
                  `⬠ 點擊放頂點歸入「${targetUnit}」(${polyPoints.length} 點)`}
              </span>
            </div>

            {/* Polygon Mode Big Action Buttons (Bottom Overlay) */}
            {toolMode === 'polygon' && (
              <div className="absolute bottom-3 left-3 right-3 flex items-center justify-center gap-2 flex-wrap">
                <button
                  type="button"
                  disabled={polyPoints.length === 0}
                  onClick={() => setPolyPoints((prev) => prev.slice(0, -1))}
                  className="px-4 py-2.5 rounded-xl bg-slate-900/95 hover:bg-slate-800 disabled:opacity-40 border border-slate-700 text-slate-100 text-xs font-bold shadow-xl flex items-center gap-1.5"
                >
                  <Undo2 className="w-4 h-4 text-amber-400" />
                  復原上一點
                </button>
                <button
                  type="button"
                  disabled={polyPoints.length < 3}
                  onClick={() => {
                    commitZonePolygon('polygon', polyPoints);
                    setPolyPoints([]);
                  }}
                  className="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 text-xs font-extrabold shadow-xl flex items-center gap-1.5"
                >
                  <Check className="w-4 h-4" />
                  封閉完成（歸入 {targetUnit}）
                </button>
                <button
                  type="button"
                  disabled={polyPoints.length === 0}
                  onClick={() => setPolyPoints([])}
                  className="px-4 py-2.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 disabled:opacity-40 border border-rose-500/40 text-rose-200 text-xs font-bold shadow-xl flex items-center gap-1.5"
                >
                  <Trash2 className="w-4 h-4" />
                  清除框線
                </button>
              </div>
            )}
          </div>
        </div>

        {/* RIGHT / BOTTOM: Door & Window Summary Cards (Hidden in fullscreen mode) */}
        {!fullscreen && (
          <div className="lg:col-span-4 min-w-0 rounded-2xl bg-slate-900/90 border border-slate-800 p-3.5 space-y-3 lg:max-h-[620px] flex flex-col">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-100">本層門窗彙總明細</h3>
              {highlightedCode && (
                <button
                  type="button"
                  onClick={() => setHighlightedCode(null)}
                  className="text-[11px] text-sky-400 hover:underline"
                >
                  取消高亮 ({highlightedCode})
                </button>
              )}
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={summarySearch}
                onChange={(e) => setSummarySearch(e.target.value)}
                placeholder="依編號篩選並點擊高亮圖面..."
                className="w-full rounded-xl bg-slate-950 border border-slate-800 pl-8 pr-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
              />
            </div>

            <div className="space-y-2 overflow-y-auto pr-0.5 flex-1">
              {summaryCards.map((card) => {
                const isHl = highlightedCode === card.code;
                return (
                  <button
                    key={card.code}
                    type="button"
                    onClick={() =>
                      setHighlightedCode((prev) => (prev === card.code ? null : card.code))
                    }
                    className={`w-full text-left rounded-xl p-3 border transition ${
                      isHl
                        ? 'bg-sky-500/15 border-sky-400 shadow-md shadow-sky-950/40'
                        : 'bg-slate-950/70 border-slate-800/90 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-sm font-extrabold text-white">
                          {card.code}
                        </span>
                        <span
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                            CATEGORY_BADGE_COLORS[card.category]
                          }`}
                        >
                          {card.category}
                        </span>
                      </div>
                      <span className="text-xs font-bold text-sky-300">
                        {card.count} 樘
                        {card.ignoredCount > 0 && (
                          <span className="text-slate-500 ml-1">(-{card.ignoredCount})</span>
                        )}
                      </span>
                    </div>

                    <div className="text-[11px] text-slate-400 mt-1">
                      {card.width.toFixed(2)} × {card.height.toFixed(2)}m · 單樘周長{' '}
                      {card.singlePerimM}M
                    </div>

                    <div className="flex flex-wrap gap-1 mt-2">
                      {Object.entries(card.units)
                        .sort(([a], [b]) => a.localeCompare(b, 'zh-Hant'))
                        .map(([u, cnt]) => (
                          <span
                            key={u}
                            className="text-[10px] px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-300 font-mono"
                          >
                            {u}:{cnt}
                          </span>
                        ))}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Quick-Edit Bottom Drawer for Selected Door/Window Marker */}
      {selectedMarker && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 backdrop-blur-[2px]"
          onClick={() => setSelectedMarkerId(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl rounded-t-3xl bg-slate-900 border-t border-x border-slate-700 p-5 space-y-4 shadow-2xl safe-bottom"
          >
            {(() => {
              const effUnit = getEffectiveMarkerUnit(selectedMarker, floor.zones);
              const spec = getEffectiveMarkerSchedule(selectedMarker, scheduleDict);
              const dictEntry = scheduleDict[selectedMarker.code];
              return (
                <>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <span className="px-3 py-1 rounded-xl bg-sky-500/20 text-sky-300 font-mono text-base font-extrabold border border-sky-500/40">
                        {selectedMarker.code}
                      </span>
                      <div>
                        <div className="text-sm font-bold text-white">
                          {dictEntry?.label || '門窗標點快修'}
                        </div>
                        <div className="text-xs text-slate-400">
                          {spec.width.toFixed(2)}m × {spec.height.toFixed(2)}m · 座標 (
                          {selectedMarker.x}, {selectedMarker.y})
                        </div>
                      </div>
                    </div>
                    <button
                      onClick={() => setSelectedMarkerId(null)}
                      className="p-2 rounded-xl bg-slate-800 text-slate-400 hover:text-white"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {/* 1-Second Unit Assignment Pills */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-slate-300">所屬戶別（點一下立即改戶）</label>
                    <div className="flex flex-wrap gap-1.5">
                      {unitsList.map((u) => {
                        const active = effUnit === u;
                        return (
                          <button
                            key={u}
                            type="button"
                            onClick={() => updateMarker(selectedMarker.id, { override_unit: u })}
                            className={`px-3 py-2 rounded-xl text-xs font-bold border transition ${
                              active
                                ? 'bg-sky-500 text-slate-950 border-sky-300'
                                : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-600'
                            }`}
                          >
                            {u}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Category Override & Interior Caulk */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-xs font-semibold text-slate-300">工項分類覆寫</label>
                      <select
                        value={spec.category}
                        onChange={(e) =>
                          updateMarker(selectedMarker.id, {
                            override_category: e.target.value as DoorCategory,
                          })
                        }
                        className="w-full h-10 rounded-xl bg-slate-950 border border-slate-700 px-3 text-xs text-slate-100"
                      >
                        {DOOR_CATEGORIES.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-1">
                      <label className="text-xs font-semibold text-slate-300">室內側施作</label>
                      <button
                        type="button"
                        onClick={() =>
                          updateMarker(selectedMarker.id, {
                            override_interior_caulk: !spec.need_interior_caulk,
                          })
                        }
                        className={`w-full h-10 rounded-xl border px-3 text-xs font-bold flex items-center justify-between ${
                          spec.need_interior_caulk
                            ? 'bg-teal-500/20 border-teal-500/50 text-teal-200'
                            : 'bg-slate-950 border-slate-700 text-slate-400'
                        }`}
                      >
                        <span>{spec.need_interior_caulk ? '✓ 含室內側矽利康' : '僅外框 / 不含室內側'}</span>
                      </button>
                    </div>
                  </div>

                  {/* Ignore Toggle & Done */}
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800">
                    <button
                      type="button"
                      onClick={() =>
                        updateMarker(selectedMarker.id, { ignored: !selectedMarker.ignored })
                      }
                      className={`px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-1.5 border transition ${
                        selectedMarker.ignored
                          ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                          : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                      }`}
                    >
                      {selectedMarker.ignored ? (
                        <>
                          <Eye className="w-4 h-4" />
                          取消忽略（納入算量）
                        </>
                      ) : (
                        <>
                          <EyeOff className="w-4 h-4" />
                          標記忽略（不計入）
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => setSelectedMarkerId(null)}
                      className="px-6 py-2.5 rounded-xl bg-sky-500 text-slate-950 font-extrabold text-xs"
                    >
                      完成
                    </button>
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}

      {/* Quick-Edit Bottom Drawer for Selected Bathroom Marker */}
      {selectedBath && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 backdrop-blur-[2px]"
          onClick={() => setSelectedBathId(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl rounded-t-3xl bg-slate-900 border-t border-x border-cyan-500/40 p-5 space-y-4 shadow-2xl safe-bottom"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <span className="px-3 py-1 rounded-xl bg-cyan-500/20 text-cyan-300 font-bold text-sm border border-cyan-500/40">
                  {selectedBath.label}
                </span>
                <div>
                  <div className="text-sm font-bold text-white">浴廁標記核對</div>
                  <div className="text-xs text-cyan-300/90 mt-0.5">
                    判定依據：{selectedBath.detection_basis}
                  </div>
                </div>
              </div>
              <button
                onClick={() => setSelectedBathId(null)}
                className="p-2 rounded-xl bg-slate-800 text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-300">所屬戶別</label>
              <div className="flex flex-wrap gap-1.5">
                {unitsList.map((u) => {
                  const eff = getEffectiveBathroomUnit(selectedBath, floor.zones);
                  const active = eff === u;
                  return (
                    <button
                      key={u}
                      type="button"
                      onClick={() => updateBath(selectedBath.id, { override_unit: u })}
                      className={`px-3 py-2 rounded-xl text-xs font-bold border transition ${
                        active
                          ? 'bg-cyan-400 text-slate-950 border-cyan-200'
                          : 'bg-slate-950 text-slate-300 border-slate-800'
                      }`}
                    >
                      {u}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => {
                  updateBath(selectedBath.id, { deleted: !selectedBath.deleted });
                  setSelectedBathId(null);
                }}
                className={`flex-1 py-3 rounded-xl text-xs font-extrabold flex items-center justify-center gap-2 border transition ${
                  selectedBath.deleted
                    ? 'bg-emerald-500 text-slate-950 border-emerald-400'
                    : 'bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 border-rose-500/50'
                }`}
              >
                {selectedBath.deleted ? (
                  <>
                    <RotateCcw className="w-4 h-4" />
                    復原此浴廁標記
                  </>
                ) : (
                  <>
                    <Trash2 className="w-4 h-4" />
                    刪除此誤判浴廁
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => setSelectedBathId(null)}
                className="px-5 py-3 rounded-xl bg-slate-800 text-slate-200 font-bold text-xs"
              >
                關閉
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
