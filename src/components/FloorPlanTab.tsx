import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  Hand,
  Layers,
  List,
  Maximize2,
  Minimize2,
  Minus,
  Pencil,
  Pentagon,
  Plus,
  PlusCircle,
  Redo2,
  RotateCcw,
  Search,
  Settings2,
  Sparkles,
  Square,
  Tag,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  DEFAULT_DOOR_CATEGORIES,
  type BathroomMarker,
  type BillingItemConfig,
  type ComputedSpaceBases,
  type DoorCategory,
  type FloorMarker,
  type FloorPlanData,
  type Point2D,
  type QuoteAllocation,
  type ScheduleEntry,
  type WallSegment,
  type ZoneShape,
} from '../types/project';
import {
  computeFloorBathStats,
  getEffectiveBathroomUnit,
  getEffectiveMarkerSchedule,
  getEffectiveMarkerUnit,
  roundTo,
} from '../utils/calcEngine';
import { ADD_CUSTOM_CATEGORY_SENTINEL } from '../utils/categories';
import {
  countCodeOccurrencesAcrossFloors,
  findScheduleEntry,
  hasMarkerLocalOverride,
  normalizeCode,
} from '../utils/codeUtils';
import {
  getPolygonCentroid,
  getUnitColor,
  isPointInPolygon,
  isPublicUnit,
  rectToPolygon,
  resolveUnitFromZones,
} from '../utils/geometry';
import { AnchoredSpeechBubble } from './AnchoredSpeechBubble';
import { FloorMatrixTable } from './FloorMatrixTable';
import { QuoteAllocationsEditor } from './QuoteAllocationsEditor';
import {
  buildDefaultAllocationsForCategory,
  getEffectiveMarkerAllocations,
  isMarkerInWetSpace,
  isScheduleEntryWetZone,
} from '../utils/quoteAllocations';
import { clearBrowserSelection, useLongPressManager } from '../utils/useLongPress';

type ToolMode = 'browse' | 'rect' | 'polygon' | 'add_marker';
type SpaceCategoryKey = 'bath' | 'kitchen' | 'living' | 'bedroom' | 'balcony' | 'public';

interface SpaceVisibilityState {
  bath: boolean;
  kitchen: boolean;
  living: boolean;
  bedroom: boolean;
  balcony: boolean;
  public: boolean;
}

const SPACE_CATEGORY_OPTIONS: { key: SpaceCategoryKey; label: string }[] = [
  { key: 'bath', label: '浴廁' },
  { key: 'kitchen', label: '廚房' },
  { key: 'living', label: '客廳' },
  { key: 'bedroom', label: '臥室' },
  { key: 'balcony', label: '陽台' },
  { key: 'public', label: '公設' },
];

function classifySpaceLabel(name: string): SpaceCategoryKey {
  const s = name.trim();
  if (/浴|廁|衛|WC|BATH|TOILET/i.test(s)) return 'bath';
  if (/廚|餐廚|KITCHEN/i.test(s)) return 'kitchen';
  if (/客廳|餐廳|起居|玄關|LIVING|DINING/i.test(s)) return 'living';
  if (/臥|房|書房|更衣|BED|ROOM/i.test(s)) return 'bedroom';
  if (/陽台|陽臺|露台|花台|工作|BALCONY/i.test(s)) return 'balcony';
  return 'public';
}

const TAN_1_DEG = Math.tan(Math.PI / 180); // ~0.017455

interface FloorPlanTabProps {
  floor: FloorPlanData;
  /** All floors (standard + non-standard) for exact full-project occurrence counts & toast feedback */
  allFloors?: FloorPlanData[];
  unitsList: string[];
  deletedUnits?: string[];
  scheduleDict: Record<string, ScheduleEntry>;
  billingItems: BillingItemConfig[];
  customCategories: string[];
  allCategories: DoorCategory[];
  spaceBases: ComputedSpaceBases;
  onUpdateFloor: (updater: (prev: FloorPlanData) => FloorPlanData) => void;
  onUpdateScheduleEntry?: (code: string, patch: Partial<ScheduleEntry>) => void;
  onAddUnit: (unitName: string) => void;
  onUpdateUnitsList?: (nextUnits: string[]) => void;
  onDeleteUnits?: (unitsToDelete: string[]) => void;
  onAddCustomCategory?: (name: string) => DoorCategory | null;
  onAddScheduleEntry?: (entry: ScheduleEntry) => void;
  onChangeStdFloors?: (floors: number) => void;
  onNotify?: (type: 'success' | 'error' | 'info', text: string) => void;
  initialHighlightCode?: string | null;
  headerBadge?: string;
  onCloseModal?: () => void;
}

export const FloorPlanTab: React.FC<FloorPlanTabProps> = ({
  floor,
  allFloors,
  unitsList,
  deletedUnits = [],
  scheduleDict,
  billingItems,
  customCategories,
  allCategories,
  spaceBases,
  onUpdateFloor,
  onUpdateScheduleEntry,
  onAddUnit,
  onUpdateUnitsList,
  onDeleteUnits,
  onAddCustomCategory,
  onAddScheduleEntry,
  onChangeStdFloors,
  onNotify,
  initialHighlightCode,
  headerBadge,
  onCloseModal,
}) => {
  const [toolMode, setToolMode] = useState<ToolMode>('browse');
  const [targetUnit, setTargetUnit] = useState<string>(unitsList[0] || 'A1');
  const [fullscreen, setFullscreen] = useState(false);
  const [showZones, setShowZones] = useState(true);
  const [showUnitBadges, setShowUnitBadges] = useState(true);
  const [leftPopover, setLeftPopover] = useState<'none' | 'spaces' | 'doors' | 'zones'>('none');
  const [labelVis, setLabelVis] = useState<SpaceVisibilityState>({
    bath: true,
    kitchen: true,
    living: true,
    bedroom: true,
    balcony: true,
    public: true,
  });
  const leftRailRef = useRef<HTMLDivElement | null>(null);

  // Manual Add-Marker Modal State
  const [addMarkerDraft, setAddMarkerDraft] = useState<{
    point: Point2D;
    code: string;
    customCode: string;
    isNewCode: boolean;
    newWidth: string;
    newHeight: string;
    newCategory: DoorCategory;
    unit: string;
    autoUnitSource: string;
  } | null>(null);
  const [highlightBaths, setHighlightBaths] = useState(false);
  const [bathAdjustOpen, setBathAdjustOpen] = useState(false);
  const [showDeletedBaths, setShowDeletedBaths] = useState(false);
  const [hiddenRowKeys, setHiddenRowKeys] = useState<Set<string>>(() => new Set());

  // Unit manager modal & manually added units tracker
  const [unitManagerOpen, setUnitManagerOpen] = useState(false);
  const [batchUnitInput, setBatchUnitInput] = useState('');
  const [manualUnits, setManualUnits] = useState<Set<string>>(() => new Set());
  const [unitMgrFeedback, setUnitMgrFeedback] = useState<string | null>(null);
  const [renamingUnit, setRenamingUnit] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  // Add unit inline state
  const [addingUnit, setAddingUnit] = useState(false);
  const [newUnitName, setNewUnitName] = useState('');

  // Search & highlight
  const [summarySearch, setSummarySearch] = useState('');
  const [highlightedCode, setHighlightedCode] = useState<string | null>(
    initialHighlightCode ?? null
  );

  useEffect(() => {
    if (initialHighlightCode) {
      setHighlightedCode(initialHighlightCode);
    }
  }, [initialHighlightCode]);

  // Selected entity for anchored speech-bubble popover or floating zone bar
  const [selectedMarkerId, setSelectedMarkerId] = useState<string | null>(null);
  const [markerEditScope, setMarkerEditScope] = useState<'code' | 'single'>('code');
  const [selectedBathId, setSelectedBathId] = useState<string | null>(null);
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>(null);
  const [anchorTick, setAnchorTick] = useState(0);
  const canvasContainerRef = useRef<HTMLDivElement | null>(null);
  const capturedPointerIdsRef = useRef<Set<number>>(new Set());

  // Quick-add custom category modal triggered from marker category dropdown
  const [newCatMarkerId, setNewCatMarkerId] = useState<string | null>(null);
  const [newCatDraft, setNewCatDraft] = useState('');

  // Multi-step Undo / Redo history stack (up to 30 steps)
  interface FloorHistorySnapshot {
    zones: ZoneShape[];
    markers: FloorMarker[];
    bathrooms: BathroomMarker[];
    bath_count_override?: number | null;
    bath_unit_overrides?: Record<string, number>;
  }
  const MAX_HISTORY = 30;
  const [undoStack, setUndoStack] = useState<FloorHistorySnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<FloorHistorySnapshot[]>([]);

  const commitFloorChange = (updater: (prev: FloorPlanData) => FloorPlanData) => {
    const snap: FloorHistorySnapshot = {
      zones: structuredClone(floor.zones),
      markers: structuredClone(floor.markers),
      bathrooms: structuredClone(floor.bathrooms),
      bath_count_override: floor.bath_count_override,
      bath_unit_overrides: floor.bath_unit_overrides
        ? { ...floor.bath_unit_overrides }
        : undefined,
    };
    setUndoStack((prev) => [...prev.slice(-(MAX_HISTORY - 1)), snap]);
    setRedoStack([]);
    onUpdateFloor(updater);
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prevSnap = undoStack[undoStack.length - 1];
    const curSnap: FloorHistorySnapshot = {
      zones: structuredClone(floor.zones),
      markers: structuredClone(floor.markers),
      bathrooms: structuredClone(floor.bathrooms),
      bath_count_override: floor.bath_count_override,
      bath_unit_overrides: floor.bath_unit_overrides
        ? { ...floor.bath_unit_overrides }
        : undefined,
    };
    setUndoStack((prev) => prev.slice(0, -1));
    setRedoStack((prev) => [...prev.slice(-(MAX_HISTORY - 1)), curSnap]);
    setSelectedZoneId(null);
    onUpdateFloor((prev) => ({
      ...prev,
      zones: prevSnap.zones,
      markers: prevSnap.markers,
      bathrooms: prevSnap.bathrooms,
      bath_count_override: prevSnap.bath_count_override,
      bath_unit_overrides: prevSnap.bath_unit_overrides,
    }));
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const nextSnap = redoStack[redoStack.length - 1];
    const curSnap: FloorHistorySnapshot = {
      zones: structuredClone(floor.zones),
      markers: structuredClone(floor.markers),
      bathrooms: structuredClone(floor.bathrooms),
      bath_count_override: floor.bath_count_override,
      bath_unit_overrides: floor.bath_unit_overrides
        ? { ...floor.bath_unit_overrides }
        : undefined,
    };
    setRedoStack((prev) => prev.slice(0, -1));
    setUndoStack((prev) => [...prev.slice(-(MAX_HISTORY - 1)), curSnap]);
    setSelectedZoneId(null);
    onUpdateFloor((prev) => ({
      ...prev,
      zones: nextSnap.zones,
      markers: nextSnap.markers,
      bathrooms: nextSnap.bathrooms,
      bath_count_override: nextSnap.bath_count_override,
      bath_unit_overrides: nextSnap.bath_unit_overrides,
    }));
  };

  // Keyboard shortcuts: Ctrl+Z (Undo) / Ctrl+Y or Ctrl+Shift+Z (Redo)
  const undoRef = useRef(handleUndo);
  const redoRef = useRef(handleRedo);
  undoRef.current = handleUndo;
  redoRef.current = handleRedo;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        e.preventDefault();
        undoRef.current();
      } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
        e.preventDefault();
        redoRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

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

  // Reset pan/zoom, visibility & history when switching floors or loading a new project
  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setPolyPoints([]);
    setRectDraft(null);
    setSelectedZoneId(null);
    setHiddenRowKeys(new Set());
    setUndoStack([]);
    setRedoStack([]);
  }, [floor.id, bounds.minX, bounds.maxX, bounds.minY, bounds.maxY]);

  const toggleRowVisibility = (rowKey: string) => {
    setHiddenRowKeys((prev) => {
      const next = new Set(prev);
      if (next.has(rowKey)) next.delete(rowKey);
      else next.add(rowKey);
      return next;
    });
  };

  const toggleCategoryVisibility = (rowKeys: string[], showAll: boolean) => {
    setHiddenRowKeys((prev) => {
      const next = new Set(prev);
      for (const k of rowKeys) {
        if (showAll) next.delete(k);
        else next.add(k);
      }
      return next;
    });
  };

  // Drawing states
  const [rectDraft, setRectDraft] = useState<{ start: Point2D; current: Point2D } | null>(null);
  const [polyPoints, setPolyPoints] = useState<Point2D[]>([]);

  // Pointer tracking for smooth touch pan, pinch zoom, and multi-touch tap guard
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

  // Strict single-finger tap tracker for polygon & add_marker modes (prevents pinch-zoom accidental vertices)
  const tapGuardRef = useRef<{
    activePointerId: number | null;
    startX: number;
    startY: number;
    startTime: number;
    maxTouches: number;
    maxMoveDist: number;
    multiTouchGuard: boolean;
  }>({
    activePointerId: null,
    startX: 0,
    startY: 0,
    startTime: 0,
    maxTouches: 0,
    maxMoveDist: 0,
    multiTouchGuard: false,
  });

  const resetTapGuard = () => {
    tapGuardRef.current = {
      activePointerId: null,
      startX: 0,
      startY: 0,
      startTime: 0,
      maxTouches: 0,
      maxMoveDist: 0,
      multiTouchGuard: false,
    };
  };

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

    commitFloorChange((prev) => ({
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

  const handleDeleteZone = (zoneId: string) => {
    const targetZone = floor.zones.find((z) => z.id === zoneId);
    if (!targetZone) return;
    if (selectedZoneId === zoneId) setSelectedZoneId(null);

    commitFloorChange((prev) => ({
      ...prev,
      zones: prev.zones.filter((z) => z.id !== zoneId),
      // Restore markers & baths whose override matched the deleted zone so they revert to remaining zones or initial CAD unit
      markers: prev.markers.map((m) =>
        m.override_unit === targetZone.unit &&
        isPointInPolygon({ x: m.x, y: m.y }, targetZone.points)
          ? { ...m, override_unit: undefined }
          : m
      ),
      bathrooms: prev.bathrooms.map((b) =>
        b.override_unit === targetZone.unit &&
        isPointInPolygon({ x: b.x, y: b.y }, targetZone.points)
          ? { ...b, override_unit: undefined }
          : b
      ),
    }));
  };

  const handleChangeZoneUnit = (zoneId: string, nextUnit: string) => {
    const targetZone = floor.zones.find((z) => z.id === zoneId);
    if (!targetZone || targetZone.unit === nextUnit) return;

    commitFloorChange((prev) => ({
      ...prev,
      zones: prev.zones.map((z) => (z.id === zoneId ? { ...z, unit: nextUnit } : z)),
      markers: prev.markers.map((m) =>
        isPointInPolygon({ x: m.x, y: m.y }, targetZone.points)
          ? { ...m, override_unit: undefined }
          : m
      ),
      bathrooms: prev.bathrooms.map((b) =>
        isPointInPolygon({ x: b.x, y: b.y }, targetZone.points)
          ? { ...b, override_unit: undefined }
          : b
      ),
    }));
  };

  const selectedZone = useMemo(
    () => floor.zones.find((z) => z.id === selectedZoneId) || null,
    [floor.zones, selectedZoneId]
  );

  // Close any open Left Rail popover when clicking outside
  useEffect(() => {
    if (leftPopover === 'none') return;
    const onDocPointerDown = (ev: PointerEvent) => {
      if (
        leftRailRef.current &&
        !leftRailRef.current.contains(ev.target as Node)
      ) {
        setLeftPopover('none');
      }
    };
    document.addEventListener('pointerdown', onDocPointerDown);
    return () => document.removeEventListener('pointerdown', onDocPointerDown);
  }, [leftPopover]);

  const sortedScheduleCodes = useMemo(
    () =>
      Object.values(scheduleDict).sort((a, b) =>
        a.code.localeCompare(b.code, 'zh-Hant', { numeric: true })
      ),
    [scheduleDict]
  );

  const detectUnitAtPoint = (pt: Point2D): { unit: string; source: string } => {
    const insideZone = resolveUnitFromZones(pt, floor.zones);
    if (insideZone) {
      return { unit: insideZone, source: '分戶框自動偵測' };
    }
    let bestUnit: string | null = null;
    let bestDist = Infinity;
    for (const m of floor.markers) {
      const d = Math.hypot(m.x - pt.x, m.y - pt.y);
      if (d < bestDist) {
        bestDist = d;
        bestUnit = getEffectiveMarkerUnit(m, floor.zones);
      }
    }
    for (const b of floor.bathrooms) {
      if (b.deleted) continue;
      const d = Math.hypot(b.x - pt.x, b.y - pt.y);
      if (d < bestDist) {
        bestDist = d;
        bestUnit = getEffectiveBathroomUnit(b, floor.zones);
      }
    }
    if (bestUnit) {
      return { unit: bestUnit, source: '鄰近戶別推算' };
    }
    return { unit: unitsList[0] || '公設/梯廳', source: '預設戶別' };
  };

  const handleConfirmAddMarker = (e: React.FormEvent) => {
    e.preventDefault();
    if (!addMarkerDraft) return;
    const finalCode = (
      addMarkerDraft.isNewCode ? addMarkerDraft.customCode : addMarkerDraft.code
    )
      .trim()
      .toUpperCase();
    if (!finalCode) return;

    // Register new code in schedule dictionary if not yet present
    if (!findScheduleEntry(scheduleDict, finalCode) && onAddScheduleEntry) {
      onAddScheduleEntry({
        code: finalCode,
        label: `${addMarkerDraft.newCategory}（手動補點）`,
        width: Math.max(0.1, parseFloat(addMarkerDraft.newWidth) || 0.9),
        height: Math.max(0.1, parseFloat(addMarkerDraft.newHeight) || 2.1),
        category: addMarkerDraft.newCategory,
        need_interior_caulk:
          addMarkerDraft.newCategory === '鋁門窗' ||
          addMarkerDraft.newCategory === '廁所木門' ||
          addMarkerDraft.newCategory === '工作陽台三合一門',
      });
    }

    const newMarker: FloorMarker = {
      id: `m_manual_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      code: finalCode,
      x: roundTo(addMarkerDraft.point.x, 1),
      y: roundTo(addMarkerDraft.point.y, 1),
      unit: addMarkerDraft.unit,
      override_unit: addMarkerDraft.unit,
      note: '手動補點',
    };

    commitFloorChange((prev) => ({
      ...prev,
      markers: [...prev.markers, newMarker],
    }));
    setAddMarkerDraft(null);
  };

  // Unified hard reset for all 2D canvas pointer/touch/drag/pinch states (prevents ghost-pointer lockup!)
  const resetCanvasInteractionState = useCallback(() => {
    const svg = svgRef.current;
    if (svg) {
      for (const pid of capturedPointerIdsRef.current) {
        try {
          if (typeof svg.hasPointerCapture === 'function' && svg.hasPointerCapture(pid)) {
            svg.releasePointerCapture(pid);
          }
        } catch {
          // ignore
        }
      }
    }
    capturedPointerIdsRef.current.clear();
    pointersRef.current.clear();
    gestureRef.current = {
      type: 'none',
      startPan: { x: 0, y: 0 },
      startZoom: 1,
      startCenter: { x: 0, y: 0 },
      startDist: 1,
      moved: false,
    };
    resetTapGuard();
    setRectDraft(null);
    clearBrowserSelection();
  }, []);

  // Global window pointer/touch/blur safety net: prevents ghost pointers if finger lifts outside SVG or over popover
  useEffect(() => {
    const onWinPointerEnd = (e: PointerEvent) => {
      const svg = svgRef.current;
      if (capturedPointerIdsRef.current.has(e.pointerId)) {
        capturedPointerIdsRef.current.delete(e.pointerId);
        try {
          if (svg && typeof svg.hasPointerCapture === 'function' && svg.hasPointerCapture(e.pointerId)) {
            svg.releasePointerCapture(e.pointerId);
          }
        } catch {
          // ignore
        }
      }
      if (pointersRef.current.has(e.pointerId)) {
        pointersRef.current.delete(e.pointerId);
        if (pointersRef.current.size === 0) {
          gestureRef.current.type = 'none';
          gestureRef.current.moved = false;
          resetTapGuard();
          setRectDraft(null);
        }
      }
    };

    const onWinTouchEnd = (e: TouchEvent) => {
      if (e.touches.length === 0) {
        pointersRef.current.clear();
        capturedPointerIdsRef.current.clear();
        gestureRef.current.type = 'none';
        gestureRef.current.moved = false;
        resetTapGuard();
        setRectDraft(null);
      }
    };

    const onWinBlur = () => {
      resetCanvasInteractionState();
    };

    window.addEventListener('pointerup', onWinPointerEnd, { passive: true });
    window.addEventListener('pointercancel', onWinPointerEnd, { passive: true });
    window.addEventListener('touchend', onWinTouchEnd, { passive: true });
    window.addEventListener('touchcancel', onWinTouchEnd, { passive: true });
    window.addEventListener('blur', onWinBlur);

    return () => {
      window.removeEventListener('pointerup', onWinPointerEnd);
      window.removeEventListener('pointercancel', onWinPointerEnd);
      window.removeEventListener('touchend', onWinTouchEnd);
      window.removeEventListener('touchcancel', onWinTouchEnd);
      window.removeEventListener('blur', onWinBlur);
    };
  }, [resetCanvasInteractionState]);

  // Block native selectstart / contextmenu on 2D canvas container for Android Chrome long-press hygiene
  useEffect(() => {
    const el = canvasContainerRef.current;
    if (!el) return;
    const blockSelect = (e: Event) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      e.preventDefault();
    };
    el.addEventListener('selectstart', blockSelect);
    el.addEventListener('contextmenu', blockSelect);
    return () => {
      el.removeEventListener('selectstart', blockSelect);
      el.removeEventListener('contextmenu', blockSelect);
    };
  }, []);

  // Keep anchored speech-bubble coordinates synced on page scroll / resize while open
  useEffect(() => {
    if (!selectedMarkerId) return;
    const bump = () => setAnchorTick((t) => t + 1);
    window.addEventListener('scroll', bump, { passive: true, capture: true });
    window.addEventListener('resize', bump);
    return () => {
      window.removeEventListener('scroll', bump, true);
      window.removeEventListener('resize', bump);
    };
  }, [selectedMarkerId]);

  // Native touch guard: arm multi-touch protection immediately if 2+ fingers touch the screen
  const handleTouchStartOrMove = (e: React.TouchEvent<SVGSVGElement>) => {
    if (e.touches.length >= 2) {
      tapGuardRef.current.multiTouchGuard = true;
      tapGuardRef.current.maxTouches = Math.max(
        tapGuardRef.current.maxTouches,
        e.touches.length
      );
      tapGuardRef.current.activePointerId = null;
      setRectDraft(null);
    }
  };

  const handleTouchEnd = (e: React.TouchEvent<SVGSVGElement>) => {
    if (e.touches.length === 0) {
      pointersRef.current.clear();
      gestureRef.current.type = 'none';
      resetTapGuard();
    }
  };

  const handleTouchCancel = () => {
    resetCanvasInteractionState();
  };

  // Pointer handlers on SVG (only capture pointer during active drag/rect so clicks on child <g> markers/baths/zones always fire!)
  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size >= 2) {
      // Immediately enter multi-touch protection: forbid polygon/add_marker placement until ALL fingers lift!
      tapGuardRef.current.multiTouchGuard = true;
      tapGuardRef.current.maxTouches = Math.max(
        tapGuardRef.current.maxTouches,
        pointersRef.current.size
      );
      tapGuardRef.current.activePointerId = null;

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
    } else if (toolMode === 'add_marker' || toolMode === 'polygon') {
      // NEVER place a polygon vertex or add-marker on pointerdown!
      // Record single-pointer tap candidate and validate strictly on pointerup.
      if (!tapGuardRef.current.multiTouchGuard) {
        tapGuardRef.current = {
          activePointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          startTime: performance.now(),
          maxTouches: 1,
          maxMoveDist: 0,
          multiTouchGuard: false,
        };
      }
    } else if (toolMode === 'rect') {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
        capturedPointerIdsRef.current.add(e.pointerId);
      } catch {
        // ignore
      }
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
    }
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();

    if (pointersRef.current.size >= 2) {
      tapGuardRef.current.multiTouchGuard = true;
      tapGuardRef.current.maxTouches = Math.max(
        tapGuardRef.current.maxTouches,
        pointersRef.current.size
      );
      tapGuardRef.current.activePointerId = null;
    }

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

    if (
      (toolMode === 'polygon' || toolMode === 'add_marker') &&
      tapGuardRef.current.activePointerId === e.pointerId
    ) {
      const moveDist = Math.hypot(
        e.clientX - tapGuardRef.current.startX,
        e.clientY - tapGuardRef.current.startY
      );
      if (moveDist > tapGuardRef.current.maxMoveDist) {
        tapGuardRef.current.maxMoveDist = moveDist;
      }
      return;
    }

    if (gestureRef.current.type === 'pan' && pointersRef.current.size === 1) {
      const distPx = Math.hypot(
        e.clientX - gestureRef.current.startCenter.x,
        e.clientY - gestureRef.current.startCenter.y
      );
      if (distPx > 6 && !gestureRef.current.moved) {
        gestureRef.current.moved = true;
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
          capturedPointerIdsRef.current.add(e.pointerId);
        } catch {
          // ignore
        }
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
    } else if (
      (toolMode === 'polygon' || toolMode === 'add_marker') &&
      pointersRef.current.size === 0
    ) {
      const tg = tapGuardRef.current;
      const finalMoveDist = Math.max(
        tg.maxMoveDist,
        Math.hypot(e.clientX - tg.startX, e.clientY - tg.startY)
      );
      const elapsedMs = performance.now() - tg.startTime;

      // Strict 3-condition validation: maxTouches === 1 (never multi-touch), movement < 8px, press < 350ms
      const isCleanSingleTap =
        !tg.multiTouchGuard &&
        tg.maxTouches === 1 &&
        tg.activePointerId === e.pointerId &&
        finalMoveDist < 8 &&
        elapsedMs < 350;

      if (isCleanSingleTap) {
        const wPt = clientToWorld(e.clientX, e.clientY);
        if (toolMode === 'polygon') {
          setPolyPoints((prev) => [...prev, wPt]);
        } else if (toolMode === 'add_marker') {
          const detected = detectUnitAtPoint(wPt);
          const defaultCode =
            sortedScheduleCodes.find((s) => s.code === 'D3')?.code ||
            sortedScheduleCodes[0]?.code ||
            'D3';
          setAddMarkerDraft({
            point: wPt,
            code: defaultCode,
            customCode: '',
            isNewCode: sortedScheduleCodes.length === 0,
            newWidth: '0.90',
            newHeight: '2.10',
            newCategory: '廁所木門',
            unit: detected.unit,
            autoUnitSource: detected.source,
          });
        }
      }
    }

    if (pointersRef.current.size === 0) {
      gestureRef.current.type = 'none';
      resetTapGuard();
    }
  };

  const handlePointerCancel = () => {
    resetCanvasInteractionState();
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

  // Compute current SVG viewBox
  const curW = vbWidth / zoom;
  const curH = vbHeight / zoom;
  const curMinX = paddedBounds.minX + (vbWidth - curW) / 2 - pan.x;
  const curMinY = paddedBounds.minY + (vbHeight - curH) / 2 - pan.y;

  // Convert a world CAD coordinate to live viewport pixel coordinates for AnchoredSpeechBubble
  const worldToClient = (wx: number, wy: number): { x: number; y: number } | null => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const svgY = toSvgY(wy);
    const scale = Math.min(rect.width / curW, rect.height / curH);
    const renderedW = curW * scale;
    const renderedH = curH * scale;
    const offsetX = (rect.width - renderedW) / 2;
    const offsetY = (rect.height - renderedH) / 2;
    return {
      x: rect.left + offsetX + (wx - curMinX) * scale,
      y: rect.top + offsetY + (svgY - curMinY) * scale,
    };
  };

  // Gently pan the 2D canvas so a target world point sits comfortably in view (targetRelY=0.34 leaves room below for speech bubble)
  const panToWorldPoint = (wx: number, wy: number, targetRelY = 0.34) => {
    const svgY = toSvgY(wy);
    const baseCenterX = paddedBounds.minX + vbWidth / 2;
    const baseCenterY = paddedBounds.minY + vbHeight / 2;
    const nextPanX = baseCenterX - wx;
    const nextPanY = baseCenterY - svgY + (targetRelY - 0.5) * curH;
    setPan({ x: nextPanX, y: nextPanY });
  };

  // Compute all unique category__code row keys & category groupings on this floor for Left Rail 👁️ 門窗顯示 popover
  const { allFloorRowKeys, floorDoorCategoryGroups } = useMemo(() => {
    const keys = new Set<string>();
    const byCat = new Map<DoorCategory, Set<string>>();
    for (const m of floor.markers) {
      const spec = getEffectiveMarkerSchedule(m, scheduleDict);
      const rk = `${spec.category}__${normalizeCode(m.code) || m.code}`;
      keys.add(rk);
      const set = byCat.get(spec.category) || new Set<string>();
      set.add(rk);
      byCat.set(spec.category, set);
    }

    const baseOrder: DoorCategory[] = [...DEFAULT_DOOR_CATEGORIES];
    const orderedCats: DoorCategory[] = [
      ...baseOrder,
      ...customCategories,
      ...Array.from(byCat.keys()).filter(
        (c) => !baseOrder.includes(c) && !customCategories.includes(c)
      ),
    ];

    const groups = orderedCats
      .filter((c) => (byCat.get(c)?.size ?? 0) > 0)
      .map((c) => ({
        category: c,
        rowKeys: Array.from(byCat.get(c)!),
      }));

    return { allFloorRowKeys: Array.from(keys), floorDoorCategoryGroups: groups };
  }, [floor.markers, scheduleDict, customCategories]);

  const visibleFloorDoorCount = allFloorRowKeys.filter((k) => !hiddenRowKeys.has(k)).length;

  const selectedMarker: FloorMarker | null = useMemo(
    () => floor.markers.find((m) => m.id === selectedMarkerId) || null,
    [floor.markers, selectedMarkerId]
  );

  // NOTE: Do NOT force markerEditScope to 'single' in a useEffect when a marker has local overrides!
  // Scope is set explicitly in openMarkerSpeechBubble (defaulting to 'code' = 全案套用),
  // while markers with existing local overrides show a non-blocking badge ("此處原為局部設定").

  const selectedBath: BathroomMarker | null = useMemo(
    () => floor.bathrooms.find((b) => b.id === selectedBathId) || null,
    [floor.bathrooms, selectedBathId]
  );

  const deletedBathsCount = useMemo(
    () => floor.bathrooms.filter((b) => b.deleted).length,
    [floor.bathrooms]
  );

  // Sanity check counts for this floor (respecting ignored baths & manual bath overrides)
  const floorBathStats = useMemo(
    () => computeFloorBathStats(floor, scheduleDict, unitsList),
    [floor, scheduleDict, unitsList]
  );
  const activeBathsCount = floorBathStats.bathsPerFloor;
  const activeToiletDoorsCount = floorBathStats.toiletDoorsPerFloor;
  const bathParityMatch = activeBathsCount === activeToiletDoorsCount;
  const hasManualBathOverride =
    floor.bath_count_override != null ||
    (floor.bath_unit_overrides != null && Object.keys(floor.bath_unit_overrides).length > 0);
  const detectedActiveBathsRaw = floor.bathrooms.filter((b) => !b.deleted).length;

  const updateMarker = (markerId: string, patch: Partial<FloorMarker>) => {
    commitFloorChange((prev) => ({
      ...prev,
      markers: prev.markers.map((m) => (m.id === markerId ? { ...m, ...patch } : m)),
    }));
  };

  const updateBath = (bathId: string, patch: Partial<BathroomMarker>) => {
    commitFloorChange((prev) => {
      const target = prev.bathrooms.find((b) => b.id === bathId);
      const nextUnitOverrides = prev.bath_unit_overrides
        ? { ...prev.bath_unit_overrides }
        : undefined;
      // Clear per-unit override for the affected unit so ignoring/restoring updates immediately
      if (target && nextUnitOverrides) {
        const effU = getEffectiveBathroomUnit(target, prev.zones);
        delete nextUnitOverrides[effU];
        if (patch.override_unit) delete nextUnitOverrides[patch.override_unit];
      }
      return {
        ...prev,
        bath_count_override: patch.deleted !== undefined ? null : prev.bath_count_override,
        bath_unit_overrides:
          nextUnitOverrides && Object.keys(nextUnitOverrides).length > 0
            ? nextUnitOverrides
            : undefined,
        bathrooms: prev.bathrooms.map((b) => (b.id === bathId ? { ...b, ...patch } : b)),
      };
    });
  };

  const handleSetFloorBathTotalOverride = (nextTotal: number | null) => {
    commitFloorChange((prev) => ({
      ...prev,
      bath_count_override: nextTotal == null ? null : Math.max(0, Math.round(nextTotal)),
    }));
  };

  const handleSetUnitBathOverride = (unit: string, nextCount: number) => {
    const cleanCount = Math.max(0, Math.round(nextCount));
    commitFloorChange((prev) => ({
      ...prev,
      bath_count_override: null,
      bath_unit_overrides: {
        ...(prev.bath_unit_overrides || {}),
        [unit]: cleanCount,
      },
    }));
  };

  const handleAlignBathsToToiletDoors = () => {
    const nextMap: Record<string, number> = {};
    for (const u of Object.keys(floorBathStats.unitBathDistribution)) {
      nextMap[u] = floorBathStats.toiletDoorsByUnit[u] ?? 0;
    }
    for (const [u, cnt] of Object.entries(floorBathStats.toiletDoorsByUnit)) {
      nextMap[u] = cnt;
    }
    commitFloorChange((prev) => ({
      ...prev,
      bath_count_override: null,
      bath_unit_overrides: nextMap,
    }));
  };

  const handleResetBathOverrides = () => {
    commitFloorChange((prev) => ({
      ...prev,
      bath_count_override: null,
      bath_unit_overrides: undefined,
      bathrooms: prev.bathrooms.map((b) => ({ ...b, deleted: false })),
    }));
  };

  // Filter out long structural axis/border lines (>55% span & <1° tilt) permanently for a clean plan
  const architecturalWalls = useMemo(() => {
    const walls: WallSegment[] = [];
    const threshX = rawSpanX * 0.55;
    const threshY = rawSpanY * 0.55;

    for (const w of floor.walls) {
      const dx = Math.abs(w.x2 - w.x1);
      const dy = Math.abs(w.y2 - w.y1);
      const len = Math.hypot(dx, dy);
      const isAlmostHoriz = dx > 0 && dy / dx < TAN_1_DEG && len > threshX;
      const isAlmostVert = dy > 0 && dx / dy < TAN_1_DEG && len > threshY;
      if (!isAlmostHoriz && !isAlmostVert) {
        walls.push(w);
      }
    }
    return walls;
  }, [floor.walls, rawSpanX, rawSpanY]);

  // Compute enlarged triangle unit code badges (supports floor.unit_markers AND legacy cloud saves via zones/marker centroids)
  const computedUnitBadges = useMemo(() => {
    const badges: Array<{ unit: string; x: number; y: number; isPublic: boolean }> = [];
    const seen = new Set<string>();

    if (floor.unit_markers && floor.unit_markers.length > 0) {
      for (const um of floor.unit_markers) {
        const isPub = isPublicUnit(um.unit);
        const normUnit = isPub ? '公設' : um.unit;
        const key = `${normUnit}_${Math.round(um.x)}_${Math.round(um.y)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        badges.push({ unit: normUnit, x: um.x, y: um.y, isPublic: isPub });
      }
      return badges;
    }

    // 1. Derive from drawn zone centroids first
    for (const z of floor.zones) {
      const isPub = isPublicUnit(z.unit);
      const normUnit = isPub ? '公設' : z.unit;
      if (seen.has(normUnit)) continue;
      const c = getPolygonCentroid(z.points);
      seen.add(normUnit);
      badges.push({ unit: normUnit, x: c.x, y: c.y, isPublic: isPub });
    }

    // 2. Fallback: derive centroids from markers & bathrooms for any unit without a zone (including 公設)
    const accum = new Map<string, { sumX: number; sumY: number; count: number; isPub: boolean }>();
    for (const m of floor.markers) {
      if (m.ignored) continue;
      const eff = getEffectiveMarkerUnit(m, floor.zones);
      const isPub = isPublicUnit(eff);
      const normUnit = isPub ? '公設' : eff;
      if (seen.has(normUnit)) continue;
      const prev = accum.get(normUnit) || { sumX: 0, sumY: 0, count: 0, isPub };
      prev.sumX += m.x;
      prev.sumY += m.y;
      prev.count += 1;
      accum.set(normUnit, prev);
    }
    for (const b of floor.bathrooms) {
      if (b.deleted) continue;
      const eff = getEffectiveBathroomUnit(b, floor.zones);
      const isPub = isPublicUnit(eff);
      const normUnit = isPub ? '公設' : eff;
      if (seen.has(normUnit)) continue;
      const prev = accum.get(normUnit) || { sumX: 0, sumY: 0, count: 0, isPub };
      prev.sumX += b.x;
      prev.sumY += b.y;
      prev.count += 1;
      accum.set(normUnit, prev);
    }
    for (const [unit, info] of accum.entries()) {
      if (info.count > 0) {
        badges.push({
          unit,
          x: info.sumX / info.count,
          y: info.sumY / info.count,
          isPublic: info.isPub,
        });
      }
    }

    return badges;
  }, [floor.unit_markers, floor.zones, floor.markers, floor.bathrooms]);

  const activeLabelVisCount = Object.values(labelVis).filter(Boolean).length;
  const totalLabelVisCount = Object.keys(labelVis).length;

  // Per-unit active marker & bathroom counts for smart prioritization & cleanup
  const unitStats = useMemo(() => {
    const stats: Record<string, { markers: number; baths: number }> = {};
    for (const m of floor.markers) {
      if (m.ignored) continue;
      const u = getEffectiveMarkerUnit(m, floor.zones);
      if (!stats[u]) stats[u] = { markers: 0, baths: 0 };
      stats[u].markers += 1;
    }
    for (const b of floor.bathrooms) {
      if (b.deleted) continue;
      const u = getEffectiveBathroomUnit(b, floor.zones);
      if (!stats[u]) stats[u] = { markers: 0, baths: 0 };
      stats[u].baths += 1;
    }
    return stats;
  }, [floor.markers, floor.bathrooms, floor.zones]);

  // Keep anchored speech-bubble aligned while scrolling or resizing
  useEffect(() => {
    if (!selectedMarkerId) return;
    let rafId: number | null = null;
    const onScrollOrResize = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        setAnchorTick((t) => t + 1);
      });
    };
    window.addEventListener('scroll', onScrollOrResize, { capture: true, passive: true });
    window.addEventListener('resize', onScrollOrResize, { passive: true });
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', onScrollOrResize, { capture: true });
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [selectedMarkerId]);

  const scrollCanvasIntoView = useCallback((withAnchorRefresh = false) => {
    const performScroll = (behavior: ScrollBehavior) => {
      const el = canvasContainerRef.current;
      if (!el) return;

      // 1. Check if embedded inside a scrollable modal container (e.g. NonStandardFloor modal)
      let parent: HTMLElement | null = el.parentElement;
      while (parent && parent !== document.body && parent !== document.documentElement) {
        const oy = window.getComputedStyle(parent).overflowY;
        if ((oy === 'auto' || oy === 'scroll') && parent.scrollHeight > parent.clientHeight + 4) {
          const pRect = parent.getBoundingClientRect();
          const eRect = el.getBoundingClientRect();
          const targetTop = Math.max(
            0,
            parent.scrollTop +
              (eRect.top - pRect.top) -
              Math.max(16, (parent.clientHeight - eRect.height) / 2)
          );
          parent.scrollTo({ top: targetTop, behavior });
          return;
        }
        parent = parent.parentElement;
      }

      // 2. Otherwise scroll the document viewport directly (avoids Chromium overflow-x-clip + scrollIntoView quirks)
      const rect = el.getBoundingClientRect();
      const curScrollY =
        window.scrollY ||
        window.pageYOffset ||
        document.documentElement.scrollTop ||
        document.body.scrollTop ||
        0;
      const stickyHeaderH = 104;
      const availH = Math.max(220, window.innerHeight - stickyHeaderH);
      const centeredOffset = stickyHeaderH + Math.max(8, (availH - rect.height) / 2);
      const targetTop = Math.max(0, Math.round(curScrollY + rect.top - centeredOffset));
      window.scrollTo({ top: targetTop, behavior });
    };

    // Trigger after React commits layout changes (e.g. mounting 取消高亮 badge)
    window.setTimeout(() => {
      performScroll('smooth');
      if (withAnchorRefresh) {
        setAnchorTick((t) => t + 1);
      }
    }, 30);

    // Safety retry if browser pointerup / wheel momentum cancelled the initial smooth scroll
    window.setTimeout(() => {
      const el = canvasContainerRef.current;
      if (el) {
        const r = el.getBoundingClientRect();
        if (r.top < 20 || r.top > window.innerHeight - 120) {
          performScroll('smooth');
        }
      }
      if (withAnchorRefresh) {
        setAnchorTick((t) => t + 1);
      }
    }, 260);

    if (withAnchorRefresh) {
      window.setTimeout(() => setAnchorTick((t) => t + 1), 520);
      window.setTimeout(() => setAnchorTick((t) => t + 1), 780);
    }
  }, []);

  const openMarkerSpeechBubble = (
    marker: FloorMarker,
    preferredScope?: 'code' | 'single',
    shouldScrollToCanvas = false
  ) => {
    resetCanvasInteractionState();
    setSelectedBathId(null);
    setSelectedZoneId(null);
    setHighlightedCode(marker.code);

    // Ensure the marker's category/code is visible on 2D map if it was previously hidden
    const spec = getEffectiveMarkerSchedule(marker, scheduleDict);
    const rk = `${spec.category}__${normalizeCode(marker.code) || marker.code}`;
    if (hiddenRowKeys.has(rk)) {
      setHiddenRowKeys((prev) => {
        const next = new Set(prev);
        next.delete(rk);
        return next;
      });
    }

    // Gently pan so the target marker sits nicely in upper-middle of canvas with room for the speech bubble
    panToWorldPoint(marker.x, marker.y, 0.34);

    if (shouldScrollToCanvas) {
      scrollCanvasIntoView(true);
    } else {
      window.requestAnimationFrame(() => setAnchorTick((t) => t + 1));
    }

    setSelectedMarkerId(marker.id);
    // Default to 'code' (套用全案) so users never silently edit only 1 dot; local overrides are indicated via badge
    setMarkerEditScope(preferredScope ?? 'code');
  };

  // Anti-accidental 450ms long-press (or desktop double-click) for 2D SVG markers
  const {
    pressingKey: pressingMarkerId,
    bindLongPress: bindMarkerLongPress,
    cancelLongPress: cancelMarkerLongPress,
  } = useLongPressManager<FloorMarker>(
    (m) => {
      openMarkerSpeechBubble(m, undefined, false);
    },
    { enabled: toolMode === 'browse' }
  );

  const closeMarkerSpeechBubble = useCallback(() => {
    setSelectedMarkerId(null);
    cancelMarkerLongPress();
    resetCanvasInteractionState();
  }, [cancelMarkerLongPress, resetCanvasInteractionState]);

  const handleSelectCodeFromSummary = (code: string | null) => {
    setHighlightedCode(code);
    if (!code) return;

    const targetNorm = normalizeCode(code);
    const matching = floor.markers.filter(
      (m) => normalizeCode(m.code) === targetNorm && !m.ignored
    );
    const targets =
      matching.length > 0
        ? matching
        : floor.markers.filter((m) => normalizeCode(m.code) === targetNorm);
    if (targets.length > 0) {
      // Ensure this code is visible if it was previously hidden
      const firstSpec = getEffectiveMarkerSchedule(targets[0], scheduleDict);
      const rk = `${firstSpec.category}__${targetNorm || code}`;
      if (hiddenRowKeys.has(rk)) {
        setHiddenRowKeys((prev) => {
          const next = new Set(prev);
          next.delete(rk);
          return next;
        });
      }
      const avgX = targets.reduce((s, m) => s + m.x, 0) / targets.length;
      const avgY = targets.reduce((s, m) => s + m.y, 0) / targets.length;
      panToWorldPoint(avgX, avgY, 0.5);
    }
    scrollCanvasIntoView(false);
  };

  // Prioritized units list: STRICTLY respects unitsList minus deletedUnits (never resurrects removed units!)
  const { prioritizedUnits, activeResidentialUnits, removableEmptyUnits } = useMemo(() => {
    const deletedSet = new Set<string>(deletedUnits);
    const allSet = new Set<string>(unitsList.filter((u) => !deletedSet.has(u)));
    for (const u of manualUnits) {
      if (!deletedSet.has(u)) allSet.add(u);
    }

    const activeRes: string[] = [];
    const pubUnits: string[] = [];
    const emptyRes: string[] = [];

    for (const u of allSet) {
      if (isPublicUnit(u)) {
        pubUnits.push(u);
      } else {
        const st = unitStats[u];
        const hasEntities = (st?.markers ?? 0) > 0 || (st?.baths ?? 0) > 0;
        if (hasEntities || manualUnits.has(u)) {
          activeRes.push(u);
        } else {
          emptyRes.push(u);
        }
      }
    }

    const natSort = (a: string, b: string) =>
      a.localeCompare(b, 'zh-Hant', { numeric: true });
    activeRes.sort(natSort);
    pubUnits.sort(natSort);
    emptyRes.sort(natSort);

    return {
      prioritizedUnits: [...activeRes, ...pubUnits, ...emptyRes],
      activeResidentialUnits: activeRes,
      removableEmptyUnits: emptyRes,
    };
  }, [unitsList, deletedUnits, unitStats, manualUnits]);

  // Keep targetUnit valid and synced to first prioritized residential unit when floor/units change
  useEffect(() => {
    if (!prioritizedUnits.includes(targetUnit)) {
      setTargetUnit(activeResidentialUnits[0] || prioritizedUnits[0] || 'A1');
    }
  }, [prioritizedUnits, activeResidentialUnits, targetUnit]);

  const handleBatchAddUnits = (rawInput: string) => {
    const tokens = rawInput
      .split(/[,，、;\s]+/)
      .map((t) => t.trim().toUpperCase())
      .filter((t) => t.length > 0);
    if (tokens.length === 0) return;

    const nextManual = new Set(manualUnits);
    const nextList = [...unitsList];
    const added: string[] = [];

    for (const token of tokens) {
      nextManual.add(token);
      if (!nextList.includes(token)) {
        const pubIdx = nextList.findIndex((u) => isPublicUnit(u));
        if (pubIdx >= 0) nextList.splice(pubIdx, 0, token);
        else nextList.push(token);
        added.push(token);
      }
    }

    setManualUnits(nextManual);
    if (onUpdateUnitsList) {
      onUpdateUnitsList(nextList);
    } else {
      for (const a of added) onAddUnit(a);
    }
    setTargetUnit(tokens[0]);
    setUnitMgrFeedback(
      added.length > 0
        ? `已加入戶別：${added.join('、')}`
        : `戶別 ${tokens.join('、')} 已置頂為目標戶別`
    );
  };

  const handleCleanEmptyUnits = () => {
    if (removableEmptyUnits.length === 0) {
      setUnitMgrFeedback('目前沒有需要清理的空／非住宅異常戶別');
      return;
    }
    const nextManual = new Set(manualUnits);
    for (const u of removableEmptyUnits) nextManual.delete(u);
    setManualUnits(nextManual);

    if (onDeleteUnits) {
      onDeleteUnits(removableEmptyUnits);
    } else if (onUpdateUnitsList) {
      const removeSet = new Set(removableEmptyUnits);
      onUpdateUnitsList(unitsList.filter((u) => !removeSet.has(u)));
    }
    setUnitMgrFeedback(
      `🧹 已永久清除 ${removableEmptyUnits.length} 個無門窗／異常編號（存檔後不再復現）`
    );
  };

  const handleDeleteSingleUnit = (unitToDelete: string) => {
    if (isPublicUnit(unitToDelete)) return;
    const nextManual = new Set(manualUnits);
    nextManual.delete(unitToDelete);
    setManualUnits(nextManual);

    if (onDeleteUnits) {
      onDeleteUnits([unitToDelete]);
    } else {
      const publicFallback =
        prioritizedUnits.find((u) => isPublicUnit(u)) || '公設/梯廳';

      commitFloorChange((prev) => ({
        ...prev,
        unit_markers: (prev.unit_markers || []).filter((u) => u.unit !== unitToDelete),
        markers: prev.markers.map((m) => {
          const eff = getEffectiveMarkerUnit(m, prev.zones);
          return eff === unitToDelete || m.unit === unitToDelete || m.override_unit === unitToDelete
            ? { ...m, unit: publicFallback, override_unit: publicFallback }
            : m;
        }),
        bathrooms: prev.bathrooms.map((b) => {
          const eff = getEffectiveBathroomUnit(b, prev.zones);
          return eff === unitToDelete || b.unit === unitToDelete || b.override_unit === unitToDelete
            ? { ...b, unit: publicFallback, override_unit: publicFallback }
            : b;
        }),
        zones: prev.zones.filter((z) => z.unit !== unitToDelete),
      }));

      if (onUpdateUnitsList) {
        onUpdateUnitsList(unitsList.filter((u) => u !== unitToDelete));
      }
    }
    setUnitMgrFeedback(`已永久移除戶別「${unitToDelete}」並歸入公設/梯廳`);
  };

  const handleRenameUnit = (oldName: string, rawNewName: string) => {
    const newName = rawNewName.trim().toUpperCase();
    setRenamingUnit(null);
    setRenameDraft('');
    if (!newName || newName === oldName || isPublicUnit(oldName)) return;

    const nextManual = new Set(manualUnits);
    nextManual.delete(oldName);
    nextManual.add(newName);
    setManualUnits(nextManual);

    commitFloorChange((prev) => ({
      ...prev,
      markers: prev.markers.map((m) => ({
        ...m,
        unit: m.unit === oldName ? newName : m.unit,
        override_unit: m.override_unit === oldName ? newName : m.override_unit,
      })),
      bathrooms: prev.bathrooms.map((b) => ({
        ...b,
        unit: b.unit === oldName ? newName : b.unit,
        override_unit: b.override_unit === oldName ? newName : b.override_unit,
      })),
      zones: prev.zones.map((z) => ({
        ...z,
        unit: z.unit === oldName ? newName : z.unit,
      })),
    }));

    if (onUpdateUnitsList) {
      const replaced = unitsList.map((u) => (u === oldName ? newName : u));
      const deduped = Array.from(new Set(replaced));
      if (!deduped.includes(newName)) {
        const pubIdx = deduped.findIndex((u) => isPublicUnit(u));
        if (pubIdx >= 0) deduped.splice(pubIdx, 0, newName);
        else deduped.push(newName);
      }
      onUpdateUnitsList(deduped);
    }

    if (targetUnit === oldName) setTargetUnit(newName);
    setUnitMgrFeedback(`已將戶別「${oldName}」重新命名為「${newName}」`);
  };

  const handleAddUnitSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUnitName.trim()) return;
    handleBatchAddUnits(newUnitName);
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
            <div className="flex items-center gap-2.5 flex-wrap">
              {floor.is_standard && (
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-extrabold text-white tracking-tight">標準層</h2>
                  <span className="px-2 py-0.5 rounded-lg bg-slate-950 border border-slate-800 text-xs font-semibold text-sky-300">
                    {floor.name}
                  </span>
                </div>
              )}
              {/* Clickable Parity Verification Light -> One-click enables Bath Highlight Mode */}
              <button
                type="button"
                onClick={() => {
                  setToolMode('browse');
                  setHighlightBaths((prev) => {
                    const next = !prev;
                    if (next) {
                      setLabelVis((lv) => ({ ...lv, bath: true }));
                    }
                    return next;
                  });
                }}
                title="點擊一鍵在 2D 平面圖高亮所有偵測浴廁座標"
                className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-bold transition active:scale-[0.99] ${
                  highlightBaths
                    ? 'bg-amber-400 text-slate-950 border-amber-200 shadow-lg shadow-amber-950/40'
                    : bathParityMatch
                      ? 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/40 text-emerald-300'
                      : 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-500/45 text-amber-300'
                }`}
              >
                {bathParityMatch ? (
                  <CheckCircle2
                    className={`w-4 h-4 shrink-0 ${
                      highlightBaths ? 'text-slate-950' : 'text-emerald-400'
                    }`}
                  />
                ) : (
                  <AlertTriangle
                    className={`w-4 h-4 shrink-0 ${
                      highlightBaths ? 'text-slate-950' : 'text-amber-400'
                    }`}
                  />
                )}
                <span>
                  浴廁 {activeBathsCount} 間 vs. 廁所木門 {activeToiletDoorsCount} 樘
                </span>
                <span className="text-[11px] opacity-90">
                  {bathParityMatch
                    ? '核對一致'
                    : `差 ${Math.abs(activeBathsCount - activeToiletDoorsCount)}`}
                </span>
                {hasManualBathOverride && (
                  <span
                    className={`text-[10px] px-1.5 py-0.5 rounded font-extrabold ${
                      highlightBaths
                        ? 'bg-slate-950/20 text-slate-950'
                        : 'bg-sky-500/20 text-sky-300'
                    }`}
                  >
                    已手動調整
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setBathAdjustOpen((v) => !v)}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-xs font-bold transition ${
                  bathAdjustOpen
                    ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                    : 'bg-slate-950 hover:bg-slate-800 border-slate-700 text-slate-300'
                }`}
              >
                <Pencil className="w-3.5 h-3.5 text-amber-400" />
                調整浴廁數
              </button>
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

          {/* Expandable Manual Bath Count & Per-Unit Adjuster Panel */}
          {bathAdjustOpen && (
            <div className="rounded-xl bg-slate-950/90 border border-amber-500/35 p-3 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-bold text-amber-300">
                  ✏️ 指定本層實際浴廁數（即時連動總浴廁基數與請款報價台）
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    type="button"
                    onClick={handleAlignBathsToToiletDoors}
                    className="px-3 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs transition"
                  >
                    ⚡ 以廁所木門數為準一鍵對齊（設為 {activeToiletDoorsCount} 間）
                  </button>
                  {(hasManualBathOverride || deletedBathsCount > 0) && (
                    <button
                      type="button"
                      onClick={handleResetBathOverrides}
                      className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold flex items-center gap-1"
                    >
                      <RotateCcw className="w-3 h-3" />
                      還原自動偵測
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-slate-800">
                <div className="flex items-center gap-2 text-xs text-slate-300">
                  <span>本層實際浴廁總數</span>
                  <div className="flex items-center rounded-xl bg-slate-900 border border-slate-700 overflow-hidden">
                    <button
                      type="button"
                      onClick={() => handleSetFloorBathTotalOverride(Math.max(0, activeBathsCount - 1))}
                      className="w-8 h-8 flex items-center justify-center text-slate-200 hover:bg-slate-800"
                      aria-label="減少本層實際浴廁總數"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <span className="px-3 font-mono text-sm font-extrabold text-amber-300">
                      {activeBathsCount} 間
                    </span>
                    <button
                      type="button"
                      onClick={() => handleSetFloorBathTotalOverride(activeBathsCount + 1)}
                      className="w-8 h-8 flex items-center justify-center text-slate-200 hover:bg-slate-800"
                      aria-label="增加本層實際浴廁總數"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <span className="text-[11px] text-slate-500">
                    （圖面有效標記：{detectedActiveBathsRaw} 間）
                  </span>
                </div>
              </div>

              {/* Per-Unit Bath Count Micro-Steppers */}
              {Object.keys(floorBathStats.unitBathDistribution).length > 0 && (
                <div className="space-y-1.5 pt-2 border-t border-slate-800">
                  <div className="text-[11px] text-slate-400">各戶浴廁數微調：</div>
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(floorBathStats.unitBathDistribution)
                      .sort(([a], [b]) => a.localeCompare(b, 'zh-Hant', { numeric: true }))
                      .map(([u, cnt]) => (
                        <div
                          key={u}
                          className="inline-flex items-center gap-1.5 px-2 py-1 rounded-xl bg-slate-900 border border-slate-800 text-xs"
                        >
                          <span
                            className="w-2 h-2 rounded-full"
                            style={{ backgroundColor: getUnitColor(u) }}
                          />
                          <span className="font-mono font-bold text-slate-200">{u}</span>
                          <button
                            type="button"
                            onClick={() => handleSetUnitBathOverride(u, Math.max(0, cnt - 1))}
                            className="w-5 h-5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center justify-center"
                            aria-label={`減少 ${u} 浴廁數`}
                          >
                            -
                          </button>
                          <span className="font-mono font-bold text-cyan-300 min-w-[16px] text-center">
                            {cnt}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleSetUnitBathOverride(u, cnt + 1)}
                            className="w-5 h-5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center justify-center"
                            aria-label={`增加 ${u} 浴廁數`}
                          >
                            +
                          </button>
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </div>
          )}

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
              <button
                type="button"
                onClick={() => {
                  setUnitMgrFeedback(null);
                  setUnitManagerOpen(true);
                }}
                className="shrink-0 ml-auto inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] text-sky-300 font-semibold"
              >
                <Settings2 className="w-3 h-3" />
                管理戶別
                {removableEmptyUnits.length > 0 && (
                  <span className="px-1 rounded bg-amber-500/20 text-amber-300 text-[10px]">
                    可清{removableEmptyUnits.length}
                  </span>
                )}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Main Container: Full-width 2D Map on Top + Full-width Matrix/Cards Panel Below */}
      <div className={fullscreen ? 'flex-1 flex flex-col min-h-0 gap-2' : 'space-y-3.5'}>
        {/* TOP: 2D Interactive Canvas Column (Top toolbar removed; controls moved to Left/Right floating rails) */}
        <div
          className={
            fullscreen
              ? 'flex-1 flex flex-col min-h-0 min-w-0 gap-2'
              : 'flex flex-col min-w-0 gap-2.5'
          }
        >
          {/* Target Unit Picker Strip (Visible in Rect or Polygon zoning mode) */}
          {(toolMode === 'rect' || toolMode === 'polygon') && (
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
                {prioritizedUnits.map((u) => {
                  const active = targetUnit === u;
                  const col = getUnitColor(u);
                  const st = unitStats[u];
                  const isEmptyNonManual =
                    !isPublicUnit(u) &&
                    !manualUnits.has(u) &&
                    (st?.markers ?? 0) === 0 &&
                    (st?.baths ?? 0) === 0;
                  return (
                    <button
                      key={u}
                      type="button"
                      onClick={() => setTargetUnit(u)}
                      className={`shrink-0 px-3 py-1.5 rounded-xl text-xs font-bold border transition flex items-center gap-1.5 ${
                        active
                          ? 'bg-slate-100 text-slate-950 border-white shadow'
                          : isEmptyNonManual
                            ? 'bg-slate-950/50 text-slate-500 border-slate-800/70'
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
                    新增
                  </button>
                ) : (
                  <form onSubmit={handleAddUnitSubmit} className="shrink-0 flex items-center gap-1">
                    <input
                      autoFocus
                      value={newUnitName}
                      onChange={(e) => setNewUnitName(e.target.value)}
                      placeholder="如 A1, A2"
                      className="w-24 rounded-lg bg-slate-950 border border-sky-400 px-2 py-1 text-xs text-white focus:outline-none"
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

                <button
                  type="button"
                  onClick={() => {
                    setUnitMgrFeedback(null);
                    setUnitManagerOpen(true);
                  }}
                  className="shrink-0 ml-auto px-3 py-1.5 rounded-xl text-xs font-bold bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/40 flex items-center gap-1"
                >
                  <Settings2 className="w-3.5 h-3.5" />
                  管理戶別
                </button>
              </div>
            </div>
          )}

          {/* 2D SVG Architectural Canvas */}
          <div
            ref={canvasContainerRef}
            onContextMenu={(e) => e.preventDefault()}
            className={`no-select-touch relative rounded-2xl bg-[#070d19] border border-slate-800 overflow-hidden select-none ${
              fullscreen ? 'flex-1 min-h-0' : 'h-[430px] sm:h-[520px] lg:h-[600px]'
            }`}
          >
            <svg
              ref={svgRef}
              viewBox={`${curMinX} ${curMinY} ${curW} ${curH}`}
              preserveAspectRatio="xMidYMid meet"
              onTouchStart={handleTouchStartOrMove}
              onTouchMove={handleTouchStartOrMove}
              onTouchEnd={handleTouchEnd}
              onTouchCancel={handleTouchCancel}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerCancel}
              onContextMenu={(e) => e.preventDefault()}
              style={{ touchAction: 'none' }}
              className={`no-select-touch w-full h-full ${
                toolMode === 'browse' ? 'cursor-grab active:cursor-grabbing' : 'cursor-crosshair'
              }`}
            >
              {/* Subtle CAD Engineering Grid & High-Contrast Label Drop Shadow */}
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
                <filter id="labelShadow" x="-25%" y="-25%" width="150%" height="150%">
                  <feDropShadow
                    dx="0"
                    dy="1"
                    stdDeviation="1.4"
                    floodColor="#020617"
                    floodOpacity="0.65"
                  />
                </filter>
              </defs>
              <rect
                x={paddedBounds.minX - vbWidth}
                y={paddedBounds.minY - vbHeight}
                width={vbWidth * 3}
                height={vbHeight * 3}
                fill="url(#cadGrid)"
                onClick={() => {
                  if (toolMode === 'browse' && !gestureRef.current.moved) {
                    setSelectedZoneId(null);
                  }
                }}
              />

              {/* Existing Unit Zone Shapes (Clickable in Browse mode with generous hit area) */}
              {showZones &&
                floor.zones.map((z) => {
                  const col = getUnitColor(z.unit);
                  const isSel = selectedZoneId === z.id;
                  const ptsStr = z.points.map((p) => `${p.x},${toSvgY(p.y)}`).join(' ');
                  return (
                    <g
                      key={z.id}
                      onClick={(ev) => {
                        if (toolMode !== 'browse' || gestureRef.current.moved) return;
                        ev.stopPropagation();
                        setSelectedMarkerId(null);
                        setSelectedBathId(null);
                        setSelectedZoneId((prev) => (prev === z.id ? null : z.id));
                      }}
                      className={toolMode === 'browse' ? 'cursor-pointer' : 'pointer-events-none'}
                    >
                      {/* Wide invisible border stroke for forgiving touch/mouse selection */}
                      <polygon
                        points={ptsStr}
                        fill="transparent"
                        stroke="transparent"
                        strokeWidth={14}
                        vectorEffect="non-scaling-stroke"
                      />
                      <polygon
                        points={ptsStr}
                        fill={col}
                        fillOpacity={isSel ? 0.24 : 0.09}
                        stroke={isSel ? '#ffffff' : col}
                        strokeOpacity={isSel ? 0.95 : 0.65}
                        strokeWidth={isSel ? 3 : 1.5}
                        vectorEffect="non-scaling-stroke"
                        strokeDasharray={isSel ? undefined : '6 4'}
                      />
                    </g>
                  );
                })}

              {/* Architectural Walls (Razor-sharp hairline non-scaling-stroke; axis lines filtered out) */}
              {architecturalWalls.map((w, idx) => {
                const stroke =
                  w.layer === 'balcony'
                    ? '#64748b'
                    : w.layer === 'core'
                      ? '#38bdf8'
                      : w.layer === 'partition'
                        ? '#94a3b8'
                        : '#cbd5e1';
                const opacity =
                  w.layer === 'balcony' || w.layer === 'partition' ? 0.65 : 0.85;
                return (
                  <line
                    key={idx}
                    x1={w.x1}
                    y1={toSvgY(w.y1)}
                    x2={w.x2}
                    y2={toSvgY(w.y2)}
                    stroke={stroke}
                    strokeOpacity={opacity}
                    strokeWidth={1}
                    vectorEffect="non-scaling-stroke"
                    strokeLinecap="round"
                    strokeDasharray={w.layer === 'balcony' ? '4 4' : undefined}
                    className="pointer-events-none"
                  />
                );
              })}

              {/* Unified High-Contrast Blue-Pill Space Labels (Controlled by 🏷️ 空間顯示; skips bath spaces when floor.bathrooms exists to eliminate overlap) */}
              {(floor.spaces || []).map((sp, idx) => {
                const spaceCat = classifySpaceLabel(sp.name);
                if (spaceCat === 'bath' && floor.bathrooms.length > 0) return null;
                if (!labelVis[spaceCat]) return null;
                const displayName = spaceCat === 'bath' ? '浴廁' : sp.name;
                const scaleInv = unitScale / Math.sqrt(zoom);
                const charLen = Math.max(2, Array.from(displayName).length);
                const pillH = 19 * scaleInv;
                const pillW = Math.max(30, charLen * 11 + 12) * scaleInv;
                return (
                  <g
                    key={`sp_${idx}`}
                    data-space-category={spaceCat}
                    transform={`translate(${sp.x}, ${toSvgY(sp.y)})`}
                    className="pointer-events-none select-none"
                  >
                    <rect
                      x={-pillW / 2}
                      y={-pillH / 2}
                      width={pillW}
                      height={pillH}
                      rx={5.5 * scaleInv}
                      fill="#1d4ed8"
                      fillOpacity={0.94}
                      stroke="#93c5fd"
                      strokeWidth={1.35 * scaleInv}
                      filter="url(#labelShadow)"
                    />
                    <text
                      y={0.6 * scaleInv}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fill="#ffffff"
                      fontSize={9.6 * scaleInv}
                      fontWeight="800"
                    >
                      {displayName}
                    </text>
                  </g>
                );
              })}

              {/* Enlarged Equilateral Triangle Unit Code Badges (▲ A1..B7 / 公設; Controlled by 🔺 戶別顯示) */}
              {showUnitBadges &&
                computedUnitBadges.map((ub, idx) => {
                  const scaleInv = unitScale / Math.sqrt(zoom);
                  const triH = 34 * scaleInv;
                  const halfBase = 23 * scaleInv;
                  const triPts = `0,${-triH * 0.6} ${-halfBase},${triH * 0.4} ${halfBase},${triH * 0.4}`;
                  const fillCol = ub.isPublic ? '#7c3aed' : '#ea580c';
                  const strokeCol = ub.isPublic ? '#ddd6fe' : '#fde68a';
                  const labelLen = Array.from(ub.unit).length;
                  return (
                    <g
                      key={`ub_${ub.unit}_${idx}`}
                      data-unit-badge={ub.unit}
                      transform={`translate(${ub.x}, ${toSvgY(ub.y)})`}
                      className="pointer-events-none select-none"
                    >
                      <polygon
                        points={triPts}
                        fill={fillCol}
                        fillOpacity={0.95}
                        stroke={strokeCol}
                        strokeWidth={1.8 * scaleInv}
                        strokeLinejoin="round"
                        filter="url(#labelShadow)"
                      />
                      <text
                        y={triH * 0.1}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fill="#ffffff"
                        fontSize={(labelLen >= 3 ? 8.8 : 10.5) * scaleInv}
                        fontWeight="900"
                      >
                        {ub.unit}
                      </text>
                    </g>
                  );
                })}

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

              {/* Bathroom Markers (Controlled by 🏷️ 空間顯示 -> 浴廁; Unified high-contrast blue pill normally, pulsing amber when highlightBaths ON) */}
              {labelVis.bath &&
                floor.bathrooms.map((b) => {
                if (b.deleted && !showDeletedBaths && !highlightBaths) return null;
                const effUnit = getEffectiveBathroomUnit(b, floor.zones);
                const isSelected = selectedBathId === b.id;
                const isDraftGlow = draftHighlightIds.bathIds.has(b.id);
                const scaleInv = unitScale / Math.sqrt(zoom);
                const r = (isSelected || isDraftGlow || highlightBaths ? 16.5 : 14) * scaleInv;

                const fillCol = b.deleted
                  ? '#475569'
                  : highlightBaths
                    ? '#f59e0b'
                    : '#1d4ed8';
                const strokeCol = isSelected
                  ? '#ffffff'
                  : isDraftGlow
                    ? '#fde047'
                    : highlightBaths
                      ? b.deleted
                        ? '#94a3b8'
                        : '#fef08a'
                      : '#93c5fd';
                const textCol = b.deleted
                  ? '#cbd5e1'
                  : highlightBaths
                    ? '#0f172a'
                    : '#ffffff';

                return (
                  <g
                    key={b.id}
                    data-bath-label="浴廁"
                    data-bath-id={b.id}
                    transform={`translate(${b.x}, ${toSvgY(b.y)})`}
                    onClick={(ev) => {
                      if (toolMode !== 'browse' || gestureRef.current.moved) return;
                      ev.stopPropagation();
                      setSelectedMarkerId(null);
                      setSelectedZoneId(null);
                      setSelectedBathId(b.id);
                    }}
                    className={toolMode === 'browse' ? 'cursor-pointer' : 'pointer-events-none'}
                    opacity={b.deleted ? 0.42 : 1}
                  >
                    {/* High-visibility amber/orange pulsing halo in Bath Highlight Mode */}
                    {highlightBaths && !b.deleted && (
                      <>
                        <circle
                          r={r * 2.15}
                          fill="#f97316"
                          fillOpacity={0.22}
                          stroke="#fbbf24"
                          strokeWidth={2 * scaleInv}
                          strokeDasharray={`${4 * scaleInv} ${3 * scaleInv}`}
                        />
                        <circle
                          r={r * 1.5}
                          fill="#fbbf24"
                          fillOpacity={0.32}
                          className="animate-pulse"
                        />
                      </>
                    )}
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
                      x={-r * 1.15}
                      y={-r * 0.72}
                      width={r * 2.3}
                      height={r * 1.44}
                      rx={r * 0.42}
                      fill={fillCol}
                      fillOpacity={b.deleted ? 0.55 : 0.96}
                      stroke={strokeCol}
                      strokeWidth={(isSelected || isDraftGlow || highlightBaths ? 2.6 : 1.45) * scaleInv}
                      filter="url(#labelShadow)"
                    />
                    <text
                      y={0.8 * scaleInv}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fill={textCol}
                      fontSize={9.6 * scaleInv}
                      fontWeight="900"
                      textDecoration={b.deleted ? 'line-through' : undefined}
                    >
                      浴廁
                    </text>
                    <text
                      y={r * 1.28}
                      textAnchor="middle"
                      fill={highlightBaths && !b.deleted ? '#fde047' : '#93c5fd'}
                      fontSize={7.8 * scaleInv}
                      fontWeight="800"
                    >
                      {effUnit}
                    </text>
                  </g>
                );
              })}

              {/* Pending Manual Add-Marker Target Crosshair */}
              {addMarkerDraft && (
                <g
                  transform={`translate(${addMarkerDraft.point.x}, ${toSvgY(addMarkerDraft.point.y)})`}
                  className="pointer-events-none"
                >
                  <circle
                    r={(18 * unitScale) / Math.sqrt(zoom)}
                    fill="#a855f7"
                    fillOpacity={0.28}
                    stroke="#d8b4fe"
                    strokeWidth={(2 * unitScale) / Math.sqrt(zoom)}
                    className="animate-pulse"
                  />
                  <circle
                    r={(5 * unitScale) / Math.sqrt(zoom)}
                    fill="#ffffff"
                    stroke="#7c3aed"
                    strokeWidth={(2 * unitScale) / Math.sqrt(zoom)}
                  />
                </g>
              )}

              {/* Door & Window Markers (Respecting category & per-code visibility eye toggles) */}
              {floor.markers.map((m) => {
                const spec = getEffectiveMarkerSchedule(m, scheduleDict);
                const normMarkerCode = normalizeCode(m.code) || m.code;
                const rowKey = `${spec.category}__${normMarkerCode}`;
                if (hiddenRowKeys.has(rowKey)) return null;

                const effUnit = getEffectiveMarkerUnit(m, floor.zones);
                const unitCol = getUnitColor(effUnit);
                const isSelected = selectedMarkerId === m.id;
                const isPressing = pressingMarkerId === m.id;
                const isCodeHighlighted =
                  Boolean(highlightedCode) && normalizeCode(highlightedCode) === normMarkerCode;
                const isDraftGlow = draftHighlightIds.markerIds.has(m.id);
                const scaleInv = unitScale / Math.sqrt(zoom);
                const r = (isSelected || isPressing || isCodeHighlighted || isDraftGlow ? 13.5 : 10.5) * scaleInv;
                const lpHandlers =
                  toolMode === 'browse'
                    ? bindMarkerLongPress(m.id, m, () => {
                        if (gestureRef.current.moved) return;
                        setHighlightedCode((prev) =>
                          prev && normalizeCode(prev) === normMarkerCode ? null : m.code
                        );
                      })
                    : {};

                return (
                  <g
                    key={m.id}
                    transform={`translate(${m.x}, ${toSvgY(m.y)})`}
                    {...lpHandlers}
                    className={`no-select-touch ${
                      toolMode === 'browse' ? 'cursor-pointer' : 'pointer-events-none'
                    }`}
                    opacity={m.ignored ? 0.38 : 1}
                  >
                    {(isCodeHighlighted || isDraftGlow || isSelected || isPressing) && (
                      <circle
                        r={r * (isSelected ? 2.15 : isPressing ? 1.95 : 1.65)}
                        fill={isDraftGlow ? '#fde047' : isSelected ? '#38bdf8' : '#38bdf8'}
                        fillOpacity={isSelected ? 0.35 : isPressing ? 0.45 : 0.28}
                        stroke={isDraftGlow ? '#fde047' : isSelected ? '#7dd3fc' : '#38bdf8'}
                        strokeWidth={(isSelected || isPressing ? 2.8 : 1.6) * scaleInv}
                        className={isSelected || isPressing ? 'marker-target-pulse' : undefined}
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
                      style={{ pointerEvents: 'none', userSelect: 'none' }}
                    >
                      {m.code}
                    </text>
                  </g>
                );
              })}
            </svg>

            {/* ============================================================= */}
            {/* LEFT VERTICAL FLOATING RAIL — Layer & View Controls           */}
            {/* ============================================================= */}
            <div
              ref={leftRailRef}
              aria-label="圖層與檢視工具列"
              className="absolute left-2 top-3 z-30 flex flex-col items-center gap-1 rounded-2xl bg-slate-950/82 backdrop-blur-md border border-slate-700/75 p-1 shadow-2xl"
            >
              {/* 1. 🔺 戶別顯示 */}
              <button
                type="button"
                onClick={() => setShowUnitBadges((v) => !v)}
                aria-pressed={showUnitBadges}
                aria-label="戶別顯示"
                title="切換顯示所有大型三角形戶別碼"
                className={`w-12 py-1.5 px-1 rounded-xl border flex flex-col items-center justify-center gap-0.5 transition ${
                  showUnitBadges
                    ? 'bg-amber-500/25 border-amber-400/70 text-amber-200 shadow'
                    : 'bg-slate-900/70 border-transparent text-slate-400 hover:text-slate-100 hover:bg-slate-800/80'
                }`}
              >
                <span className="text-sm leading-none">🔺</span>
                <span className="text-[9.5px] font-bold leading-tight whitespace-nowrap">戶別顯示</span>
              </button>

              {/* 2. 🏷️ 空間顯示 (Floating Multi-Select Popover) */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() =>
                    setLeftPopover((prev) => (prev === 'spaces' ? 'none' : 'spaces'))
                  }
                  aria-expanded={leftPopover === 'spaces'}
                  aria-label="空間顯示設定"
                  title="自由勾選圖面要顯示的空間標籤"
                  className={`w-12 py-1.5 px-1 rounded-xl border flex flex-col items-center justify-center gap-0.5 transition ${
                    leftPopover === 'spaces' || activeLabelVisCount < totalLabelVisCount
                      ? 'bg-blue-600/30 border-blue-400/70 text-blue-100 shadow'
                      : 'bg-slate-900/70 border-transparent text-slate-200 hover:bg-slate-800/80'
                  }`}
                >
                  <Tag className="w-3.5 h-3.5 text-blue-400" />
                  <span className="text-[9.5px] font-bold leading-tight whitespace-nowrap">空間顯示</span>
                  <span className="text-[8.5px] font-mono text-blue-300 leading-none">
                    {activeLabelVisCount}/{totalLabelVisCount}
                  </span>
                </button>

                {leftPopover === 'spaces' && (
                  <div className="absolute left-full ml-1.5 sm:ml-2 top-0 w-[188px] sm:w-56 rounded-2xl bg-slate-900/95 backdrop-blur-md border border-slate-700 shadow-2xl p-2.5 sm:p-3 z-40 space-y-2">
                    <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-800">
                      <span className="text-xs font-extrabold text-white">🏷️ 空間顯示</span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            setLabelVis({
                              bath: true,
                              kitchen: true,
                              living: true,
                              bedroom: true,
                              balcony: true,
                              public: true,
                            })
                          }
                          className="px-2 py-1 rounded-lg bg-blue-500/20 hover:bg-blue-500/30 text-blue-200 text-[11px] font-bold"
                        >
                          全開
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setLabelVis({
                              bath: false,
                              kitchen: false,
                              living: false,
                              bedroom: false,
                              balcony: false,
                              public: false,
                            });
                            setHighlightBaths(false);
                          }}
                          className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-bold"
                        >
                          全關
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                      {SPACE_CATEGORY_OPTIONS.map((opt) => {
                        const checked = labelVis[opt.key];
                        return (
                          <label
                            key={opt.key}
                            className={`flex items-center gap-2 px-2.5 py-2 rounded-xl border cursor-pointer text-xs font-bold transition ${
                              checked
                                ? 'bg-blue-600/20 border-blue-400/60 text-blue-100'
                                : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                const nextChecked = e.target.checked;
                                setLabelVis((prev) => ({ ...prev, [opt.key]: nextChecked }));
                                if (opt.key === 'bath' && !nextChecked) {
                                  setHighlightBaths(false);
                                }
                              }}
                              className="rounded border-slate-600 bg-slate-900 text-blue-500"
                            />
                            <span>{opt.label}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* 3. 👁️ 門窗顯示 (New Floating Multi-Select Popover mirroring 空間顯示) */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() =>
                    setLeftPopover((prev) => (prev === 'doors' ? 'none' : 'doors'))
                  }
                  aria-expanded={leftPopover === 'doors'}
                  aria-label="門窗顯示設定"
                  title="自由勾選圖面要顯示或隱藏的門窗分類標點"
                  className={`w-12 py-1.5 px-1 rounded-xl border flex flex-col items-center justify-center gap-0.5 transition ${
                    leftPopover === 'doors' || hiddenRowKeys.size > 0
                      ? 'bg-sky-500/25 border-sky-400/70 text-sky-100 shadow'
                      : 'bg-slate-900/70 border-transparent text-slate-200 hover:bg-slate-800/80'
                  }`}
                >
                  {hiddenRowKeys.size >= allFloorRowKeys.length && allFloorRowKeys.length > 0 ? (
                    <EyeOff className="w-3.5 h-3.5 text-amber-300" />
                  ) : (
                    <Eye className="w-3.5 h-3.5 text-sky-400" />
                  )}
                  <span className="text-[9.5px] font-bold leading-tight whitespace-nowrap">門窗顯示</span>
                  <span className="text-[8.5px] font-mono text-sky-300 leading-none">
                    {visibleFloorDoorCount}/{allFloorRowKeys.length}
                  </span>
                </button>

                {leftPopover === 'doors' && (
                  <div className="absolute left-full ml-1.5 sm:ml-2 top-0 w-[188px] sm:w-60 rounded-2xl bg-slate-900/95 backdrop-blur-md border border-slate-700 shadow-2xl p-2.5 sm:p-3 z-40 space-y-2 max-h-[320px] flex flex-col">
                    <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-800 shrink-0">
                      <span className="text-xs font-extrabold text-white">👁️ 門窗顯示</span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setHiddenRowKeys(new Set())}
                          className="px-2 py-1 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 text-sky-200 text-[11px] font-bold"
                        >
                          全顯示
                        </button>
                        <button
                          type="button"
                          onClick={() => setHiddenRowKeys(new Set(allFloorRowKeys))}
                          className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-bold"
                        >
                          全隱藏
                        </button>
                      </div>
                    </div>

                    <div className="space-y-1.5 overflow-y-auto pr-0.5">
                      {floorDoorCategoryGroups.length === 0 ? (
                        <div className="text-[11px] text-slate-500 text-center py-3">
                          本層尚無門窗標點
                        </div>
                      ) : (
                        floorDoorCategoryGroups.map((grp) => {
                          const visCnt = grp.rowKeys.filter((k) => !hiddenRowKeys.has(k)).length;
                          const allVis = visCnt === grp.rowKeys.length;
                          const someVis = visCnt > 0 && visCnt < grp.rowKeys.length;
                          return (
                            <label
                              key={grp.category}
                              className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl border cursor-pointer text-xs font-bold transition ${
                                allVis
                                  ? 'bg-sky-500/15 border-sky-400/55 text-sky-100'
                                  : someVis
                                    ? 'bg-amber-500/15 border-amber-400/55 text-amber-100'
                                    : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                              }`}
                            >
                              <span className="flex items-center gap-2 min-w-0">
                                <input
                                  type="checkbox"
                                  checked={allVis}
                                  onChange={(e) =>
                                    toggleCategoryVisibility(grp.rowKeys, e.target.checked)
                                  }
                                  className="rounded border-slate-600 bg-slate-900 text-sky-500 shrink-0"
                                />
                                <span className="truncate">{grp.category}</span>
                              </span>
                              <span className="text-[10px] font-mono opacity-80 shrink-0">
                                {visCnt}/{grp.rowKeys.length}
                              </span>
                            </label>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* 4. 🗂️ 框線 */}
              <button
                type="button"
                onClick={() => setShowZones((v) => !v)}
                aria-pressed={showZones}
                aria-label="顯示或隱藏分戶框線"
                title="切換顯示分戶框線"
                className={`w-12 py-1.5 px-1 rounded-xl border flex flex-col items-center justify-center gap-0.5 transition ${
                  showZones
                    ? 'bg-sky-500/20 border-sky-400/55 text-sky-200'
                    : 'bg-slate-900/70 border-transparent text-slate-500 hover:text-slate-200 hover:bg-slate-800/80'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span className="text-[9.5px] font-bold leading-tight whitespace-nowrap">框線</span>
              </button>

              {/* 5. ☰ 已畫框線 (N) */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() =>
                    setLeftPopover((prev) => (prev === 'zones' ? 'none' : 'zones'))
                  }
                  aria-expanded={leftPopover === 'zones'}
                  aria-label="已畫框線清單"
                  title="展開已畫分戶框線清單"
                  className={`w-12 py-1.5 px-1 rounded-xl border flex flex-col items-center justify-center gap-0.5 transition ${
                    leftPopover === 'zones'
                      ? 'bg-sky-500/25 border-sky-400/70 text-sky-100 shadow'
                      : 'bg-slate-900/70 border-transparent text-slate-300 hover:text-white hover:bg-slate-800/80'
                  }`}
                >
                  <List className="w-3.5 h-3.5" />
                  <span className="text-[9px] font-bold leading-tight whitespace-nowrap">已畫框線</span>
                  <span className="text-[8.5px] font-mono text-sky-300 leading-none">
                    ({floor.zones.length})
                  </span>
                </button>

                {leftPopover === 'zones' && (
                  <div className="absolute left-full ml-1.5 sm:ml-2 bottom-0 w-[188px] sm:w-60 rounded-2xl bg-slate-900/95 backdrop-blur-md border border-slate-700 shadow-2xl p-2.5 sm:p-3 z-40 space-y-2 max-h-[280px] flex flex-col">
                    <div className="flex items-center justify-between text-xs pb-1.5 border-b border-slate-800 shrink-0">
                      <span className="font-extrabold text-white">
                        ☰ 已畫框線 ({floor.zones.length})
                      </span>
                      <button
                        type="button"
                        onClick={() => setLeftPopover('none')}
                        className="p-0.5 rounded text-slate-400 hover:text-white"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    {floor.zones.length === 0 ? (
                      <div className="text-[11px] text-slate-500 text-center py-4">
                        尚未繪製分戶框線
                      </div>
                    ) : (
                      <div className="space-y-1.5 overflow-y-auto pr-0.5">
                        {floor.zones.map((z, idx) => {
                          const isSel = selectedZoneId === z.id;
                          const col = getUnitColor(z.unit);
                          return (
                            <div
                              key={z.id}
                              className={`flex items-center justify-between gap-1.5 pl-2.5 pr-1 py-1.5 rounded-xl border text-xs transition ${
                                isSel
                                  ? 'bg-sky-500/20 border-sky-400 text-white'
                                  : 'bg-slate-950 border-slate-800 text-slate-300'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  setToolMode('browse');
                                  setShowZones(true);
                                  setSelectedZoneId(isSel ? null : z.id);
                                }}
                                className="flex-1 min-w-0 flex items-center gap-1.5 font-bold text-left"
                              >
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{ backgroundColor: col }}
                                />
                                <span className="truncate">
                                  #{idx + 1} {z.unit}
                                </span>
                                <span className="text-[10px] text-slate-500 shrink-0">
                                  {z.type === 'rect' ? '矩形' : '多邊形'}
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteZone(z.id)}
                                className="p-1 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/15 transition shrink-0"
                                title={`刪除 ${z.unit} 分戶框`}
                                aria-label={`刪除 ${z.unit} 分戶框`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* ============================================================= */}
            {/* RIGHT VERTICAL FLOATING RAIL — Operation Modes & Fullscreen   */}
            {/* ============================================================= */}
            <div
              aria-label="操作模式工具列"
              className="absolute right-2 top-3 z-20 flex flex-col items-center gap-1 rounded-2xl bg-slate-950/82 backdrop-blur-md border border-slate-700/75 p-1 shadow-2xl"
            >
              {/* 1. 🖐️ 瀏覽點選 */}
              <button
                type="button"
                onClick={() => {
                  setToolMode('browse');
                  setRectDraft(null);
                  setPolyPoints([]);
                  setAddMarkerDraft(null);
                }}
                aria-pressed={toolMode === 'browse'}
                aria-label="瀏覽點選"
                className={`w-12 py-1.5 px-1 rounded-xl border flex flex-col items-center justify-center gap-0.5 transition ${
                  toolMode === 'browse'
                    ? 'bg-sky-500 text-slate-950 border-sky-300 shadow'
                    : 'bg-slate-900/70 border-transparent text-slate-300 hover:text-white hover:bg-slate-800/80'
                }`}
              >
                <Hand className="w-4 h-4" />
                <span className="text-[9.5px] font-bold leading-tight whitespace-nowrap">瀏覽點選</span>
              </button>

              {/* 2. ⬜ 矩形分戶 */}
              <button
                type="button"
                onClick={() => {
                  setToolMode('rect');
                  setPolyPoints([]);
                  setAddMarkerDraft(null);
                  setSelectedMarkerId(null);
                  setSelectedBathId(null);
                  setSelectedZoneId(null);
                }}
                aria-pressed={toolMode === 'rect'}
                aria-label="矩形分戶"
                className={`w-12 py-1.5 px-1 rounded-xl border flex flex-col items-center justify-center gap-0.5 transition ${
                  toolMode === 'rect'
                    ? 'bg-amber-400 text-slate-950 border-amber-200 shadow'
                    : 'bg-slate-900/70 border-transparent text-slate-300 hover:text-white hover:bg-slate-800/80'
                }`}
              >
                <Square className="w-4 h-4" />
                <span className="text-[9.5px] font-bold leading-tight whitespace-nowrap">矩形分戶</span>
              </button>

              {/* 3. ⬠ 逐點多邊形 */}
              <button
                type="button"
                onClick={() => {
                  setToolMode('polygon');
                  setRectDraft(null);
                  setAddMarkerDraft(null);
                  setSelectedMarkerId(null);
                  setSelectedBathId(null);
                  setSelectedZoneId(null);
                }}
                aria-pressed={toolMode === 'polygon'}
                aria-label="逐點多邊形"
                className={`w-12 py-1.5 px-1 rounded-xl border flex flex-col items-center justify-center gap-0.5 transition ${
                  toolMode === 'polygon'
                    ? 'bg-emerald-400 text-slate-950 border-emerald-200 shadow'
                    : 'bg-slate-900/70 border-transparent text-slate-300 hover:text-white hover:bg-slate-800/80'
                }`}
              >
                <Pentagon className="w-4 h-4" />
                <span className="text-[9.5px] font-bold leading-tight whitespace-nowrap">多邊形</span>
              </button>

              {/* 4. ⊕ 手動補點 */}
              <button
                type="button"
                onClick={() => {
                  setToolMode('add_marker');
                  setRectDraft(null);
                  setPolyPoints([]);
                  setHighlightBaths(false);
                  setSelectedMarkerId(null);
                  setSelectedBathId(null);
                  setSelectedZoneId(null);
                }}
                aria-pressed={toolMode === 'add_marker'}
                aria-label="手動補點"
                className={`w-12 py-1.5 px-1 rounded-xl border flex flex-col items-center justify-center gap-0.5 transition ${
                  toolMode === 'add_marker'
                    ? 'bg-violet-400 text-slate-950 border-violet-200 shadow'
                    : 'bg-slate-900/70 border-transparent text-violet-300 hover:text-white hover:bg-slate-800/80'
                }`}
              >
                <PlusCircle className="w-4 h-4" />
                <span className="text-[9.5px] font-bold leading-tight whitespace-nowrap">手動補點</span>
              </button>

              <div className="w-8 h-px bg-slate-700/80 my-0.5" />

              {/* 5. ⛶ 全螢幕 */}
              <button
                type="button"
                onClick={() => setFullscreen((v) => !v)}
                aria-pressed={fullscreen}
                aria-label={fullscreen ? '退出全螢幕' : '全螢幕'}
                className={`w-12 py-1.5 px-1 rounded-xl border flex flex-col items-center justify-center gap-0.5 transition ${
                  fullscreen
                    ? 'bg-slate-200 text-slate-950 border-white shadow'
                    : 'bg-slate-900/70 border-transparent text-slate-200 hover:bg-slate-800/80'
                }`}
              >
                {fullscreen ? (
                  <>
                    <Minimize2 className="w-4 h-4" />
                    <span className="text-[9.5px] font-bold leading-tight whitespace-nowrap">退出</span>
                  </>
                ) : (
                  <>
                    <Maximize2 className="w-4 h-4" />
                    <span className="text-[9.5px] font-bold leading-tight whitespace-nowrap">全螢幕</span>
                  </>
                )}
              </button>
            </div>

            {/* Compact Top-Center Mode Helper Pill (Clear of both left & right floating rails) */}
            <div className="absolute top-2.5 left-16 right-16 z-10 flex flex-wrap items-center justify-center gap-1.5 pointer-events-none">
              <span className="px-2.5 py-1 rounded-lg bg-slate-950/80 border border-slate-800/90 text-[10.5px] sm:text-[11px] font-semibold text-slate-300 backdrop-blur truncate max-w-full">
                {highlightBaths
                  ? '🚽 點擊亮黃浴廁可忽略誤判或改戶別'
                  : toolMode === 'add_marker'
                    ? '⊕ 手動補點：單擊圖面門窗位置即可補標'
                    : toolMode === 'browse'
                      ? '🖐️ 單指平移 · 雙指縮放 · 長按標點(或雙擊)編輯'
                      : toolMode === 'rect'
                        ? `⬜ 拖曳框選歸入「${targetUnit}」`
                        : `⬠ 單指點擊放頂點歸入「${targetUnit}」(${polyPoints.length} 點) · 雙指可縮放`}
              </span>
              {hiddenRowKeys.size > 0 && (
                <button
                  type="button"
                  onClick={() => setHiddenRowKeys(new Set())}
                  className="pointer-events-auto px-2 py-0.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/45 text-[10.5px] font-bold text-amber-200 backdrop-blur flex items-center gap-1"
                >
                  <Eye className="w-3 h-3" />
                  已隱藏 {hiddenRowKeys.size} 種（全顯示）
                </button>
              )}
            </div>

            {/* Selected Drawn Zone Floating Action Bar (Browse mode only) */}
            {toolMode === 'browse' && selectedZone && (
              <div className="absolute bottom-3 left-14 right-14 z-20 flex justify-center pointer-events-none">
                <div className="pointer-events-auto rounded-2xl bg-slate-900/95 border border-sky-400/60 shadow-2xl backdrop-blur-md px-3.5 py-2.5 flex flex-wrap items-center justify-center gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-extrabold text-white">
                    <span
                      className="w-2.5 h-2.5 rounded-full"
                      style={{ backgroundColor: getUnitColor(selectedZone.unit) }}
                    />
                    <span>{selectedZone.unit} 分戶框</span>
                  </div>

                  <label className="inline-flex items-center gap-1 text-xs text-slate-300 bg-slate-950 border border-slate-700 rounded-xl px-2 py-1">
                    <Pencil className="w-3 h-3 text-sky-400" />
                    <span className="text-[11px]">更換歸屬：</span>
                    <select
                      aria-label="更換分戶框歸屬戶別"
                      value={selectedZone.unit}
                      onChange={(e) => handleChangeZoneUnit(selectedZone.id, e.target.value)}
                      className="bg-transparent text-xs font-bold text-sky-300 focus:outline-none"
                    >
                      {prioritizedUnits.map((u) => (
                        <option key={u} value={u} className="bg-slate-900 text-white">
                          {u}
                        </option>
                      ))}
                    </select>
                  </label>

                  <button
                    type="button"
                    onClick={() => handleDeleteZone(selectedZone.id)}
                    className="px-3 py-1.5 rounded-xl bg-rose-500 hover:bg-rose-400 text-white font-extrabold text-xs flex items-center gap-1 shadow transition"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    刪除此框線
                  </button>

                  <button
                    type="button"
                    onClick={() => setSelectedZoneId(null)}
                    className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300"
                    aria-label="取消選取框線"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* ============================================================= */}
            {/* BOTTOM FLOATING EDIT BAR (Visible ONLY in Edit Modes)         */}
            {/* ============================================================= */}
            {(toolMode === 'rect' || toolMode === 'add_marker') && (
              <div
                aria-label="編輯模式操作條"
                className="absolute bottom-3 left-14 right-14 z-20 flex items-center justify-center gap-2 pointer-events-none"
              >
                <div className="pointer-events-auto inline-flex items-center gap-2">
                  <button
                    type="button"
                    disabled={undoStack.length === 0}
                    onClick={handleUndo}
                    className="px-4 py-2.5 rounded-xl bg-slate-900/95 hover:bg-slate-800 disabled:opacity-40 border border-slate-700 text-slate-100 text-xs font-bold shadow-xl flex items-center gap-1.5 backdrop-blur-md transition"
                  >
                    <Undo2 className="w-4 h-4 text-amber-400" />
                    <span>上一步</span>
                    {undoStack.length > 0 && (
                      <span className="text-[10px] font-mono text-amber-300">
                        ({undoStack.length})
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={redoStack.length === 0}
                    onClick={handleRedo}
                    className="px-4 py-2.5 rounded-xl bg-slate-900/95 hover:bg-slate-800 disabled:opacity-40 border border-slate-700 text-slate-100 text-xs font-bold shadow-xl flex items-center gap-1.5 backdrop-blur-md transition"
                  >
                    <Redo2 className="w-4 h-4 text-sky-400" />
                    <span>重做</span>
                  </button>
                </div>
              </div>
            )}

            {toolMode === 'polygon' && (
              <div
                aria-label="編輯模式操作條"
                className="absolute bottom-3 left-14 right-14 z-20 flex items-center justify-center gap-2 flex-wrap pointer-events-none"
              >
                <button
                  type="button"
                  disabled={polyPoints.length === 0 && undoStack.length === 0}
                  onClick={() => {
                    if (polyPoints.length > 0) {
                      setPolyPoints((prev) => prev.slice(0, -1));
                    } else if (undoStack.length > 0) {
                      handleUndo();
                    }
                  }}
                  className="pointer-events-auto px-3.5 py-2.5 rounded-xl bg-slate-900/95 hover:bg-slate-800 disabled:opacity-40 border border-slate-700 text-slate-100 text-xs font-bold shadow-xl flex items-center gap-1.5 backdrop-blur-md transition"
                >
                  <Undo2 className="w-4 h-4 text-amber-400" />
                  <span>
                    {polyPoints.length > 0
                      ? '復原上一點'
                      : undoStack.length > 0
                        ? `復原上一個框 (${undoStack.length})`
                        : '復原上一點'}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={polyPoints.length < 3}
                  onClick={() => {
                    commitZonePolygon('polygon', polyPoints);
                    setPolyPoints([]);
                  }}
                  className="pointer-events-auto px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 text-xs font-extrabold shadow-xl flex items-center gap-1.5 transition"
                >
                  <Check className="w-4 h-4" />
                  封閉完成（歸入 {targetUnit}）
                </button>
                <button
                  type="button"
                  disabled={polyPoints.length === 0}
                  onClick={() => setPolyPoints([])}
                  className="pointer-events-auto px-3.5 py-2.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 disabled:opacity-40 border border-rose-500/40 text-rose-200 text-xs font-bold shadow-xl flex items-center gap-1.5 backdrop-blur-md transition"
                >
                  <Trash2 className="w-4 h-4" />
                  清除框線
                </button>
              </div>
            )}
          </div>
        </div>

        {/* BOTTOM: Full-width Door & Window Summary (Matrix Table Only; top Hide-All moved to Left Rail 👁️ 門窗顯示) */}
        {!fullscreen && (
          <div
            style={{ overflowAnchor: 'none' }}
            className="min-w-0 rounded-2xl bg-slate-900/90 border border-slate-800 p-3.5 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2.5">
                <h3 className="text-sm font-bold text-slate-100">本層門窗彙總明細</h3>
                {highlightedCode && (
                  <button
                    type="button"
                    onClick={() => setHighlightedCode(null)}
                    className="text-[11px] px-2 py-0.5 rounded-full bg-sky-500/20 text-sky-300 border border-sky-500/40 font-semibold"
                  >
                    取消高亮 ({highlightedCode}) ×
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2 w-full sm:w-auto">
                {/* Search Input */}
                <div className="relative flex-1 sm:w-64">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={summarySearch}
                    onChange={(e) => setSummarySearch(e.target.value)}
                    placeholder="搜尋編號、分類或戶別..."
                    className="w-full rounded-xl bg-slate-950 border border-slate-800 pl-8 pr-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
                  />
                </div>
              </div>
            </div>

            <FloorMatrixTable
              floor={floor}
              residentialUnits={activeResidentialUnits}
              allUnitsList={prioritizedUnits}
              scheduleDict={scheduleDict}
              customCategories={customCategories}
              allCategories={allCategories}
              searchQuery={summarySearch}
              highlightedCode={highlightedCode}
              hiddenRowKeys={hiddenRowKeys}
              onToggleRowVisibility={toggleRowVisibility}
              onToggleCategoryVisibility={toggleCategoryVisibility}
              onHighlightCode={handleSelectCodeFromSummary}
              onLongPressEditMarker={(markerId, scope) => {
                const mk = floor.markers.find((m) => m.id === markerId);
                if (mk) {
                  openMarkerSpeechBubble(mk, scope, true);
                }
              }}
            />
          </div>
        )}
      </div>

      {/* Unit Management Modal (Batch Add + One-Click Clean Structural Tags + Per-Unit Delete) */}
      {unitManagerOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setUnitManagerOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl max-h-[88vh] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <Settings2 className="w-4 h-4 text-amber-400" />
                  管理戶別清單
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  快速補齊缺少戶別（如 A1, A2），並一鍵清除誤判之大梁／柱編號（如 B1~B18、C3）
                </p>
              </div>
              <button
                type="button"
                onClick={() => setUnitManagerOpen(false)}
                className="p-2 rounded-xl bg-slate-800 text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto flex-1">
              {/* Batch Add Form */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleBatchAddUnits(batchUnitInput);
                  setBatchUnitInput('');
                }}
                className="space-y-2"
              >
                <label className="text-xs font-bold text-slate-300">
                  快速新增戶別（支援逗號或空白一次新增多個）
                </label>
                <div className="flex gap-2">
                  <input
                    value={batchUnitInput}
                    onChange={(e) => setBatchUnitInput(e.target.value)}
                    placeholder="例如：A1, A2, A4"
                    className="flex-1 rounded-xl bg-slate-950 border border-slate-700 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-600 focus:border-sky-400 focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="px-4 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-extrabold text-xs shrink-0 flex items-center gap-1"
                  >
                    <Plus className="w-4 h-4" />
                    加入
                  </button>
                </div>
              </form>

              {/* One-Click Clean Non-Residential / Empty Units */}
              <div className="rounded-xl bg-amber-500/10 border border-amber-500/35 p-3.5 flex flex-wrap items-center justify-between gap-2.5">
                <div className="text-xs text-amber-200/90">
                  <div className="font-bold">自動偵測到 {removableEmptyUnits.length} 個無門窗空標籤</div>
                  <div className="text-[11px] text-amber-200/70 mt-0.5">
                    {removableEmptyUnits.length > 0
                      ? removableEmptyUnits.slice(0, 10).join('、') +
                        (removableEmptyUnits.length > 10 ? ' 等...' : '')
                      : '目前戶別清單已非常乾淨'}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={removableEmptyUnits.length === 0}
                  onClick={handleCleanEmptyUnits}
                  className="px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-40 text-slate-950 font-extrabold text-xs flex items-center gap-1.5 transition"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  🧹 清除非住宅／空戶別
                </button>
              </div>

              {unitMgrFeedback && (
                <div className="rounded-xl bg-emerald-500/15 border border-emerald-500/35 px-3.5 py-2 text-xs text-emerald-200 font-semibold">
                  {unitMgrFeedback}
                </div>
              )}

              {/* Current Units Chips with Individual Delete */}
              <div className="space-y-2">
                <div className="text-xs font-bold text-slate-300">
                  目前戶別列表（共 {prioritizedUnits.length} 個，依住宅使用量排序）
                </div>
                <div className="flex flex-wrap gap-2">
                  {prioritizedUnits.map((u) => {
                    const st = unitStats[u] || { markers: 0, baths: 0 };
                    const isPub = isPublicUnit(u);
                    const isRenaming = renamingUnit === u;
                    return (
                      <div
                        key={u}
                        className="inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs"
                      >
                        <span
                          className="w-2 h-2 rounded-full"
                          style={{ backgroundColor: getUnitColor(u) }}
                        />
                        {isRenaming ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              handleRenameUnit(u, renameDraft);
                            }}
                            className="inline-flex items-center gap-1"
                          >
                            <input
                              autoFocus
                              value={renameDraft}
                              onChange={(e) => setRenameDraft(e.target.value)}
                              className="w-16 rounded bg-slate-900 border border-sky-400 px-1.5 py-0.5 text-xs font-mono text-white focus:outline-none"
                            />
                            <button
                              type="submit"
                              className="p-0.5 rounded bg-sky-500 text-slate-950"
                              title="確認更名"
                            >
                              <Check className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setRenamingUnit(null)}
                              className="p-0.5 text-slate-400"
                              title="取消"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </form>
                        ) : (
                          <>
                            <span className="font-mono font-bold text-slate-100">{u}</span>
                            <span className="text-[10px] text-slate-500">
                              {st.markers}門/{st.baths}浴
                            </span>
                            {!isPub && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setRenamingUnit(u);
                                    setRenameDraft(u);
                                  }}
                                  className="p-0.5 rounded-md text-slate-500 hover:text-sky-400 hover:bg-sky-500/10 transition"
                                  aria-label={`重新命名戶別 ${u}`}
                                  title={`重新命名 ${u}`}
                                >
                                  <Pencil className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteSingleUnit(u)}
                                  className="p-0.5 rounded-md text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 transition"
                                  aria-label={`刪除戶別 ${u}`}
                                  title={`刪除 ${u}`}
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-800 bg-slate-950/90 flex justify-end safe-bottom">
              <button
                type="button"
                onClick={() => setUnitManagerOpen(false)}
                className="px-6 py-2.5 rounded-xl bg-sky-500 text-slate-950 font-extrabold text-xs"
              >
                完成
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Anchored Speech-Bubble Popover for Selected Door/Window Marker (No dark full-screen backdrop!) */}
      {selectedMarker && (() => {
        void anchorTick;
        const anchorPt = worldToClient(selectedMarker.x, selectedMarker.y) ?? {
          x: typeof window !== 'undefined' ? window.innerWidth / 2 : 200,
          y: 260,
        };
        const effUnit = getEffectiveMarkerUnit(selectedMarker, floor.zones);
        const spec = getEffectiveMarkerSchedule(selectedMarker, scheduleDict);
        const foundDict = findScheduleEntry(scheduleDict, selectedMarker.code);
        const dictEntry = foundDict?.entry;
        const displayCode = normalizeCode(selectedMarker.code) || selectedMarker.code;
        const hasSingleOverride = hasMarkerLocalOverride(selectedMarker);
        const effectiveAllocRes = getEffectiveMarkerAllocations(selectedMarker, scheduleDict);
        const activeAllocations: QuoteAllocation[] =
          markerEditScope === 'single'
            ? effectiveAllocRes.allocations
            : dictEntry?.quoteAllocations ?? effectiveAllocRes.allocations;

        const floorsScope = allFloors && allFloors.length > 0 ? allFloors : [floor];
        const codeCounts = countCodeOccurrencesAcrossFloors(
          floorsScope,
          spaceBases.standard_floors,
          selectedMarker.code
        );
        const projectCodeTotal = codeCounts.displayTotal;

        const displayedCategory: DoorCategory =
          markerEditScope === 'code'
            ? dictEntry?.category ?? spec.category
            : spec.category;

        const handleAllocationsChange = (nextAllocs: QuoteAllocation[]) => {
          if (markerEditScope === 'single' || !onUpdateScheduleEntry) {
            updateMarker(selectedMarker.id, {
              override_quote_allocations: nextAllocs,
            });
            onNotify?.(
              'info',
              `✓ 僅更新此處 ${displayCode} 請款品項（共 ${nextAllocs.length} 項）`
            );
          } else {
            // Atomically updates schedule_dict AND clears stale per-marker allocation overrides across ALL floors
            onUpdateScheduleEntry(selectedMarker.code, {
              quoteAllocations: nextAllocs,
            });
            onNotify?.(
              'success',
              `✓ 已將全案 ${projectCodeTotal} 處 ${displayCode} 同步更新請款品項（共 ${nextAllocs.length} 項）`
            );
          }
        };

        return (
          <AnchoredSpeechBubble
            anchorX={anchorPt.x}
            anchorY={anchorPt.y}
            offsetY={20}
            preferredWidth={324}
            accent={markerEditScope === 'single' ? 'amber' : 'sky'}
            onClose={closeMarkerSpeechBubble}
          >
            {/* Compact Header */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="px-2 py-0.5 rounded-lg bg-sky-500/20 text-sky-300 font-mono text-sm font-extrabold border border-sky-500/40 shrink-0">
                  {displayCode}
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-white truncate flex items-center gap-1">
                    <span className="truncate">{spec.category}</span>
                    {hasSingleOverride && (
                      <span className="text-[9.5px] font-bold px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40 shrink-0">
                        此處原為局部設定
                      </span>
                    )}
                  </div>
                  <div className="text-[10.5px] text-slate-400 font-mono">
                    {spec.width.toFixed(2)}×{spec.height.toFixed(2)}m · {effUnit}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={closeMarkerSpeechBubble}
                aria-label="關閉編輯泡泡"
                className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Dual-Scope Toggle: 🌐 套用全案 (共 X 處) vs 📍 僅修改此位置 */}
            <div className="rounded-xl bg-slate-950 border border-slate-800 p-0.5 grid grid-cols-2 gap-1">
              <button
                type="button"
                onClick={() => setMarkerEditScope('code')}
                className={`py-1.5 px-2 rounded-lg text-[11px] font-extrabold transition ${
                  markerEditScope === 'code'
                    ? 'bg-sky-500 text-slate-950 shadow'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                🌐 套用全案 (共 {projectCodeTotal} 處)
              </button>
              <button
                type="button"
                onClick={() => setMarkerEditScope('single')}
                className={`py-1.5 px-2 rounded-lg text-[11px] font-extrabold transition ${
                  markerEditScope === 'single'
                    ? 'bg-amber-400 text-slate-950 shadow'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                📍 僅修改此位置
              </button>
            </div>

            {hasSingleOverride && (
              <div className="flex items-center justify-between gap-2 rounded-lg bg-amber-500/10 border border-amber-500/35 px-2.5 py-1 text-[10.5px] text-amber-200">
                <span>
                  {markerEditScope === 'code'
                    ? '此處原為局部設定（修改分類/品項將統一覆蓋全案）'
                    : '此處原為局部設定（僅影響本標點）'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    updateMarker(selectedMarker.id, {
                      override_category: undefined,
                      override_quote_allocations: undefined,
                      override_interior_caulk: undefined,
                      raw_category: undefined,
                    });
                    setMarkerEditScope('code');
                    onNotify?.('info', `✓ 已將此處 ${displayCode} 恢復跟隨全案設定`);
                  }}
                  className="shrink-0 px-2 py-0.5 rounded bg-amber-500/25 hover:bg-amber-500/35 text-amber-100 font-bold"
                >
                  恢復跟隨全案
                </button>
              </div>
            )}

            {/* 1. 此標點歸戶 (Strictly per-marker — NEVER batch-overwrites other markers' units!) */}
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-1">
                <label className="text-[11px] font-semibold text-slate-300">此標點歸戶</label>
                <span className="text-[9.5px] text-slate-500">僅修改本位置，不影響其他戶</span>
              </div>
              <div className="flex flex-wrap gap-1">
                {prioritizedUnits.map((u) => {
                  const active = effUnit === u;
                  return (
                    <button
                      key={u}
                      type="button"
                      onClick={() => {
                        updateMarker(selectedMarker.id, { override_unit: u });
                        onNotify?.('info', `✓ 已將此處 ${displayCode} 歸入「${u}」`);
                      }}
                      className={`px-2 py-1 rounded-lg text-[11px] font-bold border transition ${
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

            {/* 2. 分類 (12 Physical Categories) */}
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-300">
                分類
                <span className="ml-1.5 text-[10px] font-normal text-slate-400">
                  {markerEditScope === 'code'
                    ? `（將同步更新全案 ${projectCodeTotal} 處）`
                    : '（僅此位置）'}
                </span>
              </label>
              <select
                aria-label="修改分類"
                value={displayedCategory}
                onChange={(e) => {
                  if (e.target.value === ADD_CUSTOM_CATEGORY_SENTINEL) {
                    setNewCatDraft('');
                    setNewCatMarkerId(selectedMarker.id);
                  } else {
                    const nextCat = e.target.value as DoorCategory;
                    const wet =
                      markerEditScope === 'single'
                        ? isMarkerInWetSpace(selectedMarker, floor)
                        : dictEntry
                          ? isScheduleEntryWetZone(dictEntry)
                          : false;
                    const nextAllocs = buildDefaultAllocationsForCategory(nextCat, billingItems, {
                      isWetZone: wet,
                      codePrefix:
                        markerEditScope === 'single'
                          ? `m_${selectedMarker.id}`
                          : `alloc_${displayCode}`,
                    });
                    if (markerEditScope === 'code' && onUpdateScheduleEntry) {
                      // Atomically updates schedule_dict AND clears all per-marker category/allocation overrides across ALL floors
                      onUpdateScheduleEntry(selectedMarker.code, {
                        category: nextCat,
                        quoteAllocations: nextAllocs,
                      });
                      onNotify?.(
                        'success',
                        `✓ 已將全案 ${projectCodeTotal} 處 ${displayCode} 統一改為「${nextCat}」`
                      );
                    } else {
                      updateMarker(selectedMarker.id, {
                        override_category: nextCat,
                        override_quote_allocations: nextAllocs,
                        raw_category: undefined,
                      });
                      onNotify?.('info', `✓ 僅更新此處 ${displayCode} 為「${nextCat}」`);
                    }
                  }
                }}
                className="w-full h-8 rounded-lg bg-slate-950 border border-slate-700 px-2.5 text-xs text-slate-100"
              >
                {allCategories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
                {onAddCustomCategory && (
                  <option value={ADD_CUSTOM_CATEGORY_SENTINEL}>＋ 新增自訂分類...</option>
                )}
              </select>
            </div>

            {/* 3. 請款品項 (Items ONLY — multiplier & formula edited in 請款報價台) */}
            <div className="rounded-xl bg-slate-950/60 border border-slate-800 p-2.5 space-y-1.5">
              <QuoteAllocationsEditor
                mode="items_only"
                allocations={activeAllocations}
                width={spec.width}
                height={spec.height}
                category={spec.category}
                billingItems={billingItems}
                onChange={handleAllocationsChange}
                title={
                  markerEditScope === 'single'
                    ? `本位置（${effUnit}）掛載請款品項`
                    : `全案 ${selectedMarker.code} 掛載請款品項`
                }
              />
              <div className="text-[10px] text-slate-500">
                💡 次數與計算公式請於「請款報價台」各分頁長按調整
              </div>
            </div>

            {/* Ignore Toggle & Done */}
            <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-800">
              <button
                type="button"
                onClick={() =>
                  updateMarker(selectedMarker.id, { ignored: !selectedMarker.ignored })
                }
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold flex items-center gap-1 border transition ${
                  selectedMarker.ignored
                    ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                    : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                }`}
              >
                {selectedMarker.ignored ? (
                  <>
                    <Eye className="w-3.5 h-3.5" />
                    取消忽略
                  </>
                ) : (
                  <>
                    <EyeOff className="w-3.5 h-3.5" />
                    標記忽略
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={closeMarkerSpeechBubble}
                className="px-4 py-1.5 rounded-lg bg-sky-500 text-slate-950 font-extrabold text-xs"
              >
                完成
              </button>
            </div>
          </AnchoredSpeechBubble>
        );
      })()}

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
                <span className="px-3 py-1 rounded-xl bg-blue-600/25 text-blue-200 font-bold text-sm border border-blue-400/50">
                  浴廁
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
                {prioritizedUnits.map((u) => {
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
                    ↩️ 還原此浴廁（納入計算）
                  </>
                ) : (
                  <>
                    <Trash2 className="w-4 h-4" />
                    🚫 忽略此誤判浴廁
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

      {/* Quick-Add Custom Category Modal (from marker category override dropdown) */}
      {newCatMarkerId && onAddCustomCategory && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setNewCatMarkerId(null)}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const added = onAddCustomCategory(newCatDraft);
              if (!added) return;
              const targetMk = floor.markers.find((m) => m.id === newCatMarkerId);
              if (targetMk && markerEditScope === 'code' && onUpdateScheduleEntry) {
                const displayC = normalizeCode(targetMk.code) || targetMk.code;
                const nextAllocs = buildDefaultAllocationsForCategory(added, billingItems, {
                  isWetZone: false,
                  codePrefix: `alloc_${displayC}`,
                });
                const floorsScope = allFloors && allFloors.length > 0 ? allFloors : [floor];
                const cnt = countCodeOccurrencesAcrossFloors(
                  floorsScope,
                  spaceBases.standard_floors,
                  targetMk.code
                ).displayTotal;
                onUpdateScheduleEntry(targetMk.code, {
                  category: added,
                  quoteAllocations: nextAllocs,
                });
                onNotify?.('success', `✓ 已將全案 ${cnt} 處 ${displayC} 統一改為「${added}」`);
              } else if (targetMk) {
                const nextAllocs = buildDefaultAllocationsForCategory(added, billingItems, {
                  isWetZone: isMarkerInWetSpace(targetMk, floor),
                  codePrefix: `m_${targetMk.id}`,
                });
                updateMarker(newCatMarkerId, {
                  override_category: added,
                  override_quote_allocations: nextAllocs,
                  raw_category: undefined,
                });
                onNotify?.(
                  'info',
                  `✓ 僅更新此處 ${normalizeCode(targetMk.code) || targetMk.code} 為「${added}」`
                );
              }
              setNewCatDraft('');
              setNewCatMarkerId(null);
            }}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-sm rounded-t-3xl sm:rounded-2xl bg-slate-900 border border-orange-500/50 shadow-2xl p-5 space-y-4 safe-bottom"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-white">＋ 新增自訂工項分類</h3>
              <button
                type="button"
                onClick={() => setNewCatMarkerId(null)}
                className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-400">
              建立後將立即套用至此門窗標點，並同步連動彙總明細與請款報價台。
            </p>
            <input
              type="text"
              autoFocus
              required
              value={newCatDraft}
              onChange={(e) => setNewCatDraft(e.target.value)}
              placeholder="輸入分類名稱（如：廚房門）"
              className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-orange-400 focus:outline-none"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setNewCatMarkerId(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-400 hover:text-white"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={!newCatDraft.trim()}
                className="px-4 py-2 rounded-xl bg-orange-500 hover:bg-orange-400 disabled:opacity-40 text-slate-950 font-extrabold text-xs transition"
              >
                確認新增並套用
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Manual Add-Marker Modal (＋ 手動補點) */}
      {addMarkerDraft && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setAddMarkerDraft(null)}
        >
          <form
            onSubmit={handleConfirmAddMarker}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-slate-900 border border-violet-500/55 shadow-2xl max-h-[90vh] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                  <PlusCircle className="w-4 h-4 text-violet-400" />
                  ＋ 手動補點（補標原圖遺漏門窗）
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5 font-mono">
                  補點座標 ({Math.round(addMarkerDraft.point.x)},{' '}
                  {Math.round(addMarkerDraft.point.y)}) · {floor.name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAddMarkerDraft(null)}
                className="p-2 rounded-xl bg-slate-800 text-slate-400 hover:text-white"
                aria-label="關閉手動補點視窗"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto flex-1">
              {/* 1. Door/Window Code Selection (Existing quick pills + Dropdown + New code option) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-bold text-slate-200">選擇門窗編號</label>
                  <button
                    type="button"
                    onClick={() =>
                      setAddMarkerDraft({
                        ...addMarkerDraft,
                        isNewCode: !addMarkerDraft.isNewCode,
                      })
                    }
                    className="text-[11px] font-bold text-violet-300 hover:text-violet-200 underline"
                  >
                    {addMarkerDraft.isNewCode ? '改選已有編號' : '＋ 輸入新編號'}
                  </button>
                </div>

                {!addMarkerDraft.isNewCode ? (
                  <>
                    <select
                      aria-label="補點門窗編號"
                      value={addMarkerDraft.code}
                      onChange={(e) =>
                        setAddMarkerDraft({ ...addMarkerDraft, code: e.target.value })
                      }
                      className="w-full h-10 rounded-xl bg-slate-950 border border-slate-700 px-3 text-xs font-bold text-slate-100 focus:border-violet-400 focus:outline-none"
                    >
                      {sortedScheduleCodes.map((s) => (
                        <option key={s.code} value={s.code}>
                          {s.code} · {s.category} ({s.width.toFixed(2)}×{s.height.toFixed(2)}m)
                          {s.label ? ` — ${s.label}` : ''}
                        </option>
                      ))}
                    </select>

                    <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto pt-0.5">
                      {sortedScheduleCodes.map((s) => {
                        const active = addMarkerDraft.code === s.code;
                        return (
                          <button
                            key={s.code}
                            type="button"
                            onClick={() =>
                              setAddMarkerDraft({ ...addMarkerDraft, code: s.code })
                            }
                            className={`px-2.5 py-1 rounded-xl border text-[11px] font-mono font-bold transition ${
                              active
                                ? 'bg-violet-500 text-slate-950 border-violet-300 shadow'
                                : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-600'
                            }`}
                          >
                            {s.code}
                            <span className="ml-1 text-[10px] opacity-80 font-sans">
                              {s.category}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </>
                ) : (
                  <div className="rounded-xl bg-slate-950 border border-violet-500/40 p-3 space-y-2.5">
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        autoFocus
                        required
                        value={addMarkerDraft.customCode}
                        onChange={(e) =>
                          setAddMarkerDraft({
                            ...addMarkerDraft,
                            customCode: e.target.value,
                          })
                        }
                        placeholder="輸入新編號（如 D9）"
                        className="rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-xs font-mono font-bold text-white focus:border-violet-400 focus:outline-none"
                      />
                      <select
                        value={addMarkerDraft.newCategory}
                        onChange={(e) =>
                          setAddMarkerDraft({
                            ...addMarkerDraft,
                            newCategory: e.target.value as DoorCategory,
                          })
                        }
                        className="rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-2 text-xs text-slate-100"
                      >
                        {allCategories.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="number"
                        step="0.01"
                        min="0.1"
                        value={addMarkerDraft.newWidth}
                        onChange={(e) =>
                          setAddMarkerDraft({
                            ...addMarkerDraft,
                            newWidth: e.target.value,
                          })
                        }
                        placeholder="寬度 (m)"
                        className="rounded-lg bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs font-mono text-white"
                      />
                      <input
                        type="number"
                        step="0.01"
                        min="0.1"
                        value={addMarkerDraft.newHeight}
                        onChange={(e) =>
                          setAddMarkerDraft({
                            ...addMarkerDraft,
                            newHeight: e.target.value,
                          })
                        }
                        placeholder="高度 (m)"
                        className="rounded-lg bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs font-mono text-white"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* 2. Target Unit Assignment */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <label className="font-bold text-slate-200">指定所屬戶別</label>
                  <span className="text-[11px] text-emerald-300 font-semibold">
                    {addMarkerDraft.autoUnitSource}：{addMarkerDraft.unit}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {prioritizedUnits.map((u) => {
                    const active = addMarkerDraft.unit === u;
                    return (
                      <button
                        key={u}
                        type="button"
                        onClick={() => setAddMarkerDraft({ ...addMarkerDraft, unit: u })}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition ${
                          active
                            ? 'bg-sky-500 text-slate-950 border-sky-300 shadow'
                            : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-600'
                        }`}
                      >
                        {u}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="p-4 border-t border-slate-800 bg-slate-950/90 flex items-center justify-end gap-2 safe-bottom">
              <button
                type="button"
                onClick={() => setAddMarkerDraft(null)}
                className="px-4 py-2.5 rounded-xl text-xs font-semibold text-slate-400 hover:text-white"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={
                  addMarkerDraft.isNewCode
                    ? !addMarkerDraft.customCode.trim()
                    : !addMarkerDraft.code.trim()
                }
                className="px-5 py-2.5 rounded-xl bg-violet-500 hover:bg-violet-400 disabled:opacity-40 text-slate-950 font-extrabold text-xs inline-flex items-center gap-1.5 transition"
              >
                <Check className="w-4 h-4" />
                確認新增補點
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
