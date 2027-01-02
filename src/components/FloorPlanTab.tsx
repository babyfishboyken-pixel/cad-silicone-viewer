import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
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
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  Sparkles,
  Square,
  Stamp,
  Tag,
  Trash2,
  Undo2,
  Wand2,
  X,
} from 'lucide-react';
import {
  DEFAULT_DOOR_CATEGORIES,
  type BathroomMarker,
  type BillingItemConfig,
  type CadLayerRole,
  type ComputedSpaceBases,
  type DoorCategory,
  type FloorMarker,
  type FloorPdfUnderlayRef,
  type FloorPlanData,
  type GasConfig,
  type Point2D,
  type QuoteAllocation,
  type ScheduleEntry,
  type UnitMarkerLabel,
  type WallSegment,
  type ZoneShape,
} from '../types/project';
import {
  computeLayerBBoxes,
  computeVisibleFloorBounds,
  estimatePruneSavings,
  findClosestVisibleLayerAtWorldPoint,
  getDefaultHiddenLayerNames,
  getInitialHiddenLayerNames,
  getWallOnlyHiddenLayerNames,
  pruneOrphanSpaceLabels,
} from '../utils/cadLayerGeometry';
import {
  computeFloorBathStats,
  getEffectiveBathroomUnit,
  getEffectiveMarkerSchedule,
  getEffectiveMarkerUnit,
  roundTo,
} from '../utils/calcEngine';
import {
  ADD_CUSTOM_CATEGORY_SENTINEL,
  getCategoryShortLabel,
  getCategorySvgPalette,
} from '../utils/categories';
import {
  alignSubStandardFloorWithStandard,
  isMarkerInherited,
  isSubStandardOutdated,
} from '../utils/standardFloorAlignment';
import {
  composePdfOverlayMatrix,
  DEFAULT_PDF_OVERLAY_ADJUST,
  deleteFloorPdfBasemap,
  getFloorPdfBasemap,
  makeBasemapKey,
  saveFloorPdfBasemap,
  transformVectorLayersByAdjust,
  type FloorPdfBasemapRecord,
  type PdfOverlayAdjust,
} from '../utils/floorPdfBasemapCache';
import { PdfBasemapModal } from './PdfBasemapModal';
import {
  computeAdaptiveLabelScale,
  computeMarkerOnlyLayout,
  getCollisionZoomBucket,
  type PrimaryMarkerNode,
} from '../utils/labelLayout';
import {
  clearMarkerLocalOverrides,
  countCodeOccurrencesAcrossFloors,
  findScheduleEntry,
  formatDisplayCode,
  hasMarkerLocalOverride,
  normalizeCode,
  splitSuffixedCode,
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
import { renderCadBasemapToCanvas } from '../utils/cadCanvasRenderer';
import { AiAuditDrawer } from './AiAuditDrawer';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';
import { runCategoryAuditViaEngine, type EngineConnectionInfo } from '../services/localEngineApi';
import {
  deleteFloorUnderlayFromDrive,
  downloadFloorUnderlayFromDrive,
  uploadFloorUnderlayToDrive,
} from '../services/gasApi';
import type {
  AuditIssue,
  AuditSeverity,
  AuditSummary,
  AuditWhitelistEntry,
} from '../types/audit';
import {
  addAuditWhitelistEntry,
  buildCategoryAuditItems,
  filterIssuesByWhitelist,
  isValidPhysicalCategory,
  loadAuditWhitelist,
  removeAuditWhitelistEntry,
} from '../utils/aiAudit';

const MIN_ZOOM = 0.7;
const MAX_ZOOM = 12;

type ToolMode =
  | 'browse'
  | 'rect'
  | 'polygon'
  | 'add_marker'
  | 'delete_marker'
  | 'add_space'
  | 'delete_space'
  | 'ignore_marker';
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

export interface FloorPlanHotspotConfig {
  /** Map of marker.id -> true if mounted on the active billing item */
  mountedMarkerIds: Record<string, boolean>;
  onClickMarker: (marker: FloorMarker, clientX: number, clientY: number) => void;
}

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
  onNotify?: (
    type: 'success' | 'error' | 'info',
    text: string,
    action?: { label: string; onClick: () => void }
  ) => void;
  onRestoreStampSnapshot?: (snap: {
    schedule_dict: Record<string, ScheduleEntry>;
    standard_floor: FloorPlanData;
    standard_floors?: FloorPlanData[];
    non_standard_floors: FloorPlanData[];
  }) => void;
  initialHighlightCode?: string | null;
  headerBadge?: string;
  onCloseModal?: () => void;
  projectId?: string;
  projectName?: string;
  gasConfig?: GasConfig;
  isDemoMode?: boolean;
  engineBaseUrl?: string;
  isEngineOnline?: boolean;
  onReconnectEngine?: () => Promise<EngineConnectionInfo>;
  apiSecret?: string;
  triggerCategoryAuditNonce?: number;
  hotspotConfig?: FloorPlanHotspotConfig;
  previewOnly?: boolean;
  standardFloorRef?: FloorPlanData;
  outdatedSubStandardCount?: number;
  onResyncAllSubStandard?: () => void;
  onResyncFromStandard?: () => void;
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
  onNotify,
  onRestoreStampSnapshot,
  initialHighlightCode,
  headerBadge,
  onCloseModal,
  projectId,
  projectName,
  gasConfig,
  isDemoMode = false,
  engineBaseUrl,
  isEngineOnline = false,
  onReconnectEngine,
  apiSecret,
  triggerCategoryAuditNonce,
  hotspotConfig,
  previewOnly = false,
  standardFloorRef,
  outdatedSubStandardCount = 0,
  onResyncAllSubStandard,
  onResyncFromStandard,
}) => {
  const isHotspotMode = Boolean(hotspotConfig);
  const [toolMode, setToolMode] = useState<ToolMode>('browse');
  const [displayMode, setDisplayMode] = useState<'code' | 'category'>('code');
  const [stampCategory, setStampCategory] = useState<DoorCategory | null>(null);
  const [stampScope, setStampScope] = useState<'single' | 'code'>('single');
  const [ignoreScope, setIgnoreScope] = useState<'single' | 'code'>('single');
  const [targetUnit, setTargetUnit] = useState<string>(unitsList[0] || 'A1');
  const [fullscreen, setFullscreen] = useState(false);
  const [showZones, setShowZones] = useState(true);
  const [hiddenZoneIds, setHiddenZoneIds] = useState<Set<string>>(() => new Set());
  const [baseMapMode, setBaseMapMode] = useState<'full' | 'walls_only'>('full');
  const [layoffMode, setLayoffMode] = useState(false);
  const [layoffUndoStack, setLayoffUndoStack] = useState<string[][]>([]);
  const [pruneModalOpen, setPruneModalOpen] = useState(false);
  const [pendingDeleteMarker, setPendingDeleteMarker] = useState<FloorMarker | null>(null);
  const [addSpaceDraft, setAddSpaceDraft] = useState<{ point: Point2D; name: string } | null>(null);
  const [pendingDeleteSpace, setPendingDeleteSpace] = useState<
    | { kind: 'space'; index: number; name: string }
    | { kind: 'bath'; bathId: string; name: string; unit: string }
    | null
  >(null);

  // Per-floor local IndexedDB PDF Basemap Overlay (strictly local, never written to GAS)
  const [pdfOverlayRecord, setPdfOverlayRecord] = useState<FloorPdfBasemapRecord | null>(null);
  const [pdfOverlayUrl, setPdfOverlayUrl] = useState<string | null>(null);
  const [pdfOverlayModalOpen, setPdfOverlayModalOpen] = useState(false);
  const [pdfOverlayInitialFile, setPdfOverlayInitialFile] = useState<File | null>(null);
  const [pdfAdjustOpen, setPdfAdjustOpen] = useState(false);
  const [pdfAdjustStepMode, setPdfAdjustStepMode] = useState<'coarse' | 'fine'>('fine');
  const [pdfScaleDraft, setPdfScaleDraft] = useState('100.0');
  const pdfOverlayFileInputRef = useRef<HTMLInputElement | null>(null);
  const pdfOpacitySaveTimerRef = useRef<number | null>(null);
  const pdfAdjustSaveTimerRef = useRef<number | null>(null);
  const pdfOverlayRecordRef = useRef<FloorPdfBasemapRecord | null>(null);
  pdfOverlayRecordRef.current = pdfOverlayRecord;
  const pdfRepeatDelayRef = useRef<number | null>(null);
  const pdfRepeatIntervalRef = useRef<number | null>(null);

  const effectiveProjectKey = projectId?.trim() || projectName?.trim() || 'default_project';
  const [pdfCloudSyncText, setPdfCloudSyncText] = useState<string | null>(null);
  const cloudUnderlaySyncTimerRef = useRef<number | null>(null);

  const buildCloudUnderlayRef = useCallback(
    (rec: FloorPdfBasemapRecord): FloorPdfUnderlayRef => {
      const adj = rec.adjust ?? DEFAULT_PDF_OVERLAY_ADJUST;
      return {
        assetKey: `underlay_${floor.id}`,
        driveFileId: rec.driveFileId || floor.pdf_underlay?.driveFileId || '',
        ...(rec.layersDriveFileId || floor.pdf_underlay?.layersDriveFileId
          ? { layersDriveFileId: rec.layersDriveFileId || floor.pdf_underlay?.layersDriveFileId }
          : {}),
        fileName: rec.fileName || '底圖.pdf',
        page: rec.pageNumber || 1,
        offsetX: adj.offsetX,
        offsetY: adj.offsetY,
        scale: adj.scaleFactor,
        rotation: adj.rotationDeg,
        opacity: rec.opacity,
        visible: rec.visible,
        ...(rec.hiddenLayers && rec.hiddenLayers.length > 0 ? { hiddenLayers: rec.hiddenLayers } : {}),
        updatedAt: rec.cloudUpdatedAt || floor.pdf_underlay?.updatedAt || new Date().toISOString(),
      };
    },
    [floor.id, floor.pdf_underlay]
  );

  const syncUnderlayRefToFloor = useCallback(
    (rec: FloorPdfBasemapRecord, immediate = false) => {
      if (cloudUnderlaySyncTimerRef.current !== null) {
        window.clearTimeout(cloudUnderlaySyncTimerRef.current);
        cloudUnderlaySyncTimerRef.current = null;
      }
      const commitRef = () => {
        const refObj = buildCloudUnderlayRef(rec);
        onUpdateFloor((prev) => ({
          ...prev,
          pdf_underlay: refObj,
        }));
      };
      if (immediate) {
        commitRef();
      } else {
        cloudUnderlaySyncTimerRef.current = window.setTimeout(() => {
          cloudUnderlaySyncTimerRef.current = null;
          commitRef();
        }, 350);
      }
    },
    [buildCloudUnderlayRef, onUpdateFloor]
  );

  useEffect(() => {
    let cancelled = false;
    const cloudRef = floor.pdf_underlay;

    const loadOrHydrate = async () => {
      let localRec = await getFloorPdfBasemap(effectiveProjectKey, floor.id);
      if (!localRec && projectName?.trim() && projectName.trim() !== effectiveProjectKey) {
        localRec = await getFloorPdfBasemap(projectName.trim(), floor.id);
      }
      if (cancelled) return;

      const cloudMatchesLocal =
        Boolean(localRec?.vectorLayers?.length) &&
        (!cloudRef?.updatedAt || localRec?.cloudUpdatedAt === cloudRef.updatedAt);

      if (localRec && (cloudMatchesLocal || !cloudRef)) {
        const mergedRec: FloorPdfBasemapRecord = cloudRef
          ? {
              ...localRec,
              visible: cloudRef.visible,
              opacity: cloudRef.opacity,
              hiddenLayers: cloudRef.hiddenLayers ?? localRec.hiddenLayers,
              driveFileId: cloudRef.driveFileId || localRec.driveFileId,
              layersDriveFileId: cloudRef.layersDriveFileId || localRec.layersDriveFileId,
              cloudUpdatedAt: cloudRef.updatedAt || localRec.cloudUpdatedAt,
              adjust: {
                offsetX: cloudRef.offsetX,
                offsetY: cloudRef.offsetY,
                scaleFactor: cloudRef.scale,
                rotationDeg: cloudRef.rotation,
              },
            }
          : localRec;
        setPdfOverlayRecord(mergedRec);
        return;
      }

      if (
        cloudRef &&
        !isDemoMode &&
        gasConfig?.url &&
        (cloudRef.layersDriveFileId || cloudRef.driveFileId)
      ) {
        setPdfCloudSyncText('正在從雲端 Drive 載入本層 PDF 底圖...');
        try {
          const downloaded = await downloadFloorUnderlayFromDrive(gasConfig, {
            projectName: effectiveProjectKey,
            floorId: floor.id,
            layersDriveFileId: cloudRef.layersDriveFileId,
            driveFileId: cloudRef.driveFileId,
          });
          if (cancelled) return;
          if (downloaded.vectorLayers && downloaded.vectorLayers.length > 0) {
            const hydrated: FloorPdfBasemapRecord = {
              key: makeBasemapKey(effectiveProjectKey, floor.id),
              projectId: effectiveProjectKey,
              floorId: floor.id,
              fileName: cloudRef.fileName || downloaded.fileName || '底圖.pdf',
              pageNumber: cloudRef.page || 1,
              totalPages: cloudRef.page || 1,
              vectorLayers: downloaded.vectorLayers,
              hiddenLayers: cloudRef.hiddenLayers || [],
              driveFileId: cloudRef.driveFileId,
              layersDriveFileId: cloudRef.layersDriveFileId || downloaded.driveFileId,
              cloudUpdatedAt: cloudRef.updatedAt || downloaded.updatedAt || '',
              adjust: {
                offsetX: cloudRef.offsetX,
                offsetY: cloudRef.offsetY,
                scaleFactor: cloudRef.scale,
                rotationDeg: cloudRef.rotation,
              },
              visible: cloudRef.visible,
              opacity: cloudRef.opacity,
              updatedAt: Date.now(),
            };
            pdfOverlayRecordRef.current = hydrated;
            setPdfOverlayRecord(hydrated);
            await saveFloorPdfBasemap(hydrated);
          }
        } catch (err) {
          if (!cancelled) {
            onNotify?.(
              'info',
              `雲端 PDF 底圖載入失敗（可重新「套 PDF 底圖」）：${
                err instanceof Error ? err.message : '網路錯誤'
              }`
            );
          }
        } finally {
          if (!cancelled) setPdfCloudSyncText(null);
        }
        return;
      }

      setPdfOverlayRecord(localRec);
    };

    void loadOrHydrate();
    return () => {
      cancelled = true;
    };
  }, [
    effectiveProjectKey,
    floor.id,
    floor.pdf_underlay?.updatedAt,
    floor.pdf_underlay?.layersDriveFileId,
    floor.pdf_underlay?.driveFileId,
    gasConfig,
    isDemoMode,
  ]);

  useEffect(() => {
    if (!pdfOverlayRecord?.imageBlob) {
      setPdfOverlayUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      return;
    }
    const nextUrl = URL.createObjectURL(pdfOverlayRecord.imageBlob);
    setPdfOverlayUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return nextUrl;
    });
    return () => {
      URL.revokeObjectURL(nextUrl);
    };
  }, [pdfOverlayRecord?.imageBlob]);

  useEffect(() => {
    const sf = pdfOverlayRecord?.adjust?.scaleFactor ?? 1;
    setPdfScaleDraft((sf * 100).toFixed(1));
  }, [pdfOverlayRecord?.adjust?.scaleFactor, pdfOverlayRecord?.key]);

  const stopPdfRepeatAdjust = useCallback(() => {
    if (pdfRepeatDelayRef.current !== null) {
      window.clearTimeout(pdfRepeatDelayRef.current);
      pdfRepeatDelayRef.current = null;
    }
    if (pdfRepeatIntervalRef.current !== null) {
      window.clearInterval(pdfRepeatIntervalRef.current);
      pdfRepeatIntervalRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      if (pdfOpacitySaveTimerRef.current !== null) {
        window.clearTimeout(pdfOpacitySaveTimerRef.current);
      }
      if (pdfAdjustSaveTimerRef.current !== null) {
        window.clearTimeout(pdfAdjustSaveTimerRef.current);
      }
      if (cloudUnderlaySyncTimerRef.current !== null) {
        window.clearTimeout(cloudUnderlaySyncTimerRef.current);
      }
      stopPdfRepeatAdjust();
    };
  }, [stopPdfRepeatAdjust]);

  const applyPdfOverlayAdjust = useCallback(
    (updater: (prev: PdfOverlayAdjust) => PdfOverlayAdjust, immediateSave = false) => {
      const current = pdfOverlayRecordRef.current;
      if (!current) return;
      const baseAdj = current.adjust ?? DEFAULT_PDF_OVERLAY_ADJUST;
      const nextAdj = updater(baseAdj);
      const nextRec: FloorPdfBasemapRecord = {
        ...current,
        adjust: {
          offsetX: Number.isFinite(nextAdj.offsetX) ? nextAdj.offsetX : 0,
          offsetY: Number.isFinite(nextAdj.offsetY) ? nextAdj.offsetY : 0,
          scaleFactor: Math.min(5, Math.max(0.1, Number.isFinite(nextAdj.scaleFactor) ? nextAdj.scaleFactor : 1)),
          rotationDeg: Number.isFinite(nextAdj.rotationDeg) ? nextAdj.rotationDeg : 0,
        },
        updatedAt: Date.now(),
      };
      pdfOverlayRecordRef.current = nextRec;
      setPdfOverlayRecord(nextRec);
      if (pdfAdjustSaveTimerRef.current !== null) {
        window.clearTimeout(pdfAdjustSaveTimerRef.current);
        pdfAdjustSaveTimerRef.current = null;
      }
      if (immediateSave) {
        void saveFloorPdfBasemap(nextRec);
        syncUnderlayRefToFloor(nextRec, true);
      } else {
        pdfAdjustSaveTimerRef.current = window.setTimeout(() => {
          pdfAdjustSaveTimerRef.current = null;
          void saveFloorPdfBasemap(nextRec);
        }, 200);
        syncUnderlayRefToFloor(nextRec, false);
      }
    },
    [syncUnderlayRefToFloor]
  );

  const startPdfRepeatAdjust = useCallback(
    (stepFn: () => void) => {
      stopPdfRepeatAdjust();
      stepFn();
      pdfRepeatDelayRef.current = window.setTimeout(() => {
        pdfRepeatIntervalRef.current = window.setInterval(stepFn, 65);
      }, 320);
    },
    [stopPdfRepeatAdjust]
  );

  const handleResetPdfOverlayAdjust = () => {
    applyPdfOverlayAdjust(() => ({ ...DEFAULT_PDF_OVERLAY_ADJUST }), true);
    onNotify?.('info', '已重設底圖微調至兩點對齊初始位置');
  };

  const handleTogglePdfOverlayVisible = () => {
    if (!pdfOverlayRecord) return;
    const nextRec: FloorPdfBasemapRecord = {
      ...pdfOverlayRecord,
      visible: !pdfOverlayRecord.visible,
      updatedAt: Date.now(),
    };
    setPdfOverlayRecord(nextRec);
    void saveFloorPdfBasemap(nextRec);
    syncUnderlayRefToFloor(nextRec, true);
  };

  const handleChangePdfOverlayOpacity = (nextOpacity: number) => {
    if (!pdfOverlayRecord) return;
    const clamped = Math.min(1, Math.max(0.15, nextOpacity));
    const nextRec: FloorPdfBasemapRecord = {
      ...pdfOverlayRecord,
      opacity: clamped,
      updatedAt: Date.now(),
    };
    setPdfOverlayRecord(nextRec);
    if (pdfOpacitySaveTimerRef.current !== null) {
      window.clearTimeout(pdfOpacitySaveTimerRef.current);
    }
    pdfOpacitySaveTimerRef.current = window.setTimeout(() => {
      void saveFloorPdfBasemap(nextRec);
    }, 220);
    syncUnderlayRefToFloor(nextRec, false);
  };

  const handleRemovePdfOverlay = async () => {
    const prevRec = pdfOverlayRecordRef.current;
    const prevCloudRef = floor.pdf_underlay;
    await deleteFloorPdfBasemap(effectiveProjectKey, floor.id);
    pdfOverlayRecordRef.current = null;
    setPdfOverlayRecord(null);
    onUpdateFloor((prev) => ({
      ...prev,
      pdf_underlay: undefined,
    }));
    if (!isDemoMode && gasConfig?.url && (prevCloudRef || prevRec?.driveFileId || prevRec?.layersDriveFileId)) {
      void deleteFloorUnderlayFromDrive(gasConfig, {
        projectName: effectiveProjectKey,
        floorId: floor.id,
        driveFileId: prevCloudRef?.driveFileId || prevRec?.driveFileId,
        layersDriveFileId: prevCloudRef?.layersDriveFileId || prevRec?.layersDriveFileId,
      }).catch(() => {});
    }
    onNotify?.('info', `已移除「${floor.name}」的 PDF 底圖（本機與雲端參照已清除）`);
  };

  // AI Audit state (shared drawer for current & future audit check types)
  const [auditScopeUnit] = useState<'ALL' | string>('ALL');
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [auditDrawerOpen, setAuditDrawerOpen] = useState(false);
  const [auditIssues, setAuditIssues] = useState<AuditIssue[]>([]);
  const [auditSummary, setAuditSummary] = useState<AuditSummary | null>(null);
  const [auditFilteredWhitelistCount, setAuditFilteredWhitelistCount] = useState(0);
  const [auditAllMissingNearbyTexts, setAuditAllMissingNearbyTexts] = useState(false);
  const [auditWhitelist, setAuditWhitelist] = useState<AuditWhitelistEntry[]>(() =>
    loadAuditWhitelist(projectName)
  );
  const [activeAuditIssueId, setActiveAuditIssueId] = useState<string | null>(null);
  const [auditHighlight, setAuditHighlight] = useState<{
    targetId: string;
    bbox: [number, number, number, number];
    severity: AuditSeverity;
    code: string;
  } | null>(null);
  const auditHighlightTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setAuditWhitelist(loadAuditWhitelist(projectName));
  }, [projectName]);

  useEffect(() => {
    return () => {
      if (auditHighlightTimerRef.current !== null) {
        window.clearTimeout(auditHighlightTimerRef.current);
      }
    };
  }, []);

  const lastAuditNonceRef = useRef(0);
  useEffect(() => {
    if (
      triggerCategoryAuditNonce &&
      triggerCategoryAuditNonce > lastAuditNonceRef.current
    ) {
      lastAuditNonceRef.current = triggerCategoryAuditNonce;
      void handleRunCategoryAudit();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [triggerCategoryAuditNonce]);
  const layoffHitMarkerRef = useRef(false);
  const layoffTapRef = useRef<{
    pointerId: number | null;
    startX: number;
    startY: number;
    startTime: number;
    maxTouches: number;
    maxMoveDist: number;
    multiTouchGuard: boolean;
  }>({
    pointerId: null,
    startX: 0,
    startY: 0,
    startTime: 0,
    maxTouches: 0,
    maxMoveDist: 0,
    multiTouchGuard: false,
  });
  const resetLayoffTap = () => {
    layoffTapRef.current = {
      pointerId: null,
      startX: 0,
      startY: 0,
      startTime: 0,
      maxTouches: 0,
      maxMoveDist: 0,
      multiTouchGuard: false,
    };
    layoffHitMarkerRef.current = false;
  };

  const [showUnitBadges, setShowUnitBadges] = useState(true);
  const [hiddenUnits, setHiddenUnits] = useState<Set<string>>(() => new Set());
  const [leftPopover, setLeftPopover] = useState<
    'none' | 'units' | 'spaces' | 'doors' | 'zones_filter' | 'zones' | 'cad_layers'
  >('none');
  const [labelVis, setLabelVis] = useState<SpaceVisibilityState>({
    bath: true,
    kitchen: true,
    living: true,
    bedroom: true,
    balcony: true,
    public: true,
  });
  // Memory refs for left-rail 4 buttons (short-tap restores previous partial selection)
  const lastHiddenUnitsRef = useRef<Set<string> | null>(null);
  const lastLabelVisRef = useRef<SpaceVisibilityState | null>(null);
  const lastHiddenRowKeysRef = useRef<Set<string> | null>(null);
  const lastHiddenZoneIdsRef = useRef<Set<string> | null>(null);
  const leftRailRef = useRef<HTMLDivElement | null>(null);
  const [pressingLeftBtn, setPressingLeftBtn] = useState<
    'units' | 'spaces' | 'doors' | 'zones_filter' | null
  >(null);
  const leftBtnPressRef = useRef<{
    key: 'units' | 'spaces' | 'doors' | 'zones_filter' | null;
    pointerId: number | null;
    startX: number;
    startY: number;
    startTime: number;
    feedbackTimer: number | null;
    triggerTimer: number | null;
    longTriggered: boolean;
    lastElapsed: number;
  }>({
    key: null,
    pointerId: null,
    startX: 0,
    startY: 0,
    startTime: 0,
    feedbackTimer: null,
    triggerTimer: null,
    longTriggered: false,
    lastElapsed: 0,
  });
  const stampTapRef = useRef<{
    markerId: string;
    pointerId: number;
    startX: number;
    startY: number;
    startTime: number;
    maxTouches: number;
  } | null>(null);
  const hotspotTapRef = useRef<{
    markerId: string;
    startX: number;
    startY: number;
    moved: boolean;
  } | null>(null);
  type StampUndoEntry =
    | { kind: 'single' }
    | {
        kind: 'project';
        code: string;
        snapshot: {
          schedule_dict: Record<string, ScheduleEntry>;
          standard_floor: FloorPlanData;
          standard_floors?: FloorPlanData[];
          non_standard_floors: FloorPlanData[];
        };
      };
  const [stampUndoStack, setStampUndoStack] = useState<StampUndoEntry[]>([]);
  const [bathBreakdownOpen, setBathBreakdownOpen] = useState(false);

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
  const [markerEditScope, setMarkerEditScope] = useState<'code' | 'single'>('single');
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

  // CAD Multi-Layer geometry & persisted hiddenLayers (with local IndexedDB vector PDF basemap override when visible)
  const activePdfVectorLayers = useMemo(() => {
    if (!pdfOverlayRecord?.visible || !pdfOverlayRecord.vectorLayers?.length) return null;
    return transformVectorLayersByAdjust(
      pdfOverlayRecord.vectorLayers,
      pdfOverlayRecord.adjust,
      Boolean(floor.y_up)
    );
  }, [pdfOverlayRecord, floor.y_up]);

  const cadLayers = activePdfVectorLayers ?? (floor.cadLayers || []);
  const hasCadLayers = cadLayers.length > 0;
  const hiddenLayersList = useMemo(
    () =>
      activePdfVectorLayers
        ? pdfOverlayRecord?.hiddenLayers ?? []
        : getInitialHiddenLayerNames(floor),
    [activePdfVectorLayers, pdfOverlayRecord?.hiddenLayers, floor]
  );
  const hiddenLayerSet = useMemo(() => new Set(hiddenLayersList), [hiddenLayersList]);
  const visibleCadLayers = useMemo(
    () => cadLayers.filter((l) => !hiddenLayerSet.has(l.name)),
    [cadLayers, hiddenLayerSet]
  );
  const cadLayerBBoxes = useMemo(() => computeLayerBBoxes(cadLayers), [cadLayers]);
  const orderedVisibleCadLayers = useMemo(() => {
    const rank = (role: CadLayerRole, isDashed: boolean) => {
      if (isDashed || role === 'beam') return 0;
      if (role === 'other') return 1;
      if (role === 'detail') return 2;
      return 3; // 'wall' rendered crisply on top of fine/beam lines
    };
    return [...visibleCadLayers].sort(
      (a, b) => rank(a.role, Boolean(a.isDashed)) - rank(b.role, Boolean(b.isDashed))
    );
  }, [visibleCadLayers]);
  const pruneEstimate = useMemo(
    () => estimatePruneSavings(cadLayers, hiddenLayerSet),
    [cadLayers, hiddenLayerSet]
  );

  // Viewport transform (pan/zoom in SVG viewBox space) with dynamic VISIBLE-ONLY Fit-to-View + Y-up support
  const visibleBounds = useMemo(
    () => computeVisibleFloorBounds(floor, hiddenLayerSet),
    [floor, hiddenLayerSet]
  );
  const rawSpanX = Math.max(10, visibleBounds.maxX - visibleBounds.minX);
  const rawSpanY = Math.max(10, visibleBounds.maxY - visibleBounds.minY);
  const padX = rawSpanX * 0.06;
  const padY = rawSpanY * 0.06;
  const paddedBounds = useMemo(
    () => ({
      minX: visibleBounds.minX - padX,
      minY: visibleBounds.minY - padY,
      maxX: visibleBounds.maxX + padX,
      maxY: visibleBounds.maxY + padY,
    }),
    [visibleBounds.minX, visibleBounds.minY, visibleBounds.maxX, visibleBounds.maxY, padX, padY]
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
  const [canvasTick, setCanvasTick] = useState(0);

  const basemapCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const viewportTransformRef = useRef<HTMLDivElement | null>(null);
  const committedViewRef = useRef<{ zoom: number; pan: Point2D }>({
    zoom: 1,
    pan: { x: 0, y: 0 },
  });
  const liveViewRef = useRef<{ zoom: number; pan: Point2D; dirty: boolean }>({
    zoom: 1,
    pan: { x: 0, y: 0 },
    dirty: false,
  });
  const rafIdRef = useRef<number | null>(null);
  const wheelSettleTimerRef = useRef<number | null>(null);

  const applyLiveGpuTransform = useCallback(
    (nextZoom: number, nextPan: Point2D) => {
      liveViewRef.current = { zoom: nextZoom, pan: nextPan, dirty: true };
      if (rafIdRef.current !== null) return;
      rafIdRef.current = window.requestAnimationFrame(() => {
        rafIdRef.current = null;
        const box = viewportTransformRef.current;
        const cont = canvasContainerRef.current;
        if (!box || !cont) return;
        const w = cont.clientWidth;
        const h = cont.clientHeight;
        if (w <= 0 || h <= 0) return;

        const baseZoom = committedViewRef.current.zoom;
        const basePan = committedViewRef.current.pan;
        const lz = liveViewRef.current.zoom;
        const lp = liveViewRef.current.pan;

        const curW0 = vbWidth / baseZoom;
        const curH0 = vbHeight / baseZoom;
        const scale0 = Math.min(w / curW0, h / curH0);
        const offsetX0 = (w - curW0 * scale0) / 2;
        const offsetY0 = (h - curH0 * scale0) / 2;

        const curW1 = vbWidth / lz;
        const curH1 = vbHeight / lz;
        const scale1 = Math.min(w / curW1, h / curH1);
        const offsetX1 = (w - curW1 * scale1) / 2;
        const offsetY1 = (h - curH1 * scale1) / 2;

        const s = lz / baseZoom;
        const tx = offsetX1 - s * offsetX0 + ((curW1 - curW0) / 2 + (lp.x - basePan.x)) * scale1;
        const ty = offsetY1 - s * offsetY0 + ((curH1 - curH0) / 2 + (lp.y - basePan.y)) * scale1;

        box.style.transformOrigin = '0 0';
        box.style.willChange = 'transform';
        box.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${s})`;
      });
    },
    [vbWidth, vbHeight]
  );

  const commitLiveTransform = useCallback(() => {
    if (rafIdRef.current !== null) {
      window.cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    if (wheelSettleTimerRef.current !== null) {
      window.clearTimeout(wheelSettleTimerRef.current);
      wheelSettleTimerRef.current = null;
    }
    if (!liveViewRef.current.dirty) return;
    liveViewRef.current.dirty = false;
    setZoom(liveViewRef.current.zoom);
    setPan(liveViewRef.current.pan);
  }, []);

  const handleResetFitView = () => {
    liveViewRef.current = { zoom: 1, pan: { x: 0, y: 0 }, dirty: false };
    if (viewportTransformRef.current) {
      viewportTransformRef.current.style.transform = '';
      viewportTransformRef.current.style.willChange = '';
    }
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const applyHiddenLayers = useCallback(
    (nextHidden: string[], recordLayoffUndo = false) => {
      const deduped = Array.from(new Set(nextHidden));
      if (recordLayoffUndo) {
        const snapshot = [...hiddenLayersList];
        setLayoffUndoStack((prev) => [...prev.slice(-24), snapshot]);
      }
      const curOverlay = pdfOverlayRecordRef.current;
      if (curOverlay?.visible && curOverlay.vectorLayers?.length) {
        const nextRec: FloorPdfBasemapRecord = {
          ...curOverlay,
          hiddenLayers: deduped,
          updatedAt: Date.now(),
        };
        pdfOverlayRecordRef.current = nextRec;
        setPdfOverlayRecord(nextRec);
        void saveFloorPdfBasemap(nextRec);
        syncUnderlayRefToFloor(nextRec, false);
        return;
      }
      onUpdateFloor((prev) => ({
        ...prev,
        hiddenLayers: deduped,
      }));
    },
    [hiddenLayersList, onUpdateFloor]
  );

  const handleToggleCadLayer = (layerName: string, wantVisible: boolean) => {
    const next = new Set(hiddenLayerSet);
    if (wantVisible) next.delete(layerName);
    else next.add(layerName);
    applyHiddenLayers(Array.from(next), false);
  };

  const handleLayoffUndo = useCallback(() => {
    if (layoffUndoStack.length === 0) return;
    const prevHidden = layoffUndoStack[layoffUndoStack.length - 1];
    setLayoffUndoStack((stk) => stk.slice(0, -1));
    const curOverlay = pdfOverlayRecordRef.current;
    if (curOverlay?.visible && curOverlay.vectorLayers?.length) {
      const nextRec: FloorPdfBasemapRecord = {
        ...curOverlay,
        hiddenLayers: prevHidden,
        updatedAt: Date.now(),
      };
      pdfOverlayRecordRef.current = nextRec;
      setPdfOverlayRecord(nextRec);
      void saveFloorPdfBasemap(nextRec);
      syncUnderlayRefToFloor(nextRec, true);
    } else {
      onUpdateFloor((prev) => ({
        ...prev,
        hiddenLayers: prevHidden,
      }));
    }
    onNotify?.('info', '↩️ 已復原上一步隱藏圖層');
  }, [layoffUndoStack, onUpdateFloor, onNotify]);

  const handleConfirmPruneHiddenLayers = () => {
    if (!hasCadLayers || pruneEstimate.layerCount === 0) {
      setPruneModalOpen(false);
      return;
    }
    const est = pruneEstimate;
    const removeSet = new Set(est.layerNames);
    const curOverlay = pdfOverlayRecordRef.current;
    if (curOverlay?.visible && curOverlay.vectorLayers?.length) {
      const nextRec: FloorPdfBasemapRecord = {
        ...curOverlay,
        vectorLayers: curOverlay.vectorLayers.filter((l) => !removeSet.has(l.name)),
        hiddenLayers: (curOverlay.hiddenLayers || []).filter((n) => !removeSet.has(n)),
        updatedAt: Date.now(),
      };
      pdfOverlayRecordRef.current = nextRec;
      setPdfOverlayRecord(nextRec);
      void saveFloorPdfBasemap(nextRec);
      syncUnderlayRefToFloor(nextRec, true);
    } else {
      onUpdateFloor((prev) => ({
        ...prev,
        cadLayers: (prev.cadLayers || []).filter((l) => !removeSet.has(l.name)),
        hiddenLayers: (prev.hiddenLayers || []).filter((n) => !removeSet.has(n)),
      }));
    }
    setLayoffUndoStack([]);
    setPruneModalOpen(false);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    onNotify?.(
      'success',
      `🧹 已永久移除 ${est.layerCount} 個圖層（共 ${est.lineCount.toLocaleString()} 條線，約減少 ${est.estimatedKb} KB），請記得「💾 儲存至雲端」`
    );
  };

  // Reset pan/zoom, visibility & history when switching floors or loading a new project
  // NOTE: Intentionally keyed on floor.id & floor.bounds (NOT visibleBounds) so toggling CAD layers never wipes Undo/Mode state!
  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setPolyPoints([]);
    setRectDraft(null);
    setSelectedZoneId(null);
    setHiddenRowKeys(new Set());
    setHiddenUnits(new Set());
    setHiddenZoneIds(new Set());
    setUndoStack([]);
    setRedoStack([]);
    setStampUndoStack([]);
    setLayoffMode(false);
    setLayoffUndoStack([]);
    setPruneModalOpen(false);
  }, [floor.id, floor.bounds.minX, floor.bounds.maxX, floor.bounds.minY, floor.bounds.maxY]);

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
  const modalShieldUntilRef = useRef<number>(0);
  const [draggingUnitBadge, setDraggingUnitBadge] = useState<{
    unit: string;
    x: number;
    y: number;
    origX: number;
    origY: number;
  } | null>(null);
  const unitBadgeDragRef = useRef<{
    unit: string;
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    timerId: number | null;
    active: boolean;
  } | null>(null);
  const cancelUnitBadgeDrag = useCallback(() => {
    const cur = unitBadgeDragRef.current;
    if (cur && cur.timerId !== null) {
      window.clearTimeout(cur.timerId);
    }
    unitBadgeDragRef.current = null;
    setDraggingUnitBadge(null);
  }, []);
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
    resetLayoffTap();
    cancelUnitBadgeDrag();
    stampTapRef.current = null;
    setRectDraft(null);
    commitLiveTransform();
    clearBrowserSelection();
  }, [commitLiveTransform]);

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
          commitLiveTransform();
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
        commitLiveTransform();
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
  }, [resetCanvasInteractionState, commitLiveTransform]);

  // Reset all pointer/gesture/tap state whenever switching tool modes (prevents stale moved=true or stuck pointers)
  useEffect(() => {
    resetCanvasInteractionState();
  }, [toolMode, resetCanvasInteractionState]);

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
      layoffTapRef.current.multiTouchGuard = true;
      layoffTapRef.current.maxTouches = Math.max(
        layoffTapRef.current.maxTouches,
        e.touches.length
      );
      layoffTapRef.current.pointerId = null;
      stampTapRef.current = null;
      if (hotspotTapRef.current) hotspotTapRef.current.moved = true;
      setRectDraft(null);
    }
  };

  const handleTouchEnd = (e: React.TouchEvent<SVGSVGElement>) => {
    if (e.touches.length === 0) {
      pointersRef.current.clear();
      gestureRef.current.type = 'none';
      resetTapGuard();
      resetLayoffTap();
      commitLiveTransform();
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
      layoffTapRef.current.multiTouchGuard = true;
      layoffTapRef.current.maxTouches = Math.max(
        layoffTapRef.current.maxTouches,
        pointersRef.current.size
      );
      layoffTapRef.current.pointerId = null;
      stampTapRef.current = null;
      if (hotspotTapRef.current) hotspotTapRef.current.moved = true;

      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const contRect = canvasContainerRef.current?.getBoundingClientRect();
      const center = {
        x: (pts[0].x + pts[1].x) / 2 - (contRect?.left ?? 0),
        y: (pts[0].y + pts[1].y) / 2 - (contRect?.top ?? 0),
      };
      gestureRef.current = {
        type: 'pinch',
        startPan: { ...liveViewRef.current.pan },
        startZoom: liveViewRef.current.zoom,
        startCenter: center,
        startDist: Math.max(10, dist),
        moved: true,
      };
      setRectDraft(null);
      return;
    }

    // Fresh single-pointer touch/click: clear any stale multiTouchGuard or moved flag
    if (pointersRef.current.size === 1) {
      gestureRef.current.moved = false;
      tapGuardRef.current.multiTouchGuard = false;
    }

    if (toolMode === 'browse') {
      gestureRef.current = {
        type: 'pan',
        startPan: { ...liveViewRef.current.pan },
        startZoom: liveViewRef.current.zoom,
        startCenter: { x: e.clientX, y: e.clientY },
        startDist: 0,
        moved: false,
      };
      // Track strict single-finger short tap candidate for pure-math LAYOFF without blocking pan/pinch
      if (layoffMode && hasCadLayers && !layoffTapRef.current.multiTouchGuard) {
        layoffTapRef.current = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          startTime: performance.now(),
          maxTouches: 1,
          maxMoveDist: 0,
          multiTouchGuard: false,
        };
      }
    } else if (
      toolMode === 'add_marker' ||
      toolMode === 'polygon' ||
      toolMode === 'add_space' ||
      toolMode === 'delete_marker' ||
      toolMode === 'delete_space' ||
      toolMode === 'ignore_marker'
    ) {
      // Allow single-finger pan when dragging > 12px while preserving clean taps for tool actions
      gestureRef.current = {
        type: 'pan',
        startPan: { ...liveViewRef.current.pan },
        startZoom: liveViewRef.current.zoom,
        startCenter: { x: e.clientX, y: e.clientY },
        startDist: 0,
        moved: false,
      };
      if (toolMode === 'add_marker' || toolMode === 'polygon' || toolMode === 'add_space') {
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

    // Unit badge long-press drag handling
    const ubd = unitBadgeDragRef.current;
    if (ubd && ubd.pointerId === e.pointerId) {
      if (pointersRef.current.size >= 2) {
        cancelUnitBadgeDrag();
      } else if (!ubd.active) {
        if (Math.hypot(e.clientX - ubd.startX, e.clientY - ubd.startY) >= 10) {
          cancelUnitBadgeDrag();
        }
      } else {
        const wPt = clientToWorld(e.clientX, e.clientY);
        setDraggingUnitBadge((prev) => (prev ? { ...prev, x: wPt.x, y: wPt.y } : null));
        return;
      }
    }

    const cont = canvasContainerRef.current;
    const rect = cont?.getBoundingClientRect();
    if (!cont || !rect || rect.width <= 0 || rect.height <= 0) return;

    if (pointersRef.current.size >= 2) {
      tapGuardRef.current.multiTouchGuard = true;
      tapGuardRef.current.maxTouches = Math.max(
        tapGuardRef.current.maxTouches,
        pointersRef.current.size
      );
      tapGuardRef.current.activePointerId = null;
      layoffTapRef.current.multiTouchGuard = true;
      layoffTapRef.current.maxTouches = Math.max(
        layoffTapRef.current.maxTouches,
        pointersRef.current.size
      );
      layoffTapRef.current.pointerId = null;
    }

    if (gestureRef.current.type === 'pinch' && pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const mx1 = (pts[0].x + pts[1].x) / 2 - rect.left;
      const my1 = (pts[0].y + pts[1].y) / 2 - rect.top;
      const mx0 = gestureRef.current.startCenter.x;
      const my0 = gestureRef.current.startCenter.y;
      const ratio = dist / gestureRef.current.startDist;
      const rawNext = gestureRef.current.startZoom * ratio;
      const curZ = liveViewRef.current.zoom;
      const stepClamped = Math.min(curZ * 1.35, Math.max(curZ / 1.35, rawNext));
      const nextZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, stepClamped));

      const baseScale = Math.min(rect.width / vbWidth, rect.height / vbHeight);
      const s0 = gestureRef.current.startZoom * baseScale;
      const s1 = nextZoom * baseScale;
      const halfW = rect.width / 2;
      const halfH = rect.height / 2;

      applyLiveGpuTransform(nextZoom, {
        x: gestureRef.current.startPan.x + (mx1 - halfW) / s1 - (mx0 - halfW) / s0,
        y: gestureRef.current.startPan.y + (my1 - halfH) / s1 - (my0 - halfH) / s0,
      });
      return;
    }

    if (
      (toolMode === 'polygon' || toolMode === 'add_marker' || toolMode === 'add_space') &&
      tapGuardRef.current.activePointerId === e.pointerId
    ) {
      const moveDist = Math.hypot(
        e.clientX - tapGuardRef.current.startX,
        e.clientY - tapGuardRef.current.startY
      );
      if (moveDist > tapGuardRef.current.maxMoveDist) {
        tapGuardRef.current.maxMoveDist = moveDist;
      }
    }

    if (gestureRef.current.type === 'pan' && pointersRef.current.size === 1) {
      const distPx = Math.hypot(
        e.clientX - gestureRef.current.startCenter.x,
        e.clientY - gestureRef.current.startCenter.y
      );
      if (layoffMode && layoffTapRef.current.pointerId === e.pointerId) {
        const ltDist = Math.hypot(
          e.clientX - layoffTapRef.current.startX,
          e.clientY - layoffTapRef.current.startY
        );
        if (ltDist > layoffTapRef.current.maxMoveDist) {
          layoffTapRef.current.maxMoveDist = ltDist;
        }
      }
      const panThreshold = toolMode === 'browse' ? 6 : 12;
      if (distPx > panThreshold && !gestureRef.current.moved) {
        gestureRef.current.moved = true;
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
          capturedPointerIdsRef.current.add(e.pointerId);
        } catch {
          // ignore
        }
      }
      if (gestureRef.current.moved) {
        const curZoom = liveViewRef.current.zoom;
        const curW = vbWidth / curZoom;
        const curH = vbHeight / curZoom;
        const scale = Math.min(rect.width / curW, rect.height / curH);
        const dx = (e.clientX - gestureRef.current.startCenter.x) / scale;
        const dy = (e.clientY - gestureRef.current.startCenter.y) / scale;
        applyLiveGpuTransform(curZoom, {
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
    const ubd = unitBadgeDragRef.current;
    if (ubd && ubd.pointerId === e.pointerId) {
      if (ubd.timerId !== null) window.clearTimeout(ubd.timerId);
      const wasActive = ubd.active;
      const targetUnitName = ubd.unit;
      unitBadgeDragRef.current = null;
      setDraggingUnitBadge(null);
      if (wasActive) {
        pointersRef.current.delete(e.pointerId);
        gestureRef.current.type = 'none';
        gestureRef.current.moved = false;
        resetTapGuard();
        const wPt = clientToWorld(e.clientX, e.clientY);
        const finalX = roundTo(wPt.x, 1);
        const finalY = roundTo(wPt.y, 1);
        commitFloorChange((prev) => {
          const existing = Array.isArray(prev.unit_markers) ? [...prev.unit_markers] : [];
          const matchIdx = existing.findIndex(
            (u) => (isPublicUnit(u.unit) ? '公設' : u.unit) === targetUnitName
          );
          const updatedEntry: UnitMarkerLabel = {
            unit: targetUnitName,
            x: finalX,
            y: finalY,
            manual: true,
          };
          if (matchIdx >= 0) {
            existing[matchIdx] = updatedEntry;
          } else {
            existing.push(updatedEntry);
          }
          return { ...prev, unit_markers: existing };
        });
        onNotify?.('success', `✓ 已更新「${targetUnitName}」戶別標籤位置`);
        return;
      }
    }
    pointersRef.current.delete(e.pointerId);
    if (gestureRef.current.type === 'pinch' && pointersRef.current.size < 2) {
      gestureRef.current.type = 'none';
      commitLiveTransform();
    } else if (pointersRef.current.size === 0) {
      commitLiveTransform();
    }

    if (gestureRef.current.type === 'rect' && rectDraft) {
      const w = Math.abs(rectDraft.current.x - rectDraft.start.x);
      const h = Math.abs(rectDraft.current.y - rectDraft.start.y);
      const minDrag = 12 * unitScale;
      if (w > minDrag && h > minDrag) {
        commitZonePolygon('rect', rectToPolygon(rectDraft.start, rectDraft.current));
      }
      setRectDraft(null);
    } else if (
      (toolMode === 'polygon' || toolMode === 'add_marker' || toolMode === 'add_space') &&
      pointersRef.current.size === 0
    ) {
      const tg = tapGuardRef.current;
      const finalMoveDist = Math.max(
        tg.maxMoveDist,
        Math.hypot(e.clientX - tg.startX, e.clientY - tg.startY)
      );
      const elapsedMs = performance.now() - tg.startTime;

      // Strict single-tap validation: maxTouches === 1 (never multi-touch), movement < 14px, press < 800ms
      const isCleanSingleTap =
        !gestureRef.current.moved &&
        !tg.multiTouchGuard &&
        tg.maxTouches === 1 &&
        tg.activePointerId === e.pointerId &&
        finalMoveDist < 14 &&
        elapsedMs < 800;

      gestureRef.current.type = 'none';
      gestureRef.current.moved = false;
      resetTapGuard();

      if (isCleanSingleTap) {
        const wPt = clientToWorld(e.clientX, e.clientY);
        if (toolMode === 'polygon') {
          setPolyPoints((prev) => [...prev, wPt]);
        } else if (toolMode === 'add_space') {
          e.preventDefault();
          modalShieldUntilRef.current = performance.now() + 360;
          setAddSpaceDraft({ point: wPt, name: '客廳' });
        } else if (toolMode === 'add_marker') {
          e.preventDefault();
          modalShieldUntilRef.current = performance.now() + 360;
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
    } else if (
      (toolMode === 'delete_marker' ||
        toolMode === 'delete_space' ||
        toolMode === 'ignore_marker') &&
      pointersRef.current.size === 0
    ) {
      gestureRef.current.type = 'none';
      // Keep moved flag only through the immediate click event on SVG children, then clear on next frame
      requestAnimationFrame(() => {
        gestureRef.current.moved = false;
      });
    } else if (
      layoffMode &&
      hasCadLayers &&
      toolMode === 'browse' &&
      pointersRef.current.size === 0
    ) {
      const lt = layoffTapRef.current;
      const hitMarker = layoffHitMarkerRef.current;
      const finalMoveDist = Math.max(
        lt.maxMoveDist,
        Math.hypot(e.clientX - lt.startX, e.clientY - lt.startY)
      );
      const elapsedMs = performance.now() - lt.startTime;

      const isCleanLayoffTap =
        !hitMarker &&
        !gestureRef.current.moved &&
        gestureRef.current.type !== 'pinch' &&
        !lt.multiTouchGuard &&
        lt.maxTouches === 1 &&
        lt.pointerId === e.pointerId &&
        finalMoveDist < 8 &&
        elapsedMs < 350;

      resetLayoffTap();

      if (isCleanLayoffTap) {
        const svg = svgRef.current;
        if (svg) {
          const rect = svg.getBoundingClientRect();
          const pxPerWorld = Math.min(rect.width / curW, rect.height / curH);
          const maxWorldDist = pxPerWorld > 0 ? 12 / pxPerWorld : 12 * unitScale;
          const wPt = clientToWorld(e.clientX, e.clientY);
          const hit = findClosestVisibleLayerAtWorldPoint(
            wPt.x,
            wPt.y,
            visibleCadLayers,
            cadLayerBBoxes,
            maxWorldDist
          );
          if (hit) {
            const prevHidden = [...hiddenLayersList];
            const nextHidden = Array.from(new Set([...prevHidden, hit.layerName]));
            applyHiddenLayers(nextHidden, true);
            onNotify?.(
              'success',
              `✓ 已隱藏【${hit.layerName}】(${hit.lineCount.toLocaleString()}條線)`,
              {
                label: '↩️ 復原',
                onClick: () => {
                  onUpdateFloor((prev) => ({
                    ...prev,
                    hiddenLayers: prevHidden,
                  }));
                  setLayoffUndoStack((stk) => stk.slice(0, -1));
                },
              }
            );
          }
        }
      }
    }

    if (pointersRef.current.size === 0) {
      gestureRef.current.type = 'none';
      resetTapGuard();
      resetLayoffTap();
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
      const nextZoom = Math.min(
        MAX_ZOOM,
        Math.max(MIN_ZOOM, roundTo(liveViewRef.current.zoom * factor, 2))
      );
      applyLiveGpuTransform(nextZoom, liveViewRef.current.pan);
      if (wheelSettleTimerRef.current !== null) {
        window.clearTimeout(wheelSettleTimerRef.current);
      }
      wheelSettleTimerRef.current = window.setTimeout(() => {
        commitLiveTransform();
      }, 150);
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, [applyLiveGpuTransform, commitLiveTransform]);

  // Compute current SVG viewBox
  const curW = vbWidth / zoom;
  const curH = vbHeight / zoom;
  const curMinX = paddedBounds.minX + (vbWidth - curW) / 2 - pan.x;
  const curMinY = paddedBounds.minY + (vbHeight - curH) / 2 - pan.y;

  // Convert an SVG-space coordinate (already y-flipped) to live viewport pixel coordinates
  const svgPointToClient = (svgX: number, svgY: number): { x: number; y: number } | null => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const scale = Math.min(rect.width / curW, rect.height / curH);
    const renderedW = curW * scale;
    const renderedH = curH * scale;
    const offsetX = (rect.width - renderedW) / 2;
    const offsetY = (rect.height - renderedH) / 2;
    return {
      x: rect.left + offsetX + (svgX - curMinX) * scale,
      y: rect.top + offsetY + (svgY - curMinY) * scale,
    };
  };

  // Convert a world CAD coordinate to live viewport pixel coordinates for AnchoredSpeechBubble
  const worldToClient = (wx: number, wy: number): { x: number; y: number } | null => {
    return svgPointToClient(wx, toSvgY(wy));
  };

  // Zoom-adaptive label scale (shrinks naturally on zoom-out, crisp moderate size on zoom-in)
  const labelScale = computeAdaptiveLabelScale(unitScale, zoom);
  // Quantized zoom bucket for deterministic, zero-jitter 2-tier collision avoidance
  const collisionZoomBucket = getCollisionZoomBucket(zoom);

  // Gently pan the 2D canvas so a target world point sits comfortably in view (targetRelY=0.34 leaves room below for speech bubble)
  const panToWorldPoint = (wx: number, wy: number, targetRelY = 0.34) => {
    const svgY = toSvgY(wy);
    const baseCenterX = paddedBounds.minX + vbWidth / 2;
    const baseCenterY = paddedBounds.minY + vbHeight / 2;
    const nextPanX = baseCenterX - wx;
    const nextPanY = baseCenterY - svgY + (targetRelY - 0.5) * curH;
    setPan({ x: nextPanX, y: nextPanY });
  };

  const resolveIssueBBox = (
    issue: AuditIssue
  ): [number, number, number, number] | null => {
    const raw = issue.bbox;
    if (Array.isArray(raw) && raw.length >= 4) {
      const nums = raw.slice(0, 4).map(Number);
      if (nums.every((n) => Number.isFinite(n))) {
        return [
          Math.min(nums[0], nums[2]),
          Math.min(nums[1], nums[3]),
          Math.max(nums[0], nums[2]),
          Math.max(nums[1], nums[3]),
        ];
      }
    } else if (raw && typeof raw === 'object') {
      const obj = raw as Record<string, unknown>;
      if (
        typeof obj.minX === 'number' &&
        typeof obj.minY === 'number' &&
        typeof obj.maxX === 'number' &&
        typeof obj.maxY === 'number'
      ) {
        return [
          Math.min(obj.minX, obj.maxX),
          Math.min(obj.minY, obj.maxY),
          Math.max(obj.minX, obj.maxX),
          Math.max(obj.minY, obj.maxY),
        ];
      }
      if (typeof obj.x === 'number' && typeof obj.y === 'number') {
        const r = Math.max(10, Math.max(rawSpanX, rawSpanY) * 0.015);
        return [obj.x - r, obj.y - r, obj.x + r, obj.y + r];
      }
    }
    const mk = floor.markers.find((m) => m.id === issue.target_id);
    if (mk) {
      const r = Math.max(10, Math.max(rawSpanX, rawSpanY) * 0.015);
      return [mk.x - r, mk.y - r, mk.x + r, mk.y + r];
    }
    return null;
  };

  const focusAuditBbox = (issue: AuditIssue) => {
    setActiveAuditIssueId(issue.issue_id);
    const box = resolveIssueBBox(issue);
    if (box) {
      const cx = (box[0] + box[2]) / 2;
      const cy = (box[1] + box[3]) / 2;
      const targetZoom = Math.min(3.5, Math.max(zoom, 2.2));
      const svgY = toSvgY(cy);
      const baseCenterX = paddedBounds.minX + vbWidth / 2;
      const baseCenterY = paddedBounds.minY + vbHeight / 2;
      setZoom(targetZoom);
      setPan({ x: baseCenterX - cx, y: baseCenterY - svgY });
      setHighlightedCode(issue.code);

      setAuditHighlight({
        targetId: issue.target_id,
        bbox: box,
        severity: issue.severity,
        code: issue.code,
      });
      if (auditHighlightTimerRef.current !== null) {
        window.clearTimeout(auditHighlightTimerRef.current);
      }
      auditHighlightTimerRef.current = window.setTimeout(() => {
        setAuditHighlight(null);
      }, 4500);
    }
    // Safeguard 3: Auto-collapse drawer on mobile / narrow screens so the blinking highlight is clearly visible
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      setAuditDrawerOpen(false);
    }
  };

  const handleRunCategoryAudit = async () => {
    const { items, allMissingNearbyTexts, itemMetaByTargetId } =
      buildCategoryAuditItems({
        floor,
        scheduleDict,
        scopeUnit: auditScopeUnit,
      });

    setAuditAllMissingNearbyTexts(allMissingNearbyTexts);
    setAuditError(null);
    setAuditDrawerOpen(true);

    if (items.length === 0) {
      setAuditIssues([]);
      setAuditSummary({ red: 0, yellow: 0, checked_items: 0, cache_hit: 0 });
      setAuditFilteredWhitelistCount(0);
      return;
    }

    setAuditLoading(true);
    try {
      const res = await runCategoryAuditViaEngine(
        engineBaseUrl || '',
        apiSecret || '',
        {
          items,
          project_name: projectName,
          floor_name: floor.name,
        }
      );
      const latestWhitelist = loadAuditWhitelist(projectName);
      setAuditWhitelist(latestWhitelist);
      const { visibleIssues, filteredCount } = filterIssuesByWhitelist(
        res.issues || [],
        latestWhitelist,
        itemMetaByTargetId
      );
      setAuditIssues(visibleIssues);
      setAuditSummary(res.summary);
      setAuditFilteredWhitelistCount(filteredCount);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'AI 健檢發生未知錯誤，請稍後再試。';
      setAuditError(msg);
    } finally {
      setAuditLoading(false);
    }
  };

  const handleApplyAuditSuggestion = (issue: AuditIssue) => {
    const toCat = (issue.suggested_action?.to || '').trim();
    // Safeguard 2: Strictly validate suggested_action.to against the 12 legal physical categories
    if (!isValidPhysicalCategory(toCat)) {
      onNotify?.(
        'error',
        `AI 建議分類「${toCat || '未知'}」不在十二項標準物理分類內，請手動點選標點調整。`
      );
      return;
    }

    const marker = floor.markers.find((m) => m.id === issue.target_id);
    if (!marker) {
      onNotify?.('error', `找不到目標標點（${issue.code}），可能已被移除。`);
      return;
    }

    const wet = isMarkerInWetSpace(marker, floor);
    const nextAllocs = buildDefaultAllocationsForCategory(toCat, billingItems, {
      isWetZone: wet,
      codePrefix: `m_${marker.id}`,
    });

    commitFloorChange((prev) => ({
      ...prev,
      markers: prev.markers.map((m) =>
        m.id === marker.id
          ? {
              ...m,
              override_category: toCat,
              override_quote_allocations: nextAllocs,
              raw_category: undefined,
            }
          : m
      ),
    }));

    setAuditIssues((prev) =>
      prev.map((it) =>
        it.issue_id === issue.issue_id ? { ...it, status: 'applied' } : it
      )
    );
    onNotify?.('success', `已將 ${issue.code} 分類改為【${toCat}】並即時重算報價`);
  };

  const handleIgnoreAuditIssue = (issue: AuditIssue, rememberRule: boolean) => {
    if (rememberRule) {
      const nextWl = addAuditWhitelistEntry(projectName, {
        code: issue.code,
        layer: issue.layer || '',
        current_category:
          issue.current_category || issue.suggested_action?.from || '',
      });
      setAuditWhitelist(nextWl);
    }

    setAuditIssues((prev) =>
      prev.map((it) =>
        it.issue_id === issue.issue_id
          ? { ...it, status: 'ignored', whitelisted: rememberRule }
          : it
      )
    );
    onNotify?.(
      'info',
      rememberRule
        ? `已忽略 ${issue.code} 並加入本案白名單`
        : `已忽略 ${issue.code}`
    );
  };

  const handleRemoveWhitelistRule = (key: string) => {
    const nextWl = removeAuditWhitelistEntry(projectName, key);
    setAuditWhitelist(nextWl);
  };

  // Compute all unique category__code row keys & category groupings on this floor for Left Rail 👁️ 門窗顯示 popover
  const { allFloorRowKeys, floorDoorCategoryGroups } = useMemo(() => {
    const keys = new Set<string>();
    const byCat = new Map<DoorCategory, Set<string>>();
    for (const m of floor.markers) {
      const spec = getEffectiveMarkerSchedule(m, scheduleDict, floor.id);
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
  }, [floor.id, floor.markers, scheduleDict, customCategories]);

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
    const isSubStd = !floor.is_standard && Boolean(floor.is_sub_standard);
    const manualPatch: Partial<FloorMarker> = isSubStd
      ? {
          ...patch,
          isInheritedFromStandard: false,
          aligned_to_standard: false,
          inheritedFromStandardMarkerId: undefined,
        }
      : patch;
    commitFloorChange((prev) => ({
      ...prev,
      markers: prev.markers.map((m) => (m.id === markerId ? { ...m, ...manualPatch } : m)),
    }));
  };

  const handleDeleteMarkerOnMap = (marker: FloorMarker) => {
    setPendingDeleteMarker(marker);
  };

  const handleToggleIgnoreMarkerOnMap = (marker: FloorMarker) => {
    const nextIgnored = !marker.ignored;
    const displayCode = formatDisplayCode(marker.code) || marker.code;
    const targetNorm = normalizeCode(marker.code) || marker.code;

    if (ignoreScope === 'code') {
      const sameCodeCount = floor.markers.filter(
        (m) => (normalizeCode(m.code) || m.code) === targetNorm
      ).length;
      commitFloorChange((prev) => ({
        ...prev,
        markers: prev.markers.map((m) =>
          (normalizeCode(m.code) || m.code) === targetNorm
            ? {
                ...m,
                ignored: nextIgnored,
                ...(!prev.is_standard && prev.is_sub_standard
                  ? {
                      isInheritedFromStandard: false,
                      aligned_to_standard: false,
                      inheritedFromStandardMarkerId: undefined,
                    }
                  : {}),
              }
            : m
        ),
      }));
      onNotify?.(
        nextIgnored ? 'info' : 'success',
        nextIgnored
          ? `已忽略本圖「${displayCode}」（共 ${sameCodeCount} 處）`
          : `✓ 已恢復本圖「${displayCode}」（共 ${sameCodeCount} 處）計入算量`
      );
      return;
    }

    updateMarker(marker.id, { ignored: nextIgnored });
    onNotify?.(
      nextIgnored ? 'info' : 'success',
      nextIgnored
        ? `已將此位置「${displayCode}」設為忽略不計（僅影響本平面圖此位置）`
        : `✓ 已恢復此位置「${displayCode}」計入算量`
    );
  };

  const confirmDeleteMarkerOnMap = (marker: FloorMarker) => {
    const norm = normalizeCode(marker.code) || marker.code;
    const delKey = `${norm}@${Math.round(marker.x)},${Math.round(marker.y)}`;
    commitFloorChange((prev) => ({
      ...prev,
      markers: prev.markers.filter((m) => m.id !== marker.id),
      deleted_marker_keys: Array.from(
        new Set([...(prev.deleted_marker_keys || []), delKey, `id:${marker.id}`])
      ),
    }));
    if (selectedMarkerId === marker.id) {
      setSelectedMarkerId(null);
    }
    if (highlightedCode && normalizeCode(highlightedCode) === norm) {
      setHighlightedCode(null);
    }
    onNotify?.('info', '已移除圖面標點（細項資料保留）');
  };

  const handlePruneOrphanSpaces = () => {
    const { kept, removedCount } = pruneOrphanSpaceLabels(floor);
    if (removedCount === 0) {
      onNotify?.('info', '目前沒有偵測到孤立或空白區的錯誤空間標籤');
      return;
    }
    commitFloorChange((prev) => ({
      ...prev,
      spaces: kept,
    }));
    onNotify?.('success', `✓ 已清理 ${removedCount} 個孤立空間標籤`);
  };

  const handleAlignWithStandardFloor = () => {
    if (!standardFloorRef || floor.is_standard || !floor.is_sub_standard) return;
    const stdActive = (standardFloorRef.markers || []).filter((sm) => !sm.ignored);
    if (stdActive.length === 0) {
      onNotify?.('info', '標準層目前沒有可用於對齊的門窗標點');
      return;
    }

    const res = alignSubStandardFloorWithStandard(floor, standardFloorRef);
    commitFloorChange(() => res.updatedFloor);

    onNotify?.(
      'success',
      `✓ 已與標準層按戶別對齊（有效 ${res.totalActiveCount} 處）：${res.alignedCount} 處相同已套用並反灰，${res.unalignedCount} 處差異維持亮色`
    );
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

  // Split architectural lines into crisp semantic layers:
  // - 'wall' (structural walls & columns): bright high-contrast silver-white (#E2E8F0, 2px)
  // - 'detail' (balconies, door arcs & fine lines): translucent low-distraction slate-blue (rgba(148,163,184,0.35), 0.9px)
  // - undefined (legacy cloud saves without layerType): crisp fallback (#94A3B8, 1.2px) with legacy axis filter
  const { detailWalls, structuralWalls, legacyWalls } = useMemo(() => {
    const detail: WallSegment[] = [];
    const structural: WallSegment[] = [];
    const legacy: WallSegment[] = [];
    const threshX = rawSpanX * 0.55;
    const threshY = rawSpanY * 0.55;

    for (const w of floor.walls) {
      if (w.layerType === 'wall') {
        structural.push(w);
        continue;
      }
      if (w.layerType === 'detail') {
        detail.push(w);
        continue;
      }
      // Legacy cloud save (no layerType): keep axis-grid filter for clean display
      const dx = Math.abs(w.x2 - w.x1);
      const dy = Math.abs(w.y2 - w.y1);
      const len = Math.hypot(dx, dy);
      const isAlmostHoriz = dx > 0 && dy / dx < TAN_1_DEG && len > threshX;
      const isAlmostVert = dy > 0 && dx / dy < TAN_1_DEG && len > threshY;
      if (!isAlmostHoriz && !isAlmostVert) {
        legacy.push(w);
      }
    }
    return { detailWalls: detail, structuralWalls: structural, legacyWalls: legacy };
  }, [floor.walls, rawSpanX, rawSpanY]);

  // Redraw crisp high-DPI basemap canvas & clear GPU transform synchronously when settled
  useEffect(() => {
    const cont = canvasContainerRef.current;
    if (!cont) return;
    const ro = new ResizeObserver(() => setCanvasTick((t) => t + 1));
    ro.observe(cont);
    return () => ro.disconnect();
  }, []);

  useLayoutEffect(() => {
    committedViewRef.current = { zoom, pan };
    liveViewRef.current = { zoom, pan, dirty: false };
    const box = viewportTransformRef.current;
    if (box) {
      box.style.transform = '';
      box.style.willChange = '';
    }
    const canvas = basemapCanvasRef.current;
    const cont = canvasContainerRef.current;
    if (!canvas || !cont) return;
    renderCadBasemapToCanvas({
      canvas,
      cssWidth: cont.clientWidth,
      cssHeight: cont.clientHeight,
      curMinX,
      curMinY,
      curW,
      curH,
      yUp,
      paddedMinY: paddedBounds.minY,
      paddedMaxY: paddedBounds.maxY,
      hasCadLayers,
      orderedVisibleCadLayers,
      showDetailWalls: baseMapMode === 'full',
      detailWalls,
      structuralWalls,
      legacyWalls,
    });
  }, [
    zoom,
    pan,
    curMinX,
    curMinY,
    curW,
    curH,
    yUp,
    paddedBounds.minY,
    paddedBounds.maxY,
    hasCadLayers,
    orderedVisibleCadLayers,
    baseMapMode,
    detailWalls,
    structuralWalls,
    legacyWalls,
    canvasTick,
  ]);

  // Compute enlarged triangle unit code badges
  // Priority: 1) Manual user-dragged unit_marker -> 2) Drawn zone centroid ->
  // 3) Auto unit_marker if inside unit's marker/bath region, else marker/bath centroid (prevents side key-plan legends!) ->
  // 4) Auto unit_marker fallback
  const computedUnitBadges = useMemo(() => {
    const manualMap = new Map<string, { x: number; y: number }>();
    const autoMap = new Map<string, { x: number; y: number }>();
    if (floor.unit_markers && floor.unit_markers.length > 0) {
      for (const um of floor.unit_markers) {
        const isPub = isPublicUnit(um.unit);
        const normUnit = isPub ? '公設' : um.unit;
        if (um.manual) {
          manualMap.set(normUnit, { x: um.x, y: um.y });
        } else if (!autoMap.has(normUnit)) {
          autoMap.set(normUnit, { x: um.x, y: um.y });
        }
      }
    }

    const zoneCentroidMap = new Map<string, { x: number; y: number }>();
    for (const z of floor.zones) {
      const isPub = isPublicUnit(z.unit);
      const normUnit = isPub ? '公設' : z.unit;
      if (zoneCentroidMap.has(normUnit)) continue;
      zoneCentroidMap.set(normUnit, getPolygonCentroid(z.points));
    }

    const memberStatsMap = new Map<
      string,
      {
        sumX: number;
        sumY: number;
        count: number;
        minX: number;
        maxX: number;
        minY: number;
        maxY: number;
      }
    >();
    const pushMember = (rawUnit: string, x: number, y: number) => {
      const normUnit = isPublicUnit(rawUnit) ? '公設' : rawUnit;
      const prev = memberStatsMap.get(normUnit);
      if (!prev) {
        memberStatsMap.set(normUnit, {
          sumX: x,
          sumY: y,
          count: 1,
          minX: x,
          maxX: x,
          minY: y,
          maxY: y,
        });
      } else {
        prev.sumX += x;
        prev.sumY += y;
        prev.count += 1;
        if (x < prev.minX) prev.minX = x;
        if (x > prev.maxX) prev.maxX = x;
        if (y < prev.minY) prev.minY = y;
        if (y > prev.maxY) prev.maxY = y;
      }
    };
    for (const m of floor.markers) {
      if (m.ignored) continue;
      pushMember(getEffectiveMarkerUnit(m, floor.zones), m.x, m.y);
    }
    for (const b of floor.bathrooms) {
      if (b.deleted) continue;
      pushMember(getEffectiveBathroomUnit(b, floor.zones), b.x, b.y);
    }

    const allUnits: string[] = [];
    const unitSeen = new Set<string>();
    const addUnitName = (u: string) => {
      if (!unitSeen.has(u)) {
        unitSeen.add(u);
        allUnits.push(u);
      }
    };
    for (const u of manualMap.keys()) addUnitName(u);
    for (const u of zoneCentroidMap.keys()) addUnitName(u);
    for (const u of memberStatsMap.keys()) addUnitName(u);
    for (const u of autoMap.keys()) addUnitName(u);

    const badges: Array<{ unit: string; x: number; y: number; isPublic: boolean }> = [];
    for (const normUnit of allUnits) {
      const isPub = isPublicUnit(normUnit);
      const manualPos = manualMap.get(normUnit);
      if (manualPos) {
        badges.push({ unit: normUnit, x: manualPos.x, y: manualPos.y, isPublic: isPub });
        continue;
      }
      const zonePos = zoneCentroidMap.get(normUnit);
      if (zonePos) {
        badges.push({ unit: normUnit, x: zonePos.x, y: zonePos.y, isPublic: isPub });
        continue;
      }
      const stats = memberStatsMap.get(normUnit);
      const autoPos = autoMap.get(normUnit);
      if (stats && stats.count > 0) {
        const padX = Math.max((stats.maxX - stats.minX) * 0.35, 60 * unitScale);
        const padY = Math.max((stats.maxY - stats.minY) * 0.35, 60 * unitScale);
        const autoInsideRegion =
          autoPos != null &&
          autoPos.x >= stats.minX - padX &&
          autoPos.x <= stats.maxX + padX &&
          autoPos.y >= stats.minY - padY &&
          autoPos.y <= stats.maxY + padY;
        const chosen = autoInsideRegion && autoPos
          ? autoPos
          : { x: stats.sumX / stats.count, y: stats.sumY / stats.count };
        badges.push({ unit: normUnit, x: chosen.x, y: chosen.y, isPublic: isPub });
        continue;
      }
      if (autoPos) {
        badges.push({ unit: normUnit, x: autoPos.x, y: autoPos.y, isPublic: isPub });
      }
    }

    return badges;
  }, [floor.unit_markers, floor.zones, floor.markers, floor.bathrooms, unitScale]);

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
    const spec = getEffectiveMarkerSchedule(marker, scheduleDict, floor.id);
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
    // Default to 'single' (僅修改此位置) so users don't accidentally overwrite the whole floor/project
    setMarkerEditScope(preferredScope ?? 'single');
  };

  // Anti-accidental 450ms long-press (or desktop double-click) for 2D SVG markers (paused during Stamp & LAYOFF Mode)
  const {
    pressingKey: pressingMarkerId,
    bindLongPress: bindMarkerLongPress,
    cancelLongPress: cancelMarkerLongPress,
  } = useLongPressManager<FloorMarker>(
    (m) => {
      openMarkerSpeechBubble(m, undefined, false);
    },
    { enabled: !isHotspotMode && !previewOnly && toolMode === 'browse' && !stampCategory && !layoffMode }
  );

  // =========================================================================
  // LEFT RAIL 4-BUTTON INTERACTION (Short-Tap Toggle with Memory / 450ms Long-Press or Right-Click Menu)
  // =========================================================================
  const cancelLeftBtnPress = useCallback(() => {
    const s = leftBtnPressRef.current;
    if (s.feedbackTimer !== null) {
      window.clearTimeout(s.feedbackTimer);
      s.feedbackTimer = null;
    }
    if (s.triggerTimer !== null) {
      window.clearTimeout(s.triggerTimer);
      s.triggerTimer = null;
    }
    s.pointerId = null;
    s.key = null;
    setPressingLeftBtn(null);
  }, []);

  useEffect(() => {
    const onWinEnd = () => cancelLeftBtnPress();
    window.addEventListener('pointerup', onWinEnd, { passive: true });
    window.addEventListener('pointercancel', onWinEnd, { passive: true });
    window.addEventListener('blur', onWinEnd);
    return () => {
      window.removeEventListener('pointerup', onWinEnd);
      window.removeEventListener('pointercancel', onWinEnd);
      window.removeEventListener('blur', onWinEnd);
      cancelLeftBtnPress();
    };
  }, [cancelLeftBtnPress]);

  const bindLeftLayerButton = (
    key: 'units' | 'spaces' | 'doors' | 'zones_filter',
    onShortTap: () => void,
    onOpenMenu: () => void
  ) => ({
    onPointerDown: (e: React.PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      clearBrowserSelection();
      cancelLeftBtnPress();
      const s = leftBtnPressRef.current;
      s.key = key;
      s.pointerId = e.pointerId;
      s.startX = e.clientX;
      s.startY = e.clientY;
      s.startTime = performance.now();
      s.longTriggered = false;
      s.lastElapsed = 0;

      s.feedbackTimer = window.setTimeout(() => {
        if (leftBtnPressRef.current.pointerId === e.pointerId) {
          setPressingLeftBtn(key);
        }
      }, 150);

      s.triggerTimer = window.setTimeout(() => {
        if (leftBtnPressRef.current.pointerId === e.pointerId) {
          leftBtnPressRef.current.longTriggered = true;
          clearBrowserSelection();
          cancelLeftBtnPress();
          try {
            if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
              navigator.vibrate(30);
            }
          } catch {
            // ignore unsupported vibration API
          }
          onOpenMenu();
        }
      }, 450);
    },
    onPointerMove: (e: React.PointerEvent) => {
      const s = leftBtnPressRef.current;
      if (s.pointerId !== e.pointerId) return;
      if (Math.hypot(e.clientX - s.startX, e.clientY - s.startY) >= 8) {
        cancelLeftBtnPress();
      }
    },
    onPointerUp: (e: React.PointerEvent) => {
      const s = leftBtnPressRef.current;
      if (s.pointerId === e.pointerId) {
        s.lastElapsed = performance.now() - s.startTime;
        cancelLeftBtnPress();
      }
    },
    onPointerCancel: () => {
      cancelLeftBtnPress();
    },
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      clearBrowserSelection();
      // On desktop mouse right-click, open the individual filter popover directly
      if (!leftBtnPressRef.current.longTriggered) {
        cancelLeftBtnPress();
        onOpenMenu();
      }
    },
    onClick: (e: React.MouseEvent) => {
      e.stopPropagation();
      const s = leftBtnPressRef.current;
      if (s.longTriggered) {
        s.longTriggered = false;
        return;
      }
      // Accept short taps (< 350ms) and keyboard/programmatic clicks (lastElapsed === 0)
      if (s.lastElapsed === 0 || s.lastElapsed < 350) {
        onShortTap();
      }
      s.lastElapsed = 0;
    },
  });

  // Short-tap toggle-all with selection memory for each of the 4 left-rail layer buttons
  const visibleUnitBadgeCount = useMemo(
    () =>
      showUnitBadges
        ? computedUnitBadges.filter((ub) => !hiddenUnits.has(ub.unit)).length
        : 0,
    [showUnitBadges, computedUnitBadges, hiddenUnits]
  );

  const visibleZonesCount = useMemo(
    () => (showZones ? floor.zones.filter((z) => !hiddenZoneIds.has(z.id)).length : 0),
    [showZones, floor.zones, hiddenZoneIds]
  );

  const handleShortTapUnits = () => {
    setLeftPopover('none');
    if (showUnitBadges && visibleUnitBadgeCount > 0) {
      lastHiddenUnitsRef.current = new Set(hiddenUnits);
      setShowUnitBadges(false);
    } else {
      const mem = lastHiddenUnitsRef.current;
      if (mem && computedUnitBadges.some((ub) => !mem.has(ub.unit))) {
        setHiddenUnits(new Set(mem));
      } else {
        setHiddenUnits(new Set());
      }
      setShowUnitBadges(true);
    }
  };

  const handleShortTapSpaces = () => {
    setLeftPopover('none');
    if (activeLabelVisCount > 0) {
      lastLabelVisRef.current = { ...labelVis };
      setLabelVis({
        bath: false,
        kitchen: false,
        living: false,
        bedroom: false,
        balcony: false,
        public: false,
      });
      setHighlightBaths(false);
    } else {
      const mem = lastLabelVisRef.current;
      const memHasAny = mem && Object.values(mem).some(Boolean);
      setLabelVis(
        memHasAny
          ? { ...mem! }
          : {
              bath: true,
              kitchen: true,
              living: true,
              bedroom: true,
              balcony: true,
              public: true,
            }
      );
    }
  };

  const handleShortTapDoors = () => {
    setLeftPopover('none');
    if (visibleFloorDoorCount > 0) {
      lastHiddenRowKeysRef.current = new Set(hiddenRowKeys);
      setHiddenRowKeys(new Set(allFloorRowKeys));
    } else {
      const mem = lastHiddenRowKeysRef.current;
      if (mem && allFloorRowKeys.some((k) => !mem.has(k))) {
        setHiddenRowKeys(new Set(mem));
      } else {
        setHiddenRowKeys(new Set());
      }
    }
  };

  const handleShortTapZones = () => {
    setLeftPopover('none');
    if (showZones && (visibleZonesCount > 0 || floor.zones.length === 0)) {
      lastHiddenZoneIdsRef.current = new Set(hiddenZoneIds);
      setShowZones(false);
    } else {
      const mem = lastHiddenZoneIdsRef.current;
      if (mem && floor.zones.some((z) => !mem.has(z.id))) {
        setHiddenZoneIds(new Set(mem));
      } else {
        setHiddenZoneIds(new Set());
      }
      setShowZones(true);
    }
  };

  // =========================================================================
  // STAMP MODE HANDLER & UNDO (Single-Marker or Project-Wide Apply-All)
  // =========================================================================
  const handleStampMarker = (marker: FloorMarker) => {
    if (!stampCategory) return;
    const displayCode = normalizeCode(marker.code) || marker.code;
    const shortLbl = getCategoryShortLabel(stampCategory);
    const dictEntry = findScheduleEntry(scheduleDict, marker.code)?.entry;

    const isFloorLocalCodeScope =
      !floor.is_standard ||
      (allFloors ? allFloors.filter((f) => f.is_standard).length > 1 : false);

    if (stampScope === 'code' && (isFloorLocalCodeScope || onUpdateScheduleEntry)) {
      // Save full-project snapshot for Stamp Mode Undo
      if (allFloors && allFloors.length > 0 && onRestoreStampSnapshot) {
        const stdFls = allFloors.filter((f) => f.is_standard);
        const stdFl = stdFls[0] || floor;
        const nonStdFls = allFloors.filter((f) => !f.is_standard);
        setStampUndoStack((prev) => [
          ...prev.slice(-19),
          {
            kind: 'project',
            code: displayCode,
            snapshot: {
              schedule_dict: structuredClone(scheduleDict),
              standard_floor: structuredClone(stdFl),
              standard_floors: structuredClone(stdFls),
              non_standard_floors: structuredClone(nonStdFls),
            },
          },
        ]);
      }

      const wet = dictEntry ? isScheduleEntryWetZone(dictEntry) : false;
      const nextAllocs = buildDefaultAllocationsForCategory(stampCategory, billingItems, {
        isWetZone: wet,
        codePrefix: isFloorLocalCodeScope ? `fl_${floor.id}_${displayCode}` : `alloc_${displayCode}`,
      });

      if (isFloorLocalCodeScope) {
        const floorCnt = floor.markers.filter(
          (m) => (normalizeCode(m.code) || m.code) === displayCode
        ).length;
        commitFloorChange((prev) => ({
          ...prev,
          markers: prev.markers.map((m) =>
            (normalizeCode(m.code) || m.code) === displayCode
              ? {
                  ...m,
                  override_category: stampCategory,
                  override_quote_allocations: nextAllocs,
                  raw_category: undefined,
                }
              : m
          ),
        }));
        onNotify?.(
          'success',
          `✓ 已將本圖「${floor.name}」${floorCnt} 處 ${displayCode} 改為【${shortLbl}】（不影響其他標準層）`
        );
      } else if (onUpdateScheduleEntry) {
        const floorsScope = allFloors && allFloors.length > 0 ? allFloors : [floor];
        const totalCnt = countCodeOccurrencesAcrossFloors(
          floorsScope,
          spaceBases.standard_floors,
          marker.code
        ).displayTotal;

        onUpdateScheduleEntry(marker.code, {
          category: stampCategory,
          quoteAllocations: nextAllocs,
        });
        onNotify?.(
          'success',
          `✓ 全案 ${totalCnt} 處 ${displayCode} 已改為【${shortLbl}】`
        );
      }
    } else {
      const wet = isMarkerInWetSpace(marker, floor);
      const nextAllocs = buildDefaultAllocationsForCategory(stampCategory, billingItems, {
        isWetZone: wet,
        codePrefix: `m_${marker.id}`,
      });
      commitFloorChange((prev) => ({
        ...prev,
        markers: prev.markers.map((m) =>
          m.id === marker.id
            ? {
                ...m,
                override_category: stampCategory,
                override_quote_allocations: nextAllocs,
                raw_category: undefined,
                ...(!floor.is_standard && floor.is_sub_standard
                  ? {
                      isInheritedFromStandard: false,
                      aligned_to_standard: false,
                      inheritedFromStandardMarkerId: undefined,
                    }
                  : {}),
              }
            : m
        ),
      }));
      setStampUndoStack((prev) => [...prev.slice(-19), { kind: 'single' }]);
      onNotify?.(
        'success',
        `📍 僅此位置 ${displayCode} 改為【${shortLbl}】（局部設定，全案仍為【${dictEntry?.category || '原分類'}】）`
      );
    }
  };

  const handleStampUndo = () => {
    if (stampUndoStack.length === 0) {
      if (undoStack.length > 0) handleUndo();
      return;
    }
    const last = stampUndoStack[stampUndoStack.length - 1];
    setStampUndoStack((prev) => prev.slice(0, -1));
    if (last.kind === 'project' && onRestoreStampSnapshot) {
      onRestoreStampSnapshot(last.snapshot);
      onNotify?.('info', `↩️ 已復原全案 ${last.code} 蓋章修改`);
    } else if (undoStack.length > 0) {
      handleUndo();
      onNotify?.('info', '↩️ 已復原上一筆蓋章修改');
    }
  };

  // =========================================================================
  // MARKER-ONLY OVERLAP SEPARATION (Space labels & unit badges are 100% locked to exact CAD coords!)
  // =========================================================================
  const markerLayout = useMemo(() => {
    const layoutScale = computeAdaptiveLabelScale(
      unitScale,
      collisionZoomBucket > 0 ? collisionZoomBucket : 1
    );
    const primaryNodes: PrimaryMarkerNode[] = [];
    for (const m of floor.markers) {
      const spec = getEffectiveMarkerSchedule(m, scheduleDict, floor.id);
      const normCode = normalizeCode(m.code) || m.code;
      const rk = `${spec.category}__${normCode}`;
      if (hiddenRowKeys.has(rk)) continue;
      const baseR = (displayMode === 'category' ? 12.2 : 10.8) * layoutScale;
      primaryNodes.push({
        id: m.id,
        x: m.x,
        y: yUp ? paddedBounds.maxY - (m.y - paddedBounds.minY) : m.y,
        radius: baseR,
      });
    }

    return computeMarkerOnlyLayout(collisionZoomBucket, primaryNodes);
  }, [
    collisionZoomBucket,
    unitScale,
    floor.id,
    floor.markers,
    scheduleDict,
    hiddenRowKeys,
    displayMode,
    yUp,
    paddedBounds.minY,
    paddedBounds.maxY,
  ]);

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
      const firstSpec = getEffectiveMarkerSchedule(targets[0], scheduleDict, floor.id);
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
          ? 'fixed inset-0 z-40 bg-slate-950 flex flex-col p-2 sm:p-3 overflow-hidden gap-2'
          : previewOnly
            ? ''
            : 'space-y-3 pb-6'
      }
    >
      {/* MINIMAL TOP HEADER BAR (Standard / Non-Standard / Fullscreen — ONLY Floor Title, Plan Name, Floor Multiplier, & Code/Category Mode Toggle) */}
      {!isHotspotMode && !previewOnly && (
      <div className="rounded-2xl bg-slate-900/95 border border-slate-800 px-3 py-2 sm:px-3.5 sm:py-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
        {/* Left: Floor Title + Plan Name */}
        <div className="flex items-center gap-2 min-w-0 flex-wrap">
          {floor.is_standard ? (
            <h2 className="text-sm sm:text-base font-extrabold text-white tracking-tight shrink-0">
              標準層
            </h2>
          ) : (
            <span className="px-2 py-0.5 rounded-md bg-sky-500/20 text-sky-300 text-xs font-extrabold shrink-0">
              {headerBadge || '非標準層'}
            </span>
          )}
          <span className="px-2 py-0.5 rounded-lg bg-slate-950 border border-slate-800 text-xs font-semibold text-sky-300 truncate max-w-[160px] sm:max-w-[260px]">
            {floor.name}
          </span>

          <span
            className="px-2 py-0.5 rounded-lg bg-slate-950 border border-slate-700/80 font-mono text-xs font-extrabold text-sky-300 whitespace-nowrap shrink-0"
            title="樓層數請於「1. 設定樓層」調整"
          >
            × {floor.multiplier} 層
          </span>
        </div>

        {/* Right: PDF Basemap Overlay + AI Audit Controls + Segmented [ 🔢 編號模式 | 🏷️ 分類模式 ] Toggle + Optional Close/Exit */}
        <div className="flex items-center gap-1.5 ml-auto shrink-0 flex-wrap justify-end">
          {!isHotspotMode && (
            <>
              <input
                ref={pdfOverlayFileInputRef}
                type="file"
                accept=".pdf"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  if (!/\.pdf$/i.test(file.name)) {
                    onNotify?.('error', '請選擇 .pdf 格式檔案');
                    return;
                  }
                  setPdfOverlayInitialFile(file);
                  setPdfOverlayModalOpen(true);
                }}
              />
              <button
                type="button"
                onClick={() => {
                  if (pdfOverlayRecord) {
                    setPdfAdjustOpen((v) => !v);
                  } else {
                    setPdfOverlayInitialFile(null);
                    setPdfOverlayModalOpen(true);
                  }
                }}
                className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-extrabold inline-flex items-center gap-1.5 transition whitespace-nowrap ${
                  pdfOverlayRecord && pdfAdjustOpen
                    ? 'bg-emerald-500 text-slate-950 border-emerald-300 shadow'
                    : 'bg-emerald-500/20 hover:bg-emerald-500/30 border-emerald-400/60 text-emerald-200'
                }`}
                title={
                  pdfOverlayRecord
                    ? '開啟本層 PDF 底圖設定（顯示/隱藏、透明度、微調、重新對點、移除）'
                    : '開啟 PDF 底圖匯入與兩點對齊工具（PDF 存於 Drive project_assets，本機 IndexedDB 快取）'
                }
              >
                <Layers className="w-3.5 h-3.5 shrink-0" />
                <span>{pdfCloudSyncText ? '同步底圖中...' : '套 PDF 底圖'}</span>
                {pdfOverlayRecord && (
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      pdfOverlayRecord.visible ? 'bg-emerald-300' : 'bg-slate-400'
                    }`}
                  />
                )}
              </button>
            </>
          )}
          {floor.is_standard && outdatedSubStandardCount > 0 && onResyncAllSubStandard && (
            <button
              type="button"
              onClick={onResyncAllSubStandard}
              className="px-2.5 py-1.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/60 text-amber-200 text-[11px] font-extrabold inline-flex items-center gap-1 transition whitespace-nowrap"
              title="僅更新各次標準層中反灰的繼承點，亮色手動特例點強制保護不覆蓋"
            >
              <RefreshCw className="w-3.5 h-3.5 text-amber-300" />
              同步至所有次標準層 ({outdatedSubStandardCount})
            </button>
          )}
          {!floor.is_standard && floor.is_sub_standard && standardFloorRef && (
            <>
              {isSubStandardOutdated(floor, standardFloorRef) && (
                <>
                  <span className="px-2 py-1 rounded-lg bg-amber-500/20 border border-amber-400/50 text-amber-200 text-[10.5px] font-extrabold whitespace-nowrap">
                    標準層已更新
                  </span>
                  {onResyncFromStandard && (
                    <button
                      type="button"
                      onClick={onResyncFromStandard}
                      className="px-2.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-[11px] font-extrabold inline-flex items-center gap-1 transition whitespace-nowrap"
                      title="僅同步反灰的繼承標點，亮色的本層手動修改強制保留"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      同步標準層變更
                    </button>
                  )}
                </>
              )}
              <button
                type="button"
                onClick={handleAlignWithStandardFloor}
                className="px-2.5 py-1.5 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/60 text-cyan-200 text-[11px] font-extrabold inline-flex items-center gap-1 transition whitespace-nowrap"
                title="按戶別與分棟公設中心點相對座標比對標準層，套用相同設定並反灰繼承標點"
              >
                <Layers className="w-3.5 h-3.5 text-cyan-300" />
                與標準層對齊
              </button>
            </>
          )}
          <div
            role="group"
            aria-label="圖面顯示模式切換"
            className="inline-flex items-center rounded-xl bg-slate-950 border border-slate-700/90 p-0.5"
          >
            <button
              type="button"
              onClick={() => {
                setDisplayMode('code');
                setStampCategory(null);
              }}
              aria-pressed={displayMode === 'code'}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold transition whitespace-nowrap ${
                displayMode === 'code'
                  ? 'bg-sky-500 text-slate-950 shadow'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              🔢 編號模式
            </button>
            <button
              type="button"
              onClick={() => {
                setDisplayMode('category');
              }}
              aria-pressed={displayMode === 'category'}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold transition whitespace-nowrap ${
                displayMode === 'category'
                  ? 'bg-emerald-400 text-slate-950 shadow'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              🏷️ 分類模式
            </button>
          </div>

          {fullscreen && (
            <button
              type="button"
              onClick={() => setFullscreen(false)}
              aria-label="退出全螢幕"
              className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
              title="退出全螢幕"
            >
              <Minimize2 className="w-4 h-4" />
            </button>
          )}

          {onCloseModal && !fullscreen && (
            <button
              type="button"
              onClick={onCloseModal}
              aria-label="關閉樓層視窗"
              className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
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

          {/* Non-blocking Compact PDF Basemap Fine-Tune Strip */}
          {!isHotspotMode && !previewOnly && pdfOverlayRecord && pdfAdjustOpen && (() => {
            const adj = pdfOverlayRecord.adjust ?? DEFAULT_PDF_OVERLAY_ADJUST;
            const span = Math.max(vbWidth, vbHeight, 100);
            const xyStep = pdfAdjustStepMode === 'coarse' ? span * 0.005 : span * 0.0005;
            const scaleStep = pdfAdjustStepMode === 'coarse' ? 0.01 : 0.001;
            const rotStep = pdfAdjustStepMode === 'coarse' ? 0.5 : 0.1;

            const holdHandlers = (fn: () => void) => ({
              onPointerDown: (e: React.PointerEvent) => {
                if (e.pointerType === 'mouse' && e.button !== 0) return;
                e.preventDefault();
                startPdfRepeatAdjust(fn);
              },
              onPointerUp: stopPdfRepeatAdjust,
              onPointerLeave: stopPdfRepeatAdjust,
              onPointerCancel: stopPdfRepeatAdjust,
              onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
            });

            return (
              <div className="rounded-xl bg-slate-950/95 border border-emerald-500/40 px-2.5 py-2 flex flex-wrap items-center gap-2 text-[11px]">
                {/* Quick Display / Opacity / Re-align / Remove Controls */}
                <div className="flex items-center gap-1.5 bg-slate-900/90 border border-slate-800 rounded-lg px-2 py-1">
                  <button
                    type="button"
                    onClick={handleTogglePdfOverlayVisible}
                    className={`px-2 py-0.5 rounded font-bold inline-flex items-center gap-1 ${
                      pdfOverlayRecord.visible
                        ? 'bg-emerald-500/20 text-emerald-200'
                        : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {pdfOverlayRecord.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                    <span>{pdfOverlayRecord.visible ? '顯示底圖' : '已隱藏'}</span>
                  </button>
                  <label className="inline-flex items-center gap-1 text-slate-300">
                    <span>透明度</span>
                    <input
                      type="range"
                      min={15}
                      max={100}
                      value={Math.round((pdfOverlayRecord.opacity ?? 0.55) * 100)}
                      onChange={(e) => handleChangePdfOverlayOpacity(Number(e.target.value) / 100)}
                      className="w-16 accent-emerald-400 cursor-pointer"
                      aria-label="PDF 底圖透明度"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setPdfOverlayInitialFile(null);
                      setPdfOverlayModalOpen(true);
                    }}
                    className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-sky-300 font-bold"
                  >
                    重新對點
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPdfAdjustOpen(false);
                      void handleRemovePdfOverlay();
                    }}
                    className="px-2 py-0.5 rounded bg-rose-500/15 hover:bg-rose-500/30 text-rose-300 font-bold"
                  >
                    移除底圖
                  </button>
                </div>

                <div className="flex items-center gap-1 rounded-lg bg-slate-900 border border-slate-700 p-0.5">
                  <button
                    type="button"
                    onClick={() => setPdfAdjustStepMode('coarse')}
                    className={`px-2 py-0.5 rounded font-bold ${
                      pdfAdjustStepMode === 'coarse'
                        ? 'bg-amber-500 text-slate-950'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    粗調
                  </button>
                  <button
                    type="button"
                    onClick={() => setPdfAdjustStepMode('fine')}
                    className={`px-2 py-0.5 rounded font-bold ${
                      pdfAdjustStepMode === 'fine'
                        ? 'bg-emerald-500 text-slate-950'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    細調
                  </button>
                </div>

                {/* XY Offset Controls */}
                <div className="flex items-center gap-1 bg-slate-900/90 border border-slate-800 rounded-lg px-2 py-1">
                  <span className="text-slate-400 font-semibold mr-0.5">位移</span>
                  <button
                    type="button"
                    {...holdHandlers(() =>
                      applyPdfOverlayAdjust((p) => ({ ...p, offsetX: p.offsetX - xyStep }))
                    )}
                    className="no-select-touch w-6 h-6 rounded bg-slate-800 hover:bg-slate-700 text-white font-bold"
                    title="左移"
                  >
                    ←
                  </button>
                  <button
                    type="button"
                    {...holdHandlers(() =>
                      applyPdfOverlayAdjust((p) => ({ ...p, offsetY: p.offsetY - xyStep }))
                    )}
                    className="no-select-touch w-6 h-6 rounded bg-slate-800 hover:bg-slate-700 text-white font-bold"
                    title="上移"
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    {...holdHandlers(() =>
                      applyPdfOverlayAdjust((p) => ({ ...p, offsetY: p.offsetY + xyStep }))
                    )}
                    className="no-select-touch w-6 h-6 rounded bg-slate-800 hover:bg-slate-700 text-white font-bold"
                    title="下移"
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    {...holdHandlers(() =>
                      applyPdfOverlayAdjust((p) => ({ ...p, offsetX: p.offsetX + xyStep }))
                    )}
                    className="no-select-touch w-6 h-6 rounded bg-slate-800 hover:bg-slate-700 text-white font-bold"
                    title="右移"
                  >
                    →
                  </button>
                  <span className="font-mono text-[10px] text-slate-300 ml-1 whitespace-nowrap">
                    X:{adj.offsetX >= 0 ? '+' : ''}
                    {adj.offsetX.toFixed(1)} Y:{adj.offsetY >= 0 ? '+' : ''}
                    {adj.offsetY.toFixed(1)}
                  </span>
                </div>

                {/* Center-Anchored Scale Controls */}
                <div className="flex items-center gap-1 bg-slate-900/90 border border-slate-800 rounded-lg px-2 py-1">
                  <span className="text-slate-400 font-semibold">縮放</span>
                  <button
                    type="button"
                    {...holdHandlers(() =>
                      applyPdfOverlayAdjust((p) => ({
                        ...p,
                        scaleFactor: Math.max(0.1, p.scaleFactor - scaleStep),
                      }))
                    )}
                    className="no-select-touch w-6 h-6 rounded bg-slate-800 hover:bg-slate-700 text-white font-bold"
                    title={pdfAdjustStepMode === 'coarse' ? '-1%' : '-0.1%'}
                  >
                    −
                  </button>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={pdfScaleDraft}
                    onChange={(e) => setPdfScaleDraft(e.target.value)}
                    onBlur={() => {
                      const v = Number(pdfScaleDraft);
                      if (Number.isFinite(v) && v > 0) {
                        applyPdfOverlayAdjust((p) => ({ ...p, scaleFactor: v / 100 }), true);
                      } else {
                        setPdfScaleDraft((adj.scaleFactor * 100).toFixed(1));
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                    }}
                    className="w-14 text-center font-mono text-[11px] bg-slate-950 border border-slate-700 rounded px-1 py-0.5 text-emerald-300"
                    aria-label="底圖縮放百分比"
                  />
                  <span className="text-slate-400">%</span>
                  <button
                    type="button"
                    {...holdHandlers(() =>
                      applyPdfOverlayAdjust((p) => ({
                        ...p,
                        scaleFactor: Math.min(5, p.scaleFactor + scaleStep),
                      }))
                    )}
                    className="no-select-touch w-6 h-6 rounded bg-slate-800 hover:bg-slate-700 text-white font-bold"
                    title={pdfAdjustStepMode === 'coarse' ? '+1%' : '+0.1%'}
                  >
                    +
                  </button>
                </div>

                {/* Rotation Fine-Tune */}
                <div className="flex items-center gap-1 bg-slate-900/90 border border-slate-800 rounded-lg px-2 py-1">
                  <span className="text-slate-400 font-semibold">旋轉</span>
                  <button
                    type="button"
                    {...holdHandlers(() =>
                      applyPdfOverlayAdjust((p) => ({
                        ...p,
                        rotationDeg: p.rotationDeg - rotStep,
                      }))
                    )}
                    className="no-select-touch w-6 h-6 rounded bg-slate-800 hover:bg-slate-700 text-white font-bold"
                    title={`-${rotStep}°`}
                  >
                    ↺
                  </button>
                  <span className="font-mono text-[10.5px] text-sky-300 w-12 text-center">
                    {adj.rotationDeg >= 0 ? '+' : ''}
                    {adj.rotationDeg.toFixed(1)}°
                  </span>
                  <button
                    type="button"
                    {...holdHandlers(() =>
                      applyPdfOverlayAdjust((p) => ({
                        ...p,
                        rotationDeg: p.rotationDeg + rotStep,
                      }))
                    )}
                    className="no-select-touch w-6 h-6 rounded bg-slate-800 hover:bg-slate-700 text-white font-bold"
                    title={`+${rotStep}°`}
                  >
                    ↻
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleResetPdfOverlayAdjust}
                  className="ml-auto px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-amber-200 font-bold inline-flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" />
                  重設微調
                </button>
                <button
                  type="button"
                  onClick={() => setPdfAdjustOpen(false)}
                  className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold"
                >
                  收合
                </button>
              </div>
            );
          })()}

          {/* 2D SVG Architectural Canvas */}
          <div
            ref={canvasContainerRef}
            onContextMenu={(e) => e.preventDefault()}
            className={`no-select-touch relative isolate z-0 rounded-2xl bg-[#070d19] border border-slate-800 overflow-hidden select-none ${
              fullscreen
                ? 'flex-1 min-h-0'
                : previewOnly
                  ? 'h-[74vh] sm:h-[78vh] min-h-[360px] rounded-none border-0'
                  : isHotspotMode
                    ? 'h-[56vh] sm:h-[62vh] min-h-[340px]'
                    : 'h-[430px] sm:h-[520px] lg:h-[600px]'
            }`}
          >
            <div ref={viewportTransformRef} className="relative w-full h-full">
              {pdfOverlayRecord?.visible &&
                !pdfOverlayRecord.vectorLayers?.length &&
                pdfOverlayUrl &&
                pdfOverlayRecord.transform &&
                pdfOverlayRecord.imageWidth &&
                pdfOverlayRecord.imageHeight && (() => {
                const m = composePdfOverlayMatrix(
                  pdfOverlayRecord.transform,
                  pdfOverlayRecord.imageWidth,
                  pdfOverlayRecord.imageHeight,
                  pdfOverlayRecord.adjust
                );
                return (
                  <svg
                    viewBox={`${curMinX} ${curMinY} ${curW} ${curH}`}
                    preserveAspectRatio="xMidYMid meet"
                    className="absolute inset-0 w-full h-full pointer-events-none z-0"
                  >
                    <image
                      href={pdfOverlayUrl}
                      x={0}
                      y={0}
                      width={pdfOverlayRecord.imageWidth}
                      height={pdfOverlayRecord.imageHeight}
                      opacity={pdfOverlayRecord.opacity}
                      transform={`matrix(${m.a} ${m.b} ${-m.b} ${m.a} ${m.e} ${m.f})`}
                    />
                  </svg>
                );
              })()}
              <canvas
                ref={basemapCanvasRef}
                style={
                  pdfOverlayRecord?.visible && pdfOverlayRecord.vectorLayers?.length
                    ? { opacity: pdfOverlayRecord.opacity }
                    : undefined
                }
                className="absolute inset-0 w-full h-full pointer-events-none z-[5]"
              />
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
                className={`no-select-touch relative z-10 w-full h-full ${
                  layoffMode
                    ? 'cursor-crosshair'
                    : toolMode === 'browse'
                      ? 'cursor-grab active:cursor-grabbing'
                      : 'cursor-crosshair'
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

              {/* LAYER 1 & 2 (Bottom): Architectural CAD Layers are rendered on high-DPI batched <canvas> behind this SVG */}

              {/* LAYER 3: Existing Unit Zone Shapes (Respecting individual hiddenZoneIds & showZones) */}
              {showZones &&
                floor.zones.map((z) => {
                  if (hiddenZoneIds.has(z.id)) return null;
                  const col = getUnitColor(z.unit);
                  const isSel = selectedZoneId === z.id;
                  const ptsStr = z.points.map((p) => `${p.x},${toSvgY(p.y)}`).join(' ');
                  return (
                    <g
                      key={z.id}
                      onClick={(ev) => {
                        if (toolMode !== 'browse' || stampCategory || layoffMode || gestureRef.current.moved) return;
                        ev.stopPropagation();
                        setSelectedMarkerId(null);
                        setSelectedBathId(null);
                        setSelectedZoneId((prev) => (prev === z.id ? null : z.id));
                      }}
                      className={toolMode === 'browse' && !stampCategory && !layoffMode ? 'cursor-pointer' : 'pointer-events-none'}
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

              {/* LAYER 4: Compact Translucent Space Labels — 100% PINNED TO EXACT CAD COORDINATES (ZERO DRIFT) */}
              <g data-svg-layer="spaces">
                {(floor.spaces || []).map((sp, idx) => {
                  const spaceCat = classifySpaceLabel(sp.name);
                  if (spaceCat === 'bath' && floor.bathrooms.length > 0) return null;
                  if (!labelVis[spaceCat]) return null;
                  const displayName = spaceCat === 'bath' ? '浴廁' : sp.name;
                  const exactX = sp.x;
                  const exactY = toSvgY(sp.y);
                  const charLen = Math.max(2, Array.from(displayName).length);
                  const pillH = 15.2 * labelScale;
                  const pillW = Math.max(24, charLen * 9.2 + 9) * labelScale;
                  return (
                    <g
                      key={`sp_${idx}`}
                      data-space-category={spaceCat}
                      data-space-name={displayName}
                      data-cad-x={sp.x}
                      data-cad-y={sp.y}
                      transform={`translate(${exactX}, ${exactY})`}
                      onClick={(e) => {
                        if (toolMode !== 'delete_space' || gestureRef.current.moved) return;
                        e.stopPropagation();
                        setPendingDeleteSpace({ kind: 'space', index: idx, name: sp.name });
                      }}
                      className={
                        toolMode === 'delete_space'
                          ? 'cursor-pointer pointer-events-auto select-none'
                          : 'pointer-events-none select-none'
                      }
                    >
                      {toolMode === 'delete_space' && (
                        <rect
                          x={-pillW * 0.78}
                          y={-pillH * 0.85}
                          width={pillW * 1.56}
                          height={pillH * 1.7}
                          fill="transparent"
                        />
                      )}
                      <rect
                        x={-pillW / 2}
                        y={-pillH / 2}
                        width={pillW}
                        height={pillH}
                        rx={4.2 * labelScale}
                        fill={toolMode === 'delete_space' ? '#881337' : '#1e3a8a'}
                        fillOpacity={toolMode === 'delete_space' ? 0.8 : 0.58}
                        stroke={toolMode === 'delete_space' ? '#fda4af' : '#93c5fd'}
                        strokeOpacity={toolMode === 'delete_space' ? 0.9 : 0.55}
                        strokeWidth={0.95 * labelScale}
                      />
                      <text
                        y={0.4 * labelScale}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fill="#dbeafe"
                        fontSize={8.2 * labelScale}
                        fontWeight="700"
                      >
                        {displayName}
                      </text>
                    </g>
                  );
                })}

                {/* Bathroom Space Badges — 100% PINNED TO EXACT CAD COORDINATES (ZERO DRIFT) */}
                {labelVis.bath &&
                  floor.bathrooms.map((b) => {
                    if (b.deleted && (toolMode === 'delete_space' || (!showDeletedBaths && !highlightBaths))) {
                      return null;
                    }
                    const effUnit = getEffectiveBathroomUnit(b, floor.zones);
                    const isDeleteSpaceMode = toolMode === 'delete_space';
                    const isSelected = selectedBathId === b.id;
                    const isDraftGlow = draftHighlightIds.bathIds.has(b.id);
                    const exactX = b.x;
                    const exactY = toSvgY(b.y);
                    const r = (isSelected || isDraftGlow || highlightBaths ? 14.5 : 12.2) * labelScale;

                    const fillCol = b.deleted
                      ? '#475569'
                      : isDeleteSpaceMode
                        ? '#881337'
                        : highlightBaths
                          ? '#f59e0b'
                          : '#1e3a8a';
                    const fillOpacity = b.deleted
                      ? 0.48
                      : isDeleteSpaceMode
                        ? 0.85
                        : highlightBaths
                          ? 0.94
                          : 0.62;
                    const strokeCol = isSelected
                      ? '#ffffff'
                      : isDeleteSpaceMode
                        ? '#fda4af'
                        : isDraftGlow
                          ? '#fde047'
                          : highlightBaths
                            ? b.deleted
                              ? '#94a3b8'
                              : '#fef08a'
                            : '#93c5fd';
                    const strokeOpacity =
                      isSelected || isDeleteSpaceMode || isDraftGlow || highlightBaths ? 0.95 : 0.6;
                    const textCol = b.deleted
                      ? '#cbd5e1'
                      : isDeleteSpaceMode
                        ? '#ffe4e6'
                        : highlightBaths
                          ? '#0f172a'
                          : '#dbeafe';

                    const canClickBath =
                      (isDeleteSpaceMode && !b.deleted) ||
                      (toolMode === 'browse' && !stampCategory && !layoffMode);

                    return (
                      <g
                        key={b.id}
                        data-bath-label="浴廁"
                        data-bath-id={b.id}
                        data-cad-x={b.x}
                        data-cad-y={b.y}
                        transform={`translate(${exactX}, ${exactY})`}
                        onClick={(ev) => {
                          if (gestureRef.current.moved) return;
                          if (isDeleteSpaceMode && !b.deleted) {
                            ev.stopPropagation();
                            setPendingDeleteSpace({
                              kind: 'bath',
                              bathId: b.id,
                              name: b.label || '浴廁',
                              unit: effUnit,
                            });
                            return;
                          }
                          if (toolMode !== 'browse' || stampCategory || layoffMode) return;
                          ev.stopPropagation();
                          setSelectedMarkerId(null);
                          setSelectedZoneId(null);
                          setSelectedBathId(b.id);
                        }}
                        className={canClickBath ? 'cursor-pointer pointer-events-auto select-none' : 'pointer-events-none select-none'}
                        opacity={b.deleted ? 0.42 : 1}
                      >
                        {isDeleteSpaceMode && !b.deleted && (
                          <rect
                            x={-r * 1.65}
                            y={-r * 1.15}
                            width={r * 3.3}
                            height={r * 2.3}
                            fill="transparent"
                          />
                        )}
                        {highlightBaths && !b.deleted && (
                          <>
                            <circle
                              r={r * 2.15}
                              fill="#f97316"
                              fillOpacity={0.22}
                              stroke="#fbbf24"
                              strokeWidth={2 * labelScale}
                              strokeDasharray={`${4 * labelScale} ${3 * labelScale}`}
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
                            strokeWidth={1.8 * labelScale}
                          />
                        )}
                        <rect
                          x={-r * 1.04}
                          y={-r * 0.64}
                          width={r * 2.08}
                          height={r * 1.28}
                          rx={r * 0.36}
                          fill={fillCol}
                          fillOpacity={fillOpacity}
                          stroke={strokeCol}
                          strokeOpacity={strokeOpacity}
                          strokeWidth={(isSelected || isDraftGlow || highlightBaths ? 2.2 : 1.05) * labelScale}
                        />
                        <text
                          y={0.5 * labelScale}
                          textAnchor="middle"
                          dominantBaseline="central"
                          fill={textCol}
                          fontSize={8.4 * labelScale}
                          fontWeight="800"
                          textDecoration={b.deleted ? 'line-through' : undefined}
                        >
                          浴廁
                        </text>
                        <text
                          y={r * 1.15}
                          textAnchor="middle"
                          fill={highlightBaths && !b.deleted ? '#fde047' : '#93c5fd'}
                          fillOpacity={highlightBaths ? 1 : 0.85}
                          fontSize={7.0 * labelScale}
                          fontWeight="700"
                        >
                          {effUnit}
                        </text>
                      </g>
                    );
                  })}
              </g>

              {/* LAYER 5: Triangle Unit Code Badges — Long-press 320ms to drag & reposition */}
              {showUnitBadges && (
                <g data-svg-layer="unit-badges" className="select-none">
                  {computedUnitBadges.map((ub, idx) => {
                    if (hiddenUnits.has(ub.unit)) return null;
                    const isBeingDragged = draggingUnitBadge?.unit === ub.unit;
                    const renderX = isBeingDragged ? draggingUnitBadge.x : ub.x;
                    const renderY = isBeingDragged ? draggingUnitBadge.y : ub.y;
                    const exactX = renderX;
                    const exactY = toSvgY(renderY);
                    const triH = 30 * labelScale;
                    const halfBase = 20 * labelScale;
                    const triPts = `0,${-triH * 0.6} ${-halfBase},${triH * 0.4} ${halfBase},${triH * 0.4}`;
                    const fillCol = ub.isPublic ? '#7c3aed' : '#ea580c';
                    const strokeCol = isBeingDragged ? '#fef08a' : ub.isPublic ? '#ddd6fe' : '#fde68a';
                    const labelLen = Array.from(ub.unit).length;
                    const canDragBadge =
                      toolMode === 'browse' && !stampCategory && !layoffMode && !isHotspotMode && !previewOnly;
                    return (
                      <React.Fragment key={`ub_${ub.unit}_${idx}`}>
                        {isBeingDragged && (
                          <line
                            x1={draggingUnitBadge.origX}
                            y1={toSvgY(draggingUnitBadge.origY)}
                            x2={exactX}
                            y2={exactY}
                            stroke="#fef08a"
                            strokeOpacity={0.75}
                            strokeWidth={1.6 * labelScale}
                            strokeDasharray={`${4 * labelScale} ${3 * labelScale}`}
                            className="pointer-events-none"
                          />
                        )}
                        <g
                          data-unit-badge={ub.unit}
                          data-cad-x={renderX}
                          data-cad-y={renderY}
                          transform={`translate(${exactX}, ${exactY})${isBeingDragged ? ' scale(1.18)' : ''}`}
                          onContextMenu={(e) => e.preventDefault()}
                          onPointerDown={
                            canDragBadge
                              ? (e) => {
                                  if (e.pointerType === 'mouse' && e.button !== 0) return;
                                  if (pointersRef.current.size >= 1) return;
                                  cancelUnitBadgeDrag();
                                  const pid = e.pointerId;
                                  const sx = e.clientX;
                                  const sy = e.clientY;
                                  const timerId = window.setTimeout(() => {
                                    const cur = unitBadgeDragRef.current;
                                    if (!cur || cur.pointerId !== pid || pointersRef.current.size > 1) {
                                      return;
                                    }
                                    cur.active = true;
                                    cur.timerId = null;
                                    gestureRef.current.type = 'none';
                                    gestureRef.current.moved = false;
                                    try {
                                      navigator.vibrate?.(15);
                                    } catch {
                                      // ignore
                                    }
                                    setDraggingUnitBadge({
                                      unit: ub.unit,
                                      x: ub.x,
                                      y: ub.y,
                                      origX: ub.x,
                                      origY: ub.y,
                                    });
                                  }, 320);
                                  unitBadgeDragRef.current = {
                                    unit: ub.unit,
                                    pointerId: pid,
                                    startX: sx,
                                    startY: sy,
                                    origX: ub.x,
                                    origY: ub.y,
                                    timerId,
                                    active: false,
                                  };
                                }
                              : undefined
                          }
                          className={
                            canDragBadge
                              ? isBeingDragged
                                ? 'pointer-events-auto cursor-grabbing no-select-touch'
                                : 'pointer-events-auto cursor-grab no-select-touch'
                              : 'pointer-events-none'
                          }
                        >
                          {isBeingDragged && (
                            <circle
                              r={triH * 0.85}
                              fill="#facc15"
                              fillOpacity={0.22}
                              stroke="#fef08a"
                              strokeWidth={1.5 * labelScale}
                            />
                          )}
                          <polygon
                            points={triPts}
                            fill={fillCol}
                            fillOpacity={isBeingDragged ? 0.96 : 0.86}
                            stroke={strokeCol}
                            strokeOpacity={isBeingDragged ? 1 : 0.9}
                            strokeWidth={(isBeingDragged ? 2.4 : 1.5) * labelScale}
                            strokeLinejoin="round"
                          />
                          <text
                            y={triH * 0.1}
                            textAnchor="middle"
                            dominantBaseline="central"
                            fill="#ffffff"
                            fontSize={(labelLen >= 3 ? 8.2 : 9.8) * labelScale}
                            fontWeight="900"
                          >
                            {ub.unit}
                          </text>
                        </g>
                      </React.Fragment>
                    );
                  })}
                </g>
              )}

              {/* LAYER 6: Crisp Leader Lines + Origin Anchors (ONLY for overlapping Door/Window Markers) */}
              {markerLayout.active && (
                <g data-layer="leader-lines" className="pointer-events-none">
                  {Array.from(markerLayout.markers.entries()).map(([id, node]) =>
                    node.shifted ? (
                      <g key={`ll_m_${id}`}>
                        <line
                          x1={node.origX}
                          y1={node.origY}
                          x2={node.x}
                          y2={node.y}
                          stroke="#38bdf8"
                          strokeOpacity={0.82}
                          strokeWidth={1.2}
                          strokeDasharray="2.5 2"
                          vectorEffect="non-scaling-stroke"
                        />
                        <circle
                          cx={node.origX}
                          cy={node.origY}
                          r={2.5 * labelScale}
                          fill="#38bdf8"
                          fillOpacity={0.92}
                          stroke="#0f172a"
                          strokeWidth={0.7 * labelScale}
                        />
                      </g>
                    ) : null
                  )}
                </g>
              )}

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

              {/* LAYER 7 (TOP-MOST): Door & Window Markers — Always unobscured & 100% interactive */}
              <g
                data-svg-layer="markers"
                className={toolMode === 'delete_space' ? 'pointer-events-none' : undefined}
              >
              {floor.markers.map((m) => {
                const spec = getEffectiveMarkerSchedule(m, scheduleDict, floor.id);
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
                const placed = markerLayout.markers.get(m.id);
                const px = placed ? placed.x : m.x;
                const py = placed ? placed.y : toSvgY(m.y);

                const isCatMode = displayMode === 'category';
                const catPalette = getCategorySvgPalette(spec.category, customCategories);
                const shortCatLabel = getCategoryShortLabel(spec.category);
                const shortCharLen = Array.from(shortCatLabel).length;

                const isHotspotMounted = hotspotConfig
                  ? Boolean(hotspotConfig.mountedMarkerIds[m.id])
                  : false;
                const baseRadius = isHotspotMode
                  ? 10.5
                  : isCatMode
                    ? 12.2
                    : 10.5;
                const activeRadius = isHotspotMode ? baseRadius : isCatMode ? 14.5 : 13.5;
                const r =
                  (!isHotspotMode && (isSelected || isPressing || isCodeHighlighted || isDraftGlow)
                    ? activeRadius
                    : baseRadius) * labelScale;

                const isStamping = !isHotspotMode && Boolean(stampCategory) && toolMode === 'browse';
                const lpHandlers =
                  !isHotspotMode && !previewOnly && toolMode === 'browse' && !isStamping && !layoffMode
                    ? bindMarkerLongPress(m.id, m, () => {
                        if (gestureRef.current.moved) return;
                        setHighlightedCode((prev) =>
                          prev && normalizeCode(prev) === normMarkerCode ? null : m.code
                        );
                      })
                    : !isHotspotMode && layoffMode && toolMode === 'browse'
                      ? {
                          onPointerDown: () => {
                            // Prevent LAYOFF from hiding a line underneath when user taps a door/window marker
                            layoffHitMarkerRef.current = true;
                          },
                        }
                      : {};

                const hotspotHandlers = hotspotConfig
                  ? {
                      onPointerDown: (e: React.PointerEvent) => {
                        if (e.pointerType === 'mouse' && e.button !== 0) return;
                        hotspotTapRef.current = {
                          markerId: m.id,
                          startX: e.clientX,
                          startY: e.clientY,
                          moved: false,
                        };
                      },
                      onPointerMove: (e: React.PointerEvent) => {
                        const ht = hotspotTapRef.current;
                        if (!ht || ht.markerId !== m.id) return;
                        if (
                          pointersRef.current.size >= 2 ||
                          Math.hypot(e.clientX - ht.startX, e.clientY - ht.startY) >= 8
                        ) {
                          ht.moved = true;
                        }
                      },
                      onClick: (e: React.MouseEvent) => {
                        e.stopPropagation();
                        const ht = hotspotTapRef.current;
                        hotspotTapRef.current = null;
                        if (
                          gestureRef.current.moved ||
                          gestureRef.current.type === 'pinch' ||
                          (ht && ht.markerId === m.id && ht.moved)
                        ) {
                          return;
                        }
                        hotspotConfig.onClickMarker(m, e.clientX, e.clientY);
                      },
                    }
                  : {};

                const stampHandlers =
                  !isHotspotMode &&
                  (isStamping || toolMode === 'delete_marker' || toolMode === 'ignore_marker')
                    ? {
                        onPointerDown: (e: React.PointerEvent) => {
                          if (e.pointerType === 'mouse' && e.button !== 0) return;
                          if (pointersRef.current.size >= 1 && !pointersRef.current.has(e.pointerId)) {
                            stampTapRef.current = null;
                            return;
                          }
                          stampTapRef.current = {
                            markerId: m.id,
                            pointerId: e.pointerId,
                            startX: e.clientX,
                            startY: e.clientY,
                            startTime: performance.now(),
                            maxTouches: 1,
                          };
                        },
                        onPointerMove: (e: React.PointerEvent) => {
                          const st = stampTapRef.current;
                          if (!st || st.pointerId !== e.pointerId) return;
                          if (
                            pointersRef.current.size >= 2 ||
                            Math.hypot(e.clientX - st.startX, e.clientY - st.startY) >= 14
                          ) {
                            stampTapRef.current = null;
                          }
                        },
                        onPointerUp: (e: React.PointerEvent) => {
                          const st = stampTapRef.current;
                          stampTapRef.current = null;
                          if (!st || st.markerId !== m.id || st.pointerId !== e.pointerId) return;
                          const dist = Math.hypot(e.clientX - st.startX, e.clientY - st.startY);
                          const elapsed = performance.now() - st.startTime;
                          if (
                            !gestureRef.current.moved &&
                            gestureRef.current.type !== 'pinch' &&
                            st.maxTouches === 1 &&
                            pointersRef.current.size <= 1 &&
                            dist < 14 &&
                            elapsed < 800
                          ) {
                            pointersRef.current.delete(e.pointerId);
                            gestureRef.current.type = 'none';
                            gestureRef.current.moved = false;
                            resetTapGuard();
                            e.preventDefault();
                            e.stopPropagation();
                            if (toolMode === 'delete_marker') {
                              modalShieldUntilRef.current = performance.now() + 360;
                              handleDeleteMarkerOnMap(m);
                            } else if (toolMode === 'ignore_marker') {
                              handleToggleIgnoreMarkerOnMap(m);
                            } else {
                              handleStampMarker(m);
                            }
                          }
                        },
                      }
                    : {};

                const isSubAlignedDimmed =
                  !isHotspotMode && Boolean(floor.is_sub_standard) && isMarkerInherited(m);
                const circleFill = isHotspotMode
                  ? isHotspotMounted
                    ? '#10b981'
                    : '#1e293b'
                  : isSubAlignedDimmed
                    ? '#1e293b'
                    : m.ignored
                      ? '#334155'
                      : isCatMode
                        ? catPalette.fill
                        : '#0f172a';
                const circleStroke = isHotspotMode
                  ? isHotspotMounted
                    ? '#a7f3d0'
                    : '#64748b'
                  : isSubAlignedDimmed
                    ? '#64748b'
                    : isSelected
                      ? '#ffffff'
                      : isDraftGlow
                        ? '#fde047'
                        : isCatMode
                          ? catPalette.stroke
                          : unitCol;
                const shortCode = formatDisplayCode(m.code);
                const labelText = isHotspotMode ? shortCode : isCatMode ? shortCatLabel : shortCode;
                const labelFontSize = isHotspotMode
                  ? 8.2 * labelScale
                  : isCatMode
                    ? (shortCharLen <= 1 ? 10.6 : shortCharLen === 2 ? 8.6 : 6.7) * labelScale
                    : 8.2 * labelScale;
                const markerOpacity = isHotspotMode
                  ? m.ignored
                    ? 0.2
                    : isHotspotMounted
                      ? 1
                      : 0.58
                  : isSubAlignedDimmed
                    ? 0.45
                    : m.ignored
                      ? 0.38
                      : 1;

                return (
                  <g
                    key={m.id}
                    data-marker-id={m.id}
                    data-marker-code={normMarkerCode}
                    data-marker-category={spec.category}
                    transform={`translate(${px}, ${py})`}
                    {...lpHandlers}
                    {...hotspotHandlers}
                    {...stampHandlers}
                    className={`no-select-touch ${
                      isHotspotMode ||
                      toolMode === 'browse' ||
                      toolMode === 'delete_marker' ||
                      toolMode === 'ignore_marker'
                        ? 'cursor-pointer'
                        : 'pointer-events-none'
                    }`}
                    opacity={markerOpacity}
                  >
                    <circle
                      r={Math.max(r * 1.25, (18 * unitScale) / Math.max(zoom, MIN_ZOOM))}
                      fill="transparent"
                    />
                    {isHotspotMode && isHotspotMounted && (
                      <circle
                        r={r * 1.28}
                        fill="#10b981"
                        fillOpacity={0.16}
                        stroke="#34d399"
                        strokeWidth={0.9 * labelScale}
                      />
                    )}
                    {!isHotspotMode && (isCodeHighlighted || isDraftGlow || isSelected || isPressing) && (
                      <circle
                        r={r * (isSelected ? 2.15 : isPressing ? 1.95 : 1.65)}
                        fill={isDraftGlow ? '#fde047' : '#38bdf8'}
                        fillOpacity={isSelected ? 0.35 : isPressing ? 0.45 : 0.28}
                        stroke={isDraftGlow ? '#fde047' : isSelected ? '#7dd3fc' : '#38bdf8'}
                        strokeWidth={(isSelected || isPressing ? 2.8 : 1.6) * labelScale}
                        className={isSelected || isPressing ? 'marker-target-pulse' : undefined}
                      />
                    )}
                    <circle
                      r={r}
                      fill={circleFill}
                      stroke={circleStroke}
                      strokeWidth={
                        (isHotspotMode
                          ? isHotspotMounted
                            ? 1.6
                            : 1.1
                          : isSelected || isDraftGlow
                            ? 2.8
                            : 2.1) * labelScale
                      }
                    />
                    <text
                      y={0.5 * labelScale}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fill={
                        isHotspotMode
                          ? isHotspotMounted
                            ? '#022c22'
                            : '#cbd5e1'
                          : m.ignored
                            ? '#94a3b8'
                            : isCatMode
                              ? catPalette.text
                              : '#f8fafc'
                      }
                      fontSize={labelFontSize}
                      fontWeight="800"
                      fontFamily={isCatMode ? undefined : 'monospace'}
                      style={{ pointerEvents: 'none', userSelect: 'none' }}
                    >
                      {labelText}
                    </text>
                    {/* Subtle alphanumeric code subtitle beneath circle in zoomed Category Mode */}
                    {isCatMode && zoom >= 1.35 && (
                      <text
                        y={r + 5.6 * labelScale}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fill="#e2e8f0"
                        fillOpacity={0.9}
                        fontSize={6.4 * labelScale}
                        fontWeight="800"
                        fontFamily="monospace"
                        style={{ pointerEvents: 'none', userSelect: 'none' }}
                      >
                        {normMarkerCode}
                      </text>
                    )}
                  </g>
                );
              })}

              {/* AI Audit Blinking Highlight Box */}
              {auditHighlight && (() => {
                const [bx1, by1, bx2, by2] = auditHighlight.bbox;
                const sy1 = toSvgY(by1);
                const sy2 = toSvgY(by2);
                const rx = Math.min(bx1, bx2);
                const ry = Math.min(sy1, sy2);
                const rw = Math.max(18 * unitScale, Math.abs(bx2 - bx1));
                const rh = Math.max(18 * unitScale, Math.abs(sy2 - sy1));
                const pad = 10 * unitScale;
                const boxColor =
                  auditHighlight.severity === 'red' ? '#fb7185' : '#fbbf24';
                return (
                  <g
                    data-audit-highlight={auditHighlight.targetId}
                    className="pointer-events-none marker-target-pulse"
                  >
                    <rect
                      x={rx - pad}
                      y={ry - pad}
                      width={rw + pad * 2}
                      height={rh + pad * 2}
                      rx={6 * unitScale}
                      fill={boxColor}
                      fillOpacity={0.14}
                      stroke={boxColor}
                      strokeWidth={3 * labelScale}
                      strokeDasharray={`${5 * labelScale} ${3 * labelScale}`}
                    />
                  </g>
                );
              })()}
              </g>
              </svg>
            </div>
            <div className="pointer-events-none absolute right-2 bottom-1.5 z-20 text-[9px] font-mono text-slate-500/70 select-none">
              v1219-1645
            </div>

            {/* ============================================================= */}
            {/* LEFT VERTICAL FLOATING RAIL — Layer & View Controls           */}
            {/* 4 Layer Buttons: Short-Tap Toggle-All w/ Memory; Long-Press 450ms (or Right-Click) Individual Popover */}
            {/* ============================================================= */}
            {!previewOnly && (
            <div
              ref={leftRailRef}
              onContextMenu={(e) => e.preventDefault()}
              aria-label="圖層與檢視工具列"
              className="no-select-touch absolute left-2 top-3 z-30 flex flex-col items-center gap-1 rounded-2xl bg-slate-950/82 backdrop-blur-md border border-slate-700/75 p-1 shadow-2xl"
            >
              {/* 1. 🔺 戶別顯示 (Short-tap toggle w/ memory; Long-press / Right-click individual unit menu + 管理戶別清單) */}
              <div className="relative">
                <button
                  type="button"
                  {...bindLeftLayerButton(
                    'units',
                    handleShortTapUnits,
                    () => setLeftPopover((prev) => (prev === 'units' ? 'none' : 'units'))
                  )}
                  aria-pressed={showUnitBadges && visibleUnitBadgeCount > 0}
                  aria-expanded={leftPopover === 'units'}
                  aria-label="戶別顯示"
                  title="單擊全開／全隱藏（記憶上次勾選）；長按或右鍵開啟個別戶別選單"
                  className={`no-select-touch w-12 py-1.5 px-1 rounded-xl border flex flex-col items-center justify-center gap-0.5 transition ${
                    pressingLeftBtn === 'units'
                      ? 'long-press-ring bg-amber-500/35 border-amber-300 text-amber-100'
                      : leftPopover === 'units' || (showUnitBadges && visibleUnitBadgeCount > 0)
                        ? 'bg-amber-500/25 border-amber-400/70 text-amber-200 shadow'
                        : 'bg-slate-900/70 border-transparent text-slate-400 hover:text-slate-100 hover:bg-slate-800/80'
                  }`}
                >
                  <span className="text-sm leading-none">🔺</span>
                  <span className="text-[9.5px] font-bold leading-tight whitespace-nowrap">戶別顯示</span>
                  <span className="text-[8.5px] font-mono text-amber-300/90 leading-none">
                    {visibleUnitBadgeCount}/{computedUnitBadges.length}
                  </span>
                </button>

                {leftPopover === 'units' && (
                  <div
                    onPointerDown={(e) => e.stopPropagation()}
                    className="absolute left-full ml-1.5 sm:ml-2 top-0 w-[196px] sm:w-60 rounded-2xl bg-slate-900/96 backdrop-blur-md border border-amber-500/50 shadow-2xl p-2.5 sm:p-3 z-40 space-y-2 max-h-[330px] flex flex-col"
                  >
                    <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-800 shrink-0">
                      <span className="text-xs font-extrabold text-white">🔺 戶別顯示</span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setHiddenUnits(new Set());
                            setShowUnitBadges(true);
                          }}
                          className="px-2 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 text-[11px] font-bold"
                        >
                          全開
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setShowUnitBadges(false);
                          }}
                          className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-bold"
                        >
                          全關
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5 overflow-y-auto pr-0.5">
                      {computedUnitBadges.map((ub) => {
                        const checked = showUnitBadges && !hiddenUnits.has(ub.unit);
                        return (
                          <label
                            key={ub.unit}
                            className={`flex items-center gap-1.5 px-2 py-1.5 rounded-xl border cursor-pointer text-xs font-bold transition ${
                              checked
                                ? 'bg-amber-500/20 border-amber-400/60 text-amber-100'
                                : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                const wantOn = e.target.checked;
                                if (!showUnitBadges && wantOn) {
                                  const allExceptThis = new Set(
                                    computedUnitBadges
                                      .map((x) => x.unit)
                                      .filter((u) => u !== ub.unit)
                                  );
                                  setHiddenUnits(allExceptThis);
                                  setShowUnitBadges(true);
                                } else {
                                  setHiddenUnits((prev) => {
                                    const next = new Set(prev);
                                    if (wantOn) next.delete(ub.unit);
                                    else next.add(ub.unit);
                                    return next;
                                  });
                                }
                              }}
                              className="rounded border-slate-600 bg-slate-900 text-amber-400 shrink-0"
                            />
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: ub.isPublic ? '#7c3aed' : getUnitColor(ub.unit) }}
                            />
                            <span className="truncate font-mono">{ub.unit}</span>
                          </label>
                        );
                      })}
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setLeftPopover('none');
                        setUnitMgrFeedback(null);
                        setUnitManagerOpen(true);
                      }}
                      className="w-full py-1.5 px-2.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/45 text-amber-200 text-[11px] font-extrabold flex items-center justify-center gap-1.5 shrink-0 transition"
                    >
                      <Settings2 className="w-3.5 h-3.5" />
                      ⚙️ 管理戶別清單
                    </button>
                  </div>
                )}
              </div>

              {/* 2. 🏷️ 空間顯示 (Short-tap toggle w/ memory; Long-press / Right-click 6-category menu) */}
              <div className="relative">
                <button
                  type="button"
                  {...bindLeftLayerButton(
                    'spaces',
                    handleShortTapSpaces,
                    () => setLeftPopover((prev) => (prev === 'spaces' ? 'none' : 'spaces'))
                  )}
                  aria-pressed={activeLabelVisCount > 0}
                  aria-expanded={leftPopover === 'spaces'}
                  aria-label="空間顯示設定"
                  title="單擊全開／全隱藏（記憶上次勾選）；長按或右鍵個別勾選空間標籤"
                  className={`no-select-touch w-12 py-1.5 px-1 rounded-xl border flex flex-col items-center justify-center gap-0.5 transition ${
                    pressingLeftBtn === 'spaces'
                      ? 'long-press-ring bg-blue-500/35 border-blue-300 text-blue-100'
                      : leftPopover === 'spaces' || activeLabelVisCount > 0
                        ? 'bg-blue-600/30 border-blue-400/70 text-blue-100 shadow'
                        : 'bg-slate-900/70 border-transparent text-slate-400 hover:text-slate-100 hover:bg-slate-800/80'
                  }`}
                >
                  <Tag className="w-3.5 h-3.5 text-blue-400" />
                  <span className="text-[9.5px] font-bold leading-tight whitespace-nowrap">空間顯示</span>
                  <span className="text-[8.5px] font-mono text-blue-300 leading-none">
                    {activeLabelVisCount}/{totalLabelVisCount}
                  </span>
                </button>

                {leftPopover === 'spaces' && (
                  <div
                    onPointerDown={(e) => e.stopPropagation()}
                    className="absolute left-full ml-1.5 sm:ml-2 top-0 w-[188px] sm:w-56 rounded-2xl bg-slate-900/95 backdrop-blur-md border border-slate-700 shadow-2xl p-2.5 sm:p-3 z-40 space-y-2"
                  >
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

                    <button
                      type="button"
                      onClick={() => {
                        setLeftPopover('none');
                        handlePruneOrphanSpaces();
                      }}
                      className="w-full py-1.5 px-2.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/45 text-amber-200 text-[11px] font-bold flex items-center justify-center gap-1 transition"
                    >
                      🧹 清理孤立空間標籤
                    </button>
                  </div>
                )}
              </div>

              {/* 3. 👁️ 門窗顯示 (Short-tap toggle w/ memory; Long-press / Right-click 12-category menu) */}
              <div className="relative">
                <button
                  type="button"
                  {...bindLeftLayerButton(
                    'doors',
                    handleShortTapDoors,
                    () => setLeftPopover((prev) => (prev === 'doors' ? 'none' : 'doors'))
                  )}
                  aria-pressed={visibleFloorDoorCount > 0}
                  aria-expanded={leftPopover === 'doors'}
                  aria-label="門窗顯示設定"
                  title="單擊全開／全隱藏（記憶上次勾選）；長按或右鍵個別勾選 12 項分類"
                  className={`no-select-touch w-12 py-1.5 px-1 rounded-xl border flex flex-col items-center justify-center gap-0.5 transition ${
                    pressingLeftBtn === 'doors'
                      ? 'long-press-ring bg-sky-500/35 border-sky-300 text-sky-100'
                      : leftPopover === 'doors' || visibleFloorDoorCount > 0
                        ? 'bg-sky-500/25 border-sky-400/70 text-sky-100 shadow'
                        : 'bg-slate-900/70 border-transparent text-slate-400 hover:text-slate-100 hover:bg-slate-800/80'
                  }`}
                >
                  {visibleFloorDoorCount === 0 && allFloorRowKeys.length > 0 ? (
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
                  <div
                    onPointerDown={(e) => e.stopPropagation()}
                    className="absolute left-full ml-1.5 sm:ml-2 top-0 w-[196px] sm:w-60 rounded-2xl bg-slate-900/95 backdrop-blur-md border border-slate-700 shadow-2xl p-2.5 sm:p-3 z-40 space-y-2 max-h-[320px] flex flex-col"
                  >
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

              {/* 4. 🗂️ 框線 (Short-tap toggle w/ memory; Long-press / Right-click individual zone visibility menu) */}
              <div className="relative">
                <button
                  type="button"
                  {...bindLeftLayerButton(
                    'zones_filter',
                    handleShortTapZones,
                    () =>
                      setLeftPopover((prev) =>
                        prev === 'zones_filter' ? 'none' : 'zones_filter'
                      )
                  )}
                  aria-pressed={showZones && (visibleZonesCount > 0 || floor.zones.length === 0)}
                  aria-expanded={leftPopover === 'zones_filter'}
                  aria-label="顯示或隱藏分戶框線"
                  title="單擊全開／全隱藏（記憶上次勾選）；長按或右鍵個別勾選已畫框線"
                  className={`no-select-touch w-12 py-1.5 px-1 rounded-xl border flex flex-col items-center justify-center gap-0.5 transition ${
                    pressingLeftBtn === 'zones_filter'
                      ? 'long-press-ring bg-sky-500/35 border-sky-300 text-sky-100'
                      : leftPopover === 'zones_filter' ||
                          (showZones && (visibleZonesCount > 0 || floor.zones.length === 0))
                        ? 'bg-sky-500/20 border-sky-400/55 text-sky-200'
                        : 'bg-slate-900/70 border-transparent text-slate-500 hover:text-slate-200 hover:bg-slate-800/80'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span className="text-[9.5px] font-bold leading-tight whitespace-nowrap">框線</span>
                  {floor.zones.length > 0 && (
                    <span className="text-[8.5px] font-mono text-sky-300/90 leading-none">
                      {visibleZonesCount}/{floor.zones.length}
                    </span>
                  )}
                </button>

                {leftPopover === 'zones_filter' && (
                  <div
                    onPointerDown={(e) => e.stopPropagation()}
                    className="absolute left-full ml-1.5 sm:ml-2 bottom-0 w-[196px] sm:w-60 rounded-2xl bg-slate-900/95 backdrop-blur-md border border-slate-700 shadow-2xl p-2.5 sm:p-3 z-40 space-y-2 max-h-[280px] flex flex-col"
                  >
                    <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-800 shrink-0">
                      <span className="text-xs font-extrabold text-white">🗂️ 框線與底圖</span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setHiddenZoneIds(new Set());
                            setShowZones(true);
                          }}
                          className="px-2 py-1 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 text-sky-200 text-[11px] font-bold"
                        >
                          全開
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowZones(false)}
                          className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-bold"
                        >
                          全關
                        </button>
                      </div>
                    </div>

                    {/* Base Map Detail Toggle inside 框線 menu (synced with CAD layers when available) */}
                    <div className="rounded-xl bg-slate-950 border border-slate-800 p-1.5 space-y-1 shrink-0">
                      <div className="text-[10px] font-bold text-slate-400 px-1">底圖細節顯示</div>
                      <div className="grid grid-cols-2 gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            if (hasCadLayers) {
                              applyHiddenLayers(getDefaultHiddenLayerNames(cadLayers), true);
                            } else {
                              setBaseMapMode('full');
                            }
                          }}
                          className={`py-1 px-1.5 rounded-lg text-[10.5px] font-extrabold transition ${
                            (hasCadLayers
                              ? visibleCadLayers.some((l) => l.role !== 'wall')
                              : baseMapMode === 'full')
                              ? 'bg-sky-500 text-slate-950 shadow'
                              : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          完整線條
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (hasCadLayers) {
                              applyHiddenLayers(getWallOnlyHiddenLayerNames(cadLayers), true);
                            } else {
                              setBaseMapMode('walls_only');
                            }
                          }}
                          className={`py-1 px-1.5 rounded-lg text-[10.5px] font-extrabold transition ${
                            (hasCadLayers
                              ? visibleCadLayers.length > 0 &&
                                visibleCadLayers.every((l) => l.role === 'wall')
                              : baseMapMode === 'walls_only')
                              ? 'bg-slate-100 text-slate-950 shadow'
                              : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          僅結構牆
                        </button>
                      </div>
                    </div>

                    {floor.zones.length === 0 ? (
                      <div className="text-[11px] text-slate-500 text-center py-3">
                        尚未繪製分戶框線
                      </div>
                    ) : (
                      <div className="space-y-1.5 overflow-y-auto pr-0.5">
                        {floor.zones.map((z, idx) => {
                          const checked = showZones && !hiddenZoneIds.has(z.id);
                          return (
                            <label
                              key={z.id}
                              className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border cursor-pointer text-xs font-bold transition ${
                                checked
                                  ? 'bg-sky-500/15 border-sky-400/55 text-sky-100'
                                  : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                              }`}
                            >
                              <span className="flex items-center gap-2 min-w-0">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) => {
                                    const wantOn = e.target.checked;
                                    if (!showZones && wantOn) {
                                      setHiddenZoneIds(
                                        new Set(
                                          floor.zones.map((x) => x.id).filter((id) => id !== z.id)
                                        )
                                      );
                                      setShowZones(true);
                                    } else {
                                      setHiddenZoneIds((prev) => {
                                        const next = new Set(prev);
                                        if (wantOn) next.delete(z.id);
                                        else next.add(z.id);
                                        return next;
                                      });
                                    }
                                  }}
                                  className="rounded border-slate-600 bg-slate-900 text-sky-500 shrink-0"
                                />
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{ backgroundColor: getUnitColor(z.unit) }}
                                />
                                <span className="truncate">
                                  #{idx + 1} {z.unit}
                                </span>
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* 5. ☰ 已畫框線 (N) — Remains single-click to open zone list */}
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

              <div className="w-8 h-px bg-slate-700/80 my-0.5" />

              {/* 6. 🗂️ CAD圖層 Manager (or legacy base-map toggle when floor has no cadLayers) */}
              <div className="relative">
                {hasCadLayers ? (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        setLeftPopover((prev) =>
                          prev === 'cad_layers' ? 'none' : 'cad_layers'
                        )
                      }
                      onContextMenu={(e) => e.preventDefault()}
                      aria-expanded={leftPopover === 'cad_layers'}
                      aria-label="CAD圖層管理"
                      title="開啟 CAD 圖層管理面板與點線隱藏 (LAYOFF)"
                      className={`no-select-touch w-12 py-1.5 px-1 rounded-xl border flex flex-col items-center justify-center gap-0.5 transition ${
                        layoffMode
                          ? 'bg-fuchsia-500/30 border-fuchsia-400 text-fuchsia-100 shadow ring-1 ring-fuchsia-300/60'
                          : leftPopover === 'cad_layers'
                            ? 'bg-cyan-500/25 border-cyan-400/75 text-cyan-100 shadow'
                            : 'bg-slate-900/70 border-transparent text-slate-200 hover:bg-slate-800/80'
                      }`}
                    >
                      <span className="text-xs leading-none">{layoffMode ? '🪄' : '🗂️'}</span>
                      <span className="text-[9px] font-extrabold leading-tight whitespace-nowrap">
                        CAD圖層
                      </span>
                      <span className="text-[8.5px] font-mono text-cyan-300 leading-none">
                        {visibleCadLayers.length}/{cadLayers.length}
                      </span>
                    </button>

                    {leftPopover === 'cad_layers' && (
                      <div
                        aria-label="CAD圖層管理面板"
                        onPointerDown={(e) => e.stopPropagation()}
                        onContextMenu={(e) => e.preventDefault()}
                        className="no-select-touch absolute left-full ml-1.5 sm:ml-2 bottom-0 w-[236px] sm:w-[276px] rounded-2xl bg-slate-900/96 backdrop-blur-md border border-cyan-500/50 shadow-2xl p-2.5 sm:p-3 z-40 space-y-2 max-h-[380px] flex flex-col"
                      >
                        {/* Header */}
                        <div className="flex items-center justify-between gap-1.5 pb-1.5 border-b border-slate-800 shrink-0">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-xs font-extrabold text-white truncate">
                              🗂️ CAD 圖層管理
                            </span>
                            <span className="text-[10px] font-mono text-cyan-300 shrink-0">
                              {visibleCadLayers.length}/{cadLayers.length}
                            </span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={handleResetFitView}
                              title="依目前顯示圖層重新置中縮放"
                              className="px-1.5 py-0.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[10px] font-bold flex items-center gap-0.5"
                            >
                              <RotateCcw className="w-2.5 h-2.5" />
                              置中
                            </button>
                            <button
                              type="button"
                              onClick={() => setLeftPopover('none')}
                              aria-label="關閉 CAD 圖層面板"
                              className="p-0.5 rounded text-slate-400 hover:text-white"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {/* Top Quick Presets */}
                        <div className="grid grid-cols-3 gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              applyHiddenLayers(getWallOnlyHiddenLayerNames(cadLayers), true)
                            }
                            className="py-1.5 px-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[10.5px] font-extrabold text-slate-100 transition"
                          >
                            僅結構牆
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              applyHiddenLayers(getDefaultHiddenLayerNames(cadLayers), true)
                            }
                            className="py-1.5 px-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[10.5px] font-extrabold text-cyan-200 transition"
                          >
                            重設預設
                          </button>
                          <button
                            type="button"
                            onClick={() => applyHiddenLayers([], true)}
                            className="py-1.5 px-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[10.5px] font-extrabold text-emerald-300 transition"
                          >
                            全部顯示
                          </button>
                        </div>
                        <div className="grid grid-cols-2 gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              const keepRe = /牆|柱|門|窗|wall|col|door|win/i;
                              const hidden = cadLayers
                                .filter((l) => l.role !== 'wall' && !keepRe.test(l.name))
                                .map((l) => l.name);
                              applyHiddenLayers(hidden, true);
                            }}
                            className="py-1.5 px-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[10.5px] font-extrabold text-sky-200 transition"
                          >
                            只留牆與門窗
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              applyHiddenLayers(
                                cadLayers.map((l) => l.name),
                                true
                              )
                            }
                            className="py-1.5 px-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[10.5px] font-extrabold text-rose-300 transition"
                          >
                            全部關閉
                          </button>
                        </div>

                        {/* Prominent LAYOFF Mode Toggle */}
                        <button
                          type="button"
                          onClick={() => {
                            const nextOn = !layoffMode;
                            if (nextOn) {
                              setToolMode('browse');
                              setStampCategory(null);
                              setSelectedMarkerId(null);
                              setSelectedBathId(null);
                              setSelectedZoneId(null);
                              setRectDraft(null);
                              setPolyPoints([]);
                              setAddMarkerDraft(null);
                              setLeftPopover('none');
                            }
                            setLayoffMode(nextOn);
                          }}
                          aria-pressed={layoffMode}
                          className={`w-full py-2 px-2.5 rounded-xl border text-xs font-extrabold flex items-center justify-center gap-1.5 shrink-0 transition ${
                            layoffMode
                              ? 'bg-fuchsia-500 text-slate-950 border-fuchsia-300 shadow-lg'
                              : 'bg-fuchsia-500/20 hover:bg-fuchsia-500/30 border-fuchsia-400/60 text-fuchsia-100'
                          }`}
                        >
                          <Wand2 className="w-3.5 h-3.5" />
                          <span>{layoffMode ? '退出點線隱藏 (LAYOFF)' : '🪄 點線隱藏 (LAYOFF)'}</span>
                        </button>

                        {/* Layer List */}
                        <div className="space-y-1 overflow-y-auto pr-0.5 min-h-0 flex-1">
                          {cadLayers.map((layer) => {
                            const isVis = !hiddenLayerSet.has(layer.name);
                            const roleBadge =
                              layer.role === 'wall'
                                ? {
                                    text: '牆體',
                                    cls: 'bg-slate-200/20 text-slate-100 border-slate-400/50',
                                  }
                                : layer.isDashed || layer.role === 'beam'
                                  ? {
                                      text: '梁·虛線',
                                      cls: 'bg-amber-500/20 text-amber-200 border-amber-400/50',
                                    }
                                  : layer.role === 'detail'
                                    ? {
                                        text: '細線',
                                        cls: 'bg-sky-500/20 text-sky-200 border-sky-400/45',
                                      }
                                    : {
                                        text: '其他',
                                        cls: 'bg-slate-700/50 text-slate-300 border-slate-600/60',
                                      };
                            return (
                              <label
                                key={layer.name}
                                className={`flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-xl border cursor-pointer text-[11px] transition ${
                                  isVis
                                    ? 'bg-cyan-500/12 border-cyan-400/45 text-slate-100'
                                    : 'bg-slate-950 border-slate-800 text-slate-500 hover:text-slate-300'
                                }`}
                              >
                                <span className="flex items-center gap-1.5 min-w-0">
                                  <input
                                    type="checkbox"
                                    checked={isVis}
                                    onChange={(e) =>
                                      handleToggleCadLayer(layer.name, e.target.checked)
                                    }
                                    className="rounded border-slate-600 bg-slate-900 text-cyan-400 shrink-0"
                                  />
                                  <span className="font-mono font-bold truncate" title={layer.name}>
                                    {layer.name}
                                  </span>
                                </span>
                                <span className="flex items-center gap-1 shrink-0">
                                  <span
                                    className={`px-1.5 py-0.5 rounded border text-[9px] font-bold leading-none ${roleBadge.cls}`}
                                  >
                                    {roleBadge.text}
                                  </span>
                                  <span className="text-[10px] font-mono opacity-80 min-w-[34px] text-right">
                                    {layer.lines.length}條
                                  </span>
                                </span>
                              </label>
                            );
                          })}
                        </div>

                        {/* Subtle Bottom Prune Button */}
                        <div className="pt-1.5 border-t border-slate-800 shrink-0">
                          <button
                            type="button"
                            disabled={pruneEstimate.layerCount === 0}
                            onClick={() => {
                              setLeftPopover('none');
                              setPruneModalOpen(true);
                            }}
                            className="w-full py-1.5 px-2 rounded-xl bg-slate-950 hover:bg-rose-950/50 disabled:opacity-40 disabled:hover:bg-slate-950 border border-slate-700/80 hover:border-rose-500/50 text-slate-400 hover:text-rose-200 text-[10.5px] font-bold flex items-center justify-center gap-1 transition"
                          >
                            <span>
                              🧹 永久移除已隱藏圖層
                              {pruneEstimate.layerCount > 0
                                ? ` (${pruneEstimate.layerCount}層·瘦身)`
                                : '（檔案瘦身）'}
                            </span>
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      setBaseMapMode((prev) => (prev === 'full' ? 'walls_only' : 'full'))
                    }
                    onContextMenu={(e) => e.preventDefault()}
                    aria-pressed={baseMapMode === 'walls_only'}
                    aria-label="底圖細節切換"
                    title={
                      baseMapMode === 'full'
                        ? '目前：底圖完整線條（點擊切換為僅結構牆）'
                        : '目前：底圖僅結構牆（點擊切換為完整線條）'
                    }
                    className={`no-select-touch w-12 py-1.5 px-1 rounded-xl border flex flex-col items-center justify-center gap-0.5 transition ${
                      baseMapMode === 'walls_only'
                        ? 'bg-slate-100 text-slate-950 border-white shadow'
                        : 'bg-slate-900/70 border-transparent text-slate-200 hover:bg-slate-800/80'
                    }`}
                  >
                    <span className="text-xs leading-none">🧱</span>
                    <span className="text-[9px] font-extrabold leading-tight whitespace-nowrap">
                      {baseMapMode === 'full' ? '完整線' : '僅主牆'}
                    </span>
                  </button>
                )}
              </div>
            </div>
            )}

            {/* ============================================================= */}
            {/* RIGHT VERTICAL FLOATING COLUMN — Operation Modes + Category Stamp Palette */}
            {/* ============================================================= */}
            {!isHotspotMode && !previewOnly && (
            <div
              className={`absolute right-2 top-3 bottom-3 z-20 flex pointer-events-none ${
                fullscreen
                  ? 'flex-col items-end gap-1.5'
                  : 'flex-row-reverse items-start gap-2'
              }`}
            >
              <div
                aria-label="操作模式工具列"
                className="pointer-events-auto flex flex-col items-center gap-1 rounded-2xl bg-slate-950/82 backdrop-blur-md border border-slate-700/75 p-1 shadow-2xl shrink-0"
              >
                {/* 1. 🖐️ 瀏覽點選 (Also exits Stamp & LAYOFF Mode) */}
                <button
                  type="button"
                  onClick={() => {
                    setToolMode('browse');
                    setStampCategory(null);
                    setLayoffMode(false);
                    setRectDraft(null);
                    setPolyPoints([]);
                    setAddMarkerDraft(null);
                  }}
                  aria-pressed={toolMode === 'browse' && !stampCategory && !layoffMode}
                  aria-label="瀏覽點選"
                  className={`w-12 py-1.5 px-1 rounded-xl border flex flex-col items-center justify-center gap-0.5 transition ${
                    toolMode === 'browse' && !stampCategory && !layoffMode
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
                    setStampCategory(null);
                    setLayoffMode(false);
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
                    setStampCategory(null);
                    setLayoffMode(false);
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
                    setStampCategory(null);
                    setLayoffMode(false);
                    setRectDraft(null);
                    setPolyPoints([]);
                    setHighlightBaths(false);
                    setSelectedMarkerId(null);
                    setSelectedBathId(null);
                    setSelectedZoneId(null);
                  }}
                  aria-pressed={toolMode === 'add_marker'}
                  aria-label="手動補點"
                  onContextMenu={(e) => e.preventDefault()}
                  className={`w-12 py-1.5 px-1 rounded-xl border flex flex-col items-center justify-center gap-0.5 transition select-none ${
                    toolMode === 'add_marker'
                      ? 'bg-violet-400 text-slate-950 border-violet-200 shadow'
                      : 'bg-slate-900/70 border-transparent text-violet-300 hover:text-white hover:bg-slate-800/80'
                  }`}
                >
                  <PlusCircle className="w-4 h-4" />
                  <span className="text-[9.5px] font-bold leading-tight whitespace-nowrap">手動補點</span>
                </button>

                {/* 4b. 🗑️ 手動刪點 */}
                <button
                  type="button"
                  onClick={() => {
                    setToolMode((prev) => (prev === 'delete_marker' ? 'browse' : 'delete_marker'));
                    setStampCategory(null);
                    setLayoffMode(false);
                    setRectDraft(null);
                    setPolyPoints([]);
                    setHighlightBaths(false);
                    setSelectedMarkerId(null);
                    setSelectedBathId(null);
                    setSelectedZoneId(null);
                  }}
                  aria-pressed={toolMode === 'delete_marker'}
                  aria-label="手動刪點"
                  onContextMenu={(e) => e.preventDefault()}
                  className={`w-12 py-1.5 px-1 rounded-xl border flex flex-col items-center justify-center gap-0.5 transition select-none ${
                    toolMode === 'delete_marker'
                      ? 'bg-rose-500 text-white border-rose-200 shadow'
                      : 'bg-slate-900/70 border-transparent text-rose-300 hover:text-white hover:bg-slate-800/80'
                  }`}
                >
                  <Trash2 className="w-4 h-4" />
                  <span className="text-[9.5px] font-bold leading-tight whitespace-nowrap">手動刪點</span>
                </button>

                {/* 4c. 🏷️ 新增空間標籤 */}
                <button
                  type="button"
                  onClick={() => {
                    setToolMode((prev) => (prev === 'add_space' ? 'browse' : 'add_space'));
                    setStampCategory(null);
                    setLayoffMode(false);
                    setRectDraft(null);
                    setPolyPoints([]);
                    setHighlightBaths(false);
                  }}
                  aria-pressed={toolMode === 'add_space'}
                  aria-label="新增空間標籤"
                  onContextMenu={(e) => e.preventDefault()}
                  className={`w-12 py-1.5 px-1 rounded-xl border flex flex-col items-center justify-center gap-0.5 transition select-none ${
                    toolMode === 'add_space'
                      ? 'bg-indigo-500 text-white border-indigo-200 shadow'
                      : 'bg-slate-900/70 border-transparent text-indigo-300 hover:text-white hover:bg-slate-800/80'
                  }`}
                >
                  <Tag className="w-4 h-4" />
                  <span className="text-[9.5px] font-bold leading-tight whitespace-nowrap">新增空間</span>
                </button>

                {/* 4d. 🗑️ 刪除空間標籤 */}
                <button
                  type="button"
                  onClick={() => {
                    setToolMode((prev) => (prev === 'delete_space' ? 'browse' : 'delete_space'));
                    setStampCategory(null);
                    setLayoffMode(false);
                    setRectDraft(null);
                    setPolyPoints([]);
                    setHighlightBaths(false);
                  }}
                  aria-pressed={toolMode === 'delete_space'}
                  aria-label="刪除空間標籤"
                  onContextMenu={(e) => e.preventDefault()}
                  className={`w-12 py-1.5 px-1 rounded-xl border flex flex-col items-center justify-center gap-0.5 transition select-none ${
                    toolMode === 'delete_space'
                      ? 'bg-rose-500 text-white border-rose-200 shadow'
                      : 'bg-slate-900/70 border-transparent text-rose-300 hover:text-white hover:bg-slate-800/80'
                  }`}
                >
                  <Trash2 className="w-4 h-4" />
                  <span className="text-[9.5px] font-bold leading-tight whitespace-nowrap">刪除空間</span>
                </button>

                {/* 4e. 🚫 忽略不計印章 */}
                <button
                  type="button"
                  onClick={() => {
                    setToolMode((prev) => (prev === 'ignore_marker' ? 'browse' : 'ignore_marker'));
                    setStampCategory(null);
                    setLayoffMode(false);
                    setRectDraft(null);
                    setPolyPoints([]);
                    setHighlightBaths(false);
                    setSelectedMarkerId(null);
                    setSelectedBathId(null);
                    setSelectedZoneId(null);
                  }}
                  aria-pressed={toolMode === 'ignore_marker'}
                  aria-label="忽略不計"
                  onContextMenu={(e) => e.preventDefault()}
                  className={`w-12 py-1.5 px-1 rounded-xl border flex flex-col items-center justify-center gap-0.5 transition select-none ${
                    toolMode === 'ignore_marker'
                      ? 'bg-amber-500 text-slate-950 border-amber-200 shadow'
                      : 'bg-slate-900/70 border-transparent text-amber-300 hover:text-white hover:bg-slate-800/80'
                  }`}
                >
                  <EyeOff className="w-4 h-4" />
                  <span className="text-[9.5px] font-bold leading-tight whitespace-nowrap">忽略不計</span>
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

              {/* Category Stamp Palette: left of right toolbar in normal mode; bottom-right in fullscreen */}
              {displayMode === 'category' && (
                <div
                  aria-label="分類蓋章表"
                  onPointerDown={(e) => e.stopPropagation()}
                  onPointerMove={(e) => e.stopPropagation()}
                  onPointerUp={(e) => e.stopPropagation()}
                  onTouchStart={(e) => e.stopPropagation()}
                  onTouchMove={(e) => e.stopPropagation()}
                  onWheel={(e) => e.stopPropagation()}
                  onContextMenu={(e) => e.preventDefault()}
                  style={{ touchAction: 'pan-y' }}
                  className={`no-select-touch pointer-events-auto rounded-2xl bg-slate-950/92 backdrop-blur-md border border-emerald-500/45 p-2 shadow-2xl flex flex-col gap-1.5 overflow-hidden ${
                    fullscreen
                      ? 'w-[116px] sm:w-[128px] min-h-0 flex-1 max-h-[260px]'
                      : 'w-[144px] sm:w-[164px] max-h-full'
                  }`}
                >
                  <div className="flex items-center justify-between px-1 pb-0.5 border-b border-slate-800 shrink-0">
                    <span className="text-[10px] font-extrabold text-emerald-300 flex items-center gap-1">
                      <Stamp className="w-3 h-3" />
                      分類表
                    </span>
                    {stampCategory && (
                      <button
                        type="button"
                        onClick={() => setStampCategory(null)}
                        className="text-[9.5px] text-slate-400 hover:text-white font-bold"
                        title="退出蓋章模式"
                      >
                        退出
                      </button>
                    )}
                  </div>
                  <div
                    style={{ touchAction: 'pan-y' }}
                    className="grid grid-cols-2 gap-1.5 overflow-y-auto overscroll-contain pr-0.5"
                  >
                    {allCategories.map((cat) => {
                      const shortLbl = getCategoryShortLabel(cat);
                      const pal = getCategorySvgPalette(cat, customCategories);
                      const isActive = stampCategory === cat;
                      return (
                        <button
                          key={cat}
                          type="button"
                          title={`${cat}（點擊進入蓋章模式）`}
                          aria-pressed={isActive}
                          onClick={() => {
                            if (isActive) {
                              setStampCategory(null);
                            } else {
                              setToolMode('browse');
                              setLayoffMode(false);
                              setSelectedMarkerId(null);
                              setSelectedBathId(null);
                              setSelectedZoneId(null);
                              setStampCategory(cat);
                            }
                          }}
                          className={`px-1 py-1.5 rounded-lg border text-[10px] sm:text-[10.5px] tracking-tight font-extrabold leading-tight text-center truncate transition active:scale-95 ${
                            isActive ? `${pal.chipActive} ring-1 ring-white shadow` : pal.chipIdle
                          }`}
                        >
                          {shortLbl}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
            )}

            {/* Compact Top-Center Mode Helper Pill OR Active Stamp Mode Status Bar */}
            {!isHotspotMode && !previewOnly && (
            <div
              className={`absolute top-2.5 left-16 ${
                displayMode === 'category'
                  ? fullscreen
                    ? 'right-[128px] sm:right-[140px]'
                    : 'right-[214px] sm:right-[236px]'
                  : 'right-16'
              } z-20 flex flex-wrap items-center justify-center gap-1.5 pointer-events-none`}
            >
              {layoffMode && hasCadLayers ? (
                <div
                  aria-label="點線隱藏模式狀態條"
                  onPointerDown={(e) => e.stopPropagation()}
                  className="pointer-events-auto rounded-xl bg-slate-950/92 border border-fuchsia-400/70 shadow-2xl backdrop-blur-md px-2.5 py-1.5 flex flex-wrap items-center justify-center gap-1.5"
                >
                  <span className="text-[11px] font-extrabold text-fuchsia-200">
                    🪄 點線隱藏中：點擊不要的雜線即隱藏整組圖層
                  </span>
                  <button
                    type="button"
                    disabled={layoffUndoStack.length === 0}
                    onClick={handleLayoffUndo}
                    className="px-2 py-0.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 border border-slate-600 text-amber-300 text-[10.5px] font-extrabold flex items-center gap-1 transition whitespace-nowrap"
                  >
                    <Undo2 className="w-3 h-3" />
                    復原
                  </button>
                  <button
                    type="button"
                    onClick={() => setLayoffMode(false)}
                    className="px-2.5 py-0.5 rounded-lg bg-fuchsia-500 hover:bg-fuchsia-400 text-slate-950 text-[10.5px] font-extrabold transition whitespace-nowrap"
                  >
                    完成
                  </button>
                </div>
              ) : stampCategory ? (
                <div
                  aria-label="蓋章模式狀態條"
                  onPointerDown={(e) => e.stopPropagation()}
                  className="pointer-events-auto rounded-xl bg-slate-950/92 border border-emerald-400/70 shadow-2xl backdrop-blur-md px-2.5 py-1.5 flex flex-wrap items-center justify-center gap-1.5"
                >
                  <span className="text-[11px] font-extrabold text-emerald-300 whitespace-nowrap">
                    🖋️ 蓋章中：【{getCategoryShortLabel(stampCategory)}】點標點直接修改
                  </span>

                  {/* [ 📍 單點蓋章 | 🌐 同編號全案 ] Toggle */}
                  <div
                    role="group"
                    aria-label="蓋章範圍切換"
                    className="inline-flex items-center rounded-lg bg-slate-900 border border-slate-700 p-0.5"
                  >
                    <button
                      type="button"
                      onClick={() => setStampScope('single')}
                      aria-pressed={stampScope === 'single'}
                      className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold transition whitespace-nowrap ${
                        stampScope === 'single'
                          ? 'bg-amber-400 text-slate-950 shadow'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      📍 僅修改此位置
                    </button>
                    <button
                      type="button"
                      onClick={() => setStampScope('code')}
                      aria-pressed={stampScope === 'code'}
                      className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold transition whitespace-nowrap ${
                        stampScope === 'code'
                          ? 'bg-sky-500 text-slate-950 shadow'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      🌐 套用全案
                    </button>
                  </div>

                  {/* Undo Last Stamp */}
                  <button
                    type="button"
                    disabled={stampUndoStack.length === 0 && undoStack.length === 0}
                    onClick={handleStampUndo}
                    className="px-2 py-0.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 border border-slate-600 text-amber-300 text-[10.5px] font-extrabold flex items-center gap-1 transition whitespace-nowrap"
                  >
                    <Undo2 className="w-3 h-3" />
                    復原
                  </button>

                  <button
                    type="button"
                    onClick={() => setStampCategory(null)}
                    aria-label="退出蓋章模式"
                    className="p-0.5 rounded-md text-slate-400 hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : toolMode === 'ignore_marker' ? (
                <div
                  aria-label="忽略不計模式狀態條"
                  onPointerDown={(e) => e.stopPropagation()}
                  className="pointer-events-auto rounded-xl bg-slate-950/92 border border-amber-400/70 shadow-2xl backdrop-blur-md px-2.5 py-1.5 flex flex-wrap items-center justify-center gap-1.5"
                >
                  <span className="text-[11px] font-extrabold text-amber-300 whitespace-nowrap">
                    🚫 忽略不計：點擊門窗標點切換忽略／恢復
                  </span>

                  <div
                    role="group"
                    aria-label="忽略不計範圍切換"
                    className="inline-flex items-center rounded-lg bg-slate-900 border border-slate-700 p-0.5"
                  >
                    <button
                      type="button"
                      onClick={() => setIgnoreScope('single')}
                      aria-pressed={ignoreScope === 'single'}
                      className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold transition whitespace-nowrap ${
                        ignoreScope === 'single'
                          ? 'bg-amber-400 text-slate-950 shadow'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      📍 僅修改此位置
                    </button>
                    <button
                      type="button"
                      onClick={() => setIgnoreScope('code')}
                      aria-pressed={ignoreScope === 'code'}
                      className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold transition whitespace-nowrap ${
                        ignoreScope === 'code'
                          ? 'bg-sky-500 text-slate-950 shadow'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      🌐 套用本圖
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => setToolMode('browse')}
                    aria-label="退出忽略不計模式"
                    className="p-0.5 rounded-md text-slate-400 hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <span className="px-2.5 py-1 rounded-lg bg-slate-950/80 border border-slate-800/90 text-[10.5px] sm:text-[11px] font-semibold text-slate-300 backdrop-blur truncate max-w-full">
                  {highlightBaths
                    ? '🚽 點擊亮黃浴廁可忽略誤判或改戶別'
                    : toolMode === 'add_marker'
                      ? '⊕ 手動補點：單擊圖面門窗位置即可補標'
                      : toolMode === 'delete_marker'
                        ? '🗑️ 手動刪點：點擊圖面標點即可移除（保留細項資料）'
                        : toolMode === 'add_space'
                          ? '🏷️ 新增空間：單擊圖面位置放置空間標籤'
                          : toolMode === 'delete_space'
                            ? '🗑️ 刪除空間：點擊圖面空間標籤即可移除'
                            : toolMode === 'browse'
                        ? displayMode === 'category'
                          ? '🏷️ 分類模式 · 點右側分類表進入蓋章 · 長按標點編輯'
                          : '🖐️ 單指平移 · 雙指縮放 · 長按標點(或雙擊)編輯'
                        : toolMode === 'rect'
                          ? `⬜ 拖曳框選歸入「${targetUnit}」`
                          : `⬠ 單指點擊放頂點歸入「${targetUnit}」(${polyPoints.length} 點) · 雙指可縮放`}
                </span>
              )}
              {hiddenRowKeys.size > 0 && !stampCategory && (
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
            )}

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

        {/* 1.歸戶確認 / 2.分類確認 / 3.計算確認 Toggle Strip (between 2D map and bath parity bar) */}
        {!fullscreen && !previewOnly && (() => {
          const cp = floor.checklist_progress || {};
          const items: Array<{
            key: 'unit_assigned' | 'category_checked' | 'calc_checked';
            label: string;
          }> = [
            { key: 'unit_assigned', label: '1. 歸戶確認' },
            { key: 'category_checked', label: '2. 分類確認' },
            { key: 'calc_checked', label: '3. 計算確認' },
          ];
          const doneCount = items.filter((it) => Boolean(cp[it.key])).length;
          return (
            <div
              aria-label="本層作業完成確認"
              className="rounded-2xl bg-slate-900/90 border border-slate-800 px-3 py-2 flex flex-wrap items-center justify-between gap-2.5"
            >
              <div className="flex flex-wrap items-center gap-3 sm:gap-5">
                {items.map((it) => {
                  const checked = Boolean(cp[it.key]);
                  return (
                    <div key={it.key} className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={checked}
                        aria-label={`切換 ${it.label} 是否完成`}
                        onClick={() =>
                          commitFloorChange((prev) => {
                            const nextCp = {
                              ...(prev.checklist_progress || {}),
                              [it.key]: !checked,
                            };
                            const allThreeDone = Boolean(
                              nextCp.unit_assigned &&
                                nextCp.category_checked &&
                                nextCp.calc_checked
                            );
                            return {
                              ...prev,
                              checklist_progress: nextCp,
                              is_completed: allThreeDone,
                            };
                          })
                        }
                        className={`shrink-0 w-10 h-6 rounded-full p-0.5 transition flex items-center cursor-pointer ${
                          checked
                            ? 'bg-emerald-500 justify-end'
                            : 'bg-slate-700 justify-start'
                        }`}
                      >
                        <span className="w-5 h-5 rounded-full bg-white shadow block" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          commitFloorChange((prev) => {
                            const nextCp = {
                              ...(prev.checklist_progress || {}),
                              [it.key]: !checked,
                            };
                            const allThreeDone = Boolean(
                              nextCp.unit_assigned &&
                                nextCp.category_checked &&
                                nextCp.calc_checked
                            );
                            return {
                              ...prev,
                              checklist_progress: nextCp,
                              is_completed: allThreeDone,
                            };
                          })
                        }
                        className={`text-xs font-extrabold transition cursor-pointer whitespace-nowrap ${
                          checked ? 'text-emerald-300' : 'text-slate-200 hover:text-white'
                        }`}
                      >
                        {it.label}
                      </button>
                    </div>
                  );
                })}
              </div>

              <span
                className={`px-2.5 py-0.5 rounded-full border text-[11px] font-bold font-mono shrink-0 ${
                  doneCount === items.length
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                    : 'bg-slate-950 border-slate-800 text-slate-400'
                }`}
              >
                確認 {doneCount}/{items.length}
              </span>
            </div>
          );
        })()}

        {/* MIDDLE: Relocated Bath Space vs. Toilet Door Parity Bar (Single-line compact by default; click to expand per-unit breakdown) */}
        {!fullscreen && !previewOnly && (
          <div
            aria-label="浴廁與廁所木門核對列"
            className="rounded-2xl bg-slate-900/90 border border-slate-800 px-3 py-2 space-y-2"
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              {/* Clickable Compact Parity Pill -> Expands/Collapses Per-Unit Bath Breakdown */}
              <button
                type="button"
                onClick={() => setBathBreakdownOpen((v) => !v)}
                aria-expanded={bathBreakdownOpen}
                title="點擊展開／收合各戶浴廁明細"
                className={`flex-1 min-w-0 inline-flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border text-xs font-bold transition ${
                  bathParityMatch
                    ? 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/40 text-emerald-300'
                    : 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-500/45 text-amber-300'
                }`}
              >
                <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                  {bathParityMatch ? (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-400" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-400" />
                  )}
                  <span className="truncate">
                    浴廁 {activeBathsCount} 間 vs. 廁所木門 {activeToiletDoorsCount} 樘
                  </span>
                  <span className="text-[11px] opacity-90 shrink-0">
                    {bathParityMatch
                      ? '核對一致'
                      : `差 ${Math.abs(activeBathsCount - activeToiletDoorsCount)}`}
                  </span>
                  {hasManualBathOverride && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 font-extrabold shrink-0">
                      已手動
                    </span>
                  )}
                </span>
                {bathBreakdownOpen ? (
                  <ChevronUp className="w-3.5 h-3.5 shrink-0 opacity-80" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-80" />
                )}
              </button>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setToolMode('browse');
                    setStampCategory(null);
                    setHighlightBaths((prev) => {
                      const next = !prev;
                      if (next) {
                        setLabelVis((lv) => ({ ...lv, bath: true }));
                      }
                      return next;
                    });
                  }}
                  aria-pressed={highlightBaths}
                  title="在 2D 平面圖高亮所有偵測浴廁座標"
                  className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-xl border text-[11px] font-bold transition ${
                    highlightBaths
                      ? 'bg-amber-400 text-slate-950 border-amber-200 shadow'
                      : 'bg-slate-950 hover:bg-slate-800 border-slate-700 text-slate-300'
                  }`}
                >
                  <span>🚽</span>
                  <span className="hidden sm:inline">定位浴廁</span>
                </button>

                <button
                  type="button"
                  onClick={() => setBathAdjustOpen((v) => !v)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-[11px] font-bold transition ${
                    bathAdjustOpen
                      ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                      : 'bg-slate-950 hover:bg-slate-800 border-slate-700 text-slate-300'
                  }`}
                >
                  <Pencil className="w-3 h-3 text-amber-400" />
                  調整浴廁數
                </button>
              </div>
            </div>

            {/* Collapsible Per-Unit Bathroom Distribution Dots (Hidden by default for compact single-line height on 360px) */}
            {bathBreakdownOpen && (
              <div className="flex items-center gap-1.5 overflow-x-auto pt-1 border-t border-slate-800/80 pb-0.5">
                <span className="text-[11px] text-slate-500 shrink-0 mr-1">各戶浴廁：</span>
                {Object.entries(floorBathStats.unitBathDistribution)
                  .sort(([a], [b]) => a.localeCompare(b, 'zh-Hant', { numeric: true }))
                  .map(([unit, cnt]) => (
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
          </div>
        )}

        {/* BOTTOM: Full-width Door & Window Summary (Matrix Table Only; top Hide-All moved to Left Rail 👁️ 門窗顯示) */}
        {!fullscreen && !isHotspotMode && !previewOnly && (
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
        const placedSel = markerLayout.markers.get(selectedMarker.id);
        const anchorPt = (placedSel
          ? svgPointToClient(placedSel.x, placedSel.y)
          : worldToClient(selectedMarker.x, selectedMarker.y)) ?? {
          x: typeof window !== 'undefined' ? window.innerWidth / 2 : 200,
          y: 260,
        };
        const effUnit = getEffectiveMarkerUnit(selectedMarker, floor.zones);
        const spec = getEffectiveMarkerSchedule(selectedMarker, scheduleDict, floor.id);
        const foundDict = findScheduleEntry(scheduleDict, selectedMarker.code);
        const dictEntry = foundDict?.entry;
        const displayCode = normalizeCode(selectedMarker.code) || selectedMarker.code;
        const hasSingleOverride = hasMarkerLocalOverride(selectedMarker);
        const effectiveAllocRes = getEffectiveMarkerAllocations(
          selectedMarker,
          scheduleDict,
          floor.id
        );
        const isFloorLocalCodeScope =
          !floor.is_standard ||
          (allFloors ? allFloors.filter((f) => f.is_standard).length > 1 : false);
        const activeAllocations: QuoteAllocation[] =
          markerEditScope === 'code' && !isFloorLocalCodeScope
            ? effectiveAllocRes.floorGroup?.quoteAllocations ??
              dictEntry?.quoteAllocations ??
              effectiveAllocRes.allocations
            : effectiveAllocRes.allocations;

        const floorSameCodeMarkers = floor.markers.filter(
          (m) => (normalizeCode(m.code) || m.code) === displayCode
        );
        const floorCodeCount = floorSameCodeMarkers.length;
        const allFloorCodeIgnored =
          floorSameCodeMarkers.length > 0 &&
          floorSameCodeMarkers.every((m) => Boolean(m.ignored));

        const displayedCategory: DoorCategory =
          markerEditScope === 'code' && !isFloorLocalCodeScope
            ? effectiveAllocRes.floorGroup?.category ?? dictEntry?.category ?? spec.category
            : spec.category;

        const handleAllocationsChange = (nextAllocs: QuoteAllocation[]) => {
          if (markerEditScope === 'single' || (!isFloorLocalCodeScope && !onUpdateScheduleEntry)) {
            updateMarker(selectedMarker.id, {
              override_quote_allocations: nextAllocs,
            });
            onNotify?.(
              'info',
              `✓ 僅更新此處 ${displayCode} 請款品項（共 ${nextAllocs.length} 項）`
            );
          } else if (isFloorLocalCodeScope) {
            commitFloorChange((prev) => ({
              ...prev,
              markers: prev.markers.map((m) =>
                (normalizeCode(m.code) || m.code) === displayCode
                  ? {
                      ...m,
                      override_quote_allocations: nextAllocs,
                    }
                  : m
              ),
            }));
            onNotify?.(
              'success',
              `✓ 已將本圖「${floor.name}」${floorCodeCount} 處 ${displayCode} 更新請款算式（不影響其他樓層）`
            );
          } else if (onUpdateScheduleEntry) {
            // Atomically updates schedule_dict AND clears stale per-marker allocation overrides
            onUpdateScheduleEntry(selectedMarker.code, {
              quoteAllocations: nextAllocs,
            });
            onNotify?.(
              'success',
              `✓ 已將本圖 ${floorCodeCount} 處 ${displayCode} 同步更新請款品項（共 ${nextAllocs.length} 項）`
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
                {(() => {
                  const splitSel = splitSuffixedCode(displayCode);
                  return (
                    <div className="flex items-center gap-1 shrink-0 max-w-[140px]">
                      <span className="px-2 py-0.5 rounded-lg bg-sky-500/20 text-sky-300 font-mono text-sm font-extrabold border border-sky-500/40 shrink-0">
                        {splitSel.baseCode || displayCode}
                      </span>
                      {splitSel.suffix && (
                        <span
                          title={displayCode}
                          className="text-[10px] font-mono text-slate-400 truncate"
                        >
                          -{splitSel.suffix}
                        </span>
                      )}
                    </div>
                  );
                })()}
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

            {/* Dual-Scope Toggle: 🌐 套用本圖 (共 X 處) vs 📍 僅修改此位置 */}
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
                🌐 套用本圖 (共 {floorCodeCount} 處)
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
                <div className="min-w-0">
                  <div>
                    {markerEditScope === 'code'
                      ? '此處原為局部設定（修改分類/品項將統一覆蓋本圖）'
                      : '此處原為局部設定（僅影響本標點）'}
                  </div>
                  <div className="text-[9.5px] text-amber-300/80 truncate">
                    局部：{spec.category} ｜ 本圖：{dictEntry?.category || '未分類'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    commitFloorChange((prev) => ({
                      ...prev,
                      markers: prev.markers.map((m) =>
                        m.id === selectedMarker.id
                          ? clearMarkerLocalOverrides(m, {
                              category: true,
                              allocations: true,
                              interiorCaulk: true,
                            })
                          : m
                      ),
                    }));
                    setMarkerEditScope('code');
                    onNotify?.('info', `✓ 已將此處 ${displayCode} 恢復跟隨本圖設定`);
                  }}
                  className="shrink-0 px-2 py-0.5 rounded bg-amber-500/25 hover:bg-amber-500/35 text-amber-100 font-bold"
                >
                  恢復跟隨本圖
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
                    ? `（將同步更新本圖 ${floorCodeCount} 處）`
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
                    if (markerEditScope === 'code' && isFloorLocalCodeScope) {
                      commitFloorChange((prev) => ({
                        ...prev,
                        markers: prev.markers.map((m) =>
                          (normalizeCode(m.code) || m.code) === displayCode
                            ? {
                                ...m,
                                override_category: nextCat,
                                override_quote_allocations: nextAllocs,
                                raw_category: undefined,
                              }
                            : m
                        ),
                      }));
                      onNotify?.(
                        'success',
                        `✓ 已將本圖「${floor.name}」${floorCodeCount} 處 ${displayCode} 改為「${nextCat}」（不影響其他樓層）`
                      );
                    } else if (markerEditScope === 'code' && onUpdateScheduleEntry) {
                      // Atomically updates schedule_dict AND clears all per-marker category/allocation overrides across ALL floors
                      onUpdateScheduleEntry(selectedMarker.code, {
                        category: nextCat,
                        quoteAllocations: nextAllocs,
                      });
                      onNotify?.(
                        'success',
                        `✓ 已將本圖 ${floorCodeCount} 處 ${displayCode} 統一改為「${nextCat}」`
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
                    : `本圖 ${selectedMarker.code} 掛載請款品項`
                }
              />
              <div className="text-[10px] text-slate-500">
                💡 次數與計算公式請於「請款報價台」各分頁長按調整
              </div>
            </div>

            {/* Ignore Toggle & Done (linked to markerEditScope, strictly scoped to current floor) */}
            <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-800">
              {markerEditScope === 'code' ? (
                <button
                  type="button"
                  onClick={() => {
                    const nextIgnored = !allFloorCodeIgnored;
                    commitFloorChange((prev) => ({
                      ...prev,
                      markers: prev.markers.map((m) =>
                        (normalizeCode(m.code) || m.code) === displayCode
                          ? {
                              ...m,
                              ignored: nextIgnored,
                              ...(!prev.is_standard && prev.is_sub_standard
                                ? {
                                    isInheritedFromStandard: false,
                                    aligned_to_standard: false,
                                    inheritedFromStandardMarkerId: undefined,
                                  }
                                : {}),
                            }
                          : m
                      ),
                    }));
                    onNotify?.(
                      nextIgnored ? 'info' : 'success',
                      nextIgnored
                        ? `已忽略本圖 ${displayCode}（共 ${floorCodeCount} 處），可隨時點頂部「復原」或標點恢復`
                        : `✓ 已恢復本圖 ${displayCode}（共 ${floorCodeCount} 處）`
                    );
                  }}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold flex items-center gap-1 border transition ${
                    allFloorCodeIgnored
                      ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                      : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                  }`}
                >
                  {allFloorCodeIgnored ? (
                    <>
                      <Eye className="w-3.5 h-3.5" />
                      恢復本圖 {displayCode}
                    </>
                  ) : (
                    <>
                      <EyeOff className="w-3.5 h-3.5" />
                      忽略本圖 {displayCode} (共 {floorCodeCount} 處)
                    </>
                  )}
                </button>
              ) : (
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
                      恢復此標點
                    </>
                  ) : (
                    <>
                      <EyeOff className="w-3.5 h-3.5" />
                      僅忽略此標點
                    </>
                  )}
                </button>
              )}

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
              const isFloorLocalNewCat =
                !floor.is_standard ||
                (allFloors ? allFloors.filter((f) => f.is_standard).length > 1 : false);
              if (targetMk && markerEditScope === 'code' && isFloorLocalNewCat) {
                const displayC = normalizeCode(targetMk.code) || targetMk.code;
                const nextAllocs = buildDefaultAllocationsForCategory(added, billingItems, {
                  isWetZone: false,
                  codePrefix: `fl_${floor.id}_${displayC}`,
                });
                const cnt = floor.markers.filter(
                  (m) => (normalizeCode(m.code) || m.code) === displayC
                ).length;
                commitFloorChange((prev) => ({
                  ...prev,
                  markers: prev.markers.map((m) =>
                    (normalizeCode(m.code) || m.code) === displayC
                      ? {
                          ...m,
                          override_category: added,
                          override_quote_allocations: nextAllocs,
                          raw_category: undefined,
                        }
                      : m
                  ),
                }));
                onNotify?.('success', `✓ 已將本圖 ${cnt} 處 ${displayC} 改為「${added}」`);
              } else if (targetMk && markerEditScope === 'code' && onUpdateScheduleEntry) {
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
          onClick={() => {
            if (performance.now() < modalShieldUntilRef.current) return;
            setAddMarkerDraft(null);
          }}
        >
          <form
            onSubmit={(e) => {
              if (performance.now() < modalShieldUntilRef.current) {
                e.preventDefault();
                return;
              }
              handleConfirmAddMarker(e);
            }}
            onClick={(e) => e.stopPropagation()}
            onClickCapture={(e) => {
              if (performance.now() < modalShieldUntilRef.current) {
                e.preventDefault();
                e.stopPropagation();
              }
            }}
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
      {/* Secondary Confirmation Modal: Permanently Prune Hidden CAD Layers */}
      {pruneModalOpen && (
        <div
          className="fixed inset-0 z-[65] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setPruneModalOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="永久移除已隱藏圖層確認"
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-slate-900 border border-rose-500/60 shadow-2xl overflow-hidden safe-bottom"
          >
            <div className="p-4 sm:p-5 border-b border-slate-800 flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <div className="p-2 rounded-xl bg-rose-500/20 text-rose-300 shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-extrabold text-white">
                    🧹 永久移除已隱藏圖層（檔案瘦身）
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    此動作將從本張平面圖永久刪除已隱藏線段以減少雲端與快取體積
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPruneModalOpen(false)}
                aria-label="關閉視窗"
                className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 sm:p-5 space-y-3">
              <div className="rounded-xl bg-rose-950/35 border border-rose-500/40 p-3.5 text-xs text-rose-100 leading-relaxed">
                將永久移除{' '}
                <strong className="text-amber-300 font-mono text-sm">
                  {pruneEstimate.layerCount}
                </strong>{' '}
                個已隱藏圖層（共{' '}
                <strong className="text-amber-300 font-mono text-sm">
                  {pruneEstimate.lineCount.toLocaleString()}
                </strong>{' '}
                條線，約減少{' '}
                <strong className="text-emerald-300 font-mono text-sm">
                  {pruneEstimate.estimatedKb} KB
                </strong>
                ），刪除後需重匯 DWG 才能找回。
              </div>

              {pruneEstimate.layerNames.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-bold text-slate-400">
                    即將永久移除的圖層清單：
                  </div>
                  <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                    {pruneEstimate.layerNames.map((name) => (
                      <span
                        key={name}
                        className="px-2 py-0.5 rounded-lg bg-slate-950 border border-slate-700 text-[11px] font-mono text-rose-200"
                      >
                        {name}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="p-4 border-t border-slate-800 bg-slate-950/90 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPruneModalOpen(false)}
                className="px-4 py-2.5 rounded-xl text-xs font-semibold text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 transition"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleConfirmPruneHiddenLayers}
                className="px-4 py-2.5 rounded-xl bg-rose-500 hover:bg-rose-400 text-white font-extrabold text-xs inline-flex items-center gap-1.5 shadow transition"
              >
                <Trash2 className="w-3.5 h-3.5" />
                確認永久移除
              </button>
            </div>
          </div>
        </div>
      )}
      <ConfirmDeleteModal
        open={Boolean(pendingDeleteMarker)}
        title={`移除「${pendingDeleteMarker ? normalizeCode(pendingDeleteMarker.code) || pendingDeleteMarker.code : ''}」圖面標點？`}
        description={
          pendingDeleteMarker ? (
            <>
              確定要移除「<strong className="text-white">{floor.name}</strong>」的標點「
              <strong className="font-mono text-rose-300">
                {normalizeCode(pendingDeleteMarker.code) || pendingDeleteMarker.code}
              </strong>
              」（{getEffectiveMarkerUnit(pendingDeleteMarker, floor.zones)}）？
            </>
          ) : null
        }
        impactNote="僅移除圖面標點與本層明細，保留「鋁門窗細項」資料（刪除後可點頂部「復原」還原）。"
        confirmText="確認移除標點"
        onCancel={() => setPendingDeleteMarker(null)}
        onConfirm={() => {
          if (!pendingDeleteMarker) return;
          const target = pendingDeleteMarker;
          setPendingDeleteMarker(null);
          confirmDeleteMarkerOnMap(target);
        }}
      />

      <ConfirmDeleteModal
        open={Boolean(pendingDeleteSpace)}
        title={
          pendingDeleteSpace?.kind === 'bath'
            ? `移除浴廁標記「${pendingDeleteSpace.name}」？`
            : `移除空間標籤「${pendingDeleteSpace?.name || ''}」？`
        }
        description={
          pendingDeleteSpace ? (
            pendingDeleteSpace.kind === 'bath' ? (
              <>
                確定要移除「<strong className="text-white">{floor.name}</strong>」（
                {pendingDeleteSpace.unit}）的浴廁標記「
                <strong className="text-rose-300">{pendingDeleteSpace.name}</strong>」？
              </>
            ) : (
              <>
                確定要移除「<strong className="text-white">{floor.name}</strong>」上的空間標籤「
                <strong className="text-rose-300">{pendingDeleteSpace.name}</strong>」？
              </>
            )
          ) : null
        }
        impactNote={
          pendingDeleteSpace?.kind === 'bath'
            ? '移除後畫面有效標記會即時扣除，並可透過頂部「復原」還原。'
            : '移除後可透過頂部「復原」還原。'
        }
        confirmText={pendingDeleteSpace?.kind === 'bath' ? '確認移除浴廁' : '確認移除標籤'}
        onCancel={() => setPendingDeleteSpace(null)}
        onConfirm={() => {
          if (!pendingDeleteSpace) return;
          const target = pendingDeleteSpace;
          setPendingDeleteSpace(null);
          if (target.kind === 'bath') {
            if (selectedBathId === target.bathId) {
              setSelectedBathId(null);
            }
            commitFloorChange((prev) => ({
              ...prev,
              bathrooms: prev.bathrooms.map((b) =>
                b.id === target.bathId ? { ...b, deleted: true } : b
              ),
            }));
            onNotify?.('info', `已移除浴廁標記「${target.name}」`);
            return;
          }
          commitFloorChange((prev) => ({
            ...prev,
            spaces: (prev.spaces || []).filter((_, i) => i !== target.index),
          }));
          onNotify?.('info', '已移除空間標籤');
        }}
      />

      {addSpaceDraft && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
          onClick={() => {
            if (performance.now() < modalShieldUntilRef.current) return;
            setAddSpaceDraft(null);
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (performance.now() < modalShieldUntilRef.current) return;
              const clean = addSpaceDraft.name.trim();
              if (!clean) return;
              const pt = addSpaceDraft.point;
              setAddSpaceDraft(null);
              if (classifySpaceLabel(clean) === 'bath') {
                const detected = detectUnitAtPoint(pt);
                const newBath: BathroomMarker = {
                  id: `bath_manual_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                  label: clean,
                  x: pt.x,
                  y: pt.y,
                  unit: detected.unit,
                  detection_basis: 'manual',
                  deleted: false,
                };
                commitFloorChange((prev) => ({
                  ...prev,
                  bathrooms: [...prev.bathrooms, newBath],
                }));
                onNotify?.('success', `✓ 已新增浴廁標記「${clean}」（${detected.unit}）`);
                return;
              }
              commitFloorChange((prev) => ({
                ...prev,
                spaces: [...(prev.spaces || []), { name: clean, x: pt.x, y: pt.y }],
              }));
              onNotify?.('success', `✓ 已新增空間標籤「${clean}」`);
            }}
            onClick={(e) => e.stopPropagation()}
            onClickCapture={(e) => {
              if (performance.now() < modalShieldUntilRef.current) {
                e.preventDefault();
                e.stopPropagation();
              }
            }}
            className="w-full max-w-sm rounded-2xl bg-slate-900 border border-indigo-500/50 shadow-2xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                <Tag className="w-4 h-4 text-indigo-400" />
                新增空間標籤
              </h3>
              <button
                type="button"
                onClick={() => setAddSpaceDraft(null)}
                className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {['客廳', '臥室', '廚房', '浴廁', '陽台', '公設'].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() =>
                    setAddSpaceDraft((prev) => (prev ? { ...prev, name: preset } : prev))
                  }
                  className={`px-2.5 py-1 rounded-lg border text-xs font-bold ${
                    addSpaceDraft.name === preset
                      ? 'bg-indigo-500 text-white border-indigo-300'
                      : 'bg-slate-950 border-slate-700 text-slate-300'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
            <input
              type="text"
              autoFocus
              required
              value={addSpaceDraft.name}
              onChange={(e) =>
                setAddSpaceDraft((prev) =>
                  prev ? { ...prev, name: e.target.value } : prev
                )
              }
              placeholder="輸入空間名稱"
              className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3.5 py-2 text-sm text-white focus:border-indigo-400 focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAddSpaceDraft(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-400 hover:text-white"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={!addSpaceDraft.name.trim()}
                className="px-4 py-2 rounded-xl bg-indigo-500 hover:bg-indigo-400 disabled:opacity-40 text-white font-extrabold text-xs"
              >
                確認新增
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Shared AI Audit Drawer */}
      <AiAuditDrawer
        open={auditDrawerOpen}
        loading={auditLoading}
        error={auditError}
        scopeLabel={auditScopeUnit === 'ALL' ? '目前樓層' : `分戶 ${auditScopeUnit}`}
        issues={auditIssues}
        summary={auditSummary}
        filteredWhitelistCount={auditFilteredWhitelistCount}
        allMissingNearbyTexts={auditAllMissingNearbyTexts}
        whitelist={auditWhitelist}
        activeIssueId={activeAuditIssueId}
        onClose={() => setAuditDrawerOpen(false)}
        onRerun={() => void handleRunCategoryAudit()}
        onFocusIssue={focusAuditBbox}
        onApplySuggestion={handleApplyAuditSuggestion}
        onIgnoreIssue={handleIgnoreAuditIssue}
        onRemoveWhitelistEntry={handleRemoveWhitelistRule}
      />
      <PdfBasemapModal
        open={pdfOverlayModalOpen}
        floor={floor}
        engineBaseUrl={engineBaseUrl || ''}
        isEngineOnline={isEngineOnline}
        onReconnectEngine={onReconnectEngine}
        apiSecret={apiSecret || ''}
        hasBackup={Boolean(pdfOverlayRecord)}
        initialFile={pdfOverlayInitialFile}
        onClose={() => {
          setPdfOverlayModalOpen(false);
          setPdfOverlayInitialFile(null);
        }}
        onApply={(layers, meta) => {
          const cloudUpdatedAt = new Date().toISOString();
          const rec: FloorPdfBasemapRecord = {
            key: makeBasemapKey(effectiveProjectKey, floor.id),
            projectId: effectiveProjectKey,
            floorId: floor.id,
            fileName: meta?.fileName || '底圖.pdf',
            pageNumber: meta?.page || 1,
            totalPages: meta?.page || 1,
            vectorLayers: layers,
            hiddenLayers: [],
            cloudUpdatedAt,
            adjust: { ...DEFAULT_PDF_OVERLAY_ADJUST },
            visible: true,
            opacity: meta?.opacity ?? 0.9,
            updatedAt: Date.now(),
          };
          pdfOverlayRecordRef.current = rec;
          setPdfOverlayRecord(rec);
          setPdfAdjustOpen(false);
          void saveFloorPdfBasemap(rec);
          syncUnderlayRefToFloor(rec, true);

          if (!isDemoMode && gasConfig?.url) {
            setPdfCloudSyncText('正在上傳 PDF 底圖至 Drive...');
            void uploadFloorUnderlayToDrive(gasConfig, {
              projectName: effectiveProjectKey,
              floorId: floor.id,
              fileName: rec.fileName,
              page: rec.pageNumber,
              vectorLayers: layers,
              pdfFile: meta?.pdfFile,
              updatedAt: cloudUpdatedAt,
            })
              .then((upRes) => {
                const syncedRec: FloorPdfBasemapRecord = {
                  ...rec,
                  driveFileId: upRes.driveFileId,
                  layersDriveFileId: upRes.layersDriveFileId,
                  cloudUpdatedAt: upRes.updatedAt || cloudUpdatedAt,
                };
                pdfOverlayRecordRef.current = syncedRec;
                setPdfOverlayRecord(syncedRec);
                void saveFloorPdfBasemap(syncedRec);
                syncUnderlayRefToFloor(syncedRec, true);
                onNotify?.(
                  'success',
                  `✓ 已套用「${rec.fileName}」並同步至雲端 Drive（${layers.length} 圖層）`
                );
              })
              .catch((err) => {
                onNotify?.(
                  'info',
                  `已套用本機底圖，但雲端 Drive 上傳失敗（請確認已更新並重新部署 Code.gs）：${
                    err instanceof Error ? err.message : '網路錯誤'
                  }`
                );
              })
              .finally(() => {
                setPdfCloudSyncText(null);
              });
          } else {
            onNotify?.(
              'success',
              `✓ 已將「${rec.fileName}」第 ${rec.pageNumber} 頁（${layers.length} 圖層）套用為「${floor.name}」底圖`
            );
          }
        }}
        onRestore={() => {
          void handleRemovePdfOverlay();
        }}
      />
    </div>
  );
};
