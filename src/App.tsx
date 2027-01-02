import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  CloudOff,
  LayoutGrid,
  RefreshCw,
  Save,
  Settings,
  ShieldCheck,
  Sparkles,
  Star,
  Undo2,
  X,
} from 'lucide-react';
import { AiAuditCenterDrawer } from './components/AiAuditCenterDrawer';
import { AiPreReviewPage, type PreReviewJumpFloorOptions } from './components/AiPreReviewPage';
import { BillingTab, type AllocationRuleUpdateParams } from './components/BillingTab';
import type { HotspotAllocationToggleParams } from './components/BillingHotspotDrawer';
import { DwgImportModal, type DwgBatchImportResult } from './components/DwgImportModal';
import { DeleteProjectConfirmModal } from './components/DeleteProjectConfirmModal';
import {
  detectDwgMergeConflicts,
  mergeParsedDwgIntoProject,
} from './utils/dwgMerge';
import { EquipmentTab } from './components/EquipmentTab';
import { FloorPlanTab } from './components/FloorPlanTab';
import { FloorSetupTab, type FloorRole } from './components/FloorSetupTab';
import { FloorsTab } from './components/FloorsTab';
import { PdfBasemapModal } from './components/PdfBasemapModal';
import { ProjectAssetsModal } from './components/ProjectAssetsModal';
import { ProjectLobby, type LobbyProjectCard } from './components/ProjectLobby';
import { QuoteTemplateManagerModal } from './components/QuoteTemplateManagerModal';
import { ScheduleTab } from './components/ScheduleTab';
import { SettingsModal } from './components/SettingsModal';
import { WorkflowStepperBar } from './components/WorkflowStepperBar';
import {
  absorbUrlCredentials,
  clearGasConfig,
  deleteProjectInCloud,
  fetchCloudQuoteTemplates,
  fetchCloudTemplates,
  fetchProjectList,
  fetchProjectState,
  getDetectedGasVersion,
  isGasV4OrNewer,
  isGasVersionAtLeast,
  loadCachedCustomBlocks,
  loadCachedQuoteTemplates,
  loadCachedTemplates,
  pingGas,
  renameProjectInCloud,
  saveCachedCustomBlocks,
  saveCachedQuoteTemplates,
  saveCachedTemplates,
  saveCloudQuoteTemplates,
  saveCloudTemplates,
  SaveConflictError,
  saveGasConfig,
  saveProjectToCloud,
} from './services/gasApi';
import {
  applyPreReviewViaEngine,
  deletePreReviewMemoryViaEngine,
  detectMobileOrTablet,
  generatePreReviewBundleViaEngine,
  getPreReviewMemoryViaEngine,
  getPreReviewStatusViaEngine,
  LOCAL_ENGINE_BASE_URL,
  normalizeBaseUrl,
  probeEngineOnce,
  recordPreReviewFeedbackViaEngine,
  type EngineConnectionInfo,
  type PreReviewBundleMeta,
  type ReviewMemoryRule,
} from './services/localEngineApi';
import type { DimensionCheckResponse } from './types/audit';
import type {
  AiAuditDecision,
  AiPreReviewAppliedChange,
  AiPreReviewCandidateOption,
  BathroomMarker,
  BillingItemConfig,
  BlockDefinition,
  BlockLinkMode,
  BuilderTemplate,
  CadLayer,
  DoorCategory,
  FloorMarker,
  FloorPlanData,
  GasConfig,
  ProjectListItem,
  QuoteAllocation,
  QuoteTemplate,
  ScheduleEntry,
  ScheduleFloorGroup,
  SpaceBaseOverrides,
  TableSortPref,
  WorkflowStepKey,
  WorkspaceState,
  ZoneShape,
} from './types/project';
import { calculateProject } from './utils/calcEngine';
import {
  applyProjectOrder,
  clearAllCachedProjects,
  clearProjectMetaCache,
  deleteCachedProject,
  getCachedProject,
  loadCachedProjectListMeta,
  loadLastActiveProjectId,
  loadProjectLastTab,
  loadProjectOrder,
  loadWorkflowProgressMetaMap,
  putCachedProject,
  removeProjectFromOrder,
  removeProjectLastTab,
  removeProjectWorkflowCount,
  renameProjectInOrder,
  renameProjectLastTab,
  renameProjectWorkflowCount,
  saveCachedProjectListMeta,
  saveLastActiveProjectId,
  saveProjectLastTab,
  saveProjectOrder,
  saveProjectWorkflowCount,
  type CachedProjectRecord,
} from './utils/projectCache';
import {
  cloneFloorPlan,
  countCompletedWorkflowSteps,
  getAllWorkspaceFloors,
  getStandardFloors,
  normalizeWorkflowProgress,
  withSyncedFloors,
} from './utils/floorHelpers';
import {
  areNavStatesEqual,
  buildNextHistoryState,
  isAppHistoryState,
  makeExitGuardState,
  makeLobbyState,
  sanitizeWorkspaceTab,
  type AppHistoryState,
  type AppModalKey,
} from './utils/navHistory';
import {
  clearAllFloorPdfBasemaps,
  getFloorPdfBasemap,
  makeBasemapKey,
  saveFloorPdfBasemap,
} from './utils/floorPdfBasemapCache';
import {
  checkForNewAppVersion,
  forceRefreshAppPreservingCredentials,
  stripVersionQueryParam,
  type AppVersionInfo,
} from './utils/appUpdater';
import {
  clearMarkerLocalOverrides,
  findScheduleEntry,
  normalizeCode,
} from './utils/codeUtils';
import {
  collectCustomCategories,
  getAllCategories,
  isDefaultCategory,
  syncCustomCategoriesAndBilling,
} from './utils/categories';
import {
  adaptCloudPayloadToWorkspace,
  buildGasSavePayload,
} from './utils/cloudAdapter';
import {
  areTimestampsEquivalent,
  clearAllUncertainSelfSaves,
  clearUncertainSelfSave,
  formatTaiwanDateTime,
  formatTimeDiffLabel,
  generateClientSaveId,
  getDeviceIdentity,
  isCloudTimestampNewer,
  isLikelyOwnUncertainSave,
  parseTimestampMs,
  recordUncertainSelfSave,
} from './utils/syncUtils';
import {
  createDemoWorkspace,
  DEFAULT_TEMPLATES,
} from './utils/demoData';
import { exportProjectToExcel } from './utils/excelExporter';
import {
  applyDefaultAllocationsToWorkspace,
  buildDefaultAllocationsForCategory,
  getEffectiveMarkerAllocations,
  isMarkerInWetSpace,
  isScheduleEntryWetZone,
  stripAutoWetSpaceOverrides,
  syncAllocationsAfterBillingItemsUpdate,
} from './utils/quoteAllocations';
import { isPublicUnit } from './utils/geometry';
import {
  buildBillingItemsFromQuoteTemplate,
  ensureActiveQuoteTemplateItems,
  isQuoteTemplateBillingItem,
  mergeWithBuiltinQuoteTemplates,
} from './utils/quoteTemplates';
import {
  getStandardFloorVersion,
  isSubStandardOutdated,
  resyncSubStandardFloorWithStandard,
} from './utils/standardFloorAlignment';

type ActiveTab = 'floor_setup' | 'map' | 'floors' | 'schedule' | 'equipment' | 'billing';

interface ToastAction {
  label: string;
  onClick: () => void;
}

interface ToastMessage {
  id: number;
  type: 'success' | 'error' | 'info';
  text: string;
  action?: ToastAction;
}

type AppView = 'lobby' | 'workspace';

export function App() {
  const [appView, setAppView] = useState<AppView>('lobby');
  const [activeLoadedProjectKey, setActiveLoadedProjectKey] = useState<string | null>(null);
  const [openingProjectId, setOpeningProjectId] = useState<string | null>(null);
  const [refreshingList, setRefreshingList] = useState(false);
  const [projectOrder, setProjectOrder] = useState<string[]>(() => loadProjectOrder());
  const demoBaseline = useMemo(() => calculateProject(createDemoWorkspace()), []);

  const [activeTab, setActiveTab] = useState<ActiveTab>('floor_setup');
  const [activeStandardFloorId, setActiveStandardFloorId] = useState<string | null>(null);
  const [stepperCollapsed, setStepperCollapsed] = useState(false);
  const [workflowProgressMeta, setWorkflowProgressMeta] = useState<Record<string, number>>(() =>
    loadWorkflowProgressMetaMap()
  );
  const [gasConfig, setGasConfig] = useState<GasConfig>({ url: '', secret: '', engineUrl: '' });
  const [isDemoMode, setIsDemoMode] = useState(true);

  useEffect(() => {
    if (appView === 'workspace' && activeLoadedProjectKey && !isDemoMode) {
      saveProjectLastTab(activeLoadedProjectKey, activeTab);
    }
  }, [appView, activeLoadedProjectKey, isDemoMode, activeTab]);

  const [projects, setProjects] = useState<ProjectListItem[]>(() => loadCachedProjectListMeta());
  const [workspace, setWorkspace] = useState<WorkspaceState>(() => createDemoWorkspace());
  const [lastSyncedUpdatedAt, setLastSyncedUpdatedAt] = useState<string>('');
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [showPreReviewPage, setShowPreReviewPage] = useState(false);
  const [preReviewBundleMeta, setPreReviewBundleMeta] = useState<PreReviewBundleMeta | null>(null);
  const [preReviewGenerating, setPreReviewGenerating] = useState(false);
  const [preReviewApplying, setPreReviewApplying] = useState(false);
  const [preReviewMemoryRules, setPreReviewMemoryRules] = useState<ReviewMemoryRule[]>([]);
  const [preReviewMemoryBusy, setPreReviewMemoryBusy] = useState(false);
  const lastPreReviewPollAtRef = useRef<number>(0);
  const [preReviewReturnContext, setPreReviewReturnContext] = useState<{
    itemId?: string;
    targetLabel: string;
    floorId?: string;
    highlightCode?: string | null;
    duplicateMarkerIds?: string[];
    scrollY?: number;
  } | null>(null);
  const preReviewReturnContextRef = useRef(preReviewReturnContext);
  preReviewReturnContextRef.current = preReviewReturnContext;

  const appViewRef = useRef<AppView>(appView);
  appViewRef.current = appView;
  const activeLoadedProjectKeyRef = useRef<string | null>(activeLoadedProjectKey);
  activeLoadedProjectKeyRef.current = activeLoadedProjectKey;
  const projectOrderRef = useRef<string[]>(projectOrder);
  projectOrderRef.current = projectOrder;

  // Ref for fresh dirty state inside background SWR callbacks (avoids stale closures)
  const hasUnsavedChangesRef = useRef(hasUnsavedChanges);
  hasUnsavedChangesRef.current = hasUnsavedChanges;

  // Debounced Auto-Save & 4-state sync tracking
  const [dirtySeq, setDirtySeq] = useState(0);
  const [autoSaveState, setAutoSaveState] = useState<
    'idle' | 'pending' | 'saving' | 'synced' | 'error'
  >('idle');
  const [autoSaveError, setAutoSaveError] = useState<string | null>(null);
  const [lastCloudSyncDisplay, setLastCloudSyncDisplay] = useState<string>('');
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;
  const lastSyncedUpdatedAtRef = useRef(lastSyncedUpdatedAt);
  lastSyncedUpdatedAtRef.current = lastSyncedUpdatedAt;
  const setBaseUpdatedAt = useCallback((ts: string) => {
    const clean = String(ts || '').trim();
    lastSyncedUpdatedAtRef.current = clean;
    setLastSyncedUpdatedAt(clean);
  }, []);
  const autoSaveTimerRef = useRef<number | null>(null);
  const savingInFlightRef = useRef(false);
  const inFlightSavePromiseRef = useRef<Promise<boolean> | null>(null);
  const pendingDirtyRef = useRef(false);
  const conflictActiveRef = useRef(false);
  const [forcingOverwrite, setForcingOverwrite] = useState(false);
  const [autoSavePausedByConflict, setAutoSavePausedByConflict] = useState(false);
  const [availableAppUpdate, setAvailableAppUpdate] = useState<AppVersionInfo | null>(null);
  const [updatingApp, setUpdatingApp] = useState(false);
  const lastVersionCheckAtRef = useRef<number>(0);

  const runVersionCheck = useCallback(async (force = false) => {
    const now = Date.now();
    if (!force && now - lastVersionCheckAtRef.current < 60_000) return;
    lastVersionCheckAtRef.current = now;
    const next = await checkForNewAppVersion();
    if (next) {
      setAvailableAppUpdate(next);
    }
  }, []);

  const clearAutoSaveTimer = useCallback(() => {
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
  }, []);

  const markWorkspaceDirty = useCallback(() => {
    setHasUnsavedChanges(true);
    setDirtySeq((n) => n + 1);
    setAutoSaveError(null);
    if (savingInFlightRef.current) {
      pendingDirtyRef.current = true;
    } else {
      setAutoSaveState('pending');
    }
  }, []);

  // Non-blocking background cloud sync status & dirty-safe cloud newer notice
  const [syncStatus, setSyncStatus] = useState<
    'idle' | 'syncing_list' | 'fetching_project' | 'synced' | 'offline'
  >('idle');
  const [cloudNewerNotice, setCloudNewerNotice] = useState<{
    projectId: string;
    cloudUpdatedAt: string;
    cloudSource: string;
  } | null>(null);

  // Cloud save conflict protection modal state
  const [saveConflict, setSaveConflict] = useState<{
    cloud_updated_at: string;
    cloud_source: string;
    cloud_confirmed_total?: number;
    local_base_updated_at: string;
    local_total: number;
    message: string;
    pendingState: WorkspaceState;
  } | null>(null);
  const [conflictModalError, setConflictModalError] = useState<string | null>(null);
  const [reloadingConflictLatest, setReloadingConflictLatest] = useState(false);

  // Lobby delete project confirmation modal state
  const [pendingDeleteCard, setPendingDeleteCard] = useState<LobbyProjectCard | null>(null);
  const [deletingLobbyProjectId, setDeletingLobbyProjectId] = useState<string | null>(null);
  const [deleteProjectError, setDeleteProjectError] = useState<string | null>(null);
  const deletingLobbyProjectRef = useRef<string | null>(null);
  deletingLobbyProjectRef.current = deletingLobbyProjectId;

  // Single-shot zero-polling engine connection status (🟢 online / 🟠 offline)
  const [engineInfo, setEngineInfo] = useState<EngineConnectionInfo>({
    state: 'checking',
    activeUrl: null,
    channel: null,
  });
  const [offlineTipOpen, setOfflineTipOpen] = useState(false);

  const [templates, setTemplates] = useState<BuilderTemplate[]>(
    () => loadCachedTemplates() ?? DEFAULT_TEMPLATES
  );
  const [quoteTemplates, setQuoteTemplates] = useState<QuoteTemplate[]>(() =>
    mergeWithBuiltinQuoteTemplates(loadCachedQuoteTemplates())
  );
  const [customBlocks, setCustomBlocks] = useState<BlockDefinition[]>(() =>
    loadCachedCustomBlocks()
  );

  // UI states
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [dwgImportOpen, setDwgImportOpen] = useState(false);
  const [projectAssetsOpen, setProjectAssetsOpen] = useState(false);
  const [auditCenterOpen, setAuditCenterOpen] = useState(false);
  const [dimensionAuditResult, setDimensionAuditResult] =
    useState<DimensionCheckResponse | null>(null);
  const [categoryAuditNonce, setCategoryAuditNonce] = useState(0);
  const lastEngineProbeAtRef = useRef(0);
  const engineProbeSeqRef = useRef(0);
  const [pdfBasemapOpen, setPdfBasemapOpen] = useState(false);
  const [pendingPdfBasemapFile, setPendingPdfBasemapFile] = useState<File | null>(null);
  const [pendingAppendConflict, setPendingAppendConflict] = useState<{
    result: DwgBatchImportResult;
    duplicateFloorNames: string[];
    conflictingCodes: Array<{ code: string; existingSize: string; incomingSize: string }>;
  } | null>(null);
  const [pdfBackup, setPdfBackup] = useState<{
    cadLayers?: CadLayer[];
    hiddenLayers?: string[];
  } | null>(null);
  const [quoteManagerOpen, setQuoteManagerOpen] = useState(false);
  const [inspectFloorId, setInspectFloorId] = useState<string | null>(null);
  const [jumpHighlightCode, setJumpHighlightCode] = useState<string | null>(null);
  const [loadingProject, setLoadingProject] = useState(false);
  const [savingCloud, setSavingCloud] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [syncingTemplates, setSyncingTemplates] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const [lobbyEditingProjectId, setLobbyEditingProjectId] = useState<string | null>(null);
  const [exitToastVisible, setExitToastVisible] = useState(false);

  const isHandlingPopStateRef = useRef(false);
  const isExitingRef = useRef(false);
  const historyInitializedRef = useRef(false);
  const currentHistoryStateRef = useRef<AppHistoryState>(makeLobbyState());
  const lastExitBackAttemptRef = useRef<number>(0);
  const exitToastTimerRef = useRef<number | null>(null);
  const projectsRef = useRef(projects);
  projectsRef.current = projects;
  const forcingOverwriteRef = useRef(forcingOverwrite);
  forcingOverwriteRef.current = forcingOverwrite;

  const showToast = useCallback(
    (type: ToastMessage['type'], text: string, action?: ToastAction) => {
      const id = Date.now() + Math.floor(Math.random() * 1000);
      setToast({ id, type, text, action });
      const durationMs = action ? 5500 : 3600;
      setTimeout(() => {
        setToast((prev) => (prev?.id === id ? null : prev));
      }, durationMs);
    },
    []
  );

  const clearExitToast = useCallback(() => {
    if (exitToastTimerRef.current !== null) {
      window.clearTimeout(exitToastTimerRef.current);
      exitToastTimerRef.current = null;
    }
    setExitToastVisible(false);
  }, []);

  const showExitToast = useCallback(() => {
    clearExitToast();
    setExitToastVisible(true);
    exitToastTimerRef.current = window.setTimeout(() => {
      exitToastTimerRef.current = null;
      setExitToastVisible(false);
    }, 2000);
  }, [clearExitToast]);

  const initNavHistory = useCallback(() => {
    if (historyInitializedRef.current || typeof window === 'undefined') return;
    historyInitializedRef.current = true;
    const url = window.location.href;
    const guard = makeExitGuardState();
    const lobby = makeLobbyState();
    window.history.replaceState(guard, '', url);
    window.history.pushState(lobby, '', url);
    currentHistoryStateRef.current = lobby;
  }, []);

  const pushNavState = useCallback(
    (patch: Partial<Omit<AppHistoryState, '__cadNav' | 'seq' | 'workspaceDepth'>>) => {
      if (isHandlingPopStateRef.current || !historyInitializedRef.current) return;
      const candidate = buildNextHistoryState(currentHistoryStateRef.current, patch, 'push');
      if (areNavStatesEqual(currentHistoryStateRef.current, candidate)) return;
      window.history.pushState(candidate, '', window.location.href);
      currentHistoryStateRef.current = candidate;
    },
    []
  );

  const replaceNavState = useCallback(
    (patch: Partial<Omit<AppHistoryState, '__cadNav' | 'seq' | 'workspaceDepth'>>) => {
      if (isHandlingPopStateRef.current || !historyInitializedRef.current) return;
      const candidate = buildNextHistoryState(currentHistoryStateRef.current, patch, 'replace');
      window.history.replaceState(candidate, '', window.location.href);
      currentHistoryStateRef.current = candidate;
    },
    []
  );

  const setModalOpenFlag = useCallback((modal: AppModalKey, open: boolean) => {
    switch (modal) {
      case 'settings':
        setSettingsOpen(open);
        break;
      case 'project_assets':
        setProjectAssetsOpen(open);
        break;
      case 'dwg_import':
        setDwgImportOpen(open);
        break;
      case 'audit_center':
        setAuditCenterOpen(open);
        break;
      case 'pdf_basemap':
        setPdfBasemapOpen(open);
        if (!open) setPendingPdfBasemapFile(null);
        break;
      case 'quote_manager':
        setQuoteManagerOpen(open);
        break;
      case 'append_conflict':
        if (!open) setPendingAppendConflict(null);
        break;
      case 'save_conflict':
        if (!open && !forcingOverwriteRef.current) {
          conflictActiveRef.current = false;
          setSaveConflict(null);
          setConflictModalError(null);
          setAutoSavePausedByConflict(true);
        }
        break;
      case 'rename_project':
        if (!open) setLobbyEditingProjectId(null);
        break;
      case 'delete_project':
        if (!open && !deletingLobbyProjectRef.current) {
          setPendingDeleteCard(null);
          setDeleteProjectError(null);
        }
        break;
    }
  }, []);

  const openModalWithHistory = useCallback(
    (modal: AppModalKey) => {
      setModalOpenFlag(modal, true);
      if (isHandlingPopStateRef.current || !historyInitializedRef.current) return;
      const curModal = currentHistoryStateRef.current.modal;
      if (curModal === modal) return;
      if (curModal !== null) {
        replaceNavState({ modal });
      } else {
        pushNavState({ modal });
      }
    },
    [pushNavState, replaceNavState, setModalOpenFlag]
  );

  const closeModalWithHistory = useCallback(
    (modal: AppModalKey) => {
      setModalOpenFlag(modal, false);
      if (isHandlingPopStateRef.current || !historyInitializedRef.current) return;
      queueMicrotask(() => {
        if (isHandlingPopStateRef.current) return;
        if (currentHistoryStateRef.current.modal === modal) {
          window.history.back();
        }
      });
    },
    [setModalOpenFlag]
  );

  const closeAllModalsState = useCallback(() => {
    setSettingsOpen(false);
    setProjectAssetsOpen(false);
    setDwgImportOpen(false);
    setAuditCenterOpen(false);
    setPdfBasemapOpen(false);
    setPendingPdfBasemapFile(null);
    setQuoteManagerOpen(false);
    setPendingAppendConflict(null);
    setLobbyEditingProjectId(null);
    if (!forcingOverwriteRef.current) {
      conflictActiveRef.current = false;
      setSaveConflict(null);
      setConflictModalError(null);
    }
    if (!deletingLobbyProjectRef.current) {
      setPendingDeleteCard(null);
      setDeleteProjectError(null);
    }
  }, []);

  const rewindToLobbyHistory = useCallback(() => {
    setInspectFloorId(null);
    setJumpHighlightCode(null);
    closeAllModalsState();
    setAppView('lobby');
    if (isHandlingPopStateRef.current || !historyInitializedRef.current) return;
    const cur = currentHistoryStateRef.current;
    const stepsBack = cur.kind === 'workspace' ? cur.workspaceDepth : cur.modal ? 1 : 0;
    if (stepsBack > 0) {
      window.history.go(-stepsBack);
    } else {
      const lobby = makeLobbyState(null, cur.seq);
      window.history.replaceState(lobby, '', window.location.href);
      currentHistoryStateRef.current = lobby;
    }
  }, [closeAllModalsState]);

  // Real-time pure frontend mathjs calculation engine
  const computed = useMemo(() => calculateProject(workspace), [workspace]);

  // Global in-memory Undo Stack (max 3 steps; cleared ONLY when switching projects)
  const MAX_GLOBAL_UNDO = 3;
  const [undoStack, setUndoStack] = useState<WorkspaceState[]>([]);

  useEffect(() => {
    setUndoStack([]);
  }, [workspace.project_id]);

  const mutateWorkspace = useCallback(
    (updater: (prev: WorkspaceState) => WorkspaceState) => {
      const prevSnapshot = workspaceRef.current;
      setUndoStack((stack) => [...stack.slice(-(MAX_GLOBAL_UNDO - 1)), prevSnapshot]);
      setWorkspace((prev) => {
        const updated = syncCustomCategoriesAndBilling(updater(prev));
        return {
          ...updated,
          updated_at: new Date().toISOString(),
        };
      });
      markWorkspaceDirty();
    },
    [markWorkspaceDirty]
  );

  const handleGlobalUndo = useCallback(() => {
    setUndoStack((stack) => {
      if (stack.length === 0) return stack;
      const targetSnapshot = stack[stack.length - 1];
      const remaining = stack.length - 1;
      setWorkspace({
        ...targetSnapshot,
        updated_at: new Date().toISOString(),
      });
      markWorkspaceDirty();
      showToast(
        'info',
        remaining > 0 ? `↩️ 已復原上一動（剩餘 ${remaining} 步）` : '↩️ 已復原上一動'
      );
      return stack.slice(0, -1);
    });
  }, [markWorkspaceDirty, showToast]);

  const standardFloors = useMemo(() => getStandardFloors(workspace), [workspace]);
  const enabledStandardFloors = useMemo(
    () => standardFloors.filter((f) => f.enabled),
    [standardFloors]
  );
  const allWorkspaceFloors = useMemo(() => getAllWorkspaceFloors(workspace), [workspace]);
  const activeStandardFloor = useMemo(
    () =>
      enabledStandardFloors.find((f) => f.id === activeStandardFloorId) ??
      enabledStandardFloors[0] ??
      standardFloors[0] ??
      null,
    [enabledStandardFloors, activeStandardFloorId, standardFloors]
  );

  const customCategories = useMemo(
    () =>
      collectCustomCategories(
        workspace.custom_categories || [],
        workspace.schedule_dict,
        allWorkspaceFloors
      ),
    [workspace.custom_categories, workspace.schedule_dict, allWorkspaceFloors]
  );

  const allCategories = useMemo(
    () => getAllCategories(customCategories),
    [customCategories]
  );

  const usedCategories = useMemo(() => {
    const used = new Set<string>();
    for (const entry of Object.values(workspace.schedule_dict)) {
      used.add(entry.category);
    }
    for (const fl of allWorkspaceFloors) {
      for (const m of fl.markers) {
        if (m.override_category) used.add(m.override_category);
      }
    }
    return used;
  }, [workspace.schedule_dict, allWorkspaceFloors]);

  const handleAddCustomCategory = useCallback(
    (rawName: string): DoorCategory | null => {
      const name = rawName.trim();
      if (!name) return null;
      if (allCategories.includes(name)) {
        showToast('info', `分類「${name}」已存在，已直接選用`);
        return name;
      }
      mutateWorkspace((prev) => ({
        ...prev,
        custom_categories: [...(prev.custom_categories || []), name],
      }));
      showToast('success', `已新增自訂工項分類「${name}」`);
      return name;
    },
    [allCategories, mutateWorkspace, showToast]
  );

  const handleDeleteCustomCategory = useCallback(
    (name: string) => {
      if (isDefaultCategory(name)) return;
      if (usedCategories.has(name)) {
        showToast('error', `「${name}」仍有門窗使用中，請先改為其他分類後再刪除`);
        return;
      }
      mutateWorkspace((prev) => ({
        ...prev,
        custom_categories: (prev.custom_categories || []).filter((c) => c !== name),
        billing_items: prev.billing_items.filter(
          (b) => !(b.kind === 'cad_custom_category' && b.custom_category_name === name)
        ),
      }));
      showToast('info', `已刪除未使用的自訂分類「${name}」`);
    },
    [usedCategories, mutateWorkspace, showToast]
  );

  // Sync templates & builder quote templates from GAS
  const syncTemplatesFromCloud = useCallback(
    async (cfg: GasConfig, silent = false) => {
      if (!cfg.url) return;
      setSyncingTemplates(true);
      try {
        const [legacyRes, cloudQuoteTpls] = await Promise.all([
          fetchCloudTemplates(cfg).catch(() => ({
            templates: [] as BuilderTemplate[],
            custom_blocks: [] as BlockDefinition[],
            quote_templates: undefined,
          })),
          fetchCloudQuoteTemplates(cfg).catch(() => null),
        ]);

        if (legacyRes.templates.length > 0) {
          setTemplates(legacyRes.templates);
          saveCachedTemplates(legacyRes.templates);
        }
        if (legacyRes.custom_blocks.length > 0) {
          setCustomBlocks(legacyRes.custom_blocks);
          saveCachedCustomBlocks(legacyRes.custom_blocks);
        }

        const resolvedQuoteTpls = cloudQuoteTpls ?? legacyRes.quote_templates ?? null;
        if (resolvedQuoteTpls && resolvedQuoteTpls.length > 0) {
          const merged = mergeWithBuiltinQuoteTemplates(resolvedQuoteTpls);
          setQuoteTemplates(merged);
          saveCachedQuoteTemplates(merged);
        }

        if (!silent) showToast('success', '已從 Google 試算表同步最新建商報價單範本庫');
      } catch (err) {
        if (!silent) {
          showToast(
            'error',
            err instanceof Error ? err.message : '無法從雲端載入範本'
          );
        }
      } finally {
        setSyncingTemplates(false);
      }
    },
    [showToast]
  );

  // Engine probe (runs on load, settings save, manual tap, tab refocus, and lightweight offline retry)
  const runSingleEngineProbe = useCallback(
    async (remoteEngineUrl?: string, showResultToast = false, silent = false) => {
      const seq = ++engineProbeSeqRef.current;
      lastEngineProbeAtRef.current = Date.now();
      if (!silent) {
        setEngineInfo((prev) => ({ ...prev, state: 'checking' }));
      }
      const info = await probeEngineOnce(remoteEngineUrl);
      if (seq !== engineProbeSeqRef.current) {
        return info;
      }
      setEngineInfo(info);
      if (info.state === 'online') {
        setOfflineTipOpen(false);
        if (showResultToast) {
          showToast(
            'success',
            info.channel === 'remote'
              ? '🟢 已透過遠端通道連線電腦 ODA 引擎，可直傳 DWG'
              : '🟢 已連線本機 ODA 引擎，可直傳 DWG'
          );
        }
      } else if (showResultToast) {
        showToast('info', '🟠 家裡電腦目前離線或未啟動引擎，請確認電腦開機連線後再試');
      }
      return info;
    },
    [showToast]
  );

  useEffect(() => {
    setDimensionAuditResult(null);
  }, [workspace.project_name]);

  // Auto re-probe when returning to foreground (visibilitychange / focus)
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const handleResumeProbe = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastEngineProbeAtRef.current < 2500) return;
      void runSingleEngineProbe(gasConfig.engineUrl, false, true);
    };
    document.addEventListener('visibilitychange', handleResumeProbe);
    window.addEventListener('focus', handleResumeProbe);
    return () => {
      document.removeEventListener('visibilitychange', handleResumeProbe);
      window.removeEventListener('focus', handleResumeProbe);
    };
  }, [gasConfig.engineUrl, runSingleEngineProbe]);

  // Lightweight retry polling while offline so mobile/desktop recovers green badge without manual refresh
  useEffect(() => {
    if (engineInfo.state !== 'offline') return;
    const hasCandidate = !detectMobileOrTablet() || Boolean((gasConfig.engineUrl || '').trim());
    if (!hasCandidate) return;

    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      void runSingleEngineProbe(gasConfig.engineUrl, false, true);
    }, 15000);
    return () => {
      window.clearInterval(timer);
    };
  }, [engineInfo.state, gasConfig.engineUrl, runSingleEngineProbe]);

  // Background or explicit cloud sync (supports SWR instant cache, version diffing, dirty guard & legacy full-array GAS)
  const syncWithCloud = useCallback(
    async (
      cfg: GasConfig,
      options?: {
        preferredProjectId?: string;
        cachedDisplayed?: CachedProjectRecord | null;
        forceRefresh?: boolean;
        verifyPing?: boolean;
        silentToast?: boolean;
      }
    ) => {
      saveGasConfig(cfg);
      setGasConfig(cfg);

      // Always perform single-shot engine check
      void runSingleEngineProbe(cfg.engineUrl, false);

      if (!cfg.url.trim()) {
        setSyncStatus('idle');
        return;
      }

      const forceRefresh = Boolean(options?.forceRefresh);
      const cachedDisplayed = options?.cachedDisplayed ?? null;

      setSyncStatus('syncing_list');
      if (forceRefresh || options?.verifyPing) {
        setLoadingProject(true);
      }

      try {
        if (options?.verifyPing) {
          await pingGas(cfg);
        }

        const { projects: list, legacyFullProjects } = await fetchProjectList(cfg);
        setProjects(list);
        saveCachedProjectListMeta(list);

        // If an older GAS backend returned full project objects inside list, warm IndexedDB immediately
        const legacyMap = new Map<string, { workspace: WorkspaceState; updatedAt: string }>();
        if (legacyFullProjects.length > 0) {
          await Promise.all(
            legacyFullProjects.map(async (item) => {
              legacyMap.set(item.id, { workspace: item.workspace, updatedAt: item.updatedAt });
              await putCachedProject(item.id, item.workspace, item.updatedAt);
            })
          );
        }

        const loadSingleProjectFromCloudOrLegacy = async (
          targetId: string,
          listMeta?: ProjectListItem
        ): Promise<{ ws: WorkspaceState; ts: string }> => {
          const fromLegacy = legacyMap.get(targetId);
          if (fromLegacy) {
            return {
              ws: fromLegacy.workspace,
              ts: fromLegacy.updatedAt || listMeta?.updated_at || '',
            };
          }
          setSyncStatus('fetching_project');
          const { workspace: ws, serverUpdatedAt } = await fetchProjectState(cfg, targetId);
          const effectiveTs = serverUpdatedAt || listMeta?.updated_at || '';
          await putCachedProject(targetId, ws, effectiveTs);
          return { ws, ts: effectiveTs };
        };

        if (list.length === 0) {
          setBaseUpdatedAt('');
          setIsDemoMode(false);
          setCloudNewerNotice(null);
          setSyncStatus('synced');
          if (!options?.silentToast) {
            showToast('info', '雲端連線成功，但試算表尚無案場資料（顯示目前工作區）');
          }
          void syncTemplatesFromCloud(cfg, true);
          return;
        }

        // Case A: Already rendered a cached project instantaneously on startup (Stale-While-Revalidate)
        if (cachedDisplayed && !forceRefresh) {
          const cloudMeta = list.find((p) => p.project_name === cachedDisplayed.projectId);
          if (cloudMeta) {
            const cloudTs = (cloudMeta.updated_at || '').trim();
            const localTs = (cachedDisplayed.updatedAt || '').trim();
            const hasVersionDiff =
              Boolean(cloudTs) &&
              (isCloudTimestampNewer(cloudTs, localTs) ||
                !areTimestampsEquivalent(cloudTs, localTs));

            if (!hasVersionDiff) {
              // Exact timestamp match: ZERO extra geometry download!
              setCloudNewerNotice(null);
              setSyncStatus('synced');
            } else if (hasUnsavedChangesRef.current) {
              // User already started editing locally: NEVER overwrite — show non-blocking notice banner!
              setCloudNewerNotice({
                projectId: cachedDisplayed.projectId,
                cloudUpdatedAt: cloudTs,
                cloudSource: cloudMeta.source || '其他裝置',
              });
              setSyncStatus('synced');
            } else {
              // Cloud has a newer version and user has no unsaved edits: silently pull latest & update IDB
              const { ws, ts } = await loadSingleProjectFromCloudOrLegacy(
                cachedDisplayed.projectId,
                cloudMeta
              );
              // Double-check user didn't start editing while network request was in flight
              if (hasUnsavedChangesRef.current) {
                setCloudNewerNotice({
                  projectId: cachedDisplayed.projectId,
                  cloudUpdatedAt: ts || cloudTs,
                  cloudSource: cloudMeta.source || '其他裝置',
                });
              } else {
                setWorkspace(ws);
                setBaseUpdatedAt(ts);
                setIsDemoMode(false);
                setHasUnsavedChanges(false);
                setCloudNewerNotice(null);
                showToast('success', '✓ 已同步雲端最新版本');
              }
              setSyncStatus('synced');
            }
          } else {
            // Cached project no longer exists in cloud list; keep current view until user switches
            setSyncStatus('synced');
          }
          void syncTemplatesFromCloud(cfg, true);
          return;
        }

        // Case B: First-time open (no local IndexedDB cache yet) OR manual Force Refresh / Settings connect
        const preferred = options?.preferredProjectId || loadLastActiveProjectId();
        const targetMeta =
          (preferred ? list.find((p) => p.project_name === preferred) : undefined) || list[0];
        const targetId = targetMeta.project_name;

        // If not force-refreshing, check IndexedDB first before downloading geometry
        if (!forceRefresh) {
          const existingCache = await getCachedProject(targetId);
          if (
            existingCache &&
            (!targetMeta.updated_at ||
              areTimestampsEquivalent(existingCache.updatedAt, targetMeta.updated_at))
          ) {
            const { workspace: cleanedWs, removedCount } = stripAutoWetSpaceOverrides(
              existingCache.workspace
            );
            workspaceRef.current = cleanedWs;
            setWorkspace(cleanedWs);
            setBaseUpdatedAt(existingCache.updatedAt);
            setIsDemoMode(false);
            if (removedCount > 0) {
              await putCachedProject(targetId, cleanedWs, existingCache.updatedAt);
              setHasUnsavedChanges(true);
              showToast(
                'info',
                `已自動清除 ${removedCount} 筆系統先前誤判的局部客製，請點儲存同步回雲端`
              );
            } else {
              setHasUnsavedChanges(false);
            }
            setCloudNewerNotice(null);
            saveLastActiveProjectId(targetId);
            setSyncStatus('synced');
            if (!options?.silentToast && removedCount === 0) {
              showToast('success', `⚡ 已載入案場：${cleanedWs.project_name}`);
            }
            void syncTemplatesFromCloud(cfg, true);
            return;
          }
        }

        const { ws, ts } = await loadSingleProjectFromCloudOrLegacy(targetId, targetMeta);
        setWorkspace(ws);
        setBaseUpdatedAt(ts);
        setIsDemoMode(false);
        setHasUnsavedChanges(false);
        setCloudNewerNotice(null);
        saveLastActiveProjectId(targetId);
        setSyncStatus('synced');

        if (!options?.silentToast) {
          showToast(
            'success',
            forceRefresh
              ? `✓ 已從雲端強制重新整理：${ws.project_name}`
              : `已載入雲端案場：${ws.project_name}`
          );
        }

        void syncTemplatesFromCloud(cfg, true);
      } catch (err) {
        if (cachedDisplayed) {
          // Offline or transient cloud failure while cached project is already rendered -> stay on cache!
          setSyncStatus('offline');
          showToast(
            'info',
            `目前顯示本機快取（背景同步失敗：${err instanceof Error ? err.message : '網路離線'}）`
          );
        } else {
          setSyncStatus('offline');
          throw err;
        }
      } finally {
        setLoadingProject(false);
      }
    },
    [showToast, syncTemplatesFromCloud, runSingleEngineProbe]
  );

  // Lightweight list-only refresh for the Project Lobby (does NOT download full project geometry or leave lobby)
  const refreshCloudProjectList = useCallback(
    async (cfg: GasConfig, options?: { silentToast?: boolean }) => {
      saveGasConfig(cfg);
      setGasConfig(cfg);
      void runSingleEngineProbe(cfg.engineUrl, false);

      if (!cfg.url.trim()) {
        setSyncStatus('idle');
        return;
      }

      setRefreshingList(true);
      setSyncStatus('syncing_list');
      try {
        const { projects: list, legacyFullProjects } = await fetchProjectList(cfg);
        setProjects(list);
        saveCachedProjectListMeta(list);

        if (legacyFullProjects.length > 0) {
          await Promise.all(
            legacyFullProjects.map((item) =>
              putCachedProject(item.id, item.workspace, item.updatedAt)
            )
          );
        }

        setSyncStatus('synced');
        if (!options?.silentToast) {
          showToast(
            'success',
            list.length > 0
              ? `✓ 已更新雲端案場清單（共 ${list.length} 個）`
              : '雲端連線成功，但試算表尚無案場資料'
          );
        }
        void syncTemplatesFromCloud(cfg, true);
      } catch (err) {
        setSyncStatus('offline');
        if (!options?.silentToast) {
          showToast(
            'info',
            `無法連線雲端清單，顯示本機快取（${err instanceof Error ? err.message : '網路離線'}）`
          );
        }
      } finally {
        setRefreshingList(false);
      }
    },
    [runSingleEngineProbe, showToast, syncTemplatesFromCloud]
  );

  // Connect from Settings Modal (in lobby: ping + refresh list only; in workspace: verify ping + sync list & active project)
  const connectToGas = useCallback(
    async (cfg: GasConfig, preferredProjectName?: string) => {
      if (appViewRef.current === 'lobby') {
        saveGasConfig(cfg);
        setGasConfig(cfg);
        if (cfg.url.trim()) {
          await pingGas(cfg);
        }
        await refreshCloudProjectList(cfg, { silentToast: false });
        return;
      }
      await syncWithCloud(cfg, {
        preferredProjectId: preferredProjectName,
        verifyPing: true,
        forceRefresh: false,
        silentToast: false,
      });
    },
    [refreshCloudProjectList, syncWithCloud]
  );

  // Startup (once): land on Project Lobby first, hydrate cached metadata, and silently refresh cloud project list
  useEffect(() => {
    let cancelled = false;

    const boot = async () => {
      stripVersionQueryParam();
      const { bound, config } = absorbUrlCredentials();
      initNavHistory();
      setGasConfig(config);
      void runVersionCheck(true);
      if (bound) {
        showToast('success', '已透過網址參數完成一鍵綁定並自動清除敏感參數');
      }

      const cachedMeta = loadCachedProjectListMeta();
      if (cachedMeta.length > 0) {
        setProjects(cachedMeta);
      }

      if (!config.url) {
        void runSingleEngineProbe(config.engineUrl, false);
        return;
      }

      if (cancelled) return;
      await refreshCloudProjectList(config, { silentToast: true });
    };

    void boot();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void runVersionCheck(false);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isEngineOnline = engineInfo.state === 'online' && Boolean(engineInfo.activeUrl);

  const effectiveEngineBaseUrl = useMemo(
    () =>
      normalizeBaseUrl(
        engineInfo.activeUrl ||
          gasConfig.engineUrl ||
          (!detectMobileOrTablet() ? LOCAL_ENGINE_BASE_URL : '')
      ),
    [engineInfo.activeUrl, gasConfig.engineUrl]
  );

  const handleDwgImportClick = () => {
    setOfflineTipOpen(false);
    openModalWithHistory('dwg_import');
  };

  const buildWorkspaceFromParsedPayload = (
    payload: Record<string, unknown>,
    fallbackName: string,
    selectedQuoteTemplateId?: string | null
  ): { ws: WorkspaceState; appliedTplName: string } => {
    let ws = adaptCloudPayloadToWorkspace(payload, fallbackName);
    let appliedTplName = '';
    if (selectedQuoteTemplateId) {
      const tpl = quoteTemplates.find((t) => t.id === selectedQuoteTemplateId);
      if (tpl) {
        ws = applyDefaultAllocationsToWorkspace(
          {
            ...ws,
            active_quote_template_id: tpl.id,
            billing_items: buildBillingItemsFromQuoteTemplate(tpl, ws.billing_items),
          },
          { overwriteExisting: true }
        );
        appliedTplName = tpl.name;
      }
    } else {
      ws = applyDefaultAllocationsToWorkspace(ws, { overwriteExisting: false });
    }
    return { ws, appliedTplName };
  };

  // Unified multi-DWG batch import: 建立新案場（1～N 份）或 ➕ 追加至目前案場（1～N 份）
  const handleDwgBatchImported = (
    result: DwgBatchImportResult,
    conflictOverride?: {
      floorConflictPolicy: 'rename' | 'skip';
      codeConflictPolicy: 'split' | 'skip' | 'keep_existing';
    }
  ): boolean => {
    const okItems = result.items.filter((it) => it.payload);
    const failedItems = result.items.filter((it) => !it.payload);
    if (okItems.length === 0) return false;

    try {
      if (result.mode === 'append' && !conflictOverride) {
        const dupFloors = new Set<string>();
        const conflictCodeMap = new Map<
          string,
          { code: string; existingSize: string; incomingSize: string }
        >();
        for (const item of okItems) {
          const incoming = adaptCloudPayloadToWorkspace(
            item.payload as Record<string, unknown>,
            item.fileName.replace(/\.(dwg|dxf)$/i, '')
          );
          const report = detectDwgMergeConflicts(workspace, incoming);
          for (const fn of report.duplicateFloorNames) dupFloors.add(fn);
          for (const cc of report.conflictingCodes) {
            if (!conflictCodeMap.has(cc.code)) conflictCodeMap.set(cc.code, cc);
          }
        }
        if (dupFloors.size > 0 || conflictCodeMap.size > 0) {
          setPendingAppendConflict({
            result,
            duplicateFloorNames: Array.from(dupFloors),
            conflictingCodes: Array.from(conflictCodeMap.values()),
          });
          openModalWithHistory('append_conflict');
          return true;
        }
      }

      let baseWs: WorkspaceState;
      let appliedTplName = '';
      let mainFallbackNote = '';
      let appendQueue = okItems;
      let totalFloors = 0;

      if (result.mode === 'new') {
        const mainItem = okItems.find((it) => it.role === 'main') || okItems[0];
        if (mainItem.role !== 'main') {
          mainFallbackNote = `（主檔失敗，改以「${mainItem.fileName}」為主檔）`;
        }
        const built = buildWorkspaceFromParsedPayload(
          mainItem.payload as Record<string, unknown>,
          result.projectName,
          result.selectedQuoteTemplateId
        );
        baseWs = built.ws;
        appliedTplName = built.appliedTplName;
        totalFloors += 1 + baseWs.non_standard_floors.length;
        appendQueue = okItems.filter((it) => it !== mainItem);
      } else {
        baseWs = workspace;
      }

      let addedCodes = 0;
      let splitCodes = 0;
      let appendIdx = 0;
      for (const item of appendQueue) {
        appendIdx += 1;
        const incoming = adaptCloudPayloadToWorkspace(
          item.payload as Record<string, unknown>,
          item.fileName.replace(/\.(dwg|dxf)$/i, '')
        );
        const merged = mergeParsedDwgIntoProject(baseWs, incoming, {
          sectionLabel: item.sectionLabel,
          appendIndex: appendIdx,
          forceSplit: result.forceSplit,
          floorConflictPolicy: conflictOverride?.floorConflictPolicy,
          codeConflictPolicy: conflictOverride?.codeConflictPolicy,
        });
        baseWs = merged.workspace;
        totalFloors += merged.addedFloorCount;
        addedCodes += merged.addedCodes.length;
        splitCodes += merged.splitCodes.length;
      }

      // Fill quote allocations for newly added / split codes without touching existing ones
      const finalWs = applyDefaultAllocationsToWorkspace(baseWs, { overwriteExisting: false });

      if (result.mode === 'new') {
        const nextWs = syncCustomCategoriesAndBilling(finalWs);
        workspaceRef.current = nextWs;
        setWorkspace(nextWs);
        setBaseUpdatedAt('');
        setIsDemoMode(false);
        setActiveLoadedProjectKey(nextWs.project_name);
        setActiveStandardFloorId(null);
        setInspectFloorId(null);
        setShowPreReviewPage(true);
        setAppView('workspace');
        markWorkspaceDirty();
        setActiveTab('floor_setup');
        const firstStdId = getStandardFloors(nextWs).find((f) => f.enabled)?.id ?? null;
        if (currentHistoryStateRef.current.modal !== null) {
          replaceNavState({
            kind: 'workspace',
            projectId: nextWs.project_name,
            step: 'floor_setup',
            floorId: firstStdId,
            inspectFloorId: null,
            modal: null,
            preReview: true,
          });
        } else {
          pushNavState({
            kind: 'workspace',
            projectId: nextWs.project_name,
            step: 'floor_setup',
            floorId: firstStdId,
            inspectFloorId: null,
            modal: null,
            preReview: true,
          });
        }
      } else {
        mutateWorkspace(() => finalWs);
        setAppView('workspace');
        setActiveTab('floors');
        setInspectFloorId(null);
        if (currentHistoryStateRef.current.modal !== null) {
          replaceNavState({
            kind: 'workspace',
            projectId: finalWs.project_name,
            step: 'floors',
            floorId: activeStandardFloor?.id ?? activeStandardFloorId,
            inspectFloorId: null,
            modal: null,
          });
        } else {
          pushNavState({
            kind: 'workspace',
            projectId: finalWs.project_name,
            step: 'floors',
            floorId: activeStandardFloor?.id ?? activeStandardFloorId,
            inspectFloorId: null,
            modal: null,
          });
        }
      }

      const failNote =
        failedItems.length > 0
          ? `；⚠️ ${failedItems.length} 份失敗：${failedItems
              .map((f) => `${f.fileName}（${f.error || '未知錯誤'}）`)
              .join('、')}，可再用「追加至目前案場」補匯`
          : '';
      const tplNote = appliedTplName ? `，套用「${appliedTplName}」` : '';
      showToast(
        failedItems.length > 0 ? 'info' : 'success',
        `✓ 已匯入 ${okItems.length} 份 DWG（共 ${totalFloors} 張平面圖），新增 ${addedCodes} 組門窗、自動拆分 ${splitCodes} 組同名編號${tplNote}${mainFallbackNote}${failNote}`
      );
      return true;
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '合併解析結果失敗');
      return false;
    }
  };

  const handleDeleteNonStandardFloor = (floorId: string) => {
    const target = workspace.non_standard_floors.find((fl) => fl.id === floorId);
    if (!target) return;
    mutateWorkspace((prev) => ({
      ...prev,
      non_standard_floors: prev.non_standard_floors.filter((fl) => fl.id !== floorId),
    }));
    if (inspectFloorId === floorId) setInspectFloorId(null);
    showToast('success', `🗑️ 已移除平面圖「${target.name}」並重算全案數量`);
  };

  // On-Demand Project Switching: Instant IndexedDB cache hit if version matches, otherwise single `?action=get&id=`
  const handleSelectProject = async (
    projectName: string,
    options?: { forceFetchFromCloud?: boolean }
  ): Promise<boolean> => {
    const forceFetchFromCloud = Boolean(options?.forceFetchFromCloud);
    if (
      !forceFetchFromCloud &&
      activeLoadedProjectKeyRef.current !== null &&
      projectName !== workspaceRef.current.project_name &&
      !isDemoMode &&
      gasConfig.url &&
      (hasUnsavedChangesRef.current || savingInFlightRef.current)
    ) {
      clearAutoSaveTimer();
      if (inFlightSavePromiseRef.current) {
        await inFlightSavePromiseRef.current;
      }
      if (hasUnsavedChangesRef.current || pendingDirtyRef.current) {
        const ok = await handleSaveToCloud(workspaceRef.current, false, true);
        if (!ok) {
          showToast('error', '目前案場尚未成功儲存至雲端，已取消切換案場以避免遺失變更');
          return false;
        }
      }
    }

    clearAutoSaveTimer();
    pendingDirtyRef.current = false;
    conflictActiveRef.current = false;
    setSaveConflict(null);
    setConflictModalError(null);
    setAutoSavePausedByConflict(false);
    setForcingOverwrite(false);
    setAutoSaveError(null);

    if (projectName === '__demo__') {
      const demoWs = createDemoWorkspace();
      workspaceRef.current = demoWs;
      setWorkspace(demoWs);
      setBaseUpdatedAt('');
      setIsDemoMode(true);
      setHasUnsavedChanges(false);
      setAutoSaveState('idle');
      setCloudNewerNotice(null);
      saveLastActiveProjectId('');
      showToast('info', '已切換至內建範例案場 (Demo Mode)');
      return true;
    }
    if (!gasConfig.url) return false;

    setCloudNewerNotice(null);
    saveLastActiveProjectId(projectName);

    const listMeta = projectsRef.current.find((p) => p.project_name === projectName);
    const cloudTs = (listMeta?.updated_at || '').trim();

    if (forceFetchFromCloud) {
      await deleteCachedProject(projectName);
    }

    // 1. Check IndexedDB cache first -> 0-second switch with ZERO network traffic when up-to-date!
    const cached = forceFetchFromCloud ? null : await getCachedProject(projectName);
    if (cached && (!cloudTs || areTimestampsEquivalent(cached.updatedAt, cloudTs))) {
      const { workspace: cleanedWs, removedCount } = stripAutoWetSpaceOverrides(
        cached.workspace
      );
      workspaceRef.current = cleanedWs;
      setWorkspace(cleanedWs);
      setBaseUpdatedAt(cached.updatedAt || cloudTs);
      setIsDemoMode(false);
      if (removedCount > 0) {
        await putCachedProject(projectName, cleanedWs, cached.updatedAt || cloudTs);
        setHasUnsavedChanges(true);
        setSyncStatus('synced');
        setAutoSaveState('idle');
      } else {
        setHasUnsavedChanges(false);
        setSyncStatus('synced');
        setAutoSaveState('synced');
      }
      const wfCnt = countCompletedWorkflowSteps(cleanedWs.workflowProgress);
      saveProjectWorkflowCount(cleanedWs.project_name, wfCnt);
      setWorkflowProgressMeta((prev) => ({ ...prev, [cleanedWs.project_name]: wfCnt }));
      if (removedCount > 0) {
        showToast(
          'info',
          `已自動清除 ${removedCount} 筆系統先前誤判的局部客製，請點儲存同步回雲端`
        );
      } else {
        showToast('success', `⚡ 本機快取秒開：${cleanedWs.project_name}`);
      }
      return true;
    }

    // 2. Cache miss, stale version, or force fetch -> on-demand download of ONLY this single project
    setLoadingProject(true);
    setSyncStatus('fetching_project');
    try {
      const { workspace: ws, serverUpdatedAt } = await fetchProjectState(gasConfig, projectName);
      const effectiveTs = serverUpdatedAt || cloudTs || ws.updated_at || '';
      clearUncertainSelfSave(projectName);
      await putCachedProject(projectName, ws, effectiveTs);
      const freshCalc = calculateProject(ws);
      setProjects((prev) => {
        const nextList = prev.map((p) =>
          p.project_name === projectName
            ? {
                ...p,
                updated_at: effectiveTs,
                confirmed_total: freshCalc.summary.self_total,
              }
            : p
        );
        saveCachedProjectListMeta(nextList);
        return nextList;
      });
      workspaceRef.current = ws;
      setWorkspace(ws);
      setBaseUpdatedAt(effectiveTs);
      setUndoStack([]);
      setIsDemoMode(false);
      setHasUnsavedChanges(false);
      setSyncStatus('synced');
      setAutoSaveState('synced');
      const wfCnt = countCompletedWorkflowSteps(ws.workflowProgress);
      saveProjectWorkflowCount(ws.project_name, wfCnt);
      setWorkflowProgressMeta((prev) => ({ ...prev, [ws.project_name]: wfCnt }));
      showToast('success', `已載入雲端案場：${ws.project_name}`);
      return true;
    } catch (err) {
      // If offline but stale cache exists (and not forcing fresh reload), still let user open the cached copy safely!
      if (cached) {
        const { workspace: cleanedWs, removedCount } = stripAutoWetSpaceOverrides(
          cached.workspace
        );
        workspaceRef.current = cleanedWs;
        setWorkspace(cleanedWs);
        setBaseUpdatedAt(cached.updatedAt);
        setIsDemoMode(false);
        setHasUnsavedChanges(removedCount > 0);
        setSyncStatus('offline');
        setAutoSaveState('idle');
        if (removedCount > 0) {
          showToast(
            'info',
            `已自動清除 ${removedCount} 筆系統先前誤判的局部客製，請連線後點儲存同步回雲端`
          );
        } else {
          showToast('info', `雲端無法連線，已開啟本機快取版本：${cleanedWs.project_name}`);
        }
        return true;
      } else {
        setSyncStatus('offline');
        setAutoSaveState('idle');
        showToast('error', err instanceof Error ? err.message : '讀取案場失敗');
        return false;
      }
    } finally {
      setLoadingProject(false);
    }
  };

  const handleOpenProjectFromLobby = async (cardId: string) => {
    if (openingProjectId) return;
    if (cardId === activeLoadedProjectKey) {
      if (cardId !== '__demo__' && !isDemoMode && gasConfig.url) {
        const listMeta = projectsRef.current.find((p) => p.project_name === cardId);
        if (
          listMeta?.updated_at &&
          isCloudTimestampNewer(listMeta.updated_at, lastSyncedUpdatedAtRef.current)
        ) {
          if (!hasUnsavedChangesRef.current) {
            setOpeningProjectId(cardId);
            try {
              const ok = await handleSelectProject(cardId, { forceFetchFromCloud: true });
              if (ok) {
                setActiveLoadedProjectKey(cardId);
                const stdFls = getStandardFloors(workspaceRef.current).filter((f) => f.enabled);
                const targetStdId = stdFls[0]?.id ?? null;
                setActiveStandardFloorId(targetStdId);
                setAppView('workspace');
                pushNavState({
                  kind: 'workspace',
                  projectId: cardId,
                  step: activeTab,
                  floorId: targetStdId,
                  inspectFloorId: null,
                  modal: null,
                });
              }
            } finally {
              setOpeningProjectId(null);
            }
            return;
          }
          setCloudNewerNotice({
            projectId: cardId,
            cloudUpdatedAt: listMeta.updated_at,
            cloudSource: listMeta.source || '其他裝置',
          });
        }
      }
      const stdFls = getStandardFloors(workspaceRef.current).filter((f) => f.enabled);
      const targetStdId =
        stdFls.find((f) => f.id === activeStandardFloorId)?.id ?? stdFls[0]?.id ?? null;
      setAppView('workspace');
      pushNavState({
        kind: 'workspace',
        projectId: cardId,
        step: activeTab,
        floorId: targetStdId,
        inspectFloorId: null,
        modal: null,
      });
      return;
    }
    setOpeningProjectId(cardId);
    try {
      const ok = await handleSelectProject(cardId);
      if (ok) {
        setActiveLoadedProjectKey(cardId);
        const stdFls = getStandardFloors(workspaceRef.current).filter((f) => f.enabled);
        const targetStdId = stdFls[0]?.id ?? null;
        setActiveStandardFloorId(targetStdId);
        const wantPreReview = workspaceRef.current.ai_pre_review_report?.status === 'ready';
        const savedTab = loadProjectLastTab(cardId);
        const VALID_TABS: ActiveTab[] = [
          'floor_setup',
          'map',
          'floors',
          'schedule',
          'equipment',
          'billing',
        ];
        const restoredTab: ActiveTab =
          !wantPreReview && savedTab && VALID_TABS.includes(savedTab as ActiveTab)
            ? (savedTab as ActiveTab)
            : 'floor_setup';
        setActiveTab(restoredTab);
        setShowPreReviewPage(wantPreReview);
        setPreReviewReturnContext(null);
        setAppView('workspace');
        pushNavState({
          kind: 'workspace',
          projectId: cardId,
          step: restoredTab,
          floorId: targetStdId,
          inspectFloorId: null,
          modal: null,
          preReview: wantPreReview,
        });
      }
    } finally {
      setOpeningProjectId(null);
    }
  };

  const handleReturnToLobby = () => {
    if (
      !isDemoMode &&
      gasConfig.url &&
      (hasUnsavedChanges || autoSaveState === 'pending' || savingCloud)
    ) {
      showToast('info', '目前案場尚有未儲存變更，將於背景自動同步（點回卡片可繼續編輯）');
    }
    rewindToLobbyHistory();
  };

  const handleSelectWorkspaceTab = (nextTab: ActiveTab) => {
    setActiveTab(nextTab);
    setInspectFloorId(null);
    setShowPreReviewPage(false);
    pushNavState({
      kind: 'workspace',
      projectId: activeLoadedProjectKeyRef.current,
      step: nextTab,
      floorId: activeStandardFloor?.id ?? activeStandardFloorId,
      inspectFloorId: null,
      modal: null,
      preReview: false,
    });
  };

  const handleSelectStandardFloor = (floorId: string) => {
    setActiveStandardFloorId(floorId);
    setInspectFloorId(null);
    pushNavState({
      kind: 'workspace',
      projectId: activeLoadedProjectKeyRef.current,
      step: 'map',
      floorId,
      inspectFloorId: null,
      modal: null,
    });
  };

  const handleOpenInspectFloor = (floorId: string) => {
    setInspectFloorId(floorId);
    pushNavState({
      kind: 'workspace',
      projectId: activeLoadedProjectKeyRef.current,
      step: activeTab,
      floorId: activeStandardFloor?.id ?? activeStandardFloorId,
      inspectFloorId: floorId,
      modal: null,
    });
  };

  const handleCloseInspectFloor = () => {
    setInspectFloorId(null);
    setJumpHighlightCode(null);
    if (!isHandlingPopStateRef.current && currentHistoryStateRef.current.inspectFloorId !== null) {
      window.history.back();
    }
  };

  const openPreReviewPage = () => {
    setInspectFloorId(null);
    setJumpHighlightCode(null);
    setShowPreReviewPage(true);
    pushNavState({
      kind: 'workspace',
      projectId: activeLoadedProjectKeyRef.current,
      step: activeTab,
      floorId: activeStandardFloor?.id ?? activeStandardFloorId,
      inspectFloorId: null,
      modal: null,
      preReview: true,
    });
  };

  const closePreReviewPage = () => {
    setShowPreReviewPage(false);
    setPreReviewReturnContext(null);
    pushNavState({
      kind: 'workspace',
      projectId: activeLoadedProjectKeyRef.current,
      step: activeTab,
      floorId: activeStandardFloor?.id ?? activeStandardFloorId,
      inspectFloorId: null,
      modal: null,
      preReview: false,
    });
  };

  const handleReturnToPreReview = () => {
    const savedY = preReviewReturnContextRef.current?.scrollY ?? 0;
    setInspectFloorId(null);
    setJumpHighlightCode(null);
    setPreReviewReturnContext(null);
    setShowPreReviewPage(true);
    replaceNavState({
      kind: 'workspace',
      projectId: activeLoadedProjectKeyRef.current,
      step: activeTab,
      floorId: activeStandardFloor?.id ?? activeStandardFloorId,
      inspectFloorId: null,
      modal: null,
      preReview: true,
    });
    if (savedY > 0) {
      window.requestAnimationFrame(() => window.scrollTo(0, savedY));
    }
  };

  const handleJumpFromPreReviewToFloor = (
    floorId: string,
    opts?: PreReviewJumpFloorOptions
  ) => {
    const scrollY = typeof window !== 'undefined' ? window.scrollY : 0;
    const flName = allWorkspaceFloors.find((f) => f.id === floorId)?.name || floorId;
    setPreReviewReturnContext({
      itemId: opts?.itemId,
      targetLabel: opts?.targetLabel || flName,
      floorId,
      highlightCode: opts?.highlightCode ?? null,
      duplicateMarkerIds: opts?.duplicateMarkerIds,
      scrollY,
    });
    setJumpHighlightCode(opts?.highlightCode || null);
    if (!currentHistoryStateRef.current.preReview) {
      replaceNavState({
        kind: 'workspace',
        projectId: activeLoadedProjectKeyRef.current,
        step: activeTab,
        floorId: activeStandardFloor?.id ?? activeStandardFloorId,
        inspectFloorId: null,
        modal: null,
        preReview: true,
      });
    }
    setShowPreReviewPage(false);
    const isStd = standardFloors.some((f) => f.id === floorId);
    if (isStd) {
      setActiveStandardFloorId(floorId);
      setActiveTab('map');
      setInspectFloorId(null);
      pushNavState({
        kind: 'workspace',
        projectId: activeLoadedProjectKeyRef.current,
        step: 'map',
        floorId,
        inspectFloorId: null,
        modal: null,
        preReview: false,
      });
    } else {
      setInspectFloorId(floorId);
      pushNavState({
        kind: 'workspace',
        projectId: activeLoadedProjectKeyRef.current,
        step: activeTab,
        floorId: activeStandardFloor?.id ?? activeStandardFloorId,
        inspectFloorId: floorId,
        modal: null,
        preReview: false,
      });
    }
  };

  const handleJumpFromPreReviewToStep = (
    tab: ActiveTab,
    opts?: { itemId?: string; targetLabel?: string; highlightCode?: string | null }
  ) => {
    const scrollY = typeof window !== 'undefined' ? window.scrollY : 0;
    setPreReviewReturnContext({
      itemId: opts?.itemId,
      targetLabel: opts?.targetLabel || 'AI 預審核對項目',
      highlightCode: opts?.highlightCode ?? null,
      scrollY,
    });
    setJumpHighlightCode(opts?.highlightCode || null);
    if (!currentHistoryStateRef.current.preReview) {
      replaceNavState({
        kind: 'workspace',
        projectId: activeLoadedProjectKeyRef.current,
        step: activeTab,
        floorId: activeStandardFloor?.id ?? activeStandardFloorId,
        inspectFloorId: null,
        modal: null,
        preReview: true,
      });
    }
    setShowPreReviewPage(false);
    setInspectFloorId(null);
    setActiveTab(tab);
    pushNavState({
      kind: 'workspace',
      projectId: activeLoadedProjectKeyRef.current,
      step: tab,
      floorId: activeStandardFloor?.id ?? activeStandardFloorId,
      inspectFloorId: null,
      modal: null,
      preReview: false,
    });
  };

  // Browser / Mobile / PWA Hardware Back Navigation (popstate)
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const onPopState = (e: PopStateEvent) => {
      if (isExitingRef.current) return;
      const raw = e.state;

      // 1. Reached exit_guard or outside state -> Lobby double-back exit guard
      if (!isAppHistoryState(raw) || raw.kind === 'exit_guard') {
        const now = Date.now();
        if (now - lastExitBackAttemptRef.current <= 2000) {
          clearExitToast();
          isExitingRef.current = true;
          window.history.back();
          return;
        }
        lastExitBackAttemptRef.current = now;
        showExitToast();
        const lobby = makeLobbyState(null, 1);
        window.history.pushState(lobby, '', window.location.href);
        currentHistoryStateRef.current = lobby;
        closeAllModalsState();
        setInspectFloorId(null);
        setJumpHighlightCode(null);
        setShowPreReviewPage(false);
        setPreReviewReturnContext(null);
        setAppView('lobby');
        return;
      }

      clearExitToast();
      lastExitBackAttemptRef.current = 0;

      isHandlingPopStateRef.current = true;
      try {
        currentHistoryStateRef.current = raw;

        // Restore modal state cleanly
        const targetModal = raw.modal;
        setSettingsOpen(targetModal === 'settings');
        setProjectAssetsOpen(targetModal === 'project_assets');
        setDwgImportOpen(targetModal === 'dwg_import');
        setAuditCenterOpen(targetModal === 'audit_center');
        setPdfBasemapOpen(targetModal === 'pdf_basemap');
        if (targetModal !== 'pdf_basemap') setPendingPdfBasemapFile(null);
        setQuoteManagerOpen(targetModal === 'quote_manager');
        if (targetModal !== 'append_conflict') setPendingAppendConflict(null);
        if (targetModal !== 'rename_project') setLobbyEditingProjectId(null);
        if (targetModal !== 'delete_project' && !deletingLobbyProjectRef.current) {
          setPendingDeleteCard(null);
          setDeleteProjectError(null);
        }
        if (targetModal !== 'save_conflict' && !forcingOverwriteRef.current) {
          conflictActiveRef.current = false;
          setSaveConflict(null);
          setConflictModalError(null);
        }

        if (raw.kind === 'lobby') {
          setInspectFloorId(null);
          setJumpHighlightCode(null);
          setShowPreReviewPage(false);
          setPreReviewReturnContext(null);
          setAppView('lobby');
          return;
        }

        // raw.kind === 'workspace'
        const targetProjectId = raw.projectId;
        const applyWorkspaceRestorations = (ws: WorkspaceState) => {
          const safeStep = sanitizeWorkspaceTab(raw.step);
          setActiveTab(safeStep);

          const enabledStds = getStandardFloors(ws).filter((f) => f.enabled);
          if (raw.floorId && enabledStds.some((f) => f.id === raw.floorId)) {
            setActiveStandardFloorId(raw.floorId);
          } else {
            setActiveStandardFloorId(enabledStds[0]?.id ?? null);
          }

          if (
            raw.inspectFloorId &&
            ws.non_standard_floors.some((f) => f.id === raw.inspectFloorId)
          ) {
            setInspectFloorId(raw.inspectFloorId);
          } else {
            setInspectFloorId(null);
          }

          const wantPreReview = Boolean(raw.preReview);
          setShowPreReviewPage(wantPreReview);
          if (wantPreReview) {
            const savedY = preReviewReturnContextRef.current?.scrollY ?? 0;
            setPreReviewReturnContext(null);
            if (savedY > 0) {
              window.requestAnimationFrame(() => window.scrollTo(0, savedY));
            }
          }

          setAppView('workspace');
        };

        if (!targetProjectId) {
          const lobby = makeLobbyState();
          window.history.replaceState(lobby, '', window.location.href);
          currentHistoryStateRef.current = lobby;
          setAppView('lobby');
          return;
        }

        if (targetProjectId === activeLoadedProjectKeyRef.current) {
          applyWorkspaceRestorations(workspaceRef.current);
          return;
        }

        const isKnownCloud = projectsRef.current.some(
          (p) => p.project_name === targetProjectId
        );
        if (targetProjectId !== '__demo__' && !isKnownCloud) {
          const lobby = makeLobbyState();
          window.history.replaceState(lobby, '', window.location.href);
          currentHistoryStateRef.current = lobby;
          setInspectFloorId(null);
          setAppView('lobby');
          showToast('info', '該案場已不存在，已返回案場主選單');
          return;
        }

        // Project needs async reload (e.g. switched away and returned via Back)
        void (async () => {
          const ok = await handleSelectProject(targetProjectId);
          if (ok) {
            setActiveLoadedProjectKey(targetProjectId);
            applyWorkspaceRestorations(workspaceRef.current);
          } else {
            const lobby = makeLobbyState();
            window.history.replaceState(lobby, '', window.location.href);
            currentHistoryStateRef.current = lobby;
            setInspectFloorId(null);
            setAppView('lobby');
          }
        })();
      } finally {
        isHandlingPopStateRef.current = false;
      }
    };

    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clearExitToast, closeAllModalsState, showExitToast, showToast]);

  const handleReorderProjects = useCallback((orderedIds: string[]) => {
    setProjectOrder(orderedIds);
    saveProjectOrder(orderedIds);
  }, []);

  const handleRenameProject = async (oldName: string, rawNewName: string): Promise<boolean> => {
    if (oldName === '__demo__') return false;
    const newName = rawNewName.trim();
    if (!newName) {
      showToast('error', '案場名稱不可為空白');
      return false;
    }
    if (newName === oldName) {
      return true;
    }

    const isDuplicateInList = projects.some((p) => p.project_name === newName);
    const isDuplicateActiveLocal =
      activeLoadedProjectKeyRef.current !== null &&
      !isDemoMode &&
      workspaceRef.current.project_name === newName;
    if (isDuplicateInList || isDuplicateActiveLocal) {
      showToast('error', `案場名稱「${newName}」已存在，請使用其他名稱`);
      return false;
    }

    const inCloudList = projects.some((p) => p.project_name === oldName);
    const isTargetActive =
      activeLoadedProjectKeyRef.current === oldName && !isDemoMode;

    // Handle unsaved local-only project rename directly in state & order
    if (!inCloudList) {
      if (!isTargetActive) {
        showToast('error', `找不到案場「${oldName}」`);
        return false;
      }
      const prevWs = workspaceRef.current;
      const preservedId = prevWs.project_id?.trim() || oldName;
      const renamedWs: WorkspaceState = {
        ...prevWs,
        project_id: preservedId,
        project_name: newName,
        updated_at: new Date().toISOString(),
      };
      setWorkspace(renamedWs);
      setActiveLoadedProjectKey(newName);
      const nextOrder = renameProjectInOrder(oldName, newName);
      setProjectOrder(nextOrder);
      markWorkspaceDirty();
      showToast('success', `✓ 已將案場重新命名為「${newName}」`);
      return true;
    }

    if (!gasConfig.url) {
      showToast('error', '尚未設定 Google Apps Script 連線，無法同步改名');
      return false;
    }

    if (isTargetActive) {
      clearAutoSaveTimer();
      if (inFlightSavePromiseRef.current) {
        try {
          await inFlightSavePromiseRef.current;
        } catch {
          // proceed with latest workspaceRef snapshot
        }
      }
    }

    const prevProjects = projects;
    const prevOrder = projectOrderRef.current;
    const prevWorkspace = workspaceRef.current;
    const prevActiveKey = activeLoadedProjectKeyRef.current;
    const prevLastActiveId = loadLastActiveProjectId();

    // Fast atomic rename when GAS v4.1+ is deployed and target has no unsaved local edits
    const canTryAtomicRename =
      isGasVersionAtLeast(gasConfig.url, 4, 1) &&
      (!isTargetActive || !hasUnsavedChangesRef.current);

    if (canTryAtomicRename) {
      try {
        const res = await renameProjectInCloud(gasConfig, oldName, newName);
        const newTs = String(res.updatedAt || res.updated_at || new Date().toISOString()).trim();
        const prevCached = await getCachedProject(oldName);
        if (isTargetActive) {
          const renamedActive: WorkspaceState = {
            ...workspaceRef.current,
            project_name: newName,
            updated_at: newTs,
          };
          workspaceRef.current = renamedActive;
          setWorkspace(renamedActive);
          setActiveLoadedProjectKey(newName);
          setBaseUpdatedAt(newTs);
          setHasUnsavedChanges(false);
          setAutoSaveState('synced');
          await putCachedProject(newName, renamedActive, newTs);
        } else if (prevCached) {
          const renamedCached: WorkspaceState = {
            ...prevCached.workspace,
            project_name: newName,
            updated_at: newTs,
          };
          await putCachedProject(newName, renamedCached, newTs);
        }
        await deleteCachedProject(oldName);
        clearUncertainSelfSave(oldName);
        renameProjectWorkflowCount(oldName, newName);
        renameProjectLastTab(oldName, newName);
        setWorkflowProgressMeta(loadWorkflowProgressMetaMap());
        const nextOrder = renameProjectInOrder(oldName, newName);
        setProjectOrder(nextOrder);
        saveProjectOrder(nextOrder);
        const finalizedProjects = prevProjects.map((p) =>
          p.project_name === oldName ? { ...p, project_name: newName, updated_at: newTs } : p
        );
        setProjects(finalizedProjects);
        saveCachedProjectListMeta(finalizedProjects);
        if (prevLastActiveId === oldName) {
          saveLastActiveProjectId(newName);
        }
        if (cloudNewerNotice?.projectId === oldName) {
          setCloudNewerNotice(null);
        }
        showToast('success', `✓ 已將案場重新命名為「${newName}」並同步至雲端`);
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (!msg.includes('未知的 POST action')) {
          showToast('error', `案場改名失敗：${msg || '雲端寫入錯誤'}`);
          return false;
        }
        // Fallback transparently to legacy save+delete flow below
      }
    }

    let sourceWorkspace: WorkspaceState;
    try {
      if (isTargetActive) {
        sourceWorkspace = workspaceRef.current;
      } else {
        const listMeta = prevProjects.find((p) => p.project_name === oldName);
        const cached = await getCachedProject(oldName);
        if (cached && (!listMeta?.updated_at || cached.updatedAt === listMeta.updated_at)) {
          sourceWorkspace = cached.workspace;
        } else {
          const fetched = await fetchProjectState(gasConfig, oldName);
          sourceWorkspace = fetched.workspace;
        }
      }
    } catch (err) {
      showToast(
        'error',
        `讀取案場資料失敗，無法重新命名：${err instanceof Error ? err.message : '網路錯誤'}`
      );
      return false;
    }

    // Preserve immutable project_id and every floor's pdf_underlay Drive references untouched
    const preservedProjectId = sourceWorkspace.project_id?.trim() || oldName;
    const renamedWorkspace: WorkspaceState = {
      ...sourceWorkspace,
      project_id: preservedProjectId,
      project_name: newName,
      updated_at: new Date().toISOString(),
    };

    const optimisticProjects = prevProjects.map((p) =>
      p.project_name === oldName ? { ...p, project_name: newName } : p
    );
    setProjects(optimisticProjects);
    const nextOrder = renameProjectInOrder(oldName, newName);
    setProjectOrder(nextOrder);
    if (isTargetActive) {
      setWorkspace(renamedWorkspace);
      setActiveLoadedProjectKey(newName);
    }

    const freshComputed = calculateProject(renamedWorkspace);
    const payload = buildGasSavePayload(renamedWorkspace, freshComputed);

    try {
      const res = await saveProjectToCloud(gasConfig, payload, {
        force_overwrite: false,
      });
      const newTs = String(res.updatedAt || res.updated_at || new Date().toISOString()).trim();
      const finalWorkspace: WorkspaceState = {
        ...renamedWorkspace,
        updated_at: newTs,
      };

      await putCachedProject(newName, finalWorkspace, newTs);
      await deleteCachedProject(oldName);
      renameProjectWorkflowCount(oldName, newName);
      renameProjectLastTab(oldName, newName);
      setWorkflowProgressMeta(loadWorkflowProgressMetaMap());

      const finalizedProjects = prevProjects.map((p) =>
        p.project_name === oldName
          ? {
              ...p,
              project_name: newName,
              updated_at: newTs,
              confirmed_total: freshComputed.summary.self_total,
            }
          : p
      );
      setProjects(finalizedProjects);
      saveCachedProjectListMeta(finalizedProjects);
      saveProjectOrder(nextOrder);

      if (prevLastActiveId === oldName) {
        saveLastActiveProjectId(newName);
      }
      if (cloudNewerNotice?.projectId === oldName) {
        setCloudNewerNotice(null);
      }
      if (isTargetActive) {
        setWorkspace(finalWorkspace);
        setActiveLoadedProjectKey(newName);
        setBaseUpdatedAt(newTs);
        setHasUnsavedChanges(false);
        setAutoSaveState('synced');
      }

      try {
        await deleteProjectInCloud(gasConfig, oldName);
        showToast('success', `✓ 已將案場重新命名為「${newName}」並同步至雲端`);
      } catch {
        showToast(
          'info',
          `已建立新名稱「${newName}」，但清理舊列「${oldName}」失敗（請稍後重整確認）`
        );
        void refreshCloudProjectList(gasConfig, { silentToast: true });
      }
      return true;
    } catch (err) {
      setProjects(prevProjects);
      saveCachedProjectListMeta(prevProjects);
      setProjectOrder(prevOrder);
      saveProjectOrder(prevOrder);
      if (isTargetActive) {
        setWorkspace(prevWorkspace);
        setActiveLoadedProjectKey(prevActiveKey);
      }
      showToast(
        'error',
        `案場改名失敗，已還原：${err instanceof Error ? err.message : '雲端寫入錯誤'}`
      );
      return false;
    }
  };

  // Manual Force Refresh: bypasses cache and pulls fresh `?action=list` + current project `?action=get&id=`
  const handleRefreshProject = async () => {
    if (isDemoMode || !gasConfig.url) {
      setWorkspace(createDemoWorkspace());
      setBaseUpdatedAt('');
      setHasUnsavedChanges(false);
      setCloudNewerNotice(null);
      showToast('info', '已重設範例案場資料');
      return;
    }
    await syncWithCloud(gasConfig, {
      preferredProjectId: workspace.project_name,
      forceRefresh: true,
      verifyPing: false,
      silentToast: false,
    }).catch((err) => showToast('error', err instanceof Error ? err.message : '強制重整失敗'));
  };

  const handleLoadNewerCloudVersion = async () => {
    if (!cloudNewerNotice || !gasConfig.url) return;
    const targetId = cloudNewerNotice.projectId;
    setLoadingProject(true);
    setSyncStatus('fetching_project');
    try {
      const { workspace: ws, serverUpdatedAt } = await fetchProjectState(gasConfig, targetId);
      const effectiveTs = serverUpdatedAt || cloudNewerNotice.cloudUpdatedAt;
      clearUncertainSelfSave(targetId);
      await putCachedProject(targetId, ws, effectiveTs);
      setWorkspace(ws);
      setBaseUpdatedAt(effectiveTs);
      setHasUnsavedChanges(false);
      setCloudNewerNotice(null);
      setSyncStatus('synced');
      showToast('success', `✓ 已載入雲端最新版本：${ws.project_name}`);
    } catch (err) {
      setSyncStatus('offline');
      showToast('error', err instanceof Error ? err.message : '載入雲端最新版失敗');
    } finally {
      setLoadingProject(false);
    }
  };

  const handleRequestDeleteLobbyProject = useCallback(
    (card: LobbyProjectCard) => {
      if (card.isDemo || deletingLobbyProjectRef.current) return;
      setDeleteProjectError(null);
      setPendingDeleteCard(card);
      openModalWithHistory('delete_project');
    },
    [openModalWithHistory]
  );

  const handleCancelDeleteLobbyProject = useCallback(() => {
    if (deletingLobbyProjectRef.current) return;
    setDeleteProjectError(null);
    closeModalWithHistory('delete_project');
  }, [closeModalWithHistory]);

  const handleConfirmDeleteLobbyProject = useCallback(async () => {
    const card = pendingDeleteCard;
    if (!card || card.isDemo || deletingLobbyProjectRef.current) return;

    const targetId = card.id;
    setDeleteProjectError(null);
    setDeletingLobbyProjectId(targetId);
    deletingLobbyProjectRef.current = targetId;

    try {
      // Unsaved local-only project: remove local references only
      if (card.isUnsavedLocal) {
        clearUncertainSelfSave(targetId);
        const nextOrder = removeProjectFromOrder(targetId);
        setProjectOrder(nextOrder);
        removeProjectWorkflowCount(targetId);
        removeProjectLastTab(targetId);
        setWorkflowProgressMeta(loadWorkflowProgressMetaMap());
        if (activeLoadedProjectKeyRef.current === targetId) {
          clearAutoSaveTimer();
          pendingDirtyRef.current = false;
          conflictActiveRef.current = false;
          setSaveConflict(null);
          setConflictModalError(null);
          setAutoSavePausedByConflict(false);
          const demoWs = createDemoWorkspace();
          workspaceRef.current = demoWs;
          setWorkspace(demoWs);
          setBaseUpdatedAt('');
          setIsDemoMode(true);
          setHasUnsavedChanges(false);
          setAutoSaveState('idle');
          setAutoSaveError(null);
          setActiveLoadedProjectKey(null);
        }
        deletingLobbyProjectRef.current = null;
        setDeletingLobbyProjectId(null);
        closeModalWithHistory('delete_project');
        showToast('success', `✓ 已移除本機未儲存案場：${card.name}`);
        return;
      }

      if (!gasConfig.url) {
        throw new Error('尚未設定 Google Apps Script 連線，無法刪除雲端案場');
      }

      if (activeLoadedProjectKeyRef.current === targetId) {
        clearAutoSaveTimer();
        pendingDirtyRef.current = false;
        if (inFlightSavePromiseRef.current) {
          try {
            await inFlightSavePromiseRef.current;
          } catch {
            // proceed with explicit user deletion
          }
        }
      }

      // Strictly await cloud confirmation before removing from UI or local cache (no fake delete)
      let verifiedAfterTimeout = false;
      let latestListFromProbe: ProjectListItem[] | null = null;
      try {
        await deleteProjectInCloud(gasConfig, targetId);
      } catch (delErr) {
        const isUncertain = Boolean(
          (delErr as { isUncertainTransport?: boolean })?.isUncertainTransport
        );
        if (isUncertain) {
          try {
            const { projects: verifyList } = await fetchProjectList(gasConfig, {
              timeoutMs: 12000,
            });
            const stillExists = verifyList.some((p) => p.project_name === targetId);
            if (!stillExists) {
              verifiedAfterTimeout = true;
              latestListFromProbe = verifyList;
            } else if (!isGasV4OrNewer(gasConfig.url)) {
              throw new Error(
                '雲端刪除逾時，且試算表中該案場仍存在。偵測到 GAS 仍為舊版（v3.0），請更新部署最新版 Code.gs（v4.1）後再試。'
              );
            }
          } catch (probeErr) {
            if (
              probeErr instanceof Error &&
              probeErr.message.includes('偵測到 GAS 仍為舊版')
            ) {
              throw probeErr;
            }
            // probe itself failed; rethrow original delete error below
          }
        }
        if (!verifiedAfterTimeout) {
          throw delErr;
        }
      }

      await deleteCachedProject(targetId);
      clearUncertainSelfSave(targetId);
      if (latestListFromProbe) {
        setProjects(latestListFromProbe);
        saveCachedProjectListMeta(latestListFromProbe);
      } else {
        setProjects((prev) => {
          const nextList = prev.filter((p) => p.project_name !== targetId);
          saveCachedProjectListMeta(nextList);
          return nextList;
        });
      }
      const nextOrder = removeProjectFromOrder(targetId);
      setProjectOrder(nextOrder);
      removeProjectWorkflowCount(targetId);
      removeProjectLastTab(targetId);
      setWorkflowProgressMeta(loadWorkflowProgressMetaMap());
      if (loadLastActiveProjectId() === targetId) {
        saveLastActiveProjectId('');
      }
      if (cloudNewerNotice?.projectId === targetId) {
        setCloudNewerNotice(null);
      }
      if (activeLoadedProjectKeyRef.current === targetId) {
        conflictActiveRef.current = false;
        setSaveConflict(null);
        setConflictModalError(null);
        setAutoSavePausedByConflict(false);
        const demoWs = createDemoWorkspace();
        workspaceRef.current = demoWs;
        setWorkspace(demoWs);
        setBaseUpdatedAt('');
        setIsDemoMode(true);
        setHasUnsavedChanges(false);
        setAutoSaveState('idle');
        setAutoSaveError(null);
        setActiveLoadedProjectKey(null);
      }

      deletingLobbyProjectRef.current = null;
      setDeletingLobbyProjectId(null);
      closeModalWithHistory('delete_project');
      showToast(
        'success',
        verifiedAfterTimeout
          ? `✅ 雲端已確認刪除成功（逾時後自動核對確認）：${card.name}`
          : `✓ 已從雲端刪除案場：${card.name}（Google Drive 底圖備份已保留）`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '雲端刪除失敗，請確認網路與 GAS 狀態';
      setDeleteProjectError(msg);
      showToast('error', `刪除失敗：${msg}`);
    } finally {
      deletingLobbyProjectRef.current = null;
      setDeletingLobbyProjectId(null);
    }
  }, [
    clearAutoSaveTimer,
    closeModalWithHistory,
    cloudNewerNotice?.projectId,
    gasConfig,
    pendingDeleteCard,
    setBaseUpdatedAt,
    showToast,
  ]);

  const handleDeleteCurrentProject = async () => {
    if (isDemoMode || !gasConfig.url) return;
    const targetName = workspace.project_name;
    let verifiedAfterTimeout = false;
    let verifiedList: ProjectListItem[] | null = null;
    let resMessage = '';
    try {
      const res = await deleteProjectInCloud(gasConfig, targetName);
      resMessage = res.message || '';
    } catch (delErr) {
      const isUncertain = Boolean(
        (delErr as { isUncertainTransport?: boolean })?.isUncertainTransport
      );
      if (isUncertain) {
        try {
          const { projects: probeList } = await fetchProjectList(gasConfig, { timeoutMs: 12000 });
          if (!probeList.some((p) => p.project_name === targetName)) {
            verifiedAfterTimeout = true;
            verifiedList = probeList;
          } else if (!isGasV4OrNewer(gasConfig.url)) {
            throw new Error(
              '雲端刪除逾時，且試算表中該案場仍存在。偵測到 GAS 仍為舊版（v3.0），請更新部署最新版 Code.gs（v4.1）後再試。'
            );
          }
        } catch (probeErr) {
          if (probeErr instanceof Error && probeErr.message.includes('偵測到 GAS 仍為舊版')) {
            throw probeErr;
          }
        }
      }
      if (!verifiedAfterTimeout) {
        throw delErr;
      }
    }
    await deleteCachedProject(targetName);
    clearUncertainSelfSave(targetName);
    const nextOrder = removeProjectFromOrder(targetName);
    setProjectOrder(nextOrder);
    removeProjectWorkflowCount(targetName);
    removeProjectLastTab(targetName);
    setWorkflowProgressMeta(loadWorkflowProgressMetaMap());
    setCloudNewerNotice(null);
    showToast(
      'success',
      verifiedAfterTimeout
        ? `✅ 雲端已確認刪除成功（逾時後自動核對確認）：${targetName}`
        : resMessage || `已刪除雲端案場：${targetName}`
    );
    const list = verifiedList ?? (await fetchProjectList(gasConfig)).projects;
    setProjects(list);
    saveCachedProjectListMeta(list);
    saveLastActiveProjectId('');
    setWorkspace(createDemoWorkspace());
    setBaseUpdatedAt('');
    setIsDemoMode(true);
    setHasUnsavedChanges(false);
    setAutoSaveState('idle');
    setActiveLoadedProjectKey(null);
    rewindToLobbyHistory();
  };

  // Build exact GAS v2.0 compatible save_project payload & POST (with CONFLICT overwrite guard & concurrency queue)
  const handleSaveToCloud = useCallback(
    async (
      overrideState?: WorkspaceState,
      forceOverwrite = false,
      silent = false
    ): Promise<boolean> => {
      clearAutoSaveTimer();

      if (!forceOverwrite && conflictActiveRef.current) {
        return false;
      }

      if (savingInFlightRef.current) {
        if (!forceOverwrite) {
          pendingDirtyRef.current = true;
          if (!silent && inFlightSavePromiseRef.current) {
            // Manual save click waits for the in-flight auto-save and then performs a full save (with matrix)
            try {
              await inFlightSavePromiseRef.current;
            } catch {
              // proceed to manual save
            }
            if (!conflictActiveRef.current) {
              return handleSaveToCloud(overrideState ?? workspaceRef.current, false, false);
            }
            return false;
          }
          if (inFlightSavePromiseRef.current) {
            return inFlightSavePromiseRef.current;
          }
          return false;
        }
        // Force overwrite must wait for any in-flight save to finish instead of being dropped
        if (inFlightSavePromiseRef.current) {
          try {
            await inFlightSavePromiseRef.current;
          } catch {
            // proceed to force overwrite
          }
        }
      }

      const targetState = overrideState ?? workspaceRef.current;
      const freshComputed = calculateProject(targetState);
      const payload = buildGasSavePayload(targetState, freshComputed);
      const device = getDeviceIdentity();
      const clientSaveId = generateClientSaveId();

      // Expose last generated payload in window for quick debugging/verification
      (window as unknown as Record<string, unknown>).__LAST_SAVE_PAYLOAD__ = payload;

      if (isDemoMode || !gasConfig.url) {
        setHasUnsavedChanges(false);
        setAutoSaveState('idle');
        if (!silent) {
          showToast(
            'info',
            `Demo 模式已重算並暫存本機（未稅總計 $${freshComputed.summary.self_total.toLocaleString()}）；綁定 GAS 後即即時寫回試算表`
          );
        }
        return true;
      }

      const runSave = async (attempt: number): Promise<boolean> => {
        savingInFlightRef.current = true;
        pendingDirtyRef.current = false;
        setSavingCloud(true);
        if (forceOverwrite) {
          setForcingOverwrite(true);
          setConflictModalError(null);
        }
        setAutoSaveState('saving');
        setAutoSaveError(null);
        const startedAtMs = Date.now();
        try {
          const res = await saveProjectToCloud(gasConfig, payload, {
            expected_updated_at: forceOverwrite ? undefined : lastSyncedUpdatedAtRef.current,
            force_overwrite: forceOverwrite,
            client_save_id: clientSaveId,
            device_id: device.deviceId,
            skip_matrix: silent && !forceOverwrite,
          });
          const newTs = String(res.updatedAt || res.updated_at || new Date().toISOString()).trim();
          clearUncertainSelfSave(targetState.project_name);
          if (newTs) {
            setBaseUpdatedAt(newTs);
          }
          if (workspaceRef.current.project_name === targetState.project_name && newTs) {
            workspaceRef.current = {
              ...workspaceRef.current,
              updated_at: newTs,
            };
          }
          setLastCloudSyncDisplay(new Date().toLocaleTimeString('zh-TW', { hour12: false }));

          const hadConflictModal =
            conflictActiveRef.current || currentHistoryStateRef.current.modal === 'save_conflict';
          conflictActiveRef.current = false;
          setAutoSavePausedByConflict(false);
          setConflictModalError(null);
          setCloudNewerNotice(null);
          if (hadConflictModal) {
            setForcingOverwrite(false);
            forcingOverwriteRef.current = false;
            closeModalWithHistory('save_conflict');
          } else {
            setSaveConflict(null);
          }

          if (!pendingDirtyRef.current) {
            setHasUnsavedChanges(false);
            setSyncStatus('synced');
            setAutoSaveState('synced');
          }

          // Immediately sync IndexedDB cache + localStorage lightweight metadata with server ISO updatedAt
          const syncedWorkspace: WorkspaceState = {
            ...targetState,
            updated_at: newTs,
          };
          await putCachedProject(targetState.project_name, syncedWorkspace, newTs);
          saveLastActiveProjectId(targetState.project_name);
          const syncedWfCnt = countCompletedWorkflowSteps(syncedWorkspace.workflowProgress);
          saveProjectWorkflowCount(targetState.project_name, syncedWfCnt);
          setWorkflowProgressMeta((prev) => ({
            ...prev,
            [targetState.project_name]: syncedWfCnt,
          }));

          // Ensure newly imported local project is reflected in project dropdown & localStorage meta
          setProjects((prev) => {
            const exists = prev.some((p) => p.project_name === targetState.project_name);
            const nextList = exists
              ? prev.map((p) =>
                  p.project_name === targetState.project_name
                    ? {
                        ...p,
                        updated_at: newTs,
                        source: device.label,
                        confirmed_total: freshComputed.summary.self_total,
                      }
                    : p
                )
              : [
                  {
                    project_name: targetState.project_name,
                    updated_at: newTs,
                    source: device.label,
                    confirmed_total: freshComputed.summary.self_total,
                  },
                  ...prev,
                ];
            saveCachedProjectListMeta(nextList);
            return nextList;
          });
          if (!silent) {
            showToast(
              'success',
              res.message || '✅ 已同步寫回 Google 試算表（含三張分頁與完整快照）'
            );
          }
          return true;
        } catch (err) {
          if (err instanceof SaveConflictError) {
            // Auto-heal once when conflict is merely timestamp format/ms jitter or own timed-out write
            if (!forceOverwrite && attempt === 0) {
              if (areTimestampsEquivalent(err.cloud_updated_at, lastSyncedUpdatedAtRef.current, 1000)) {
                setBaseUpdatedAt(err.cloud_updated_at);
                return runSave(1);
              }
              if (
                isLikelyOwnUncertainSave(
                  targetState.project_name,
                  err.cloud_updated_at,
                  err.cloud_source
                )
              ) {
                clearUncertainSelfSave(targetState.project_name);
                setBaseUpdatedAt(err.cloud_updated_at);
                return runSave(1);
              }
            }

            if (forceOverwrite) {
              const forceErrMsg = `強制覆蓋未通過伺服器檢查：${err.message}`;
              setConflictModalError(forceErrMsg);
              setAutoSaveState('error');
              setAutoSaveError(forceErrMsg);
              showToast('error', forceErrMsg);
              return false;
            }

            conflictActiveRef.current = true;
            pendingDirtyRef.current = false;
            clearAutoSaveTimer();
            savingInFlightRef.current = false;
            inFlightSavePromiseRef.current = null;
            setSavingCloud(false);
            setForcingOverwrite(false);
            setAutoSavePausedByConflict(true);
            setConflictModalError(null);

            const knownMeta = projectsRef.current.find(
              (p) => p.project_name === targetState.project_name
            );
            const initialCloudTotal =
              err.cloud_confirmed_total !== undefined
                ? err.cloud_confirmed_total
                : knownMeta?.confirmed_total;

            setSaveConflict({
              cloud_updated_at: err.cloud_updated_at,
              cloud_source: err.cloud_source,
              cloud_confirmed_total: initialCloudTotal,
              local_base_updated_at: lastSyncedUpdatedAtRef.current,
              local_total: freshComputed.summary.self_total,
              message: err.message,
              pendingState: targetState,
            });
            openModalWithHistory('save_conflict');
            setAutoSaveState('error');
            setAutoSaveError('雲端已有較新版本，請確認是否覆蓋');

            if (err.cloud_confirmed_total === undefined) {
              void fetchProjectList(gasConfig)
                .then(({ projects: latestList }) => {
                  setProjects(latestList);
                  saveCachedProjectListMeta(latestList);
                  const latestMeta = latestList.find(
                    (p) => p.project_name === targetState.project_name
                  );
                  if (!latestMeta) return;
                  setSaveConflict((prev) =>
                    prev && prev.pendingState.project_name === targetState.project_name
                      ? {
                          ...prev,
                          cloud_confirmed_total:
                            latestMeta.confirmed_total ?? prev.cloud_confirmed_total,
                          cloud_updated_at: latestMeta.updated_at || prev.cloud_updated_at,
                          cloud_source: latestMeta.source || prev.cloud_source,
                        }
                      : prev
                  );
                })
                .catch(() => {
                  // ignore background metadata refresh failure
                });
            }
          } else {
            let msg = err instanceof Error ? err.message : '儲存至雲端失敗';
            const isUncertain = Boolean(
              (err as { isUncertainTransport?: boolean })?.isUncertainTransport
            );
            if (isUncertain) {
              // Verify if GAS actually finished writing before reporting timeout failure
              try {
                const { projects: verifyList } = await fetchProjectList(gasConfig, {
                  timeoutMs: 12000,
                });
                const verifyMeta = verifyList.find(
                  (p) => p.project_name === targetState.project_name
                );
                const verifyMs = parseTimestampMs(verifyMeta?.updated_at);
                const committedBySelf =
                  Boolean(verifyMeta?.updated_at) &&
                  verifyMs !== null &&
                  verifyMs >= startedAtMs - 15_000 &&
                  (!verifyMeta?.source || verifyMeta.source === device.label);

                if (committedBySelf && verifyMeta?.updated_at) {
                  const committedTs = verifyMeta.updated_at;
                  clearUncertainSelfSave(targetState.project_name);
                  setBaseUpdatedAt(committedTs);
                  if (workspaceRef.current.project_name === targetState.project_name) {
                    workspaceRef.current = {
                      ...workspaceRef.current,
                      updated_at: committedTs,
                    };
                  }
                  setLastCloudSyncDisplay(
                    new Date().toLocaleTimeString('zh-TW', { hour12: false })
                  );
                  const hadConflictModal =
                    conflictActiveRef.current ||
                    currentHistoryStateRef.current.modal === 'save_conflict';
                  conflictActiveRef.current = false;
                  setAutoSavePausedByConflict(false);
                  setConflictModalError(null);
                  setCloudNewerNotice(null);
                  if (hadConflictModal) {
                    setForcingOverwrite(false);
                    forcingOverwriteRef.current = false;
                    closeModalWithHistory('save_conflict');
                  } else {
                    setSaveConflict(null);
                  }
                  if (!pendingDirtyRef.current) {
                    setHasUnsavedChanges(false);
                    setSyncStatus('synced');
                    setAutoSaveState('synced');
                  }
                  const syncedWorkspace: WorkspaceState = {
                    ...targetState,
                    updated_at: committedTs,
                  };
                  await putCachedProject(targetState.project_name, syncedWorkspace, committedTs);
                  saveLastActiveProjectId(targetState.project_name);
                  const syncedWfCnt = countCompletedWorkflowSteps(syncedWorkspace.workflowProgress);
                  saveProjectWorkflowCount(targetState.project_name, syncedWfCnt);
                  setWorkflowProgressMeta((prev) => ({
                    ...prev,
                    [targetState.project_name]: syncedWfCnt,
                  }));
                  setProjects(verifyList);
                  saveCachedProjectListMeta(verifyList);
                  showToast('success', '✅ 雲端其實已完成存檔（已自動校對確認）');
                  return true;
                }
              } catch {
                // probe failed; fall through to record uncertain save & display error
              }

              recordUncertainSelfSave({
                projectName: targetState.project_name,
                deviceId: device.deviceId,
                sourceLabel: device.label,
                clientSaveId,
                baseUpdatedAt: lastSyncedUpdatedAtRef.current,
                startedAtMs,
              });

              if (
                !isGasV4OrNewer(gasConfig.url) &&
                (getAllWorkspaceFloors(targetState).length >= 10 ||
                  getDetectedGasVersion(gasConfig.url) === '3.0')
              ) {
                msg =
                  '雲端存檔逾時：您目前部署的 Google Apps Script 為舊版（v3.0），寫入大型多樓層案場時會超過試算表執行時間上限。請將最新版 Code.gs（v4.1，含 Gzip 壓縮＋Drive 快照＋批次寫入）重新部署至 GAS 即可秒速完成存檔。';
              }
            }
            if (forceOverwrite) {
              setConflictModalError(`強制覆蓋失敗：${msg}`);
            }
            setAutoSaveState('error');
            setAutoSaveError(msg);
            showToast('error', msg);
          }
          return false;
        } finally {
          savingInFlightRef.current = false;
          inFlightSavePromiseRef.current = null;
          setSavingCloud(false);
          setForcingOverwrite(false);
          if (pendingDirtyRef.current && !conflictActiveRef.current) {
            pendingDirtyRef.current = false;
            window.setTimeout(() => {
              void handleSaveToCloud(workspaceRef.current, false, true);
            }, 50);
          }
        }
      };

      const p = runSave(0);
      inFlightSavePromiseRef.current = p;
      return p;
    },
    [
      clearAutoSaveTimer,
      closeModalWithHistory,
      gasConfig,
      isDemoMode,
      openModalWithHistory,
      setBaseUpdatedAt,
      showToast,
    ]
  );

  const handleDiscardAndReloadCloudLatest = useCallback(async () => {
    if (!saveConflict || !gasConfig.url || reloadingConflictLatest || forcingOverwrite) return;
    const projectName = saveConflict.pendingState.project_name;
    clearAutoSaveTimer();
    pendingDirtyRef.current = false;
    setReloadingConflictLatest(true);
    setConflictModalError(null);
    setLoadingProject(true);
    setSyncStatus('fetching_project');
    try {
      clearUncertainSelfSave(projectName);
      await deleteCachedProject(projectName);
      const { workspace: ws, serverUpdatedAt } = await fetchProjectState(gasConfig, projectName);
      const effectiveTs = serverUpdatedAt || saveConflict.cloud_updated_at || ws.updated_at || '';
      await putCachedProject(projectName, ws, effectiveTs);
      const freshCalc = calculateProject(ws);
      setProjects((prev) => {
        const nextList = prev.map((p) =>
          p.project_name === projectName
            ? {
                ...p,
                updated_at: effectiveTs,
                confirmed_total: freshCalc.summary.self_total,
              }
            : p
        );
        saveCachedProjectListMeta(nextList);
        return nextList;
      });
      workspaceRef.current = ws;
      setWorkspace(ws);
      setBaseUpdatedAt(effectiveTs);
      setUndoStack([]);
      setHasUnsavedChanges(false);
      conflictActiveRef.current = false;
      setAutoSavePausedByConflict(false);
      setAutoSaveState('synced');
      setAutoSaveError(null);
      setSyncStatus('synced');
      setCloudNewerNotice(null);
      const wfCnt = countCompletedWorkflowSteps(ws.workflowProgress);
      saveProjectWorkflowCount(ws.project_name, wfCnt);
      setWorkflowProgressMeta((prev) => ({ ...prev, [ws.project_name]: wfCnt }));
      closeModalWithHistory('save_conflict');
      showToast(
        'success',
        `✓ 已放棄本地修改並載入雲端最新版（${formatTaiwanDateTime(effectiveTs)}）`
      );
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : '載入雲端最新版失敗';
      setConflictModalError(`載入雲端最新版失敗：${errMsg}`);
      setSyncStatus('offline');
      showToast('error', errMsg);
    } finally {
      setReloadingConflictLatest(false);
      setLoadingProject(false);
    }
  }, [
    clearAutoSaveTimer,
    closeModalWithHistory,
    forcingOverwrite,
    gasConfig,
    reloadingConflictLatest,
    saveConflict,
    setBaseUpdatedAt,
    showToast,
  ]);

  // 3-second debounced auto-save whenever user edits occur (paused while conflict guard is active)
  useEffect(() => {
    if (
      saveConflict ||
      autoSavePausedByConflict ||
      conflictActiveRef.current ||
      dirtySeq === 0 ||
      !hasUnsavedChanges ||
      isDemoMode ||
      !gasConfig.url
    ) {
      clearAutoSaveTimer();
      return;
    }
    clearAutoSaveTimer();
    if (savingInFlightRef.current) {
      pendingDirtyRef.current = true;
      return;
    }
    setAutoSaveState('pending');
    const debounceMs = getAllWorkspaceFloors(workspaceRef.current).length >= 15 ? 5000 : 3000;
    autoSaveTimerRef.current = window.setTimeout(() => {
      autoSaveTimerRef.current = null;
      if (conflictActiveRef.current) return;
      void handleSaveToCloud(workspaceRef.current, false, true);
    }, debounceMs);

    return () => {
      clearAutoSaveTimer();
    };
  }, [
    saveConflict,
    autoSavePausedByConflict,
    dirtySeq,
    hasUnsavedChanges,
    isDemoMode,
    gasConfig.url,
    clearAutoSaveTimer,
    handleSaveToCloud,
  ]);

  // Warn user before closing/refreshing tab while changes are pending or syncing
  useEffect(() => {
    const shouldWarn =
      !isDemoMode &&
      Boolean(gasConfig.url) &&
      (hasUnsavedChanges ||
        savingCloud ||
        autoSaveState === 'pending' ||
        autoSaveState === 'saving');
    if (!shouldWarn) return;

    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isDemoMode, gasConfig.url, hasUnsavedChanges, savingCloud, autoSaveState]);

  const handleExportExcel = async () => {
    setExportingExcel(true);
    try {
      const filename = await exportProjectToExcel(workspace, computed);
      showToast('success', `📥 已匯出活公式 Excel：${filename}`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Excel 匯出失敗');
    } finally {
      setExportingExcel(false);
    }
  };

  // Tab 1 & 2D Speech-Bubble Apply-All handler:
  // Atomically updates schedule_dict AND sweeps ALL floors (standard + all non-standard) to clear stale per-marker overrides
  // while strictly preserving every marker's unit/override_unit assignment.
  const handleUpdateScheduleEntry = (code: string, patch: Partial<ScheduleEntry>) => {
    const targetNorm = normalizeCode(code);
    if (!targetNorm) return;

    const existingBefore = findScheduleEntry(workspaceRef.current.schedule_dict, code)?.entry;
    const willSyncFloorGroupsCount =
      patch.category !== undefined &&
      patch.quoteAllocations === undefined &&
      patch.floorGroups === undefined &&
      Array.isArray(existingBefore?.floorGroups) &&
      existingBefore.floorGroups.length >= 2
        ? existingBefore.floorGroups.length
        : 0;

    mutateWorkspace((prev) => {
      const found = findScheduleEntry(prev.schedule_dict, code);
      const entryKey = found?.key || targetNorm;
      const existing = found?.entry;

      // Fallback dimensions if a marker existed without a schedule_dict entry
      let fallbackW = 1.0;
      let fallbackH = 2.1;
      if (!existing) {
        const allFls = [prev.standard_floor, ...prev.non_standard_floors];
        outer: for (const fl of allFls) {
          for (const m of fl.markers) {
            if (normalizeCode(m.code) === targetNorm) {
              if (m.width_m) fallbackW = m.width_m;
              if (m.height_m) fallbackH = m.height_m;
              break outer;
            }
          }
        }
      }

      const patchKeys = Object.keys(patch);
      const isOnlyUnreview = patchKeys.length === 1 && patch.reviewed === false;
      const nowIso = new Date().toISOString();

      const nextEntry: ScheduleEntry = {
        code: existing?.code || entryKey,
        label: existing?.label,
        width: existing?.width ?? fallbackW,
        height: existing?.height ?? fallbackH,
        category: existing?.category ?? '落地窗、房間窗',
        need_interior_caulk: existing?.need_interior_caulk ?? false,
        ...existing,
        ...patch,
        ...(isOnlyUnreview ? {} : { edited_at: nowIso }),
        ...(patch.category !== undefined ? { raw_category: undefined } : {}),
      };

      // [Y1] When category actually changes (regardless of whether patch.quoteAllocations is also passed),
      // auto-sync all split floorGroups to the new category so Step 2/3 "套用全案同編號" never leaves stale groups.
      const categoryActuallyChanged =
        patch.category !== undefined &&
        existing !== undefined &&
        patch.category !== existing.category;
      if (patch.category !== undefined && patch.quoteAllocations === undefined) {
        nextEntry.quoteAllocations = buildDefaultAllocationsForCategory(
          nextEntry.category,
          prev.billing_items,
          {
            isWetZone: isScheduleEntryWetZone(nextEntry),
            codePrefix: `alloc_${entryKey}`,
          }
        );
      }
      if (
        categoryActuallyChanged &&
        patch.floorGroups === undefined &&
        Array.isArray(nextEntry.floorGroups) &&
        nextEntry.floorGroups.length >= 2
      ) {
        nextEntry.floorGroups = nextEntry.floorGroups.map((g) => ({
          ...g,
          category: nextEntry.category,
          edited_at: nowIso,
          quoteAllocations: buildDefaultAllocationsForCategory(
            nextEntry.category,
            prev.billing_items,
            {
              isWetZone: isScheduleEntryWetZone({ ...nextEntry, category: nextEntry.category }),
              codePrefix: `alloc_${entryKey}_${g.id}`,
            }
          ),
        }));
      }

      const shouldClearCategoryOv = patch.category !== undefined;
      const shouldClearAllocsOv =
        patch.quoteAllocations !== undefined || patch.category !== undefined;
      const shouldClearInteriorOv =
        patch.need_interior_caulk !== undefined || patch.category !== undefined;

      // Anti-flicker: if user manually edits width/height after previously applying AI dimension, revert decision to pending
      let nextDecisions = prev.ai_audit_decisions;
      if (
        (patch.width !== undefined || patch.height !== undefined) &&
        prev.ai_audit_decisions?.[targetNorm]?.status === 'applied'
      ) {
        const prevDec = prev.ai_audit_decisions[targetNorm];
        const diffW =
          prevDec.appliedWidthM == null || Math.abs(nextEntry.width - prevDec.appliedWidthM) >= 0.005;
        const diffH =
          prevDec.appliedHeightM == null || Math.abs(nextEntry.height - prevDec.appliedHeightM) >= 0.005;
        if (diffW || diffH) {
          nextDecisions = {
            ...prev.ai_audit_decisions,
            [targetNorm]: {
              ...prevDec,
              status: 'pending',
              updatedAt: new Date().toISOString(),
            },
          };
        }
      }

      const syncFloorMarkers = (fl: FloorPlanData): FloorPlanData => {
        if (!shouldClearCategoryOv && !shouldClearAllocsOv && !shouldClearInteriorOv) {
          return fl;
        }
        let floorChanged = false;
        const nextMarkers = fl.markers.map((m) => {
          if (normalizeCode(m.code) !== targetNorm) return m;
          const cleaned = clearMarkerLocalOverrides(m, {
            category: shouldClearCategoryOv,
            allocations: shouldClearAllocsOv,
            interiorCaulk: shouldClearInteriorOv,
          });
          if (cleaned !== m) floorChanged = true;
          return cleaned;
        });
        return floorChanged ? { ...fl, markers: nextMarkers } : fl;
      };

      return withSyncedFloors(
        {
          ...prev,
          last_edited_schedule_row: nextEntry.code,
          schedule_dict: {
            ...prev.schedule_dict,
            [entryKey]: nextEntry,
          },
          ...(nextDecisions !== prev.ai_audit_decisions
            ? { ai_audit_decisions: nextDecisions }
            : {}),
        },
        getStandardFloors(prev).map(syncFloorMarkers),
        prev.non_standard_floors.map(syncFloorMarkers)
      );
    });

    if (willSyncFloorGroupsCount >= 2) {
      showToast(
        'info',
        `已將「${existingBefore?.code || code}」分類同步套用至全部 ${willSyncFloorGroupsCount} 個樓層分組（可按復原退回）`
      );
    }
  };

  const handleApplyAiDimension = (
    code: string,
    widthM: number,
    heightM: number,
    aiWidthM?: number | null,
    aiHeightM?: number | null
  ) => {
    const targetNorm = normalizeCode(code);
    if (!targetNorm) return;
    const w = Math.round(widthM * 100) / 100;
    const h = Math.round(heightM * 100) / 100;
    const nowIso = new Date().toISOString();

    mutateWorkspace((prev) => {
      const found = findScheduleEntry(prev.schedule_dict, code);
      const entryKey = found?.key || targetNorm;
      const existing = found?.entry;
      const nextEntry: ScheduleEntry = {
        code: existing?.code || entryKey,
        label: existing?.label,
        category: existing?.category ?? '落地窗、房間窗',
        need_interior_caulk: existing?.need_interior_caulk ?? false,
        ...existing,
        width: w,
        height: h,
        edited_at: nowIso,
      };
      return {
        ...prev,
        last_edited_schedule_row: nextEntry.code,
        schedule_dict: {
          ...prev.schedule_dict,
          [entryKey]: nextEntry,
        },
        ai_audit_decisions: {
          ...(prev.ai_audit_decisions || {}),
          [targetNorm]: {
            status: 'applied',
            aiWidthM: aiWidthM ?? w,
            aiHeightM: aiHeightM ?? h,
            appliedWidthM: w,
            appliedHeightM: h,
            updatedAt: nowIso,
          },
        },
      };
    });
  };

  const handleSkipAiDimension = (
    code: string,
    aiWidthM?: number | null,
    aiHeightM?: number | null
  ) => {
    const targetNorm = normalizeCode(code);
    if (!targetNorm) return;
    const nowIso = new Date().toISOString();
    mutateWorkspace((prev) => ({
      ...prev,
      ai_audit_decisions: {
        ...(prev.ai_audit_decisions || {}),
        [targetNorm]: {
          status: 'skipped',
          aiWidthM: aiWidthM ?? null,
          aiHeightM: aiHeightM ?? null,
          updatedAt: nowIso,
        },
      },
    }));
  };

  const handleResetAiDimensionDecision = (code: string) => {
    const targetNorm = normalizeCode(code);
    if (!targetNorm) return;
    const nowIso = new Date().toISOString();
    mutateWorkspace((prev) => {
      const cur = prev.ai_audit_decisions?.[targetNorm];
      if (!cur) return prev;
      return {
        ...prev,
        ai_audit_decisions: {
          ...(prev.ai_audit_decisions || {}),
          [targetNorm]: {
            ...cur,
            status: 'pending',
            updatedAt: nowIso,
          },
        },
      };
    });
  };

  const handleDimensionAuditResultChange = (res: DimensionCheckResponse | null) => {
    setDimensionAuditResult(res);
    if (!res) return;

    const newAiDims = new Map<string, { w: number | null; h: number | null }>();
    for (const ent of res.extracted_table_preview || []) {
      const norm = normalizeCode(ent.code);
      if (norm && !newAiDims.has(norm)) {
        newAiDims.set(norm, { w: ent.width_m ?? null, h: ent.height_m ?? null });
      }
    }
    for (const iss of res.issues || []) {
      const norm = normalizeCode(iss.normalized_code || iss.code);
      if (!norm) continue;
      const cand = iss.pdf_candidates?.[0];
      const w = iss.suggested_action?.to_width_m ?? cand?.width_m ?? null;
      const h = iss.suggested_action?.to_height_m ?? cand?.height_m ?? null;
      if (w != null && h != null) {
        newAiDims.set(norm, { w, h });
      } else if (!newAiDims.has(norm)) {
        newAiDims.set(norm, { w: null, h: null });
      }
    }

    const sameDim = (a: number | null | undefined, b: number | null | undefined) => {
      if (a == null && b == null) return true;
      if (a == null || b == null) return false;
      return Math.abs(a - b) < 0.005;
    };

    mutateWorkspace((prev) => {
      const existing = prev.ai_audit_decisions;
      if (!existing || Object.keys(existing).length === 0) return prev;
      let changed = false;
      const next: Record<string, AiAuditDecision> = { ...existing };
      const nowIso = new Date().toISOString();

      for (const [normCode, dec] of Object.entries(existing)) {
        const aiDim = newAiDims.get(normCode);
        if (!aiDim) continue;
        if (dec.status === 'skipped') {
          if (!sameDim(aiDim.w, dec.aiWidthM) || !sameDim(aiDim.h, dec.aiHeightM)) {
            next[normCode] = {
              ...dec,
              status: 'pending',
              aiWidthM: aiDim.w,
              aiHeightM: aiDim.h,
              updatedAt: nowIso,
            };
            changed = true;
          }
        } else if (dec.status === 'applied') {
          if (
            aiDim.w != null &&
            aiDim.h != null &&
            (!sameDim(aiDim.w, dec.appliedWidthM) || !sameDim(aiDim.h, dec.appliedHeightM))
          ) {
            next[normCode] = {
              ...dec,
              status: 'pending',
              aiWidthM: aiDim.w,
              aiHeightM: aiDim.h,
              updatedAt: nowIso,
            };
            changed = true;
          }
        }
      }

      return changed ? { ...prev, ai_audit_decisions: next } : prev;
    });
  };

  const handleToggleHideScheduleCode = (code: string, hide: boolean) => {
    const targetNorm = normalizeCode(code);
    if (!targetNorm) return;
    mutateWorkspace((prev) => {
      const cur = new Set((prev.hidden_schedule_codes || []).map((c) => normalizeCode(c)));
      if (hide) cur.add(targetNorm);
      else cur.delete(targetNorm);
      return {
        ...prev,
        hidden_schedule_codes: Array.from(cur),
      };
    });
    showToast('info', hide ? `已隱藏編號 ${targetNorm}` : `已顯示編號 ${targetNorm}`);
  };

  const handleRestoreAllHiddenScheduleCodes = () => {
    mutateWorkspace((prev) => ({
      ...prev,
      hidden_schedule_codes: [],
    }));
    showToast('success', '已恢復顯示所有隱藏編號');
  };

  const handleUpdateScheduleFloorGroup = (
    code: string,
    groupId: string,
    patch: Partial<Pick<ScheduleFloorGroup, 'label' | 'category' | 'quoteAllocations' | 'reviewed'>>
  ) => {
    const targetNorm = normalizeCode(code);
    if (!targetNorm || !groupId) return;

    mutateWorkspace((prev) => {
      const found = findScheduleEntry(prev.schedule_dict, code);
      if (!found || !Array.isArray(found.entry.floorGroups)) return prev;
      const targetGroup = found.entry.floorGroups.find((g) => g.id === groupId);
      if (!targetGroup) return prev;

      const patchKeys = Object.keys(patch);
      const isOnlyUnreview = patchKeys.length === 1 && patch.reviewed === false;
      const nowIso = new Date().toISOString();

      const nextCategory = patch.category ?? targetGroup.category;
      const nextAllocs =
        patch.quoteAllocations !== undefined
          ? patch.quoteAllocations
          : patch.category !== undefined
            ? buildDefaultAllocationsForCategory(nextCategory, prev.billing_items, {
                isWetZone: isScheduleEntryWetZone({ ...found.entry, category: nextCategory }),
                codePrefix: `alloc_${found.key}_${groupId}`,
              })
            : targetGroup.quoteAllocations;

      const updatedGroup: ScheduleFloorGroup = {
        ...targetGroup,
        ...(patch.label !== undefined ? { label: patch.label } : {}),
        ...(patch.reviewed !== undefined ? { reviewed: patch.reviewed } : {}),
        ...(isOnlyUnreview ? {} : { edited_at: nowIso }),
        category: nextCategory,
        quoteAllocations: nextAllocs,
      };

      const nextFloorGroups = found.entry.floorGroups.map((g) =>
        g.id === groupId ? updatedGroup : g
      );

      const groupFloorIdSet = new Set(targetGroup.floorIds);
      const shouldClearCat = patch.category !== undefined;
      const shouldClearAllocs =
        patch.quoteAllocations !== undefined || patch.category !== undefined;
      const shouldClearInt = patch.category !== undefined;

      const patchFloor = (fl: FloorPlanData): FloorPlanData => {
        if (!groupFloorIdSet.has(fl.id)) return fl;
        if (!shouldClearCat && !shouldClearAllocs && !shouldClearInt) return fl;
        let changed = false;
        const nextMarkers = fl.markers.map((m) => {
          if (normalizeCode(m.code) !== targetNorm) return m;
          const cleaned = clearMarkerLocalOverrides(m, {
            category: shouldClearCat,
            allocations: shouldClearAllocs,
            interiorCaulk: shouldClearInt,
          });
          if (cleaned !== m) changed = true;
          return cleaned;
        });
        return changed ? { ...fl, markers: nextMarkers } : fl;
      };

      return withSyncedFloors(
        {
          ...prev,
          last_edited_schedule_row: `${found.entry.code}::${groupId}`,
          schedule_dict: {
            ...prev.schedule_dict,
            [found.key]: {
              ...found.entry,
              floorGroups: nextFloorGroups,
            },
          },
        },
        getStandardFloors(prev).map(patchFloor),
        prev.non_standard_floors.map(patchFloor)
      );
    });
  };

  const handleSetScheduleFloorGroups = (
    codes: string[],
    groupsSpec: Array<{ id?: string; label: string; floorIds: string[] }>
  ) => {
    const targetNorms = new Set(codes.map((c) => normalizeCode(c)).filter(Boolean));
    if (targetNorms.size === 0) return;

    const validGroups = groupsSpec
      .map((g, idx) => ({
        id: (g.id || '').trim() || `grp_${idx + 1}`,
        label: g.label.trim() || `分組 ${idx + 1}`,
        floorIds: Array.from(new Set(g.floorIds.filter(Boolean))),
      }))
      .filter((g) => g.floorIds.length > 0);

    const isMerge = validGroups.length < 2;
    let affectedCount = 0;

    mutateWorkspace((prev) => {
      const nextDict = { ...prev.schedule_dict };
      const nowTs = Date.now();
      const nowIso = new Date(nowTs).toISOString();
      const updatedNorms = new Set<string>();
      const floorsToClear = new Set<string>();
      let firstAffectedRowId: string | undefined;

      for (const [key, entry] of Object.entries(nextDict)) {
        const norm = normalizeCode(entry?.code || key);
        if (!entry || !targetNorms.has(norm)) continue;
        updatedNorms.add(norm);

        if (isMerge) {
          const primaryGroup = entry.floorGroups?.[0];
          const merged: ScheduleEntry = {
            ...entry,
            edited_at: nowIso,
            ...(primaryGroup
              ? {
                  category: primaryGroup.category,
                  quoteAllocations: structuredClone(primaryGroup.quoteAllocations),
                }
              : {}),
          };
          delete merged.floorGroups;
          nextDict[key] = merged;
          if (!firstAffectedRowId) firstAffectedRowId = entry.code;
        } else {
          const prevById = new Map((entry.floorGroups || []).map((g) => [g.id, g]));
          const nextGroups: ScheduleFloorGroup[] = validGroups.map((spec, idx) => {
            const existing = prevById.get(spec.id);
            for (const fid of spec.floorIds) floorsToClear.add(fid);
            if (existing) {
              return {
                ...existing,
                label: spec.label,
                floorIds: spec.floorIds,
                edited_at: nowIso,
              };
            }
            const clonedAllocs = (entry.quoteAllocations || []).map((a, aIdx) => ({
              ...a,
              id: `alloc_${key}_${spec.id}_${nowTs}_${idx}_${aIdx}`,
            }));
            return {
              id: `${spec.id}_${nowTs.toString(36).slice(-4)}`,
              label: spec.label,
              floorIds: spec.floorIds,
              category: entry.category,
              quoteAllocations: clonedAllocs,
              edited_at: nowIso,
            };
          });
          nextDict[key] = { ...entry, floorGroups: nextGroups, edited_at: nowIso };
          if (!firstAffectedRowId && nextGroups[0]) {
            firstAffectedRowId = `${entry.code}::${nextGroups[0].id}`;
          }
        }
      }

      if (updatedNorms.size === 0) return prev;
      affectedCount = updatedNorms.size;

      const patchFloor = (fl: FloorPlanData): FloorPlanData => {
        if (!isMerge && !floorsToClear.has(fl.id)) return fl;
        let changed = false;
        const nextMarkers = fl.markers.map((m) => {
          if (!updatedNorms.has(normalizeCode(m.code))) return m;
          const cleaned = clearMarkerLocalOverrides(m, {
            category: false,
            allocations: true,
            interiorCaulk: false,
          });
          if (cleaned !== m) changed = true;
          return cleaned;
        });
        return changed ? { ...fl, markers: nextMarkers } : fl;
      };

      return withSyncedFloors(
        {
          ...prev,
          schedule_dict: nextDict,
          ...(firstAffectedRowId ? { last_edited_schedule_row: firstAffectedRowId } : {}),
        },
        getStandardFloors(prev).map(patchFloor),
        prev.non_standard_floors.map(patchFloor)
      );
    });

    if (affectedCount > 0) {
      showToast(
        'success',
        isMerge
          ? `✓ 已將 ${affectedCount} 筆編號合併回單列`
          : `✓ 已將 ${affectedCount} 筆編號依樓層拆分為 ${validGroups.length} 組（可按「復原」退回）`
      );
    }
  };

  const handleBatchUpdateScheduleEntries = (
    targets: Array<{ code: string; groupId?: string }>,
    action:
      | { kind: 'append_allocs'; allocations: QuoteAllocation[] }
      | { kind: 'replace_allocs'; allocations: QuoteAllocation[] }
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
  ) => {
    if (targets.length === 0) return;
    let affectedCount = 0;

    mutateWorkspace((prev) => {
      const nextDict = { ...prev.schedule_dict };
      const nowTs = Date.now();
      const nowIso = new Date(nowTs).toISOString();
      const unsplitClearNorms = new Set<string>();
      const groupClearPairs: Array<{ norm: string; floorIds: Set<string> }> = [];
      let localAffected = 0;
      let lastAffectedRowId: string | undefined;

      const removeIdSet =
        action.kind === 'remove_allocs' ? new Set(action.quoteItemIds) : null;

      const applyAllocsAction = (
        curList: QuoteAllocation[],
        prefix: string
      ): { changed: boolean; next: QuoteAllocation[] } => {
        if (action.kind === 'append_allocs') {
          const cur = [...curList];
          const existingPairs = new Set(
            cur.map((a) => `${a.quoteItemId}||${a.perimeterMode}`)
          );
          let added = false;
          action.allocations.forEach((a, idx) => {
            const pairKey = `${a.quoteItemId}||${a.perimeterMode}`;
            if (!existingPairs.has(pairKey)) {
              existingPairs.add(pairKey);
              cur.push({ ...a, id: `${prefix}_${nowTs}_${idx}` });
              added = true;
            }
          });
          return { changed: added, next: cur };
        }
        if (action.kind === 'replace_allocs') {
          return {
            changed: true,
            next: action.allocations.map((a, idx) => ({
              ...a,
              id: `${prefix}_${nowTs}_${idx}`,
            })),
          };
        }
        if (action.kind === 'remove_allocs' && removeIdSet) {
          const next = curList.filter((a) => !removeIdSet.has(a.quoteItemId));
          return { changed: next.length !== curList.length, next };
        }
        if (action.kind === 'swap_allocs') {
          let swapped = false;
          const seenPairs = new Set<string>();
          const next: QuoteAllocation[] = [];
          curList.forEach((a, idx) => {
            const isMatch = a.quoteItemId === action.fromQuoteItemId;
            if (isMatch) swapped = true;
            const candidate: QuoteAllocation = isMatch
              ? {
                  ...a,
                  id: `${prefix}_${nowTs}_${idx}`,
                  quoteItemId: action.toQuoteItemId,
                  quoteItemName: action.toQuoteItemName,
                  ...(action.overrideMultiplier != null
                    ? { multiplier: action.overrideMultiplier }
                    : {}),
                }
              : a;
            const pairKey = `${candidate.quoteItemId}||${candidate.perimeterMode}`;
            if (!seenPairs.has(pairKey)) {
              seenPairs.add(pairKey);
              next.push(candidate);
            }
          });
          return { changed: swapped, next };
        }
        return { changed: false, next: curList };
      };

      const shouldClearOverrides = action.kind !== 'set_reviewed';
      const stampEdited = !(action.kind === 'set_reviewed' && !action.reviewed);

      const seenTargetKeys = new Set<string>();
      for (const tgt of targets) {
        const norm = normalizeCode(tgt.code);
        if (!norm) continue;
        const tKey = `${norm}||${tgt.groupId || ''}`;
        if (seenTargetKeys.has(tKey)) continue;
        seenTargetKeys.add(tKey);

        const found = findScheduleEntry(nextDict, tgt.code);
        if (!found) continue;
        const { key, entry } = found;

        if (tgt.groupId && Array.isArray(entry.floorGroups)) {
          const grp = entry.floorGroups.find((g) => g.id === tgt.groupId);
          if (!grp) continue;

          let nextGrp: ScheduleFloorGroup | null = null;
          if (action.kind === 'set_reviewed') {
            nextGrp = {
              ...grp,
              reviewed: action.reviewed,
              ...(stampEdited ? { edited_at: nowIso } : {}),
            };
          } else if (action.kind === 'set_category') {
            nextGrp = {
              ...grp,
              category: action.category,
              edited_at: nowIso,
              quoteAllocations: buildDefaultAllocationsForCategory(
                action.category,
                prev.billing_items,
                {
                  isWetZone: isScheduleEntryWetZone({ ...entry, category: action.category }),
                  codePrefix: `alloc_${key}_${grp.id}`,
                }
              ),
            };
          } else {
            const res = applyAllocsAction(
              grp.quoteAllocations || [],
              `alloc_${key}_${grp.id}`
            );
            if (!res.changed) continue;
            nextGrp = {
              ...grp,
              edited_at: nowIso,
              quoteAllocations: res.next,
            };
          }

          localAffected += 1;
          lastAffectedRowId = `${entry.code}::${grp.id}`;
          if (shouldClearOverrides) {
            groupClearPairs.push({ norm, floorIds: new Set(grp.floorIds) });
          }

          nextDict[key] = {
            ...entry,
            floorGroups: entry.floorGroups.map((g) => (g.id === grp.id ? nextGrp! : g)),
          };
        } else {
          let nextEntry: ScheduleEntry | null = null;
          if (action.kind === 'set_reviewed') {
            nextEntry = {
              ...entry,
              reviewed: action.reviewed,
              ...(stampEdited ? { edited_at: nowIso } : {}),
            };
          } else if (action.kind === 'set_category') {
            const catEntry: ScheduleEntry = {
              ...entry,
              category: action.category,
              raw_category: undefined,
              edited_at: nowIso,
            };
            catEntry.quoteAllocations = buildDefaultAllocationsForCategory(
              action.category,
              prev.billing_items,
              {
                isWetZone: isScheduleEntryWetZone(catEntry),
                codePrefix: `alloc_${key}`,
              }
            );
            nextEntry = catEntry;
          } else {
            const res = applyAllocsAction(
              Array.isArray(entry.quoteAllocations) ? entry.quoteAllocations : [],
              `alloc_${key}`
            );
            if (!res.changed) continue;
            nextEntry = {
              ...entry,
              edited_at: nowIso,
              quoteAllocations: res.next,
            };
          }

          localAffected += 1;
          lastAffectedRowId = entry.code;
          if (shouldClearOverrides) {
            unsplitClearNorms.add(norm);
          }
          nextDict[key] = nextEntry;
        }
      }

      if (localAffected === 0) return prev;
      affectedCount = localAffected;

      if (!shouldClearOverrides) {
        return {
          ...prev,
          schedule_dict: nextDict,
          ...(lastAffectedRowId ? { last_edited_schedule_row: lastAffectedRowId } : {}),
        };
      }

      const clearCategoryOv = action.kind === 'set_category';
      const clearInteriorOv = action.kind === 'set_category';
      const patchFloor = (fl: FloorPlanData): FloorPlanData => {
        let changed = false;
        const nextMarkers = fl.markers.map((m) => {
          const mNorm = normalizeCode(m.code);
          const matchUnsplit = unsplitClearNorms.has(mNorm);
          const matchGroup =
            !matchUnsplit &&
            groupClearPairs.some((gp) => gp.norm === mNorm && gp.floorIds.has(fl.id));
          if (!matchUnsplit && !matchGroup) return m;
          const cleaned = clearMarkerLocalOverrides(m, {
            category: clearCategoryOv,
            allocations: true,
            interiorCaulk: clearInteriorOv,
          });
          if (cleaned !== m) changed = true;
          return cleaned;
        });
        return changed ? { ...fl, markers: nextMarkers } : fl;
      };

      return withSyncedFloors(
        {
          ...prev,
          schedule_dict: nextDict,
          ...(lastAffectedRowId ? { last_edited_schedule_row: lastAffectedRowId } : {}),
        },
        getStandardFloors(prev).map(patchFloor),
        prev.non_standard_floors.map(patchFloor)
      );
    });

    if (affectedCount > 0) {
      const label =
        action.kind === 'append_allocs'
          ? '追加請款品項'
          : action.kind === 'replace_allocs'
            ? '覆蓋請款品項'
            : action.kind === 'remove_allocs'
              ? '移除請款品項'
              : action.kind === 'swap_allocs'
                ? '替換請款品項'
                : action.kind === 'set_reviewed'
                  ? action.reviewed
                    ? '標記為已確認'
                    : '取消已確認'
                  : `變更分類為「${action.category}」`;
      showToast('success', `✓ 已批次${label}（共 ${affectedCount} 列，可按「復原」一次退回）`);
    } else if (action.kind === 'remove_allocs' || action.kind === 'swap_allocs') {
      showToast('info', '所選列中沒有符合要移除／替換的原品項，未更動任何資料');
    }
  };

  const handleBatchHideScheduleCodes = (codes: string[], hide: boolean) => {
    const targetNorms = codes.map((c) => normalizeCode(c)).filter(Boolean);
    if (targetNorms.length === 0) return;
    mutateWorkspace((prev) => {
      const cur = new Set((prev.hidden_schedule_codes || []).map((c) => normalizeCode(c)));
      for (const norm of targetNorms) {
        if (hide) cur.add(norm);
        else cur.delete(norm);
      }
      return { ...prev, hidden_schedule_codes: Array.from(cur) };
    });
    showToast(
      'info',
      hide
        ? `已批次隱藏 ${targetNorms.length} 項編號（可按「復原」或從「已隱藏」恢復）`
        : `已批次恢復顯示 ${targetNorms.length} 項編號`
    );
  };

  const handleBatchDeleteScheduleEntries = (codes: string[]) => {
    const targetNorms = new Set(codes.map((c) => normalizeCode(c)).filter(Boolean));
    if (targetNorms.size === 0) return;
    mutateWorkspace((prev) => {
      const nextDict = { ...prev.schedule_dict };
      for (const [k, v] of Object.entries(nextDict)) {
        if (targetNorms.has(normalizeCode(k)) || (v && targetNorms.has(normalizeCode(v.code)))) {
          delete nextDict[k];
        }
      }

      const nextHidden = (prev.hidden_schedule_codes || []).filter(
        (c) => !targetNorms.has(normalizeCode(c))
      );

      let nextDecisions = prev.ai_audit_decisions;
      if (nextDecisions) {
        let decChanged = false;
        const copyDec = { ...nextDecisions };
        for (const norm of targetNorms) {
          if (copyDec[norm]) {
            delete copyDec[norm];
            decChanged = true;
          }
        }
        if (decChanged) nextDecisions = copyDec;
      }

      const stripFloorMarkers = (fl: FloorPlanData): FloorPlanData => {
        const removedKeys: string[] = [];
        const remaining = fl.markers.filter((m) => {
          if (targetNorms.has(normalizeCode(m.code))) {
            removedKeys.push(
              `${normalizeCode(m.code)}@${Math.round(Number(m.x) || 0)},${Math.round(Number(m.y) || 0)}`
            );
            return false;
          }
          return true;
        });
        if (removedKeys.length === 0) return fl;
        const nextDeletedKeys = Array.from(
          new Set([...(fl.deleted_marker_keys || []), ...removedKeys])
        );
        return {
          ...fl,
          markers: remaining,
          deleted_marker_keys: nextDeletedKeys,
        };
      };

      const nextStdFloors = getStandardFloors(prev).map(stripFloorMarkers);
      const nextNonStdFloors = prev.non_standard_floors.map(stripFloorMarkers);

      return withSyncedFloors(
        {
          ...prev,
          schedule_dict: nextDict,
          hidden_schedule_codes: nextHidden,
          ...(nextDecisions !== prev.ai_audit_decisions
            ? { ai_audit_decisions: nextDecisions }
            : {}),
        },
        nextStdFloors,
        nextNonStdFloors
      );
    });
    showToast('info', `已批次刪除 ${targetNorms.size} 項門窗編號（可按「復原」一次退回）`);
  };

  const handleDeleteScheduleEntry = (code: string) => {
    const targetNorm = normalizeCode(code);
    if (!targetNorm) return;
    mutateWorkspace((prev) => {
      const nextDict = { ...prev.schedule_dict };
      for (const [k, v] of Object.entries(nextDict)) {
        if (normalizeCode(k) === targetNorm || (v && normalizeCode(v.code) === targetNorm)) {
          delete nextDict[k];
        }
      }

      const nextHidden = (prev.hidden_schedule_codes || []).filter(
        (c) => normalizeCode(c) !== targetNorm
      );

      let nextDecisions = prev.ai_audit_decisions;
      if (nextDecisions && nextDecisions[targetNorm]) {
        nextDecisions = { ...nextDecisions };
        delete nextDecisions[targetNorm];
      }

      const stripFloorMarkers = (fl: FloorPlanData): FloorPlanData => {
        const removedKeys: string[] = [];
        const remaining = fl.markers.filter((m) => {
          if (normalizeCode(m.code) === targetNorm) {
            removedKeys.push(
              `${targetNorm}@${Math.round(m.x)},${Math.round(m.y)}`,
              `id:${m.id}`
            );
            return false;
          }
          return true;
        });
        if (removedKeys.length === 0) return fl;
        return {
          ...fl,
          markers: remaining,
          deleted_marker_keys: Array.from(
            new Set([...(fl.deleted_marker_keys || []), ...removedKeys])
          ),
        };
      };

      return withSyncedFloors(
        {
          ...prev,
          schedule_dict: nextDict,
          hidden_schedule_codes: nextHidden,
          ai_audit_decisions: nextDecisions,
        },
        getStandardFloors(prev).map(stripFloorMarkers),
        prev.non_standard_floors.map(stripFloorMarkers)
      );
    });
    showToast('info', `已刪除編號 ${targetNorm} 並清理平面圖殘留標點`);
  };

  const handleCleanupSuffixedCodes = (
    plan: Array<{ fromCode: string; toCode: string; action: 'merge' | 'rename' }>
  ) => {
    if (!plan || plan.length === 0) return;
    const renameMap = new Map<string, string>();
    for (const item of plan) {
      const fromNorm = normalizeCode(item.fromCode);
      if (fromNorm) renameMap.set(fromNorm, item.toCode);
    }

    mutateWorkspace((prev) => {
      const nextDict = { ...prev.schedule_dict };
      for (const item of plan) {
        const fromFound = findScheduleEntry(nextDict, item.fromCode);
        if (!fromFound) continue;
        if (item.action === 'rename') {
          const existingTo = findScheduleEntry(nextDict, item.toCode);
          if (!existingTo) {
            nextDict[item.toCode] = {
              ...fromFound.entry,
              code: item.toCode,
            };
          }
        }
        delete nextDict[fromFound.key];
      }

      const rewriteFloorMarkers = (fl: FloorPlanData): FloorPlanData => {
        let changed = false;
        const nextMarkers = fl.markers.map((m) => {
          const mapped = renameMap.get(normalizeCode(m.code));
          if (!mapped || mapped === m.code) return m;
          changed = true;
          return { ...m, code: mapped };
        });
        return changed ? { ...fl, markers: nextMarkers } : fl;
      };

      const nextHidden = Array.from(
        new Set(
          (prev.hidden_schedule_codes || []).map((c) => {
            const mapped = renameMap.get(normalizeCode(c));
            return mapped ? normalizeCode(mapped) : normalizeCode(c);
          })
        )
      ).filter(Boolean);

      let nextDecisions = prev.ai_audit_decisions;
      if (nextDecisions) {
        const decCopy = { ...nextDecisions };
        let decChanged = false;
        for (const [fromNorm, toCode] of renameMap.entries()) {
          const toNorm = normalizeCode(toCode);
          if (decCopy[fromNorm]) {
            if (!decCopy[toNorm]) decCopy[toNorm] = decCopy[fromNorm];
            delete decCopy[fromNorm];
            decChanged = true;
          }
        }
        if (decChanged) nextDecisions = decCopy;
      }

      return withSyncedFloors(
        {
          ...prev,
          schedule_dict: nextDict,
          hidden_schedule_codes: nextHidden,
          ...(nextDecisions ? { ai_audit_decisions: nextDecisions } : {}),
        },
        getStandardFloors(prev).map(rewriteFloorMarkers),
        prev.non_standard_floors.map(rewriteFloorMarkers)
      );
    });

    showToast(
      'success',
      `🧹 已清理並合併 ${plan.length} 筆冗長門窗編號，全案已即時重算（可按右上角復原）`
    );
  };

  const handleAddScheduleEntry = (entry: ScheduleEntry) => {
    mutateWorkspace((prev) => {
      const enrichedEntry: ScheduleEntry =
        Array.isArray(entry.quoteAllocations) && entry.quoteAllocations.length > 0
          ? entry
          : {
              ...entry,
              quoteAllocations: buildDefaultAllocationsForCategory(
                entry.category,
                prev.billing_items,
                {
                  isWetZone: isScheduleEntryWetZone(entry),
                  codePrefix: `alloc_${entry.code}`,
                }
              ),
            };
      return {
        ...prev,
        schedule_dict: {
          ...prev.schedule_dict,
          [enrichedEntry.code]: enrichedEntry,
        },
      };
    });
    showToast('success', `已新增門窗編號 ${entry.code}`);
  };

  const handleRestoreStampSnapshot = (snap: {
    schedule_dict: Record<string, ScheduleEntry>;
    standard_floor: FloorPlanData;
    standard_floors?: FloorPlanData[];
    non_standard_floors: FloorPlanData[];
  }) => {
    mutateWorkspace((prev) =>
      withSyncedFloors(
        {
          ...prev,
          schedule_dict: snap.schedule_dict,
        },
        snap.standard_floors && snap.standard_floors.length > 0
          ? snap.standard_floors
          : [snap.standard_floor],
        snap.non_standard_floors
      )
    );
  };

  // Multi-floor & standard-floor handlers
  const handleUpdateFloorById = (
    floorId: string,
    updater: (prev: FloorPlanData) => FloorPlanData
  ) => {
    mutateWorkspace((prev) => {
      const stdFls = getStandardFloors(prev);
      const inStd = stdFls.some((f) => f.id === floorId);
      if (inStd) {
        const nextStdFls = stdFls.map((fl) => {
          if (fl.id !== floorId) return fl;
          const nextStd = updater(fl);
          const markersChanged = nextStd.markers !== fl.markers;
          const nextVersion = markersChanged
            ? Math.max(Date.now(), getStandardFloorVersion(fl) + 1)
            : nextStd.standard_updated_at;
          return nextVersion !== undefined
            ? { ...nextStd, standard_updated_at: nextVersion }
            : nextStd;
        });
        return withSyncedFloors(prev, nextStdFls, prev.non_standard_floors);
      }
      return withSyncedFloors(
        prev,
        stdFls,
        prev.non_standard_floors.map((fl) => (fl.id === floorId ? updater(fl) : fl))
      );
    });
  };

  const handleUpdateStandardFloor = (updater: (prev: FloorPlanData) => FloorPlanData) => {
    const targetId = activeStandardFloor?.id;
    if (!targetId) return;
    handleUpdateFloorById(targetId, updater);
  };

  const handleApplyPdfBasemap = (layers: CadLayer[]) => {
    const sf = activeStandardFloor;
    if (!sf) return;
    setPdfBackup((prev) => prev ?? { cadLayers: sf.cadLayers, hiddenLayers: sf.hiddenLayers });
    handleUpdateFloorById(sf.id, (f) => ({ ...f, cadLayers: layers, hiddenLayers: [] }));
    showToast(
      'success',
      `已替換標準層底圖（${layers.length} 個圖層），標點與報價未變動。請肉眼確認沒跑位後再「儲存至雲端」`
    );
  };

  const handleRestorePdfBasemap = () => {
    if (!pdfBackup || !activeStandardFloor) return;
    const snap = pdfBackup;
    handleUpdateFloorById(activeStandardFloor.id, (f) => ({
      ...f,
      cadLayers: snap.cadLayers,
      hiddenLayers: snap.hiddenLayers,
    }));
    setPdfBackup(null);
    showToast('info', '已還原為替換前的底圖');
  };

  const handleUpdateNonStandardFloor = (
    floorId: string,
    updater: (prev: FloorPlanData) => FloorPlanData
  ) => {
    handleUpdateFloorById(floorId, updater);
  };

  const handleChangeFloorRole = (floorId: string, role: FloorRole) => {
    mutateWorkspace((prev) => {
      const stdFls = getStandardFloors(prev);
      const nonStdFls = prev.non_standard_floors;
      const target =
        stdFls.find((f) => f.id === floorId) ?? nonStdFls.find((f) => f.id === floorId);
      if (!target) return prev;

      if (role === 'excluded') {
        const nextStd = stdFls.map((f) =>
          f.id === floorId ? { ...f, enabled: false } : f
        );
        const nextNonStd = nonStdFls.map((f) =>
          f.id === floorId ? { ...f, enabled: false } : f
        );
        return withSyncedFloors(prev, nextStd, nextNonStd);
      }

      if (role === 'standard') {
        const updated: FloorPlanData = {
          ...target,
          is_standard: true,
          enabled: true,
          is_duplicate_standard: false,
          multiplier: Math.max(1, target.multiplier || 1),
        };
        const alreadyInStd = stdFls.some((f) => f.id === floorId);
        const nextStd = alreadyInStd
          ? stdFls.map((f) => (f.id === floorId ? updated : f))
          : [...stdFls, updated];
        const nextNonStd = nonStdFls.filter((f) => f.id !== floorId);
        return withSyncedFloors(prev, nextStd, nextNonStd);
      }

      // role === 'non_standard'
      const updated: FloorPlanData = {
        ...target,
        is_standard: false,
        enabled: true,
        multiplier: Math.max(1, target.multiplier || 1),
      };
      const alreadyInNonStd = nonStdFls.some((f) => f.id === floorId);
      const nextStd = stdFls.filter((f) => f.id !== floorId);
      const nextNonStd = alreadyInNonStd
        ? nonStdFls.map((f) => (f.id === floorId ? updated : f))
        : [updated, ...nonStdFls];
      return withSyncedFloors(prev, nextStd, nextNonStd);
    });
  };

  const handleChangeFloorMultiplier = (floorId: string, multiplier: number) => {
    const cleanMult = Math.max(1, Math.round(multiplier));
    handleUpdateFloorById(floorId, (prev) => ({
      ...prev,
      multiplier: cleanMult,
    }));
  };

  const handleCloneFloor = (floorId: string) => {
    const allFls = allWorkspaceFloors;
    const source = allFls.find((f) => f.id === floorId);
    if (!source) return;

    const cloned = cloneFloorPlan(
      source,
      allFls.map((f) => f.name)
    );

    mutateWorkspace((prev) => {
      const stdFls = getStandardFloors(prev);
      const nonStdFls = prev.non_standard_floors;

      // [Y2] Join the cloned floor into every schedule floorGroup containing the source floor
      let scheduleChanged = false;
      const nextSchedule: Record<string, ScheduleEntry> = {};
      for (const [k, entry] of Object.entries(prev.schedule_dict)) {
        if (Array.isArray(entry.floorGroups) && entry.floorGroups.length > 0) {
          let entryChanged = false;
          const nextGroups = entry.floorGroups.map((g) => {
            if (Array.isArray(g.floorIds) && g.floorIds.includes(floorId) && !g.floorIds.includes(cloned.id)) {
              entryChanged = true;
              return { ...g, floorIds: [...g.floorIds, cloned.id] };
            }
            return g;
          });
          if (entryChanged) {
            scheduleChanged = true;
            nextSchedule[k] = { ...entry, floorGroups: nextGroups };
            continue;
          }
        }
        nextSchedule[k] = entry;
      }
      const baseWs = scheduleChanged ? { ...prev, schedule_dict: nextSchedule } : prev;

      if (source.is_standard) {
        const idx = stdFls.findIndex((f) => f.id === floorId);
        const nextStd = [...stdFls];
        nextStd.splice(idx >= 0 ? idx + 1 : nextStd.length, 0, cloned);
        return withSyncedFloors(baseWs, nextStd, nonStdFls);
      }
      const idx = nonStdFls.findIndex((f) => f.id === floorId);
      const nextNonStd = [...nonStdFls];
      nextNonStd.splice(idx >= 0 ? idx + 1 : nextNonStd.length, 0, cloned);
      return withSyncedFloors(baseWs, stdFls, nextNonStd);
    });

    const effectiveProjectKey =
      workspace.project_id?.trim() || workspace.project_name?.trim() || 'default_project';
    void getFloorPdfBasemap(effectiveProjectKey, source.id)
      .then((rec) => {
        if (!rec) return;
        return saveFloorPdfBasemap({
          ...rec,
          key: makeBasemapKey(effectiveProjectKey, cloned.id),
          projectId: effectiveProjectKey,
          floorId: cloned.id,
          updatedAt: Date.now(),
        });
      })
      .catch(() => {});

    if (cloned.is_standard && cloned.enabled) {
      setActiveStandardFloorId(cloned.id);
    }
    showToast(
      'success',
      `✓ 已複製「${source.name}」為「${cloned.name}」（層數預設 1 層，含完整分戶、點位、算式與底圖參照）`
    );
  };

  const handleDeleteAnyFloor = (floorId: string) => {
    const allFls = allWorkspaceFloors;
    if (allFls.length <= 1) {
      showToast('error', '至少須保留 1 張樓層平面圖');
      return;
    }
    const target = allFls.find((f) => f.id === floorId);
    if (!target) return;
    mutateWorkspace((prev) =>
      withSyncedFloors(
        prev,
        getStandardFloors(prev).filter((f) => f.id !== floorId),
        prev.non_standard_floors.filter((f) => f.id !== floorId)
      )
    );
    if (inspectFloorId === floorId) setInspectFloorId(null);
    if (activeStandardFloorId === floorId) setActiveStandardFloorId(null);
    showToast('success', `🗑️ 已移除平面圖「${target.name}」並重算全案數量`);
  };

  const handleToggleWorkflowStep = (stepKey: WorkflowStepKey) => {
    const curProgress = normalizeWorkflowProgress(workspaceRef.current.workflowProgress);
    const nextProgress = {
      ...curProgress,
      [stepKey]: !curProgress[stepKey],
    };
    mutateWorkspace((prev) => ({
      ...prev,
      workflowProgress: nextProgress,
    }));
    if (!isDemoMode && workspaceRef.current.project_name) {
      const cnt = countCompletedWorkflowSteps(nextProgress);
      saveProjectWorkflowCount(workspaceRef.current.project_name, cnt);
      setWorkflowProgressMeta((prev) => ({
        ...prev,
        [workspaceRef.current.project_name]: cnt,
      }));
    }
  };

  const handleRenameFloor = (floorId: string, nextName: string) => {
    const clean = nextName.trim();
    if (!clean) return;
    handleUpdateFloorById(floorId, (fl) => ({ ...fl, name: clean }));
    showToast('success', `✓ 已將樓層重新命名為「${clean}」`);
  };

  const handleToggleSubStandardFloor = (floorId: string) => {
    const target = workspace.non_standard_floors.find((fl) => fl.id === floorId);
    if (!target) return;
    const nextVal = !target.is_sub_standard;
    mutateWorkspace((prev) => ({
      ...prev,
      non_standard_floors: prev.non_standard_floors.map((fl) =>
        fl.id === floorId ? { ...fl, is_sub_standard: nextVal } : fl
      ),
    }));
    showToast(
      'info',
      nextVal
        ? `已將「${target.name}」標記為次標準層（可進入 2D 圖與標準層對齊）`
        : `已取消「${target.name}」的次標準層標記`
    );
  };

  const handleGeneratePreReviewBundle = async (floorIds?: string[]) => {
    const baseUrl = normalizeBaseUrl(gasConfig.engineUrl || LOCAL_ENGINE_BASE_URL);
    if (!baseUrl) {
      showToast('error', '尚未設定電腦轉檔引擎網址，請先於「⚙️ 設定」確認連線。');
      return;
    }
    setPreReviewGenerating(true);
    try {
      const payload = buildGasSavePayload(workspaceRef.current, computed);
      const res = await generatePreReviewBundleViaEngine(
        baseUrl,
        gasConfig.secret || '',
        workspaceRef.current.project_id || workspaceRef.current.project_name,
        payload,
        floorIds
      );
      setPreReviewBundleMeta(res.bundle);
      showToast(
        'success',
        `✓ 已產出 AI 預審包（${res.bundle.floor_images.length} 張代表圖），請在 Antigravity 輸入「幫我 AI 預審這個案場」`
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '產生 AI 預審包失敗');
    } finally {
      setPreReviewGenerating(false);
    }
  };

  const refreshPreReviewMemory = async () => {
    const baseUrl = normalizeBaseUrl(gasConfig.engineUrl || LOCAL_ENGINE_BASE_URL);
    if (!baseUrl || !isEngineOnline) return;
    setPreReviewMemoryBusy(true);
    try {
      const tplId = workspaceRef.current.active_quote_template_id ?? null;
      const res = await getPreReviewMemoryViaEngine(baseUrl, gasConfig.secret || '', tplId);
      const merged: ReviewMemoryRule[] = [...(res.global_rules || [])];
      if (tplId && res.template_rules?.[tplId]) {
        merged.push(...res.template_rules[tplId]);
      } else if (!tplId && res.template_rules) {
        Object.values(res.template_rules).forEach((arr) => merged.push(...arr));
      }
      setPreReviewMemoryRules(merged);
    } catch {
      // silent fallback
    } finally {
      setPreReviewMemoryBusy(false);
    }
  };

  useEffect(() => {
    if (!showPreReviewPage || !isEngineOnline) return;
    void refreshPreReviewMemory();
    const checkBundleStatus = async () => {
      const now = Date.now();
      if (now - lastPreReviewPollAtRef.current < 5000) return;
      lastPreReviewPollAtRef.current = now;
      const baseUrl = normalizeBaseUrl(gasConfig.engineUrl || LOCAL_ENGINE_BASE_URL);
      const pid = workspaceRef.current.project_id || workspaceRef.current.project_name;
      if (!baseUrl || !pid) return;
      try {
        const res = await getPreReviewStatusViaEngine(baseUrl, gasConfig.secret || '', pid);
        setPreReviewBundleMeta((prev) => {
          const report = workspaceRef.current.ai_pre_review_report;
          const next = res.bundle;
          const isDifferentFromReport = next.has_adjustments
            ? !report
              ? true
              : next.adjustments_hash && report.adjustments_hash
                ? next.adjustments_hash !== report.adjustments_hash
                : next.adjustments_generated_at && report.generated_at
                  ? next.adjustments_generated_at !== report.generated_at
                  : false
            : false;
          const isNewSincePrev =
            !prev?.has_adjustments ||
            (Boolean(next.adjustments_hash) && next.adjustments_hash !== prev.adjustments_hash);
          if (isDifferentFromReport && isNewSincePrev) {
            showToast('info', '✨ 已偵測到新的 ai_adjustments.json，可點擊「載入並套用新預審結果 ★」');
          }
          return next;
        });
      } catch {
        // bundle may not exist yet
      }
    };
    const onFocus = () => void checkBundleStatus();
    const onVis = () => {
      if (document.visibilityState === 'visible') void checkBundleStatus();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVis);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showPreReviewPage, isEngineOnline, workspace.active_quote_template_id]);

  const sendPreReviewFeedbackBestEffort = (params: {
    action: 'revert' | 'dismiss';
    item_scope: string;
    code?: string | null;
    field: string;
    ai_value?: unknown;
    user_value?: unknown;
    note?: string;
  }) => {
    const baseUrl = normalizeBaseUrl(gasConfig.engineUrl || LOCAL_ENGINE_BASE_URL);
    if (!baseUrl || !isEngineOnline) return;
    const tplId = workspaceRef.current.active_quote_template_id ?? null;
    void recordPreReviewFeedbackViaEngine(baseUrl, gasConfig.secret || '', {
      scope: tplId ? 'template' : 'global',
      template_id: tplId,
      action: params.action,
      item_scope: params.item_scope,
      code: params.code ?? null,
      field: params.field,
      ai_value: params.ai_value,
      user_value: params.user_value,
      note: params.note || '',
      project_name: workspaceRef.current.project_name,
    })
      .then((res) => {
        if (res?.rule) {
          setPreReviewMemoryRules((prev) => [...prev, res.rule]);
        }
      })
      .catch(() => {});
  };

  const handleDeletePreReviewMemoryRule = async (ruleId: string) => {
    const baseUrl = normalizeBaseUrl(gasConfig.engineUrl || LOCAL_ENGINE_BASE_URL);
    if (!baseUrl || !isEngineOnline) return;
    try {
      await deletePreReviewMemoryViaEngine(baseUrl, gasConfig.secret || '', ruleId);
      setPreReviewMemoryRules((prev) => prev.filter((r) => r.id !== ruleId));
      showToast('info', '已刪除該條習慣記憶規則');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '刪除記憶規則失敗');
    }
  };

  const resyncPreReviewAllocations = (
    adapted: WorkspaceState,
    beforeWs: WorkspaceState
  ): WorkspaceState => {
    const report = adapted.ai_pre_review_report;
    if (!report || !report.applied_changes.length) return adapted;
    let nextSchedule = { ...adapted.schedule_dict };
    const prevStdMap = new Map(getStandardFloors(beforeWs).map((f) => [f.id, f]));
    const prevNonStdMap = new Map(beforeWs.non_standard_floors.map((f) => [f.id, f]));
    const nextStd = getStandardFloors(adapted).map((f) => ({ ...f, markers: [...f.markers] }));
    const nextNonStd = adapted.non_standard_floors.map((f) => ({ ...f, markers: [...f.markers] }));

    const nextApplied = report.applied_changes.map((chg) => {
      if (chg.reverted) return chg;
      if (chg.scope === 'schedule' && chg.field === 'category' && chg.target_id) {
        const foundNext = findScheduleEntry(nextSchedule, chg.target_id);
        if (!foundNext) return chg;
        const foundPrev = findScheduleEntry(beforeWs.schedule_dict, chg.target_id);
        const prevAllocs = foundPrev?.entry.quoteAllocations
          ? [...foundPrev.entry.quoteAllocations]
          : undefined;
        const prevFloorGroups =
          Array.isArray(foundPrev?.entry.floorGroups) && foundPrev.entry.floorGroups.length >= 2
            ? structuredClone(foundPrev.entry.floorGroups)
            : undefined;
        const nextCat = foundNext.entry.category;
        const rebuilt = buildDefaultAllocationsForCategory(
          nextCat,
          adapted.billing_items,
          {
            isWetZone: isScheduleEntryWetZone(foundNext.entry),
            codePrefix: `alloc_${foundNext.key}`,
          }
        );
        const nextFloorGroups =
          Array.isArray(foundNext.entry.floorGroups) && foundNext.entry.floorGroups.length >= 2
            ? foundNext.entry.floorGroups.map((g) => ({
                ...g,
                category: nextCat,
                edited_at: new Date().toISOString(),
                quoteAllocations: buildDefaultAllocationsForCategory(
                  nextCat,
                  adapted.billing_items,
                  {
                    isWetZone: isScheduleEntryWetZone({ ...foundNext.entry, category: nextCat }),
                    codePrefix: `alloc_${foundNext.key}_${g.id}`,
                  }
                ),
              }))
            : foundNext.entry.floorGroups;
        nextSchedule = {
          ...nextSchedule,
          [foundNext.key]: {
            ...foundNext.entry,
            quoteAllocations: rebuilt,
            ...(nextFloorGroups ? { floorGroups: nextFloorGroups } : {}),
          },
        };
        // [Y8] Clear stale per-marker category/allocation overrides for this code so AI pre-review change takes effect cleanly
        const targetNorm = normalizeCode(foundNext.key);
        const clearStaleOverrides = (fl: FloorPlanData) => {
          fl.markers = fl.markers.map((m) => {
            if (normalizeCode(m.code) !== targetNorm) return m;
            if (m.override_category === undefined && m.override_quote_allocations === undefined) {
              return m;
            }
            const copy = { ...m };
            delete copy.override_category;
            delete copy.override_quote_allocations;
            return copy;
          });
        };
        nextStd.forEach(clearStaleOverrides);
        nextNonStd.forEach(clearStaleOverrides);
        return {
          ...chg,
          needs_allocation_resync: true,
          ...(prevAllocs ? { previous_quote_allocations: prevAllocs } : {}),
          ...(prevFloorGroups
            ? {
                extra_meta: {
                  ...(chg.extra_meta || {}),
                  previous_floor_groups: prevFloorGroups,
                },
              }
            : {}),
        };
      }
      if (chg.scope === 'marker' && chg.field === 'override_category' && chg.floor_id && chg.target_id) {
        const targetFl =
          nextStd.find((f) => f.id === chg.floor_id) ??
          nextNonStd.find((f) => f.id === chg.floor_id);
        if (!targetFl) return chg;
        const mIdx = targetFl.markers.findIndex((m) => m.id === chg.target_id);
        if (mIdx < 0) return chg;
        const prevFl = prevStdMap.get(chg.floor_id) ?? prevNonStdMap.get(chg.floor_id);
        const prevMarker = prevFl?.markers.find((m) => m.id === chg.target_id);
        const prevAllocs = prevMarker?.override_quote_allocations
          ? [...prevMarker.override_quote_allocations]
          : undefined;
        const curMarker = targetFl.markers[mIdx];
        const entry = findScheduleEntry(nextSchedule, curMarker.code)?.entry;
        const effCat = curMarker.override_category ?? entry?.category ?? '落地窗、房間窗';
        const rebuilt = buildDefaultAllocationsForCategory(effCat, adapted.billing_items, {
          isWetZone: isMarkerInWetSpace(curMarker, targetFl),
          codePrefix: `m_${curMarker.id}`,
        });
        targetFl.markers[mIdx] = { ...curMarker, override_quote_allocations: rebuilt };
        return {
          ...chg,
          needs_allocation_resync: true,
          ...(prevAllocs ? { previous_quote_allocations: prevAllocs } : {}),
        };
      }
      return chg;
    });

    return withSyncedFloors(
      {
        ...adapted,
        schedule_dict: nextSchedule,
        ai_pre_review_report: {
          ...report,
          applied_changes: nextApplied,
        },
      },
      nextStd,
      nextNonStd
    );
  };

  const handleApplyPreReview = async () => {
    const baseUrl = normalizeBaseUrl(gasConfig.engineUrl || LOCAL_ENGINE_BASE_URL);
    if (!baseUrl) {
      showToast('error', '尚未設定電腦轉檔引擎網址。');
      return;
    }
    setPreReviewApplying(true);
    try {
      const beforeWs = workspaceRef.current;
      const beforeGeomByFloorId = new Map<
        string,
        Pick<FloorPlanData, 'walls' | 'cadLayers' | 'hiddenLayers' | 'pdf_underlay' | 'bounds'>
      >();
      for (const fl of getAllWorkspaceFloors(beforeWs)) {
        beforeGeomByFloorId.set(fl.id, {
          walls: fl.walls,
          cadLayers: fl.cadLayers,
          hiddenLayers: fl.hiddenLayers,
          pdf_underlay: fl.pdf_underlay,
          bounds: fl.bounds,
        });
      }
      const rawPayload = buildGasSavePayload(beforeWs, computed);
      const rawWsState =
        rawPayload.workspace_state &&
        typeof rawPayload.workspace_state === 'object' &&
        !Array.isArray(rawPayload.workspace_state)
          ? (rawPayload.workspace_state as Record<string, unknown>)
          : undefined;
      const lightWsState = rawWsState
        ? (() => {
            const copy = { ...rawWsState };
            delete copy.ai_pre_review_report;
            if (Array.isArray(copy.floors)) {
              copy.floors = copy.floors.map((fl) => {
                if (!fl || typeof fl !== 'object' || Array.isArray(fl)) return fl;
                const flCopy = { ...(fl as Record<string, unknown>) };
                delete flCopy.cadLayers;
                delete flCopy.cad_layers;
                flCopy.walls = [];
                return flCopy;
              });
            }
            return copy;
          })()
        : undefined;
      const lightPayload: Record<string, unknown> = {
        ...rawPayload,
        matrix_rows: [],
        ...(lightWsState ? { workspace_state: lightWsState } : {}),
      };
      delete lightPayload.ai_pre_review_report;

      const res = await applyPreReviewViaEngine(
        baseUrl,
        gasConfig.secret || '',
        beforeWs.project_id || beforeWs.project_name,
        lightPayload
      );
      const rawAdapted = adaptCloudPayloadToWorkspace(
        res.workspace_data,
        beforeWs.project_name
      );
      const restoreGeom = (fl: FloorPlanData): FloorPlanData => {
        const geom = beforeGeomByFloorId.get(fl.id);
        if (!geom) return fl;
        return {
          ...fl,
          walls: geom.walls,
          cadLayers: geom.cadLayers,
          hiddenLayers: geom.hiddenLayers,
          pdf_underlay: geom.pdf_underlay,
          bounds: geom.bounds,
        };
      };
      const restored = withSyncedFloors(
        rawAdapted,
        getStandardFloors(rawAdapted).map(restoreGeom),
        rawAdapted.non_standard_floors.map(restoreGeom)
      );
      const adapted = resyncPreReviewAllocations(restored, beforeWs);
      mutateWorkspace(() => adapted);
      const appliedCnt = adapted.ai_pre_review_report?.applied_changes.filter((c) => !c.reverted).length ?? 0;
      const pendCnt = adapted.ai_pre_review_report?.pending_items.filter((p) => p.status === 'pending').length ?? 0;
      showToast(
        'success',
        `✓ 已套用 AI 預審結果：自動調整 ${appliedCnt} 項（含分派重算），待確認 ${pendCnt} 項`
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '載入 AI 預審結果失敗');
    } finally {
      setPreReviewApplying(false);
    }
  };

  const applyFieldChangeToWorkspace = (
    prev: WorkspaceState,
    scope: string,
    floorId: string | undefined,
    targetId: string | undefined,
    field: string,
    value: unknown,
    options?: {
      restoreAllocations?: QuoteAllocation[];
      isRevert?: boolean;
      extraMeta?: Record<string, unknown>;
    }
  ): WorkspaceState => {
    // Hard guard: never mutate contract unit_price via AI pre-review
    if ((scope === 'equipment' || scope === 'billing') && field === 'unit_price') {
      return prev;
    }

    if (scope === 'project' && field === 'floor_order' && Array.isArray(value)) {
      return { ...prev, floor_order: value.map((x) => String(x)) };
    }

    if (scope === 'schedule') {
      const codeKeyRaw = targetId || '';
      const norm = normalizeCode(codeKeyRaw);
      if (!norm) return prev;
      if (field === 'hidden') {
        const curHidden = prev.hidden_schedule_codes || [];
        const wantHide = Boolean(value);
        const nextHidden = wantHide
          ? Array.from(new Set([...curHidden, norm]))
          : curHidden.filter((c) => normalizeCode(c) !== norm);
        return { ...prev, hidden_schedule_codes: nextHidden };
      }
      const found = findScheduleEntry(prev.schedule_dict, codeKeyRaw);
      if (!found) return prev;
      const entry = found.entry;
      let nextEntry: ScheduleEntry = { ...entry };
      let nextDecisions = prev.ai_audit_decisions;
      if (field === 'category') {
        const nextCat = String(value) as DoorCategory;
        nextEntry.category = nextCat;
        if (options?.isRevert) {
          if (options.restoreAllocations) {
            nextEntry.quoteAllocations = options.restoreAllocations;
          } else {
            nextEntry.quoteAllocations = buildDefaultAllocationsForCategory(
              nextCat,
              prev.billing_items,
              { isWetZone: isScheduleEntryWetZone(nextEntry), codePrefix: `alloc_${found.key}` }
            );
          }
          const prevFgs = options.extraMeta?.previous_floor_groups;
          if (Array.isArray(prevFgs)) {
            nextEntry.floorGroups = structuredClone(prevFgs) as ScheduleFloorGroup[];
          }
        } else {
          nextEntry.quoteAllocations = buildDefaultAllocationsForCategory(
            nextCat,
            prev.billing_items,
            { isWetZone: isScheduleEntryWetZone(nextEntry), codePrefix: `alloc_${found.key}` }
          );
          if (Array.isArray(nextEntry.floorGroups) && nextEntry.floorGroups.length >= 2) {
            nextEntry.floorGroups = nextEntry.floorGroups.map((g) => ({
              ...g,
              category: nextCat,
              edited_at: new Date().toISOString(),
              quoteAllocations: buildDefaultAllocationsForCategory(nextCat, prev.billing_items, {
                isWetZone: isScheduleEntryWetZone({ ...nextEntry, category: nextCat }),
                codePrefix: `alloc_${found.key}_${g.id}`,
              }),
            }));
          }
        }
      } else if (field === 'dimensions' && value && typeof value === 'object') {
        const dv = value as Record<string, unknown>;
        const nw = Number(dv.width ?? dv.width_m ?? entry.width);
        const nh = Number(dv.height ?? dv.height_m ?? entry.height);
        nextEntry.width = nw;
        nextEntry.height = nh;
        nextDecisions = {
          ...(prev.ai_audit_decisions || {}),
          [norm]: {
            status: options?.isRevert ? 'pending' : 'applied',
            aiWidthM: Number(options?.extraMeta?.ai_width_m ?? nw),
            aiHeightM: Number(options?.extraMeta?.ai_height_m ?? nh),
            appliedWidthM: options?.isRevert ? null : nw,
            appliedHeightM: options?.isRevert ? null : nh,
            updatedAt: new Date().toISOString(),
          },
        };
      } else if (field === 'width' || field === 'height') {
        nextEntry = { ...nextEntry, [field]: Number(value) };
      } else {
        nextEntry = { ...nextEntry, [field]: value };
      }
      const nextWsBase = {
        ...prev,
        schedule_dict: { ...prev.schedule_dict, [found.key]: nextEntry },
        ...(nextDecisions !== prev.ai_audit_decisions ? { ai_audit_decisions: nextDecisions } : {}),
      };
      // [Y8] Clear stale per-marker category/allocation overrides when AI pre-review changes schedule.category
      if (field === 'category' && !options?.isRevert) {
        const clearFloor = (fl: FloorPlanData): FloorPlanData => {
          let changed = false;
          const nextMarkers = fl.markers.map((m) => {
            if (normalizeCode(m.code) !== norm) return m;
            if (m.override_category === undefined && m.override_quote_allocations === undefined) {
              return m;
            }
            changed = true;
            const copy = { ...m };
            delete copy.override_category;
            delete copy.override_quote_allocations;
            return copy;
          });
          return changed ? { ...fl, markers: nextMarkers } : fl;
        };
        return withSyncedFloors(
          nextWsBase,
          getStandardFloors(nextWsBase).map(clearFloor),
          nextWsBase.non_standard_floors.map(clearFloor)
        );
      }
      return nextWsBase;
    }

    if (scope === 'equipment') {
      if (options?.extraMeta?.target === 'space_base_overrides' || targetId === 'space_base_overrides') {
        return {
          ...prev,
          space_base_overrides: {
            ...prev.space_base_overrides,
            [field]: value,
          },
        };
      }
      if (!targetId) return prev;
      return {
        ...prev,
        billing_items: prev.billing_items.map((bi) =>
          bi.id === targetId ? { ...bi, [field]: value } : bi
        ),
      };
    }

    if (scope === 'billing' && targetId) {
      return {
        ...prev,
        billing_items: prev.billing_items.map((bi) =>
          bi.id === targetId ? { ...bi, [field]: value } : bi
        ),
      };
    }

    if (scope === 'floor' && field === 'is_standard' && floorId) {
      const stdFls = getStandardFloors(prev);
      const nonStdFls = prev.non_standard_floors;
      const target =
        stdFls.find((f) => f.id === floorId) ?? nonStdFls.find((f) => f.id === floorId);
      if (!target) return prev;
      const wantStd = Boolean(value);
      const updated: FloorPlanData = { ...target, is_standard: wantStd };
      if (wantStd) {
        const nextStd = stdFls.some((f) => f.id === floorId)
          ? stdFls.map((f) => (f.id === floorId ? updated : f))
          : [...stdFls, updated];
        const nextNonStd = nonStdFls.filter((f) => f.id !== floorId);
        return withSyncedFloors(prev, nextStd, nextNonStd);
      }
      const nextStd = stdFls.filter((f) => f.id !== floorId);
      const nextNonStd = nonStdFls.some((f) => f.id === floorId)
        ? nonStdFls.map((f) => (f.id === floorId ? updated : f))
        : [updated, ...nonStdFls];
      return withSyncedFloors(prev, nextStd, nextNonStd);
    }

    let nextUnitsList = prev.units_list;
    const patchFloor = (fl: FloorPlanData): FloorPlanData => {
      if (fl.id !== floorId) return fl;
      if (scope === 'floor') {
        return { ...fl, [field]: value };
      }
      if (scope === 'unit_zones' && Array.isArray(value)) {
        const nextZones = value as ZoneShape[];
        const mergedUnits = [...nextUnitsList];
        for (const z of nextZones) {
          const u = (z.unit || '').trim();
          if (u && !isPublicUnit(u) && !mergedUnits.includes(u)) {
            const pubIdx = mergedUnits.findIndex((x) => isPublicUnit(x));
            if (pubIdx >= 0) mergedUnits.splice(pubIdx, 0, u);
            else mergedUnits.push(u);
          }
        }
        nextUnitsList = mergedUnits;
        return { ...fl, zones: nextZones };
      }
      if (scope === 'bathrooms' && Array.isArray(value)) {
        return { ...fl, bathrooms: value as BathroomMarker[] };
      }
      if (scope === 'marker_addition') {
        if (options?.isRevert && targetId) {
          return { ...fl, markers: fl.markers.filter((m) => m.id !== targetId) };
        }
        if (value && typeof value === 'object') {
          const nm = value as FloorMarker;
          if (fl.markers.some((m) => m.id === nm.id)) return fl;
          return { ...fl, markers: [...fl.markers, nm] };
        }
        return fl;
      }
      if (scope === 'marker' && targetId) {
        return {
          ...fl,
          markers: fl.markers.map((m) => {
            if (m.id !== targetId) return m;
            if (field === 'override_category') {
              const updatedM: FloorMarker = { ...m, override_category: value as DoorCategory | undefined };
              if (options?.isRevert) {
                if (options.restoreAllocations) {
                  updatedM.override_quote_allocations = options.restoreAllocations;
                } else {
                  delete updatedM.override_quote_allocations;
                }
              } else {
                const entry = findScheduleEntry(prev.schedule_dict, m.code)?.entry;
                const effCat = (value as DoorCategory | undefined) ?? entry?.category ?? '落地窗、房間窗';
                updatedM.override_quote_allocations = buildDefaultAllocationsForCategory(
                  effCat,
                  prev.billing_items,
                  { isWetZone: isMarkerInWetSpace(m, fl), codePrefix: `m_${m.id}` }
                );
              }
              return updatedM;
            }
            return { ...m, [field]: value };
          }),
        };
      }
      return fl;
    };
    const nextStd = getStandardFloors(prev).map(patchFloor);
    const nextNonStd = prev.non_standard_floors.map(patchFloor);
    return withSyncedFloors(
      nextUnitsList !== prev.units_list ? { ...prev, units_list: nextUnitsList } : prev,
      nextStd,
      nextNonStd
    );
  };

  const restoreExtraMetaOnRevert = (
    ws: WorkspaceState,
    chg: AiPreReviewAppliedChange
  ): WorkspaceState => {
    let nextWs = ws;

    const rawPrevBilling = chg.extra_meta?.previous_billing_items;
    if (Array.isArray(rawPrevBilling) && rawPrevBilling.length > 0) {
      const snapMap = new Map<
        string,
        {
          enabled?: boolean;
          responsibility?: BillingItemConfig['responsibility'];
          link_mode?: BlockLinkMode;
          base_multiplier?: number;
          manual_qty?: number;
          manual_qty_override?: number | null;
          source_keys?: string[];
        }
      >();
      for (const entry of rawPrevBilling) {
        if (!entry || typeof entry !== 'object') continue;
        const o = entry as Record<string, unknown>;
        const bid = String(o.id || '');
        if (!bid) continue;
        snapMap.set(bid, {
          enabled: typeof o.enabled === 'boolean' ? o.enabled : undefined,
          responsibility: o.responsibility as BillingItemConfig['responsibility'] | undefined,
          link_mode: o.link_mode as BlockLinkMode | undefined,
          base_multiplier:
            typeof o.base_multiplier === 'number' ? o.base_multiplier : undefined,
          manual_qty: typeof o.manual_qty === 'number' ? o.manual_qty : undefined,
          manual_qty_override:
            o.manual_qty_override === null || typeof o.manual_qty_override === 'number'
              ? (o.manual_qty_override as number | null)
              : undefined,
          source_keys: Array.isArray(o.source_keys)
            ? o.source_keys.map((x) => String(x))
            : undefined,
        });
      }
      if (snapMap.size > 0) {
        nextWs = {
          ...nextWs,
          billing_items: nextWs.billing_items.map((bi) => {
            const snap = snapMap.get(bi.id);
            if (!snap) return bi;
            // HARD GUARD: never restore or mutate unit_price
            const restored: BillingItemConfig = {
              ...bi,
              ...(snap.enabled !== undefined ? { enabled: snap.enabled } : {}),
              ...(snap.responsibility !== undefined ? { responsibility: snap.responsibility } : {}),
              ...(snap.link_mode !== undefined ? { link_mode: snap.link_mode } : {}),
              ...(snap.base_multiplier !== undefined
                ? { base_multiplier: snap.base_multiplier }
                : {}),
              ...(snap.manual_qty !== undefined ? { manual_qty: snap.manual_qty } : {}),
              ...(snap.manual_qty_override !== undefined
                ? { manual_qty_override: snap.manual_qty_override }
                : {}),
            };
            if (snap.source_keys !== undefined) {
              restored.source_keys = snap.source_keys;
            } else {
              delete restored.source_keys;
            }
            return restored;
          }),
        };
      }
    }

    const rawOverrides = chg.extra_meta?.previous_marker_overrides;
    if (!Array.isArray(rawOverrides) || rawOverrides.length === 0) return nextWs;
    const byFloor = new Map<
      string,
      Array<{
        marker_id: string;
        override_category?: DoorCategory;
        override_quote_allocations?: QuoteAllocation[];
      }>
    >();
    for (const item of rawOverrides) {
      if (!item || typeof item !== 'object') continue;
      const o = item as {
        floor_id?: string;
        marker_id?: string;
        override_category?: DoorCategory;
        override_quote_allocations?: QuoteAllocation[];
      };
      if (!o.floor_id || !o.marker_id) continue;
      const arr = byFloor.get(o.floor_id) || [];
      arr.push({
        marker_id: o.marker_id,
        override_category: o.override_category,
        override_quote_allocations: o.override_quote_allocations,
      });
      byFloor.set(o.floor_id, arr);
    }
    const patchFl = (fl: FloorPlanData): FloorPlanData => {
      const list = byFloor.get(fl.id);
      if (!list) return fl;
      const ovMap = new Map(list.map((x) => [x.marker_id, x]));
      return {
        ...fl,
        markers: fl.markers.map((m) => {
          const ov = ovMap.get(m.id);
          if (!ov) return m;
          const nextM: FloorMarker = { ...m };
          if (ov.override_category !== undefined) {
            nextM.override_category = ov.override_category;
          } else {
            delete nextM.override_category;
          }
          if (ov.override_quote_allocations !== undefined) {
            nextM.override_quote_allocations = ov.override_quote_allocations;
          } else {
            delete nextM.override_quote_allocations;
          }
          return nextM;
        }),
      };
    };
    return withSyncedFloors(
      nextWs,
      getStandardFloors(nextWs).map(patchFl),
      nextWs.non_standard_floors.map(patchFl)
    );
  };

  const reopenPendingItemsForRevertedChanges = (
    pendingItems: NonNullable<WorkspaceState['ai_pre_review_report']>['pending_items'],
    revertedChanges: AiPreReviewAppliedChange[]
  ) => {
    const reopenMap = new Map<string, Set<string>>();
    for (const chg of revertedChanges) {
      const fid =
        typeof chg.extra_meta?.from_pending_id === 'string'
          ? chg.extra_meta.from_pending_id
          : null;
      if (!fid) continue;
      const pdfCodes = reopenMap.get(fid) || new Set<string>();
      if (typeof chg.extra_meta?.pdf_row_code === 'string') {
        pdfCodes.add(chg.extra_meta.pdf_row_code);
      }
      reopenMap.set(fid, pdfCodes);
    }
    if (reopenMap.size === 0) return pendingItems;
    return pendingItems.map((p) => {
      const pdfCodes = reopenMap.get(p.id);
      if (!pdfCodes) return p;
      let nextExtra = p.extra_meta;
      if (pdfCodes.size > 0 && nextExtra?.pdf_row_decisions && typeof nextExtra.pdf_row_decisions === 'object') {
        const nextDec = { ...(nextExtra.pdf_row_decisions as Record<string, string>) };
        for (const c of pdfCodes) {
          delete nextDec[c];
        }
        nextExtra = { ...nextExtra, pdf_row_decisions: nextDec };
      }
      return {
        ...p,
        status: 'pending' as const,
        resolved_value_label: undefined,
        ...(pdfCodes.size > 0 ? { acknowledged_note: undefined } : {}),
        ...(nextExtra !== p.extra_meta ? { extra_meta: nextExtra } : {}),
      };
    });
  };

  const handleRevertAppliedChange = (changeId: string) => {
    const curTarget = workspaceRef.current.ai_pre_review_report?.applied_changes.find(
      (c) => c.id === changeId && !c.reverted
    );
    mutateWorkspace((prev) => {
      const report = prev.ai_pre_review_report;
      if (!report) return prev;
      const target = report.applied_changes.find((c) => c.id === changeId && !c.reverted);
      if (!target) return prev;
      let patched = applyFieldChangeToWorkspace(
        prev,
        target.scope,
        target.floor_id,
        target.target_id,
        target.field,
        target.previous_value,
        {
          isRevert: true,
          restoreAllocations: target.previous_quote_allocations,
          extraMeta: target.extra_meta,
        }
      );
      patched = restoreExtraMetaOnRevert(patched, target);
      return {
        ...patched,
        ai_pre_review_report: {
          ...report,
          applied_changes: report.applied_changes.map((c) =>
            c.id === changeId ? { ...c, reverted: true } : c
          ),
          pending_items: reopenPendingItemsForRevertedChanges(report.pending_items, [target]),
        },
      };
    });
    if (curTarget) {
      sendPreReviewFeedbackBestEffort({
        action: 'revert',
        item_scope: curTarget.scope,
        code: curTarget.scope === 'schedule' ? curTarget.target_id : null,
        field: curTarget.field,
        ai_value: curTarget.new_value,
        user_value: curTarget.previous_value,
        note: curTarget.target_label,
      });
    }
    showToast('info', '已還原該筆 AI 自動調整（並記錄習慣偏好）');
  };

  const handleRevertAppliedGroup = (changeIds: string[]) => {
    const idSet = new Set(changeIds);
    if (idSet.size === 0) return;
    const firstTarget = workspaceRef.current.ai_pre_review_report?.applied_changes.find(
      (c) => idSet.has(c.id) && !c.reverted
    );
    mutateWorkspace((prev) => {
      const report = prev.ai_pre_review_report;
      if (!report) return prev;
      let acc = prev;
      const revertedList: AiPreReviewAppliedChange[] = [];
      for (const chg of report.applied_changes) {
        if (idSet.has(chg.id) && !chg.reverted) {
          acc = applyFieldChangeToWorkspace(
            acc,
            chg.scope,
            chg.floor_id,
            chg.target_id,
            chg.field,
            chg.previous_value,
            {
              isRevert: true,
              restoreAllocations: chg.previous_quote_allocations,
              extraMeta: chg.extra_meta,
            }
          );
          acc = restoreExtraMetaOnRevert(acc, chg);
          revertedList.push(chg);
        }
      }
      return {
        ...acc,
        ai_pre_review_report: {
          ...report,
          applied_changes: report.applied_changes.map((c) =>
            idSet.has(c.id) ? { ...c, reverted: true } : c
          ),
          pending_items: reopenPendingItemsForRevertedChanges(report.pending_items, revertedList),
        },
      };
    });
    if (firstTarget) {
      sendPreReviewFeedbackBestEffort({
        action: 'revert',
        item_scope: firstTarget.scope,
        code: firstTarget.scope === 'schedule' ? firstTarget.target_id : null,
        field: firstTarget.field,
        ai_value: firstTarget.new_value,
        user_value: firstTarget.previous_value,
        note: `${firstTarget.group_label || firstTarget.target_label}（整組 ${idSet.size} 筆）`,
      });
    }
    showToast('info', `已整組還原 ${idSet.size} 筆 AI 自動調整`);
  };

  const handleRevertAllAppliedChanges = () => {
    mutateWorkspace((prev) => {
      const report = prev.ai_pre_review_report;
      if (!report) return prev;
      let acc = prev;
      const revertedList: AiPreReviewAppliedChange[] = [];
      for (const chg of report.applied_changes) {
        if (!chg.reverted) {
          acc = applyFieldChangeToWorkspace(
            acc,
            chg.scope,
            chg.floor_id,
            chg.target_id,
            chg.field,
            chg.previous_value,
            {
              isRevert: true,
              restoreAllocations: chg.previous_quote_allocations,
              extraMeta: chg.extra_meta,
            }
          );
          acc = restoreExtraMetaOnRevert(acc, chg);
          revertedList.push(chg);
        }
      }
      return {
        ...acc,
        ai_pre_review_report: {
          ...report,
          applied_changes: report.applied_changes.map((c) => ({ ...c, reverted: true })),
          pending_items: reopenPendingItemsForRevertedChanges(report.pending_items, revertedList),
        },
      };
    });
    showToast('info', '已還原所有 AI 自動調整項目');
  };

  const handleResolvePendingItem = (itemId: string, action: 'apply' | 'dismiss') => {
    const curItem = workspaceRef.current.ai_pre_review_report?.pending_items.find(
      (p) => p.id === itemId && p.status === 'pending'
    );
    mutateWorkspace((prev) => {
      const report = prev.ai_pre_review_report;
      if (!report) return prev;
      const item = report.pending_items.find((p) => p.id === itemId && p.status === 'pending');
      if (!item) return prev;
      let acc = prev;
      if (action === 'apply') {
        acc = applyFieldChangeToWorkspace(
          acc,
          item.scope,
          item.floor_id,
          item.target_id,
          item.field,
          item.suggested_value,
          { extraMeta: item.extra_meta }
        );
      }
      return {
        ...acc,
        ai_pre_review_report: {
          ...report,
          pending_items: report.pending_items.map((p) =>
            p.id === itemId ? { ...p, status: action === 'apply' ? 'applied' : 'dismissed' } : p
          ),
        },
      };
    });
    if (action === 'dismiss' && curItem) {
      sendPreReviewFeedbackBestEffort({
        action: 'dismiss',
        item_scope: curItem.scope,
        code: curItem.scope === 'schedule' ? curItem.target_id : null,
        field: curItem.field,
        ai_value: curItem.suggested_value,
        user_value: curItem.current_value,
        note: curItem.target_label,
      });
    }
    showToast('info', action === 'apply' ? '✓ 已套用 AI 建議' : '已保留原狀（並記錄習慣偏好）');
  };

  const handleResolvePendingGroup = (itemIds: string[], action: 'apply' | 'dismiss') => {
    const idSet = new Set(itemIds);
    if (idSet.size === 0) return;
    const firstItem = workspaceRef.current.ai_pre_review_report?.pending_items.find(
      (p) => idSet.has(p.id) && p.status === 'pending'
    );
    mutateWorkspace((prev) => {
      const report = prev.ai_pre_review_report;
      if (!report) return prev;
      let acc = prev;
      if (action === 'apply') {
        for (const item of report.pending_items) {
          if (idSet.has(item.id) && item.status === 'pending') {
            acc = applyFieldChangeToWorkspace(
              acc,
              item.scope,
              item.floor_id,
              item.target_id,
              item.field,
              item.suggested_value,
              { extraMeta: item.extra_meta }
            );
          }
        }
      }
      return {
        ...acc,
        ai_pre_review_report: {
          ...report,
          pending_items: report.pending_items.map((p) =>
            idSet.has(p.id) && p.status === 'pending'
              ? { ...p, status: action === 'apply' ? 'applied' : 'dismissed' }
              : p
          ),
        },
      };
    });
    if (action === 'dismiss' && firstItem) {
      sendPreReviewFeedbackBestEffort({
        action: 'dismiss',
        item_scope: firstItem.scope,
        code: firstItem.scope === 'schedule' ? firstItem.target_id : null,
        field: firstItem.field,
        ai_value: firstItem.suggested_value,
        user_value: firstItem.current_value,
        note: `${firstItem.group_label || firstItem.target_label}（整組 ${idSet.size} 筆）`,
      });
    }
    showToast(
      'info',
      action === 'apply'
        ? `✓ 已整組套用 ${idSet.size} 筆 AI 建議`
        : `已整組保留 ${idSet.size} 筆原狀`
    );
  };

  const handleApplyPendingCandidate = (
    itemId: string,
    option: AiPreReviewCandidateOption
  ) => {
    mutateWorkspace((prev) => {
      const report = prev.ai_pre_review_report;
      if (!report) return prev;
      const item = report.pending_items.find((p) => p.id === itemId && p.status === 'pending');
      if (!item) return prev;

      const targetField = option.field || (item.scope === 'schedule' ? 'category' : item.field);
      // Hard guard: never mutate contract unit_price via AI pre-review
      if ((item.scope === 'equipment' || item.scope === 'billing') && targetField === 'unit_price') {
        return prev;
      }

      if (item.scope === 'schedule' && targetField === 'category' && item.target_id) {
        const found = findScheduleEntry(prev.schedule_dict, item.target_id);
        if (!found) return prev;
        const normCode = normalizeCode(item.target_id);
        const prevCat = found.entry.category;
        const prevAllocs = found.entry.quoteAllocations
          ? [...found.entry.quoteAllocations]
          : undefined;
        const prevFloorGroups =
          Array.isArray(found.entry.floorGroups) && found.entry.floorGroups.length >= 2
            ? structuredClone(found.entry.floorGroups)
            : undefined;
        const nextCat = String(option.value) as DoorCategory;
        const rebuiltAllocs = buildDefaultAllocationsForCategory(nextCat, prev.billing_items, {
          isWetZone: isScheduleEntryWetZone(found.entry),
          codePrefix: `alloc_${found.key}`,
        });
        const nextFloorGroups = prevFloorGroups
          ? prevFloorGroups.map((g) => ({
              ...g,
              category: nextCat,
              edited_at: new Date().toISOString(),
              quoteAllocations: buildDefaultAllocationsForCategory(nextCat, prev.billing_items, {
                isWetZone: isScheduleEntryWetZone({ ...found.entry, category: nextCat }),
                codePrefix: `alloc_${found.key}_${g.id}`,
              }),
            }))
          : found.entry.floorGroups;

        const prevMarkerOverrides: Array<{
          floor_id: string;
          marker_id: string;
          override_category?: DoorCategory;
          override_quote_allocations?: QuoteAllocation[];
        }> = [];
        const clearMarkerOverrides = (fl: FloorPlanData): FloorPlanData => {
          let changed = false;
          const nextMarkers = fl.markers.map((m) => {
            if (normalizeCode(m.code) !== normCode) return m;
            if (m.override_category === undefined && m.override_quote_allocations === undefined) {
              return m;
            }
            changed = true;
            prevMarkerOverrides.push({
              floor_id: fl.id,
              marker_id: m.id,
              override_category: m.override_category,
              override_quote_allocations: m.override_quote_allocations
                ? [...m.override_quote_allocations]
                : undefined,
            });
            const copyM: FloorMarker = { ...m };
            delete copyM.override_category;
            delete copyM.override_quote_allocations;
            return copyM;
          });
          return changed ? { ...fl, markers: nextMarkers } : fl;
        };

        const nextStd = getStandardFloors(prev).map(clearMarkerOverrides);
        const nextNonStd = prev.non_standard_floors.map(clearMarkerOverrides);
        const nextWs = withSyncedFloors(
          {
            ...prev,
            schedule_dict: {
              ...prev.schedule_dict,
              [found.key]: {
                ...found.entry,
                category: nextCat,
                quoteAllocations: rebuiltAllocs,
                ...(nextFloorGroups ? { floorGroups: nextFloorGroups } : {}),
              },
            },
          },
          nextStd,
          nextNonStd
        );

        const newChange: AiPreReviewAppliedChange = {
          id: `ai_cand_${Date.now()}`,
          scope: 'schedule',
          target_id: item.target_id,
          target_label: item.target_label,
          field: 'category',
          previous_value: prevCat,
          new_value: option.value,
          reason: `使用者於預審確認頁統一拍板為「${option.label}」${
            prevFloorGroups
              ? `（同步套用至全部 ${prevFloorGroups.length} 個樓層分組）`
              : ''
          }${
            prevMarkerOverrides.length > 0
              ? `（同步統一 ${prevMarkerOverrides.length} 處跨層覆寫）`
              : ''
          }`,
          confidence: 'user',
          reverted: false,
          group_key: 'user::resolved_conflicts',
          group_label: '已人工拍板項目（支援單筆還原）',
          needs_allocation_resync: true,
          previous_quote_allocations: prevAllocs,
          extra_meta: {
            previous_marker_overrides: prevMarkerOverrides,
            ...(prevFloorGroups ? { previous_floor_groups: prevFloorGroups } : {}),
            from_pending_id: item.id,
          },
        };

        return {
          ...nextWs,
          ai_pre_review_report: {
            ...report,
            applied_changes: [newChange, ...report.applied_changes],
            pending_items: report.pending_items.map((p) =>
              p.id === itemId
                ? { ...p, status: 'applied', resolved_value_label: option.label }
                : p
            ),
          },
        };
      }

      const patched = applyFieldChangeToWorkspace(
        prev,
        item.scope,
        item.floor_id,
        item.target_id,
        targetField,
        option.value,
        { extraMeta: item.extra_meta }
      );
      const newChange: AiPreReviewAppliedChange = {
        id: `ai_cand_${Date.now()}`,
        scope: item.scope,
        floor_id: item.floor_id,
        target_id: item.target_id,
        target_label: item.target_label,
        field: targetField,
        previous_value: item.current_value,
        new_value: option.value,
        reason: `使用者於預審確認頁統一拍板為「${option.label}」`,
        confidence: 'user',
        reverted: false,
        group_key: 'user::resolved_conflicts',
        group_label: '已人工拍板項目（支援單筆還原）',
        extra_meta: { from_pending_id: item.id },
      };
      return {
        ...patched,
        ai_pre_review_report: {
          ...report,
          applied_changes: [newChange, ...report.applied_changes],
          pending_items: report.pending_items.map((p) =>
            p.id === itemId
              ? { ...p, status: 'applied', resolved_value_label: option.label }
              : p
          ),
        },
      };
    });
    showToast('success', `✓ 已統一套用「${option.label}」（可於「AI 已自動調整」單筆還原）`);
  };

  const handleAcknowledgePendingItem = (itemId: string, note?: string) => {
    const cleanNote = note?.trim() || undefined;
    mutateWorkspace((prev) => {
      const report = prev.ai_pre_review_report;
      if (!report) return prev;
      return {
        ...prev,
        ai_pre_review_report: {
          ...report,
          pending_items: report.pending_items.map((p) =>
            p.id === itemId
              ? {
                  ...p,
                  status: 'acknowledged',
                  acknowledged_note: cleanNote,
                }
              : p
          ),
        },
      };
    });
    showToast('success', '✓ 已標記為「已人工確認」');
  };

  const handleReopenPendingItem = (itemId: string) => {
    mutateWorkspace((prev) => {
      const report = prev.ai_pre_review_report;
      if (!report) return prev;
      return {
        ...prev,
        ai_pre_review_report: {
          ...report,
          pending_items: report.pending_items.map((p) =>
            p.id === itemId
              ? {
                  ...p,
                  status: 'pending',
                  acknowledged_note: undefined,
                }
              : p
          ),
        },
      };
    });
    showToast('info', '已將該項目改回「待確認」');
  };

  const handleIgnoreDuplicateMarkerFromPreReview = (
    pendingItemId: string,
    floorId: string,
    markerId: string,
    returnAfter = true
  ) => {
    mutateWorkspace((prev) => {
      const report = prev.ai_pre_review_report;
      if (!report) return prev;
      const item = report.pending_items.find((p) => p.id === pendingItemId);
      const patched = applyFieldChangeToWorkspace(
        prev,
        'marker',
        floorId,
        markerId,
        'ignored',
        true
      );
      const newChange: AiPreReviewAppliedChange = {
        id: `ai_dup_${Date.now()}`,
        scope: 'marker',
        floor_id: floorId,
        target_id: markerId,
        target_label: `${item?.target_label || '重複點位'}（${markerId}）`,
        field: 'ignored',
        previous_value: false,
        new_value: true,
        reason: `使用者於圖面確認後排除重複點位 ${markerId}`,
        confidence: 'user',
        reverted: false,
        group_key: 'user::resolved_conflicts',
        group_label: '已人工拍板項目（支援單筆還原）',
        extra_meta: { from_pending_id: pendingItemId },
      };
      return {
        ...patched,
        ai_pre_review_report: {
          ...report,
          applied_changes: [newChange, ...report.applied_changes],
          pending_items: report.pending_items.map((p) =>
            p.id === pendingItemId
              ? {
                  ...p,
                  status: 'applied',
                  resolved_value_label: `已排除重複點位 ${markerId}`,
                }
              : p
          ),
        },
      };
    });
    if (returnAfter) {
      handleReturnToPreReview();
    }
    showToast('success', `✓ 已排除重複點位 ${markerId}（可單筆還原）`);
  };

  const handleResolvePdfDiscrepancyRow = (
    itemId: string,
    code: string,
    choice: 'table' | 'elevation',
    elevDims: { width: number; height: number },
    allRowCodes: string[]
  ) => {
    mutateWorkspace((prev) => {
      const report = prev.ai_pre_review_report;
      if (!report) return prev;
      const item = report.pending_items.find((p) => p.id === itemId);
      if (!item) return prev;

      const prevDecisions =
        item.extra_meta?.pdf_row_decisions &&
        typeof item.extra_meta.pdf_row_decisions === 'object'
          ? { ...(item.extra_meta.pdf_row_decisions as Record<string, 'table' | 'elevation'>) }
          : {};
      prevDecisions[code] = choice;

      let nextWs = prev;
      let nextApplied = report.applied_changes;

      if (choice === 'elevation') {
        const found = findScheduleEntry(prev.schedule_dict, code);
        if (found) {
          const normCode = normalizeCode(code);
          const prevW = found.entry.width;
          const prevH = found.entry.height;
          nextWs = {
            ...prev,
            schedule_dict: {
              ...prev.schedule_dict,
              [found.key]: {
                ...found.entry,
                width: elevDims.width,
                height: elevDims.height,
              },
            },
            ai_audit_decisions: {
              ...(prev.ai_audit_decisions || {}),
              [normCode]: {
                status: 'applied',
                aiWidthM: elevDims.width,
                aiHeightM: elevDims.height,
                appliedWidthM: elevDims.width,
                appliedHeightM: elevDims.height,
                updatedAt: new Date().toISOString(),
              },
            },
          };
          const newChange: AiPreReviewAppliedChange = {
            id: `ai_pdf_${code}_${Date.now()}`,
            scope: 'schedule',
            target_id: code,
            target_label: `${code} · 門窗尺寸改採立面標註`,
            field: 'dimensions',
            previous_value: { width: prevW, height: prevH },
            new_value: { width: elevDims.width, height: elevDims.height },
            reason: `使用者對比門窗詳圖 PDF 後決定 ${code} 改採立面尺寸`,
            confidence: 'user',
            reverted: false,
            group_key: 'user::resolved_conflicts',
            group_label: '已人工拍板項目（支援單筆還原）',
            extra_meta: {
              from_pending_id: itemId,
              pdf_row_code: code,
              ai_width_m: elevDims.width,
              ai_height_m: elevDims.height,
            },
          };
          nextApplied = [newChange, ...report.applied_changes];
        }
      }

      const allDecided =
        allRowCodes.length > 0 && allRowCodes.every((c) => prevDecisions[c] !== undefined);
      const anyElevation = allRowCodes.some((c) => prevDecisions[c] === 'elevation');
      const summaryLabel = allRowCodes
        .filter((c) => prevDecisions[c])
        .map((c) => `${c}:${prevDecisions[c] === 'elevation' ? '立面' : '表列'}`)
        .join('、');

      return {
        ...nextWs,
        ai_pre_review_report: {
          ...report,
          applied_changes: nextApplied,
          pending_items: report.pending_items.map((p) => {
            if (p.id !== itemId) return p;
            return {
              ...p,
              extra_meta: { ...(p.extra_meta || {}), pdf_row_decisions: prevDecisions },
              ...(allDecided
                ? {
                    status: anyElevation ? ('applied' as const) : ('acknowledged' as const),
                    resolved_value_label: anyElevation ? summaryLabel : undefined,
                    acknowledged_note: !anyElevation ? summaryLabel : p.acknowledged_note,
                  }
                : {}),
            };
          }),
        },
      };
    });
    showToast(
      'success',
      choice === 'elevation'
        ? `✓ ${code} 已改採立面尺寸（可單筆還原）`
        : `✓ ${code} 已確認維持表列尺寸`
    );
  };

  const handleApplyFloorBathOverride = (
    itemId: string,
    floorId: string,
    nextBathCount: number,
    floorName: string
  ) => {
    mutateWorkspace((prev) => {
      const report = prev.ai_pre_review_report;
      if (!report) return prev;
      const allFls = [...getStandardFloors(prev), ...prev.non_standard_floors];
      const targetFl = allFls.find((f) => f.id === floorId);
      if (!targetFl) return prev;
      const prevOverride = targetFl.bath_count_override ?? null;
      const patch = (fl: FloorPlanData): FloorPlanData =>
        fl.id === floorId ? { ...fl, bath_count_override: nextBathCount } : fl;
      const nextWs = withSyncedFloors(
        prev,
        getStandardFloors(prev).map(patch),
        prev.non_standard_floors.map(patch)
      );
      const newChange: AiPreReviewAppliedChange = {
        id: `ai_bath_ov_${Date.now()}`,
        scope: 'floor',
        floor_id: floorId,
        target_label: `${floorName} · 浴廁數覆寫（含無障礙廁所）`,
        field: 'bath_count_override',
        previous_value: prevOverride,
        new_value: nextBathCount,
        reason: `使用者確認為本包施作，將 ${floorName} 浴廁數覆寫為 ${nextBathCount} 間（連動所有總浴廁計價工項）`,
        confidence: 'user',
        reverted: false,
        group_key: 'user::resolved_conflicts',
        group_label: '已人工拍板項目（支援單筆還原）',
        extra_meta: { from_pending_id: itemId },
      };
      return {
        ...nextWs,
        ai_pre_review_report: {
          ...report,
          applied_changes: [newChange, ...report.applied_changes],
          pending_items: report.pending_items.map((p) =>
            p.id === itemId
              ? {
                  ...p,
                  status: 'applied',
                  resolved_value_label: `本包施作（${floorName} 浴廁設為 ${nextBathCount} 間）`,
                }
              : p
          ),
        },
      };
    });
    showToast('success', `✓ 已將 ${floorName} 浴廁數設為 ${nextBathCount} 間並連動請款金額`);
  };

  const handleApplyZeroEquipmentBatch = (
    itemId: string,
    updates: Array<{
      billingItemId: string;
      name: string;
      isSelf: boolean;
      link_mode: BlockLinkMode;
      base_multiplier: number;
      manual_qty: number;
    }>
  ) => {
    if (updates.length === 0) return;
    const selfCount = updates.filter((u) => u.isSelf).length;
    const otherCount = updates.length - selfCount;
    mutateWorkspace((prev) => {
      const report = prev.ai_pre_review_report;
      if (!report) return prev;
      const item = report.pending_items.find((p) => p.id === itemId);
      const updMap = new Map(updates.map((u) => [u.billingItemId, u]));
      const prevBillingSnapshots: Array<Record<string, unknown>> = [];

      const nextBillingItems = prev.billing_items.map((bi) => {
        const u = updMap.get(bi.id);
        if (!u) return bi;
        prevBillingSnapshots.push({
          id: bi.id,
          enabled: bi.enabled,
          responsibility: bi.responsibility,
          link_mode: bi.link_mode,
          base_multiplier: bi.base_multiplier,
          manual_qty: bi.manual_qty,
          manual_qty_override: bi.manual_qty_override,
          ...(Array.isArray(bi.source_keys) ? { source_keys: [...bi.source_keys] } : {}),
        });
        // HARD GUARD: never modify unit_price
        if (!u.isSelf) {
          return {
            ...bi,
            enabled: false,
            responsibility: 'other' as const,
          };
        }
        const updatedBi: BillingItemConfig = {
          ...bi,
          enabled: true,
          responsibility: 'self' as const,
          link_mode: u.link_mode,
          base_multiplier: u.base_multiplier,
          manual_qty: u.manual_qty,
          manual_qty_override: null,
        };
        delete updatedBi.source_keys;
        return updatedBi;
      });

      const newChange: AiPreReviewAppliedChange = {
        id: `ai_eqbatch_${Date.now()}`,
        scope: 'billing',
        field: 'equipment_batch',
        target_label: item?.target_label || '手動 0 值設備工項批次設定',
        previous_value: `${updates.length} 項原為 0`,
        new_value: `${selfCount} 項本包 / ${otherCount} 項非本包`,
        reason: `使用者於預審確認頁批次設定設備工項連動基數與本包狀態`,
        confidence: 'user',
        reverted: false,
        group_key: 'user::resolved_conflicts',
        group_label: '已人工拍板項目（支援單筆還原）',
        extra_meta: {
          previous_billing_items: prevBillingSnapshots,
          from_pending_id: itemId,
        },
      };

      return {
        ...prev,
        billing_items: nextBillingItems,
        ai_pre_review_report: {
          ...report,
          applied_changes: [newChange, ...report.applied_changes],
          pending_items: report.pending_items.map((p) =>
            p.id === itemId
              ? {
                  ...p,
                  status: 'applied',
                  resolved_value_label: `已設定 ${selfCount} 項本包 / ${otherCount} 項非本包`,
                }
              : p
          ),
        },
      };
    });
    showToast('success', `✓ 已套用設備設定（${selfCount} 項本包／${otherCount} 項非本包，可單筆還原）`);
  };

  const handleReorderAllFloors = (orderedIds: string[]) => {
    if (orderedIds.length === 0) return;
    mutateWorkspace((prev) => {
      const rank = new Map(orderedIds.map((id, idx) => [id, idx]));
      const sortByRank = (list: FloorPlanData[]) =>
        [...list].sort(
          (a, b) =>
            (rank.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
            (rank.get(b.id) ?? Number.MAX_SAFE_INTEGER)
        );
      const nextStd = sortByRank(getStandardFloors(prev));
      const nextNonStd = sortByRank(prev.non_standard_floors);
      const allIds = [...nextStd, ...nextNonStd].map((f) => f.id);
      const allSet = new Set(allIds);
      const seen = new Set<string>();
      const nextFloorOrder: string[] = [];
      for (const id of orderedIds) {
        if (allSet.has(id) && !seen.has(id)) {
          seen.add(id);
          nextFloorOrder.push(id);
        }
      }
      for (const id of allIds) {
        if (!seen.has(id)) {
          seen.add(id);
          nextFloorOrder.push(id);
        }
      }
      return withSyncedFloors(
        { ...prev, floor_order: nextFloorOrder },
        nextStd,
        nextNonStd
      );
    });
  };

  const handleReorderNonStandardFloors = (orderedIds: string[]) => {
    if (orderedIds.length === 0) return;
    mutateWorkspace((prev) => {
      const byId = new Map(prev.non_standard_floors.map((fl) => [fl.id, fl]));
      const next: FloorPlanData[] = [];
      for (const id of orderedIds) {
        const fl = byId.get(id);
        if (fl) {
          next.push(fl);
          byId.delete(id);
        }
      }
      for (const remaining of byId.values()) {
        next.push(remaining);
      }
      let nextFloorOrder = prev.floor_order;
      if (Array.isArray(prev.floor_order) && prev.floor_order.length > 0) {
        const nonStdSet = new Set(next.map((f) => f.id));
        let nonStdCursor = 0;
        nextFloorOrder = prev.floor_order.map((id) => {
          if (nonStdSet.has(id) && nonStdCursor < next.length) {
            return next[nonStdCursor++].id;
          }
          return id;
        });
        while (nonStdCursor < next.length) {
          const candidate = next[nonStdCursor++].id;
          if (!nextFloorOrder.includes(candidate)) {
            nextFloorOrder.push(candidate);
          }
        }
      }
      return {
        ...prev,
        non_standard_floors: next,
        ...(nextFloorOrder ? { floor_order: nextFloorOrder } : {}),
      };
    });
  };

  const handleResyncSubStandardFloor = (floorId: string) => {
    const target = workspace.non_standard_floors.find((fl) => fl.id === floorId);
    if (!target || !target.is_sub_standard) return;
    const res = resyncSubStandardFloorWithStandard(target, workspace.standard_floor);
    mutateWorkspace((prev) => ({
      ...prev,
      non_standard_floors: prev.non_standard_floors.map((fl) =>
        fl.id === floorId ? res.updatedFloor : fl
      ),
    }));
    const detachNote =
      res.detachedCount > 0
        ? `，另有 ${res.detachedCount} 處標準層已刪除的標點已轉為亮色提醒確認`
        : '';
    showToast(
      'success',
      `✓ 「${target.name}」已同步更新 ${res.syncedCount} 處繼承標點，保護保留 ${res.protectedCount} 處本層手動修改${detachNote}`
    );
  };

  const handleResyncAllSubStandardFloors = () => {
    const targets = workspace.non_standard_floors.filter((fl) =>
      isSubStandardOutdated(fl, workspace.standard_floor)
    );
    if (targets.length === 0) {
      showToast('info', '所有已對齊的次標準層皆已是最新狀態');
      return;
    }
    let totalSynced = 0;
    let totalProtected = 0;
    let totalDetached = 0;
    const updatedMap = new Map<string, FloorPlanData>();
    for (const fl of targets) {
      const res = resyncSubStandardFloorWithStandard(fl, workspace.standard_floor);
      totalSynced += res.syncedCount;
      totalProtected += res.protectedCount;
      totalDetached += res.detachedCount;
      updatedMap.set(fl.id, res.updatedFloor);
    }
    mutateWorkspace((prev) => ({
      ...prev,
      non_standard_floors: prev.non_standard_floors.map((fl) => updatedMap.get(fl.id) ?? fl),
    }));
    const detachNote =
      totalDetached > 0
        ? `，另有 ${totalDetached} 處標準層已刪除的標點轉為亮色`
        : '';
    showToast(
      'success',
      `✓ 已批次同步 ${targets.length} 個次標準層：更新 ${totalSynced} 處繼承標點，保護保留 ${totalProtected} 處本層手動修改${detachNote}`
    );
  };

  const outdatedSubStandardCount = useMemo(
    () =>
      workspace.non_standard_floors.filter((fl) =>
        isSubStandardOutdated(fl, workspace.standard_floor)
      ).length,
    [workspace.non_standard_floors, workspace.standard_floor]
  );

  const handleUpdateUnitsList = (nextUnits: string[]) => {
    mutateWorkspace((prev) => {
      const nextSet = new Set(nextUnits);
      // Any unit explicitly re-added into units_list is removed from deletedUnits blacklist
      const nextDeleted = (prev.deletedUnits || []).filter((u) => !nextSet.has(u));
      return {
        ...prev,
        units_list: nextUnits,
        deletedUnits: nextDeleted,
      };
    });
  };

  const handleDeleteUnits = (unitsToDelete: string[]) => {
    const cleanTargets = unitsToDelete
      .map((u) => u.trim())
      .filter((u) => u.length > 0 && !isPublicUnit(u));
    if (cleanTargets.length === 0) return;

    const removeSet = new Set(cleanTargets);

    mutateWorkspace((prev) => {
      const publicFallback =
        prev.units_list.find((u) => isPublicUnit(u)) || '公設/梯廳';

      const cleanFloor = (fl: FloorPlanData): FloorPlanData => ({
        ...fl,
        unit_markers: fl.unit_markers
          ? fl.unit_markers.filter((u) => !removeSet.has(u.unit))
          : undefined,
        zones: fl.zones.filter((z) => !removeSet.has(z.unit)),
        markers: fl.markers.map((m) => {
          const hitUnit = removeSet.has(m.unit);
          const hitOv = Boolean(m.override_unit && removeSet.has(m.override_unit));
          if (!hitUnit && !hitOv) return m;
          return {
            ...m,
            unit: hitUnit ? publicFallback : m.unit,
            override_unit: hitOv ? publicFallback : m.override_unit,
          };
        }),
        bathrooms: fl.bathrooms.map((b) => {
          const hitUnit = removeSet.has(b.unit);
          const hitOv = Boolean(b.override_unit && removeSet.has(b.override_unit));
          if (!hitUnit && !hitOv) return b;
          return {
            ...b,
            unit: hitUnit ? publicFallback : b.unit,
            override_unit: hitOv ? publicFallback : b.override_unit,
          };
        }),
      });

      const nextUnitsList = prev.units_list.filter((u) => !removeSet.has(u));
      if (!nextUnitsList.some((u) => isPublicUnit(u))) {
        nextUnitsList.push(publicFallback);
      }
      const nextDeleted = Array.from(
        new Set([...(prev.deletedUnits || []), ...cleanTargets])
      );

      return withSyncedFloors(
        {
          ...prev,
          units_list: nextUnitsList,
          deletedUnits: nextDeleted,
        },
        getStandardFloors(prev).map(cleanFloor),
        prev.non_standard_floors.map(cleanFloor)
      );
    });
  };

  const handleAddUnit = (unitName: string) => {
    mutateWorkspace((prev) => {
      const nextDeleted = (prev.deletedUnits || []).filter((u) => u !== unitName);
      if (prev.units_list.includes(unitName)) {
        return { ...prev, deletedUnits: nextDeleted };
      }
      const next = [...prev.units_list];
      const pubIdx = next.findIndex((u) => u.includes('公設'));
      if (pubIdx >= 0) next.splice(pubIdx, 0, unitName);
      else next.push(unitName);
      return { ...prev, units_list: next, deletedUnits: nextDeleted };
    });
  };

  const handleUpdateAllocationRule = (params: AllocationRuleUpdateParams) => {
    mutateWorkspace((prev) => {
      const matchAlloc = (a: {
        quoteItemId: string;
        quoteItemName: string;
        perimeterMode: string;
        multiplier: number;
      }) =>
        (a.quoteItemId === params.billingItemId ||
          a.quoteItemName.trim() === params.billingItemName.trim()) &&
        a.perimeterMode === params.oldPerimeterMode &&
        a.multiplier === params.oldMultiplier;

      if (params.isPerMarkerOverride && params.overrideMarkerIds?.length) {
        const targetIds = new Set(params.overrideMarkerIds);
        const patchFloor = (fl: FloorPlanData): FloorPlanData => ({
          ...fl,
          markers: fl.markers.map((m) => {
            if (!targetIds.has(m.id) || !Array.isArray(m.override_quote_allocations)) {
              return m;
            }
            return {
              ...m,
              override_quote_allocations: m.override_quote_allocations.map((a) =>
                matchAlloc(a)
                  ? {
                      ...a,
                      perimeterMode: params.nextPerimeterMode,
                      multiplier: params.nextMultiplier,
                    }
                  : a
              ),
            };
          }),
        });
        return withSyncedFloors(
          prev,
          getStandardFloors(prev).map(patchFloor),
          prev.non_standard_floors.map(patchFloor)
        );
      }

      const found = findScheduleEntry(prev.schedule_dict, params.code);
      if (!found) return prev;
      const nowIso = new Date().toISOString();
      if (params.floorGroupId && Array.isArray(found.entry.floorGroups)) {
        return {
          ...prev,
          last_edited_schedule_row: `${found.entry.code}::${params.floorGroupId}`,
          schedule_dict: {
            ...prev.schedule_dict,
            [found.key]: {
              ...found.entry,
              floorGroups: found.entry.floorGroups.map((g) =>
                g.id === params.floorGroupId
                  ? {
                      ...g,
                      edited_at: nowIso,
                      quoteAllocations: g.quoteAllocations.map((a) =>
                        matchAlloc(a)
                          ? {
                              ...a,
                              perimeterMode: params.nextPerimeterMode,
                              multiplier: params.nextMultiplier,
                            }
                          : a
                      ),
                    }
                  : g
              ),
            },
          },
        };
      }
      if (!Array.isArray(found.entry.quoteAllocations)) return prev;
      return {
        ...prev,
        last_edited_schedule_row: found.entry.code,
        schedule_dict: {
          ...prev.schedule_dict,
          [found.key]: {
            ...found.entry,
            edited_at: nowIso,
            quoteAllocations: found.entry.quoteAllocations.map((a) =>
              matchAlloc(a)
                ? {
                    ...a,
                    perimeterMode: params.nextPerimeterMode,
                    multiplier: params.nextMultiplier,
                  }
                : a
            ),
          },
        },
      };
    });
    showToast(
      'success',
      `已更新 ${params.code}${
        params.floorGroupLabel
          ? `（${params.floorGroupLabel}）`
          : params.isPerMarkerOverride
            ? ' (局部客製)'
            : ''
      }：×${params.nextMultiplier} 並即時重算`
    );
  };

  const handleToggleHotspotAllocation = (params: HotspotAllocationToggleParams) => {
    const targetNorm = normalizeCode(params.code);
    if (!targetNorm) return;

    const matchesItem = (a: { quoteItemId: string; quoteItemName: string }) =>
      a.quoteItemId === params.billingItemId ||
      a.quoteItemName.trim() === params.billingItemName.trim();

    mutateWorkspace((prev) => {
      const applyToMarker = (m: FloorPlanData['markers'][number]) => {
        const baseAllocs = getEffectiveMarkerAllocations(
          m,
          prev.schedule_dict,
          params.floorId
        ).allocations;
        let nextAllocs = baseAllocs;
        if (params.action === 'mount') {
          if (!baseAllocs.some(matchesItem)) {
            nextAllocs = [
              ...baseAllocs,
              {
                id: `m_${m.id}_${params.billingItemId}_${Date.now()}`,
                quoteItemId: params.billingItemId,
                quoteItemName: params.billingItemName,
                perimeterMode: params.perimeterMode || 'four_sides',
                multiplier: params.multiplier ?? 1,
              },
            ];
          }
        } else {
          nextAllocs = baseAllocs.filter((a) => !matchesItem(a));
        }
        return {
          ...m,
          override_quote_allocations: nextAllocs,
        };
      };

      const patchTargetFloor = (fl: FloorPlanData): FloorPlanData => {
        if (fl.id !== params.floorId) return fl;
        let changed = false;
        const nextMarkers = fl.markers.map((m) => {
          if (m.ignored) return m;
          const match =
            params.scope === 'floor_code'
              ? normalizeCode(m.code) === targetNorm
              : m.id === params.markerId;
          if (!match) return m;
          changed = true;
          return applyToMarker(m);
        });
        return changed ? { ...fl, markers: nextMarkers } : fl;
      };

      return withSyncedFloors(
        prev,
        getStandardFloors(prev).map(patchTargetFloor),
        prev.non_standard_floors.map(patchTargetFloor)
      );
    });

    const scopeLabel =
      params.scope === 'floor_code'
        ? '本圖層同編號'
        : params.scope === 'floor_slot'
          ? '標準層該點位'
          : '此單點';
    showToast(
      'success',
      params.action === 'mount'
        ? `已將 ${targetNorm}（${scopeLabel}）掛載至「${params.billingItemName}」並重算`
        : `已將 ${targetNorm}（${scopeLabel}）從「${params.billingItemName}」移除並重算`
    );
  };

  const handleToggleMarkerIgnored = (
    floorId: string,
    markerId: string,
    ignored: boolean
  ) => {
    handleUpdateFloorById(floorId, (prev) => ({
      ...prev,
      markers: prev.markers.map((m) =>
        m.id === markerId ? { ...m, ignored } : m
      ),
    }));
  };

  const handleJumpToFloor2D = (floorId: string, code: string) => {
    setJumpHighlightCode(code);
    const stdMatch = standardFloors.find((f) => f.id === floorId);
    if (stdMatch) {
      setInspectFloorId(null);
      setActiveStandardFloorId(stdMatch.id);
      setActiveTab('map');
      pushNavState({
        kind: 'workspace',
        projectId: activeLoadedProjectKeyRef.current,
        step: 'map',
        floorId: stdMatch.id,
        inspectFloorId: null,
        modal: null,
      });
    } else {
      handleOpenInspectFloor(floorId);
    }
  };

  // Tab 4 & 5 equipment & billing handlers
  const handleUpdateSpaceBaseOverrides = (overrides: SpaceBaseOverrides) => {
    mutateWorkspace((prev) => ({
      ...prev,
      space_base_overrides: overrides,
    }));
  };

  const handleUpdateBillingItem = (
    updatedItem: BillingItemConfig,
    saveCloudImmediately = false
  ) => {
    const prevItem = workspace.billing_items.find((i) => i.id === updatedItem.id);
    // [Y6] Prevent renaming an enabled billing item to duplicate another enabled billing item
    const normNewName = updatedItem.name.trim();
    if (
      updatedItem.enabled &&
      normNewName &&
      workspace.billing_items.some(
        (b) => b.id !== updatedItem.id && b.enabled && b.name.trim() === normNewName
      )
    ) {
      showToast('error', `已存在同名的啟用工項「${normNewName}」，請使用不重複的名稱`);
      return;
    }
    const isNonCad = !updatedItem.kind.startsWith('cad_');
    const onlyUnreview =
      isNonCad &&
      prevItem !== undefined &&
      prevItem.reviewed === true &&
      updatedItem.reviewed === false &&
      prevItem.name === updatedItem.name &&
      prevItem.unit === updatedItem.unit &&
      prevItem.enabled === updatedItem.enabled &&
      prevItem.equipment_mode === updatedItem.equipment_mode &&
      prevItem.link_mode === updatedItem.link_mode &&
      prevItem.base_delta === updatedItem.base_delta &&
      prevItem.base_multiplier === updatedItem.base_multiplier &&
      prevItem.manual_qty === updatedItem.manual_qty &&
      prevItem.manual_qty_override === updatedItem.manual_qty_override &&
      JSON.stringify(prevItem.target_billing_item_ids || []) ===
        JSON.stringify(updatedItem.target_billing_item_ids || []);

    const stampedItem: BillingItemConfig =
      isNonCad && !onlyUnreview
        ? { ...updatedItem, edited_at: new Date().toISOString() }
        : updatedItem;

    const sourceKeysChanged =
      Boolean(stampedItem.kind.startsWith('cad_')) &&
      prevItem !== undefined &&
      (prevItem.enabled !== stampedItem.enabled ||
        JSON.stringify([...(prevItem.source_keys || [])].sort()) !==
          JSON.stringify([...(stampedItem.source_keys || [])].sort()));

    let nextWorkspace: WorkspaceState = {
      ...workspace,
      updated_at: new Date().toISOString(),
      ...(isNonCad ? { last_edited_equipment_id: stampedItem.id } : {}),
      billing_items: workspace.billing_items.map((item) =>
        item.id === stampedItem.id ? stampedItem : item
      ),
    };

    // Single source of truth: update ONLY affected allocations without wiping user multipliers or floor groups
    if (sourceKeysChanged) {
      nextWorkspace = syncAllocationsAfterBillingItemsUpdate(nextWorkspace, {
        id: stampedItem.id,
        enabled: stampedItem.enabled,
      });
    }

    setWorkspace(nextWorkspace);
    workspaceRef.current = nextWorkspace;
    markWorkspaceDirty();

    if (saveCloudImmediately) {
      void handleSaveToCloud(nextWorkspace);
    }
  };

  const handleAddBillingItem = (newItem: BillingItemConfig) => {
    // [Y6] Prevent adding duplicate-name enabled billing items
    const normNewName = newItem.name.trim();
    if (
      newItem.enabled &&
      normNewName &&
      workspace.billing_items.some((b) => b.enabled && b.name.trim() === normNewName)
    ) {
      showToast('error', `已存在同名的啟用工項「${normNewName}」，請使用不重複的名稱`);
      return;
    }
    const isNonCad = !newItem.kind.startsWith('cad_');
    const stamped: BillingItemConfig = isNonCad
      ? { ...newItem, edited_at: newItem.edited_at || new Date().toISOString() }
      : newItem;
    mutateWorkspace((prev) => ({
      ...prev,
      ...(isNonCad ? { last_edited_equipment_id: stamped.id } : {}),
      billing_items: [...prev.billing_items, stamped],
    }));
    showToast('success', `已新增${isNonCad ? '設備' : '工項'}：${stamped.name}`);
  };

  useEffect(() => {
    if (isDemoMode || !workspace.active_quote_template_id) return;
    const activeTpl = quoteTemplates.find(
      (t) => t.id === workspace.active_quote_template_id
    );
    if (!activeTpl) return;
    const { items, changed } = ensureActiveQuoteTemplateItems(
      workspace.billing_items,
      activeTpl
    );
    if (!changed) return;
    const nextWs: WorkspaceState = {
      ...workspace,
      billing_items: items,
    };
    workspaceRef.current = nextWs;
    setWorkspace(nextWs);
  }, [isDemoMode, workspace, quoteTemplates]);

  const handleClearCodeMarkerOverrides = (code: string) => {
    const targetNorm = normalizeCode(code) || code;
    let clearedCount = 0;
    mutateWorkspace((prev) => {
      const clearFloor = (fl: FloorPlanData): FloorPlanData => {
        let changed = false;
        const nextMarkers = fl.markers.map((m) => {
          if ((normalizeCode(m.code) || m.code) !== targetNorm) return m;
          if (
            m.override_quote_allocations === undefined &&
            m.override_category === undefined
          ) {
            return m;
          }
          changed = true;
          clearedCount += 1;
          const copy = { ...m };
          delete copy.override_quote_allocations;
          delete copy.override_category;
          return copy;
        });
        return changed ? { ...fl, markers: nextMarkers } : fl;
      };
      return withSyncedFloors(
        prev,
        getStandardFloors(prev).map(clearFloor),
        prev.non_standard_floors.map(clearFloor)
      );
    });
    if (clearedCount > 0) {
      showToast('success', `已清除「${code}」共 ${clearedCount} 處標點局部覆寫，恢復套用門窗表掛載`);
    } else {
      showToast('info', `「${code}」目前無標點局部覆寫`);
    }
  };

  const handleDeleteBillingItem = (itemId: string) => {
    // [Y6] Remove all dangling references in schedule_dict, floorGroups, marker overrides, and equipment merge targets
    mutateWorkspace((prev) => {
      const stripItemAllocs = (allocs?: QuoteAllocation[]) =>
        Array.isArray(allocs) ? allocs.filter((a) => a.quoteItemId !== itemId) : allocs;

      const nextSchedule: Record<string, ScheduleEntry> = {};
      for (const [k, entry] of Object.entries(prev.schedule_dict)) {
        const nextAllocs = stripItemAllocs(entry.quoteAllocations);
        const nextGroups = Array.isArray(entry.floorGroups)
          ? entry.floorGroups.map((g) => ({
              ...g,
              quoteAllocations: stripItemAllocs(g.quoteAllocations) ?? [],
            }))
          : undefined;
        nextSchedule[k] = {
          ...entry,
          ...(nextAllocs !== undefined ? { quoteAllocations: nextAllocs } : {}),
          ...(nextGroups ? { floorGroups: nextGroups } : {}),
        };
      }

      const cleanFloor = (fl: FloorPlanData): FloorPlanData => {
        let changed = false;
        const nextMarkers = fl.markers.map((m) => {
          if (!Array.isArray(m.override_quote_allocations)) return m;
          const next = m.override_quote_allocations.filter((a) => a.quoteItemId !== itemId);
          if (next.length === m.override_quote_allocations.length) return m;
          changed = true;
          return { ...m, override_quote_allocations: next };
        });
        return changed ? { ...fl, markers: nextMarkers } : fl;
      };

      const nextBillingItems = prev.billing_items
        .filter((i) => i.id !== itemId)
        .map((i) => {
          if (!Array.isArray(i.target_billing_item_ids)) return i;
          const filtered = i.target_billing_item_ids.filter((tid) => tid !== itemId);
          if (filtered.length === i.target_billing_item_ids.length) return i;
          return { ...i, target_billing_item_ids: filtered };
        });

      return withSyncedFloors(
        {
          ...prev,
          schedule_dict: nextSchedule,
          billing_items: nextBillingItems,
        },
        getStandardFloors(prev).map(cleanFloor),
        prev.non_standard_floors.map(cleanFloor)
      );
    });
    showToast('info', '已移除該工項並同步清理殘留掛載');
  };

  const handleReorderEquipmentItems = (orderedCustomIds: string[]) => {
    mutateWorkspace((prev) => {
      const isCustomEquipment = (b: BillingItemConfig) =>
        !b.id.startsWith('cad_') &&
        !b.kind.startsWith('cad_') &&
        !isQuoteTemplateBillingItem(b);

      const customById = new Map<string, BillingItemConfig>();
      for (const b of prev.billing_items) {
        if (isCustomEquipment(b)) customById.set(b.id, b);
      }

      const orderedCustom: BillingItemConfig[] = [];
      const seen = new Set<string>();
      for (const id of orderedCustomIds) {
        const hit = customById.get(id);
        if (hit && !seen.has(id)) {
          orderedCustom.push(hit);
          seen.add(id);
        }
      }
      for (const b of prev.billing_items) {
        if (isCustomEquipment(b) && !seen.has(b.id)) {
          orderedCustom.push(b);
          seen.add(b.id);
        }
      }

      let cursor = 0;
      const nextItems = prev.billing_items.map((b) =>
        isCustomEquipment(b) ? orderedCustom[cursor++] : b
      );
      return {
        ...prev,
        billing_items: nextItems,
      };
    });
  };

  const handleUpdateTableSort = useCallback(
    (tableKey: 'schedule' | 'billing_detail', sort: TableSortPref) => {
      mutateWorkspace((prev) => ({
        ...prev,
        table_sorts: {
          ...(prev.table_sorts || {}),
          [tableKey]: sort,
        },
      }));
    },
    [mutateWorkspace]
  );

  const handleSaveQuoteTemplates = useCallback(
    async (nextQuoteTemplates: QuoteTemplate[], toastMsg?: string) => {
      setQuoteTemplates(nextQuoteTemplates);
      saveCachedQuoteTemplates(nextQuoteTemplates);

      const curWs = workspaceRef.current;
      if (curWs.active_quote_template_id) {
        const updatedActiveTpl = nextQuoteTemplates.find(
          (t) => t.id === curWs.active_quote_template_id
        );
        if (updatedActiveTpl) {
          const { items: ensured } = ensureActiveQuoteTemplateItems(
            curWs.billing_items,
            updatedActiveTpl
          );
          const qtById = new Map(updatedActiveTpl.items.map((q) => [q.id, q]));
          const syncedItems = ensured.map((bi) => {
            const qt = bi.quote_template_item_id ? qtById.get(bi.quote_template_item_id) : undefined;
            if (!qt) return bi;
            return {
              ...bi,
              name: qt.name,
              unit: qt.unit || bi.unit,
              unit_price: Number(qt.unit_price) || 0,
              loss_factor:
                qt.loss_factor != null && Number.isFinite(qt.loss_factor) && qt.loss_factor > 0
                  ? qt.loss_factor
                  : bi.loss_factor,
            };
          });
          const nextWs: WorkspaceState = {
            ...curWs,
            updated_at: new Date().toISOString(),
            billing_items: syncedItems,
          };
          workspaceRef.current = nextWs;
          setWorkspace(nextWs);
          markWorkspaceDirty();
        }
      }

      if (gasConfig.url) {
        try {
          await saveCloudQuoteTemplates(gasConfig, nextQuoteTemplates, {
            templates,
            customBlocks,
          });
          if (toastMsg) {
            showToast('success', `${toastMsg}（已同步至 Google 試算表）`);
          }
        } catch (err) {
          showToast(
            'info',
            `${toastMsg || '已存於本機'}（雲端同步略過：${
              err instanceof Error ? err.message : '未連線'
            }）`
          );
        }
      } else if (toastMsg) {
        showToast('success', `${toastMsg}（已暫存本機，綁定 GAS 後自動同步試算表）`);
      }
    },
    [gasConfig, templates, customBlocks, showToast]
  );

  const handleApplyQuoteTemplate = (tpl: QuoteTemplate) => {
    mutateWorkspace((prev) =>
      applyDefaultAllocationsToWorkspace(
        {
          ...prev,
          active_quote_template_id: tpl.id,
          billing_items: buildBillingItemsFromQuoteTemplate(tpl, prev.billing_items),
        },
        { overwriteExisting: true }
      )
    );
    showToast(
      'success',
      `📋 已切換報價單為「${tpl.name}」（共 ${tpl.items.length} 項），已自動重新配對門窗掛載與次數`
    );
  };

  const handleSyncPriceToQuoteTemplate = async (editedItem: BillingItemConfig) => {
    const activeId = workspace.active_quote_template_id;
    const targetTpl = activeId ? quoteTemplates.find((t) => t.id === activeId) : null;
    if (!targetTpl) {
      showToast('info', '請先於請款報價台上方選擇一份建商報價單範本');
      return;
    }

    let matched = false;
    const updatedItems = targetTpl.items.map((it) => {
      if (
        (editedItem.quote_template_item_id && it.id === editedItem.quote_template_item_id) ||
        it.name.trim() === editedItem.name.trim()
      ) {
        matched = true;
        return {
          ...it,
          unit: editedItem.unit,
          unit_price: editedItem.unit_price,
          loss_factor: editedItem.loss_factor,
        };
      }
      return it;
    });

    if (!matched) {
      updatedItems.push({
        id: `qti_sync_${Date.now()}`,
        name: editedItem.name,
        unit: editedItem.unit,
        unit_price: editedItem.unit_price,
        loss_factor: editedItem.loss_factor,
        source_mode: editedItem.kind.startsWith('cad_') ? 'cad_sources' : 'equipment',
        source_keys: Array.isArray(editedItem.source_keys) ? [...editedItem.source_keys] : [],
        equipment_link:
          editedItem.link_mode === 'per_bath'
            ? 'per_bath'
            : editedItem.link_mode === 'per_kitchen'
              ? 'per_kitchen'
              : editedItem.link_mode === 'per_unit'
                ? 'per_unit'
                : editedItem.link_mode === 'per_floor'
                  ? 'per_floor'
                  : 'manual_zero',
        default_manual_qty: 0,
      });
    }

    const updatedTpl: QuoteTemplate = {
      ...targetTpl,
      updated_at: new Date().toISOString(),
      items: updatedItems,
    };
    const nextList = quoteTemplates.map((t) => (t.id === updatedTpl.id ? updatedTpl : t));

    // Also reflect the edited item in the current workspace immediately
    handleUpdateBillingItem(editedItem, false);

    await handleSaveQuoteTemplates(
      nextList,
      `🔄 已將「${editedItem.name}」單價 $${editedItem.unit_price}/${editedItem.unit} 同步回「${updatedTpl.name}」`
    );
  };

  const handleCreateCustomBlock = async (block: BlockDefinition) => {
    const nextBlocks = [block, ...customBlocks];
    setCustomBlocks(nextBlocks);
    saveCachedCustomBlocks(nextBlocks);
    if (!isDemoMode && gasConfig.url) {
      try {
        await saveCloudTemplates(gasConfig, templates, nextBlocks);
        showToast('success', `自訂積木「${block.name}」已同步至雲端`);
      } catch {
        showToast('info', `自訂積木「${block.name}」已暫存於本機`);
      }
    }
  };

  const inspectedFloor = useMemo(
    () => workspace.non_standard_floors.find((f) => f.id === inspectFloorId) || null,
    [workspace.non_standard_floors, inspectFloorId]
  );

  const lobbyCards = useMemo<LobbyProjectCard[]>(() => {
    const lastActiveId = loadLastActiveProjectId();
    const raw: LobbyProjectCard[] = [];
    const activeKey = activeLoadedProjectKey;
    const isCurrentUnsavedNew =
      activeKey !== null &&
      !isDemoMode &&
      !projects.some((p) => p.project_name === workspace.project_name);

    if (isCurrentUnsavedNew) {
      raw.push({
        id: workspace.project_name,
        name: workspace.project_name,
        isDemo: false,
        isUnsavedLocal: true,
        isCurrentlyOpen: true,
        hasUnsavedChanges,
        confirmedTotal: computed.summary.self_total,
        updatedAt: workspace.updated_at,
        standardFloors: computed.space_bases.standard_floors,
        unitCount: computed.space_bases.units_per_floor,
        bathCount: computed.space_bases.baths_per_floor,
        workflowCompletedCount: countCompletedWorkflowSteps(workspace.workflowProgress),
      });
    }

    for (const p of projects) {
      const isCurrent = activeKey === p.project_name && !isDemoMode;
      const wfCount = isCurrent
        ? countCompletedWorkflowSteps(workspace.workflowProgress)
        : workflowProgressMeta[p.project_name] ?? p.workflow_completed_count;
      raw.push({
        id: p.project_name,
        name: p.project_name,
        isDemo: false,
        isCurrentlyOpen: isCurrent,
        isLastActive: !isCurrent && lastActiveId === p.project_name,
        hasUnsavedChanges: isCurrent && hasUnsavedChanges,
        confirmedTotal: isCurrent ? computed.summary.self_total : p.confirmed_total,
        updatedAt: isCurrent && hasUnsavedChanges ? workspace.updated_at : p.updated_at,
        source: p.source,
        standardFloors: isCurrent ? computed.space_bases.standard_floors : p.standard_floors,
        unitCount: isCurrent ? computed.space_bases.units_per_floor : p.unit_count,
        bathCount: isCurrent ? computed.space_bases.baths_per_floor : p.bath_count,
        workflowCompletedCount: wfCount,
      });
    }

    const isDemoCurrent = activeKey === '__demo__' && isDemoMode;
    raw.push({
      id: '__demo__',
      name: '範例案場 — 翡翠森活 15F（Demo）',
      isDemo: true,
      isCurrentlyOpen: isDemoCurrent,
      confirmedTotal: isDemoCurrent
        ? computed.summary.self_total
        : demoBaseline.summary.self_total,
      standardFloors: isDemoCurrent
        ? computed.space_bases.standard_floors
        : demoBaseline.space_bases.standard_floors,
      unitCount: isDemoCurrent
        ? computed.space_bases.units_per_floor
        : demoBaseline.space_bases.units_per_floor,
      bathCount: isDemoCurrent
        ? computed.space_bases.baths_per_floor
        : demoBaseline.space_bases.baths_per_floor,
      workflowCompletedCount: isDemoCurrent
        ? countCompletedWorkflowSteps(workspace.workflowProgress)
        : undefined,
    });

    return applyProjectOrder(raw, projectOrder, '__demo__');
  }, [
    activeLoadedProjectKey,
    computed.space_bases.baths_per_floor,
    computed.space_bases.standard_floors,
    computed.space_bases.units_per_floor,
    computed.summary.self_total,
    demoBaseline.space_bases.baths_per_floor,
    demoBaseline.space_bases.standard_floors,
    demoBaseline.space_bases.units_per_floor,
    demoBaseline.summary.self_total,
    hasUnsavedChanges,
    isDemoMode,
    projectOrder,
    projects,
    workflowProgressMeta,
    workspace.project_name,
    workspace.updated_at,
    workspace.workflowProgress,
  ]);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col overflow-x-clip">
      {availableAppUpdate && (
        <div
          role="status"
          className="sticky top-0 z-[70] bg-gradient-to-r from-sky-600 via-cyan-600 to-emerald-600 text-white px-3 py-2 flex flex-wrap items-center justify-center gap-2 shadow-lg border-b border-white/20"
        >
          <span className="text-xs sm:text-sm font-bold flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 shrink-0" />
            發現新版本 {availableAppUpdate.fullVersion}（目前 {__APP_FULL_VERSION__}）
          </span>
          <button
            type="button"
            disabled={updatingApp}
            onClick={async () => {
              setUpdatingApp(true);
              await forceRefreshAppPreservingCredentials({ clearVisualCaches: true });
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white text-slate-950 hover:bg-sky-50 disabled:opacity-60 text-xs font-extrabold shadow transition cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${updatingApp ? 'animate-spin' : ''}`} />
            {updatingApp ? '更新中...' : '點此立即更新（保留連線設定）'}
          </button>
          <button
            type="button"
            onClick={() => setAvailableAppUpdate(null)}
            aria-label="稍後再更新"
            className="p-1 rounded-full hover:bg-white/20 transition cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      {appView === 'lobby' ? (
        <ProjectLobby
          cards={lobbyCards}
          hasGasConfig={Boolean(gasConfig.url)}
          isLegacyGas={Boolean(
            gasConfig.url &&
              getDetectedGasVersion(gasConfig.url) &&
              !isGasV4OrNewer(gasConfig.url)
          )}
          detectedGasVersion={gasConfig.url ? getDetectedGasVersion(gasConfig.url) : null}
          syncStatus={syncStatus}
          refreshingList={refreshingList}
          openingProjectId={openingProjectId}
          deletingProjectId={deletingLobbyProjectId}
          engineInfo={engineInfo}
          isEngineOnline={isEngineOnline}
          editingProjectId={lobbyEditingProjectId}
          onEditingProjectIdChange={(nextId) => {
            if (nextId !== null) {
              setLobbyEditingProjectId(nextId);
              openModalWithHistory('rename_project');
            } else {
              closeModalWithHistory('rename_project');
            }
          }}
          onOpenProjectAssets={() => openModalWithHistory('project_assets')}
          onOpenProject={(cardId) => void handleOpenProjectFromLobby(cardId)}
          onReorderProjects={handleReorderProjects}
          onRenameProject={handleRenameProject}
          onRequestDeleteProject={handleRequestDeleteLobbyProject}
          onRefreshList={() => void refreshCloudProjectList(gasConfig, { silentToast: false })}
          onOpenSettings={() => openModalWithHistory('settings')}
        />
      ) : (
        <>
      {/* ================================================================= */}
      {/* TOP COMPACT ACTION BAR                                            */}
      {/* ================================================================= */}
      <header className="sticky top-0 z-30 bg-slate-950/90 backdrop-blur-md border-b border-slate-800/90 safe-top">
        <div className="max-w-7xl mx-auto px-2.5 sm:px-4 h-14 flex items-center justify-between gap-2">
          {/* Left: Main Menu Button (returns to Project Lobby) */}
          <div className="flex items-center gap-2 min-w-0 flex-1 max-w-md">
            <button
              type="button"
              onClick={handleReturnToLobby}
              aria-label={`返回案場主選單（目前案場：${workspace.project_name}）`}
              title={`點擊返回案場主選單（未稅總計 $${computed.summary.self_total.toLocaleString()}）`}
              className="group min-w-0 max-w-full flex items-center gap-2 rounded-xl bg-slate-900 hover:bg-slate-800/95 border border-slate-700/90 hover:border-sky-500/55 px-2.5 sm:px-3 py-1.5 text-left transition cursor-pointer"
            >
              <span className="shrink-0 p-1 rounded-lg bg-sky-500/15 border border-sky-500/35 text-sky-400 group-hover:bg-sky-500/25 transition">
                <LayoutGrid className="w-3.5 h-3.5" />
              </span>
              <div className="min-w-0 flex flex-col leading-tight">
                <span className="truncate text-xs sm:text-sm font-bold text-slate-100">
                  {workspace.project_name}
                </span>
                <span className="hidden sm:inline-block truncate text-[10px] text-slate-400 group-hover:text-sky-300 transition">
                  主選單 · 未稅 ${computed.summary.self_total.toLocaleString()}
                </span>
              </div>
            </button>

            <span
              title={`版本型號：${__APP_FULL_VERSION__}`}
              className="shrink-0 px-1.5 py-0.5 rounded-md bg-slate-900/80 border border-slate-800 text-[10px] font-mono text-slate-400 select-none"
            >
              {__APP_VERSION__}
            </span>

            {isDemoMode ? (
              <span className="hidden xl:inline-flex shrink-0 items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/35 text-[10px] font-bold text-amber-300">
                <CloudOff className="w-3 h-3" />
                Demo
              </span>
            ) : (
              Boolean(gasConfig.url) &&
              (syncStatus === 'syncing_list' || syncStatus === 'fetching_project') && (
                <span
                  aria-label="雲端載入中"
                  className="hidden md:inline-flex shrink-0 items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-bold whitespace-nowrap bg-sky-500/15 border-sky-500/40 text-sky-300"
                >
                  <RefreshCw className="w-2.5 h-2.5 animate-spin" />
                  {syncStatus === 'syncing_list' ? '同步清單中...' : '載入案場中...'}
                </span>
              )
            )}
          </div>

          {/* Right: Compact Action Buttons */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleGlobalUndo}
              disabled={undoStack.length === 0}
              aria-label="復原上一動"
              className="px-2 sm:px-2.5 py-1.5 rounded-xl border border-slate-700/90 bg-slate-900 hover:bg-slate-800 disabled:opacity-40 disabled:hover:bg-slate-900 text-slate-200 text-xs font-bold flex items-center gap-1 transition whitespace-nowrap"
              title={
                undoStack.length > 0
                  ? `復原上一動（最多 3 動，目前可復原 ${undoStack.length} 步）`
                  : '目前無可復原的操作'
              }
            >
              <Undo2 className="w-3.5 h-3.5" />
              <span>復原{undoStack.length > 0 ? ` (${undoStack.length})` : ''}</span>
            </button>
            <button
              type="button"
              onClick={() => (showPreReviewPage ? closePreReviewPage() : openPreReviewPage())}
              aria-label="AI 預審確認頁"
              className={`px-2.5 sm:px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition whitespace-nowrap ${
                showPreReviewPage
                  ? 'border-cyan-400 bg-cyan-500 text-slate-950 shadow'
                  : 'border-indigo-500/45 bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-200'
              }`}
              title="開啟 AI 全域預審確認頁（重跑預審包／檢視異動與待確認項目）"
            >
              <Sparkles className="w-4 h-4" />
              <span className="hidden sm:inline">AI 預審</span>
            </button>
            <button
              type="button"
              onClick={() => openModalWithHistory('audit_center')}
              aria-label="AI 核對中心"
              className="px-2.5 sm:px-3 py-1.5 rounded-xl border border-cyan-500/45 bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 text-xs font-bold flex items-center gap-1.5 transition whitespace-nowrap"
              title="門窗表 PDF 尺寸核對與標準層分類健檢"
            >
              <ShieldCheck className="w-4 h-4" />
              <span className="hidden sm:inline">AI 核對中心</span>
            </button>
            <button
              type="button"
              onClick={() => void handleRefreshProject()}
              disabled={loadingProject}
              className="p-2 sm:px-2.5 sm:py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 text-xs font-semibold flex items-center gap-1 transition"
              title="重整案場"
            >
              <RefreshCw className={`w-4 h-4 ${loadingProject ? 'animate-spin text-sky-400' : ''}`} />
              <span className="hidden lg:inline">重整</span>
            </button>

            {/* Unified Cloud Sync Status + Save to Cloud Button (Truthful on both mobile & desktop) */}
            {(() => {
              const isErr = !isDemoMode && Boolean(gasConfig.url) && autoSaveState === 'error';
              const isSaving =
                !isDemoMode &&
                Boolean(gasConfig.url) &&
                (savingCloud || autoSaveState === 'saving');
              const isDirty =
                !isDemoMode &&
                Boolean(gasConfig.url) &&
                !isErr &&
                !isSaving &&
                (hasUnsavedChanges || autoSaveState === 'pending');
              const isSynced =
                !isDemoMode &&
                Boolean(gasConfig.url) &&
                !isErr &&
                !isSaving &&
                !isDirty &&
                autoSaveState === 'synced';

              const btnClass = isErr
                ? 'bg-rose-500/20 hover:bg-rose-500/30 border-rose-500/55 text-rose-200'
                : isSaving
                  ? 'bg-sky-500/20 border-sky-400/60 text-sky-200'
                  : isDirty
                    ? 'bg-amber-500 hover:bg-amber-400 text-slate-950 border-amber-300 shadow-md shadow-amber-950/40'
                    : isSynced
                      ? 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/45 text-emerald-300'
                      : 'bg-slate-900 hover:bg-slate-800 text-slate-200 border-slate-700';

              const btnTitle = isErr
                ? autoSaveError || '雲端存檔失敗，點擊立即重試'
                : isSaving
                  ? '正在同步寫入雲端 Google 試算表…'
                  : isDirty
                    ? '尚有未儲存變更，點擊立即儲存至雲端'
                    : lastCloudSyncDisplay
                      ? `已確認雲端同步完成（${lastCloudSyncDisplay}），點擊可手動儲存完整明細`
                      : lastSyncedUpdatedAt
                        ? `最後同步：${formatTaiwanDateTime(lastSyncedUpdatedAt)}，點擊可手動儲存完整明細`
                        : '儲存至雲端 Google 試算表';

              const mobileLabel = isErr
                ? '重試'
                : isSaving
                  ? '儲存中'
                  : isDirty
                    ? '儲存'
                    : isSynced
                      ? '已同步'
                      : '儲存';

              const desktopLabel = isErr
                ? '存檔失敗・重試'
                : isSaving
                  ? '儲存中...'
                  : isDirty
                    ? '未儲存・儲存'
                    : isSynced
                      ? lastCloudSyncDisplay
                        ? `已同步 ${lastCloudSyncDisplay}`
                        : '已同步'
                      : '儲存至雲端';

              return (
                <button
                  type="button"
                  onClick={() => void handleSaveToCloud(undefined, false, false)}
                  disabled={savingCloud}
                  className={`relative px-2.5 sm:px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition whitespace-nowrap ${btnClass}`}
                  title={btnTitle}
                >
                  {isSaving ? (
                    <RefreshCw className="w-3.5 h-3.5 sm:w-4 sm:h-4 animate-spin" />
                  ) : isErr ? (
                    <AlertCircle className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                  ) : isSynced ? (
                    <CheckCircle2 className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                  ) : (
                    <Save className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                  )}
                  <span className="sm:hidden">{mobileLabel}</span>
                  <span className="hidden sm:inline">{desktopLabel}</span>
                  {isDirty && (
                    <span
                      className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-amber-300 ring-2 ring-slate-950 animate-pulse"
                      aria-label="尚有未儲存變更"
                    />
                  )}
                </button>
              );
            })()}

            <button
              type="button"
              onClick={() => openModalWithHistory('settings')}
              className="p-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white transition"
              title="GAS 雲端設定"
              aria-label="設定"
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* 6-Step Guidance Stepper Bar */}
        <WorkflowStepperBar
          activeTab={activeTab}
          workflowProgress={workspace.workflowProgress}
          collapsed={stepperCollapsed}
          preTaxTotal={computed.summary.self_total}
          onSelectTab={handleSelectWorkspaceTab}
          onToggleStep={handleToggleWorkflowStep}
          onToggleCollapsed={() => setStepperCollapsed((v) => !v)}
        />
      </header>

      {/* Non-Blocking Mobile Background Sync Bar (only while actively syncing/fetching on narrow screens) */}
      {!isDemoMode && (syncStatus === 'syncing_list' || syncStatus === 'fetching_project') && (
        <div
          aria-label="背景同步狀態條"
          className="md:hidden bg-sky-950/60 border-b border-sky-500/30 px-3 py-1 flex items-center justify-center gap-1.5 text-[11px] font-semibold text-sky-200"
        >
          <RefreshCw className="w-3 h-3 animate-spin text-sky-400" />
          <span>{syncStatus === 'syncing_list' ? '同步清單中...' : '載入案場中...'}</span>
        </div>
      )}

      {/* Dirty-Safe Cloud Newer Version Banner (Shown ONLY when cloud updatedAt > local AND user has unsaved edits) */}
      {cloudNewerNotice && (
        <div
          role="alert"
          aria-label="雲端有較新版本提示"
          className="bg-amber-950/75 border-b border-amber-400/55"
        >
          <div className="max-w-7xl mx-auto px-3 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 text-amber-100">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
              <span>
                <strong>雲端有較新版本</strong>（{cloudNewerNotice.cloudSource} 更新），因您有未儲存修改已保留畫面，是否載入覆蓋？
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={loadingProject}
                onClick={() => void handleLoadNewerCloudVersion()}
                className="px-3 py-1 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-slate-950 font-extrabold text-xs transition"
              >
                🔄 載入最新版覆蓋
              </button>
              <button
                type="button"
                onClick={() => setCloudNewerNotice(null)}
                className="px-2.5 py-1 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 font-semibold text-xs"
              >
                保留本機修改
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Lightweight Offline Engine Banner (Opened on tap of 🟠 light or locked DWG button) */}
      {offlineTipOpen && !isEngineOnline && (
        <div className="bg-amber-950/50 border-b border-amber-500/40">
          <div className="max-w-7xl mx-auto px-3 sm:px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 text-amber-100">
              <span className="shrink-0">🟠</span>
              <span>
                家裡電腦目前離線或未啟動引擎，請確認電腦開機連線後再試。
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={engineInfo.state === 'checking'}
                onClick={() => void runSingleEngineProbe(gasConfig.engineUrl, true)}
                className="px-3 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-slate-950 font-extrabold text-xs flex items-center gap-1 transition"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${engineInfo.state === 'checking' ? 'animate-spin' : ''}`}
                />
                重新偵測
              </button>
              <button
                type="button"
                onClick={() => {
                  setOfflineTipOpen(false);
                  openModalWithHistory('settings');
                }}
                className="px-2.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 font-semibold text-xs"
              >
                設定通道
              </button>
              <button
                type="button"
                onClick={() => setOfflineTipOpen(false)}
                className="p-1.5 rounded-lg text-amber-200/70 hover:text-white"
                aria-label="關閉離線提示"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Sticky Return-to-AI-Pre-Review Bar (when inspecting workspace/2D floor from Pre-Review) */}
      {!showPreReviewPage && !inspectedFloor && preReviewReturnContext && (() => {
        const remainingOpen =
          workspace.ai_pre_review_report?.pending_items.filter((p) => p.status === 'pending')
            .length ?? 0;
        const dupFloor = preReviewReturnContext.floorId
          ? allWorkspaceFloors.find((f) => f.id === preReviewReturnContext.floorId)
          : undefined;
        const activeDupIds = (preReviewReturnContext.duplicateMarkerIds || []).filter((mid) => {
          if (!dupFloor) return false;
          const m = dupFloor.markers.find((mk) => mk.id === mid);
          return Boolean(m && !m.ignored);
        });
        return (
          <div className="sticky top-0 z-30 bg-indigo-950/95 backdrop-blur border-b border-cyan-500/45 shadow-lg">
            <div className="max-w-7xl mx-auto px-3 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  onClick={handleReturnToPreReview}
                  className="shrink-0 px-3 py-1.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 transition cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>返回 AI 預審</span>
                  {remainingOpen > 0 && (
                    <span className="px-1.5 py-0.2 rounded-full bg-slate-950/20 font-mono text-[10px]">
                      {remainingOpen}
                    </span>
                  )}
                </button>
                <span className="text-xs text-cyan-100 font-semibold truncate">
                  正在核對：{preReviewReturnContext.targetLabel}
                </span>
              </div>
              {activeDupIds.length > 0 &&
                preReviewReturnContext.itemId &&
                preReviewReturnContext.floorId && (
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        handleAcknowledgePendingItem(
                          preReviewReturnContext.itemId!,
                          '已確認保留為雙門'
                        );
                        handleReturnToPreReview();
                      }}
                      className="px-2.5 py-1 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Check className="w-3 h-3" />
                      確認保留為雙門
                    </button>
                    {activeDupIds.map((mid) => (
                      <button
                        key={mid}
                        type="button"
                        onClick={() =>
                          handleIgnoreDuplicateMarkerFromPreReview(
                            preReviewReturnContext.itemId!,
                            preReviewReturnContext.floorId!,
                            mid
                          )
                        }
                        className="px-2.5 py-1 rounded-lg bg-rose-500 hover:bg-rose-400 text-white text-[11px] font-extrabold cursor-pointer"
                      >
                        排除重複：{mid}
                      </button>
                    ))}
                  </div>
                )}
            </div>
          </div>
        );
      })()}

      {/* ================================================================= */}
      {/* MAIN CONTENT VIEWPORT                                             */}
      {/* ================================================================= */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-4 pt-3.5 pb-6 sm:pb-8">
        {showPreReviewPage ? (
          <AiPreReviewPage
            projectName={workspace.project_name}
            projectId={workspace.project_id || workspace.project_name}
            activeQuoteTemplateId={workspace.active_quote_template_id ?? null}
            workspace={workspace}
            computed={computed}
            floors={allWorkspaceFloors}
            allCategories={allCategories}
            report={workspace.ai_pre_review_report}
            bundleMeta={preReviewBundleMeta}
            memoryRules={preReviewMemoryRules}
            busyGenerating={preReviewGenerating}
            busyApplying={preReviewApplying}
            busyMemory={preReviewMemoryBusy}
            isEngineOnline={isEngineOnline}
            engineBaseUrl={effectiveEngineBaseUrl}
            apiSecret={gasConfig.secret || ''}
            onGenerateBundle={handleGeneratePreReviewBundle}
            onApplyPreReview={handleApplyPreReview}
            onRevertAppliedChange={handleRevertAppliedChange}
            onRevertAppliedGroup={handleRevertAppliedGroup}
            onRevertAllAppliedChanges={handleRevertAllAppliedChanges}
            onResolvePendingItem={handleResolvePendingItem}
            onResolvePendingGroup={handleResolvePendingGroup}
            onApplyPendingCandidate={handleApplyPendingCandidate}
            onAcknowledgePendingItem={handleAcknowledgePendingItem}
            onReopenPendingItem={handleReopenPendingItem}
            onResolvePdfDiscrepancyRow={handleResolvePdfDiscrepancyRow}
            onApplyFloorBathOverride={handleApplyFloorBathOverride}
            onApplyZeroEquipmentBatch={handleApplyZeroEquipmentBatch}
            onIgnoreDuplicateMarkerInline={(pendingItemId, floorId, markerId) =>
              handleIgnoreDuplicateMarkerFromPreReview(pendingItemId, floorId, markerId, false)
            }
            onRefreshMemory={() => void refreshPreReviewMemory()}
            onDeleteMemoryRule={(id) => void handleDeletePreReviewMemoryRule(id)}
            onJumpToFloor={handleJumpFromPreReviewToFloor}
            onJumpToStep={handleJumpFromPreReviewToStep}
            onEnterWorkspace={() => {
              if (workspace.ai_pre_review_report?.status === 'ready') {
                mutateWorkspace((prev) =>
                  prev.ai_pre_review_report
                    ? {
                        ...prev,
                        ai_pre_review_report: { ...prev.ai_pre_review_report, status: 'reviewed' },
                      }
                    : prev
                );
              }
              closePreReviewPage();
            }}
          />
        ) : (
        <>
        {activeTab === 'floor_setup' && (
          <FloorSetupTab
            floors={allWorkspaceFloors}
            onChangeFloorRole={handleChangeFloorRole}
            onChangeMultiplier={handleChangeFloorMultiplier}
            onRenameFloor={handleRenameFloor}
            onCloneFloor={handleCloneFloor}
            onReorderFloors={handleReorderAllFloors}
            onInspectFloor={(floorId) => {
              setJumpHighlightCode(null);
              const isStd = standardFloors.some((f) => f.id === floorId);
              if (isStd) {
                setActiveStandardFloorId(floorId);
                setActiveTab('map');
                pushNavState({
                  kind: 'workspace',
                  projectId: activeLoadedProjectKeyRef.current,
                  step: 'map',
                  floorId,
                  inspectFloorId: null,
                  modal: null,
                });
              } else {
                handleOpenInspectFloor(floorId);
              }
            }}
            onDeleteFloor={handleDeleteAnyFloor}
          />
        )}

        {activeTab === 'map' && (
          <div className="space-y-2.5">
            {enabledStandardFloors.length > 1 && (
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                <span className="text-[11px] font-bold text-slate-400 shrink-0 mr-1">
                  標準層切換：
                </span>
                {enabledStandardFloors.map((fl) => {
                  const isActive = activeStandardFloor?.id === fl.id;
                  return (
                    <button
                      key={fl.id}
                      type="button"
                      onClick={() => handleSelectStandardFloor(fl.id)}
                      className={`shrink-0 px-3 py-1.5 rounded-full border text-xs font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap ${
                        isActive
                          ? 'bg-amber-500/20 border-amber-400/80 text-amber-200 shadow-sm'
                          : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                      }`}
                    >
                      <Star
                        className={`w-3 h-3 shrink-0 ${
                          isActive ? 'fill-amber-400 text-amber-400' : 'text-slate-500'
                        }`}
                      />
                      <span>{fl.name}</span>
                      <span className="font-mono text-[11px] opacity-85">
                        (×{fl.multiplier}層)
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {enabledStandardFloors.length === 0 || !activeStandardFloor ? (
              <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-6 text-center space-y-3">
                <p className="text-sm font-bold text-slate-200">
                  目前沒有啟用中的標準層
                </p>
                <p className="text-xs text-slate-400">
                  請前往「1. 設定樓層」將任一樓層切換為「標準層」後，即可檢視與編輯標準層 2D 平面圖。
                </p>
                <button
                  type="button"
                  onClick={() => handleSelectWorkspaceTab('floor_setup')}
                  className="px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-extrabold transition cursor-pointer"
                >
                  前往 1. 設定樓層
                </button>
              </div>
            ) : (
              <FloorPlanTab
                floor={activeStandardFloor}
                allFloors={allWorkspaceFloors}
                unitsList={workspace.units_list}
                deletedUnits={workspace.deletedUnits || []}
                scheduleDict={workspace.schedule_dict}
                billingItems={workspace.billing_items}
                customCategories={customCategories}
                allCategories={allCategories}
                spaceBases={computed.space_bases}
                initialHighlightCode={jumpHighlightCode}
                projectId={workspace.project_id}
                projectName={workspace.project_name}
                gasConfig={gasConfig}
                isDemoMode={isDemoMode}
                engineBaseUrl={effectiveEngineBaseUrl}
                isEngineOnline={isEngineOnline}
                onReconnectEngine={() => runSingleEngineProbe(gasConfig.engineUrl, true, false)}
                apiSecret={gasConfig.secret}
                triggerCategoryAuditNonce={categoryAuditNonce}
                onUpdateFloor={handleUpdateStandardFloor}
                onUpdateScheduleEntry={handleUpdateScheduleEntry}
                onAddUnit={handleAddUnit}
                onUpdateUnitsList={handleUpdateUnitsList}
                onDeleteUnits={handleDeleteUnits}
                onAddCustomCategory={handleAddCustomCategory}
                onAddScheduleEntry={handleAddScheduleEntry}
                onNotify={showToast}
                onRestoreStampSnapshot={handleRestoreStampSnapshot}
                outdatedSubStandardCount={outdatedSubStandardCount}
                onResyncAllSubStandard={handleResyncAllSubStandardFloors}
              />
            )}
          </div>
        )}

        {activeTab === 'floors' && (
          <FloorsTab
            standardFloor={activeStandardFloor ?? workspace.standard_floor}
            floors={workspace.non_standard_floors}
            scheduleDict={workspace.schedule_dict}
            onToggleFloor={(id, enabled) =>
              handleUpdateNonStandardFloor(id, (prev) => ({ ...prev, enabled }))
            }
            onToggleCompleted={(id, completed) =>
              handleUpdateNonStandardFloor(id, (prev) => ({ ...prev, is_completed: completed }))
            }
            onReorderFloors={handleReorderNonStandardFloors}
            onChangeMultiplier={(id, multiplier) =>
              handleUpdateNonStandardFloor(id, (prev) => ({ ...prev, multiplier }))
            }
            onInspectFloor={(id) => {
              setJumpHighlightCode(null);
              handleOpenInspectFloor(id);
            }}
            onDeleteFloor={handleDeleteNonStandardFloor}
            onRenameFloor={handleRenameFloor}
            onToggleSubStandard={handleToggleSubStandardFloor}
            onResyncSubStandard={handleResyncSubStandardFloor}
          />
        )}

        {activeTab === 'schedule' && (
          <ScheduleTab
            scheduleDict={workspace.schedule_dict}
            matrixRows={computed.matrix_rows}
            itemSheets={computed.item_sheets}
            cadUnitMismatches={computed.cad_unit_mismatches}
            standardFloor={activeStandardFloor ?? workspace.standard_floor}
            standardFloors={standardFloors}
            nonStandardFloors={workspace.non_standard_floors}
            spaceBases={computed.space_bases}
            unitsList={workspace.units_list}
            customCategories={customCategories}
            allCategories={allCategories}
            usedCategories={usedCategories}
            billingItems={workspace.billing_items}
            onUpdateEntry={handleUpdateScheduleEntry}
            onClearCodeMarkerOverrides={handleClearCodeMarkerOverrides}
            onAddEntry={handleAddScheduleEntry}
            onAddCustomCategory={handleAddCustomCategory}
            onDeleteCustomCategory={handleDeleteCustomCategory}
            onToggleMarkerIgnored={handleToggleMarkerIgnored}
            onJumpToFloor2D={handleJumpToFloor2D}
            onOpenAuditCenter={() => openModalWithHistory('audit_center')}
            dimensionAuditResult={dimensionAuditResult}
            aiAuditDecisions={workspace.ai_audit_decisions || {}}
            onApplyAiDimension={handleApplyAiDimension}
            onSkipAiDimension={handleSkipAiDimension}
            onResetAiDecision={handleResetAiDimensionDecision}
            hiddenCodes={workspace.hidden_schedule_codes || []}
            onToggleHideCode={handleToggleHideScheduleCode}
            onRestoreAllHiddenCodes={handleRestoreAllHiddenScheduleCodes}
            onDeleteEntry={handleDeleteScheduleEntry}
            onBatchUpdateEntries={handleBatchUpdateScheduleEntries}
            onUpdateFloorGroup={handleUpdateScheduleFloorGroup}
            onSetFloorGroups={handleSetScheduleFloorGroups}
            onBatchHideCodes={handleBatchHideScheduleCodes}
            onBatchDeleteEntries={handleBatchDeleteScheduleEntries}
            onCleanupSuffixedCodes={handleCleanupSuffixedCodes}
            lastEditedRowId={workspace.last_edited_schedule_row}
            savedSort={workspace.table_sorts?.schedule}
            onChangeSort={(s) => handleUpdateTableSort('schedule', s)}
            engineBaseUrl={engineInfo.activeUrl || gasConfig.engineUrl || ''}
          />
        )}

        {activeTab === 'equipment' && (
          <EquipmentTab
            billingItems={workspace.billing_items}
            computed={computed}
            unitsList={workspace.units_list}
            spaceBaseOverrides={workspace.space_base_overrides}
            customBlocks={customBlocks}
            enabledStdFloorsCount={standardFloors.filter((f) => f.enabled && f.multiplier > 0).length}
            lastEditedEquipmentId={workspace.last_edited_equipment_id}
            onUpdateSpaceBaseOverrides={handleUpdateSpaceBaseOverrides}
            onUpdateBillingItem={handleUpdateBillingItem}
            onAddBillingItem={handleAddBillingItem}
            onDeleteBillingItem={handleDeleteBillingItem}
            onReorderEquipmentItems={handleReorderEquipmentItems}
            onCreateCustomBlock={handleCreateCustomBlock}
          />
        )}

        {activeTab === 'billing' && (
          <BillingTab
            billingItems={workspace.billing_items}
            computed={computed}
            unitsList={workspace.units_list}
            customCategories={customCategories}
            quoteTemplates={quoteTemplates}
            activeQuoteTemplateId={workspace.active_quote_template_id ?? null}
            isSavingCloud={savingCloud}
            onUpdateBillingItem={handleUpdateBillingItem}
            onAddBillingItem={handleAddBillingItem}
            onUpdateAllocationRule={handleUpdateAllocationRule}
            onDeleteBillingItem={handleDeleteBillingItem}
            onApplyQuoteTemplate={handleApplyQuoteTemplate}
            onOpenQuoteManager={() => openModalWithHistory('quote_manager')}
            onSyncPriceToQuoteTemplate={handleSyncPriceToQuoteTemplate}
            onOpenEquipmentTab={() => handleSelectWorkspaceTab('equipment')}
            onNavigateToSchedule={() => handleSelectWorkspaceTab('schedule')}
            onExportExcel={() => void handleExportExcel()}
            exportingExcel={exportingExcel}
            standardFloor={activeStandardFloor ?? workspace.standard_floor}
            standardFloors={standardFloors}
            nonStandardFloors={workspace.non_standard_floors}
            scheduleDict={workspace.schedule_dict}
            allCategories={allCategories}
            onUpdateFloor={(floorId, updater) => handleUpdateFloorById(floorId, updater)}
            onToggleHotspotAllocation={handleToggleHotspotAllocation}
            savedDetailSort={workspace.table_sorts?.billing_detail}
            onChangeDetailSort={(s) => handleUpdateTableSort('billing_detail', s)}
          />
        )}
        </>
        )}
      </main>

      {/* Non-Standard Floor 2D Map Modal */}
      {inspectedFloor && (
        <div className="fixed inset-0 z-40 bg-slate-950/95 overflow-y-auto p-3 sm:p-5">
          <div className="max-w-6xl mx-auto space-y-2.5">
            {preReviewReturnContext && (() => {
              const remainingOpen =
                workspace.ai_pre_review_report?.pending_items.filter((p) => p.status === 'pending')
                  .length ?? 0;
              const activeDupIds = (preReviewReturnContext.duplicateMarkerIds || []).filter((mid) => {
                const m = inspectedFloor.markers.find((mk) => mk.id === mid);
                return Boolean(m && !m.ignored);
              });
              return (
                <div className="sticky top-0 z-30 rounded-xl bg-indigo-950/95 backdrop-blur border border-cyan-500/45 px-3 py-2 flex flex-wrap items-center justify-between gap-2 shadow-lg">
                  <div className="flex items-center gap-2 min-w-0">
                    <button
                      type="button"
                      onClick={handleReturnToPreReview}
                      className="shrink-0 px-3 py-1.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 transition cursor-pointer"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      <span>返回 AI 預審</span>
                      {remainingOpen > 0 && (
                        <span className="px-1.5 py-0.2 rounded-full bg-slate-950/20 font-mono text-[10px]">
                          {remainingOpen}
                        </span>
                      )}
                    </button>
                    <span className="text-xs text-cyan-100 font-semibold truncate">
                      正在核對：{preReviewReturnContext.targetLabel}
                    </span>
                  </div>
                  {activeDupIds.length > 0 && preReviewReturnContext.itemId && (
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          handleAcknowledgePendingItem(
                            preReviewReturnContext.itemId!,
                            '已確認保留為雙門'
                          );
                          handleReturnToPreReview();
                        }}
                        className="px-2.5 py-1 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Check className="w-3 h-3" />
                        確認保留為雙門
                      </button>
                      {activeDupIds.map((mid) => (
                        <button
                          key={mid}
                          type="button"
                          onClick={() =>
                            handleIgnoreDuplicateMarkerFromPreReview(
                              preReviewReturnContext.itemId!,
                              inspectedFloor.id,
                              mid
                            )
                          }
                          className="px-2.5 py-1 rounded-lg bg-rose-500 hover:bg-rose-400 text-white text-[11px] font-extrabold cursor-pointer"
                        >
                          排除重複：{mid}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })()}
            <FloorPlanTab
              floor={inspectedFloor}
              standardFloorRef={activeStandardFloor ?? workspace.standard_floor}
              onResyncFromStandard={() => handleResyncSubStandardFloor(inspectedFloor.id)}
              allFloors={allWorkspaceFloors}
              unitsList={workspace.units_list}
              deletedUnits={workspace.deletedUnits || []}
              scheduleDict={workspace.schedule_dict}
              billingItems={workspace.billing_items}
              customCategories={customCategories}
              allCategories={allCategories}
              spaceBases={computed.space_bases}
              initialHighlightCode={jumpHighlightCode}
              projectId={workspace.project_id}
              projectName={workspace.project_name}
              gasConfig={gasConfig}
              isDemoMode={isDemoMode}
              engineBaseUrl={effectiveEngineBaseUrl}
              isEngineOnline={isEngineOnline}
              onReconnectEngine={() => runSingleEngineProbe(gasConfig.engineUrl, true, false)}
              apiSecret={gasConfig.secret}
              onUpdateFloor={(updater) =>
                handleUpdateNonStandardFloor(inspectedFloor.id, updater)
              }
              onUpdateScheduleEntry={handleUpdateScheduleEntry}
              onAddUnit={handleAddUnit}
              onUpdateUnitsList={handleUpdateUnitsList}
              onDeleteUnits={handleDeleteUnits}
              onAddCustomCategory={handleAddCustomCategory}
              onAddScheduleEntry={handleAddScheduleEntry}
              onNotify={showToast}
              onRestoreStampSnapshot={handleRestoreStampSnapshot}
              headerBadge={`非標準層 ×${inspectedFloor.multiplier}`}
              onCloseModal={handleCloseInspectFloor}
            />
          </div>
        </div>
      )}
        </>
      )}

      {/* Direct DWG Import Modal (Local or Remote HTTPS Channel) */}
      <DwgImportModal
        open={dwgImportOpen}
        engineBaseUrl={effectiveEngineBaseUrl}
        engineChannel={engineInfo.channel}
        isEngineOnline={isEngineOnline}
        onReconnectEngine={() => runSingleEngineProbe(gasConfig.engineUrl, true, false)}
        apiSecret={gasConfig.secret}
        quoteTemplates={quoteTemplates}
        defaultQuoteTemplateId={workspace.active_quote_template_id ?? null}
        activeProjectName={isDemoMode ? null : workspace.project_name}
        canAppend={!isDemoMode && Boolean(workspace.project_name)}
        onClose={() => closeModalWithHistory('dwg_import')}
        onBatchImported={handleDwgBatchImported}
      />

      {/* Unified Project Assets Modal (Dual-Path: 新建案 / 追加至既有案場 + 4-Slot Drag & Drop) */}
      <ProjectAssetsModal
        open={projectAssetsOpen}
        projectName={workspace.project_name}
        isDemoMode={isDemoMode}
        isEngineOnline={isEngineOnline}
        engineBaseUrl={effectiveEngineBaseUrl}
        onReconnectEngine={() => runSingleEngineProbe(gasConfig.engineUrl, true, false)}
        apiSecret={gasConfig.secret}
        standardFloorName={workspace.standard_floor.name}
        nonStandardFloorCount={workspace.non_standard_floors.length}
        scheduleCodeCount={Object.keys(workspace.schedule_dict).length}
        basemapLayerCount={workspace.standard_floor.cadLayers?.length ?? 0}
        hasBasemapBackup={pdfBackup !== null}
        projects={projects}
        quoteTemplates={quoteTemplates}
        defaultQuoteTemplateId={workspace.active_quote_template_id ?? null}
        activeBillingItemCount={workspace.billing_items.filter((b) => b.enabled).length}
        activeQuoteTemplateName={
          quoteTemplates.find((t) => t.id === workspace.active_quote_template_id)?.name
        }
        onSelectProject={async (name) => {
          const ok = await handleSelectProject(name);
          if (ok) {
            setActiveLoadedProjectKey(name);
          }
        }}
        onBatchImported={(res) => handleDwgBatchImported(res)}
        onClose={() => closeModalWithHistory('project_assets')}
        onOpenDwgImport={handleDwgImportClick}
        onOpenPdfBasemapWithFile={(file) => {
          setPendingPdfBasemapFile(file ?? null);
          openModalWithHistory('pdf_basemap');
        }}
        onRestorePdfBasemap={handleRestorePdfBasemap}
        onOpenAuditCenter={() => openModalWithHistory('audit_center')}
        onNotify={showToast}
      />

      {/* AI Audit Center Drawer (Dimension Check + Quick Jump to Category Audit) */}
      <AiAuditCenterDrawer
        open={auditCenterOpen}
        projectName={workspace.project_name}
        isEngineOnline={isEngineOnline}
        engineBaseUrl={effectiveEngineBaseUrl}
        apiSecret={gasConfig.secret}
        scheduleDict={workspace.schedule_dict}
        onClose={() => closeModalWithHistory('audit_center')}
        onOpenProjectAssets={() => openModalWithHistory('project_assets')}
        onOpenPreReview={() => {
          closeModalWithHistory('audit_center');
          openPreReviewPage();
        }}
        onJumpCategoryAudit={() => {
          setAuditCenterOpen(false);
          setAppView('workspace');
          setActiveTab('map');
          setCategoryAuditNonce((n) => n + 1);
          replaceNavState({
            kind: 'workspace',
            projectId: activeLoadedProjectKeyRef.current,
            step: 'map',
            floorId: activeStandardFloor?.id ?? activeStandardFloorId,
            inspectFloorId: null,
            modal: null,
          });
        }}
        onApplyDimension={(code, widthM, heightM) => {
          handleApplyAiDimension(code, widthM, heightM);
        }}
        aiAuditDecisions={workspace.ai_audit_decisions || {}}
        onSkipDimension={handleSkipAiDimension}
        onNotify={showToast}
        backendVersion={engineInfo.backendVersion}
        geminiModel={engineInfo.geminiModel}
        result={dimensionAuditResult}
        onResultChange={handleDimensionAuditResultChange}
        onEngineReachable={() => {
          if (!isEngineOnline) {
            void runSingleEngineProbe(gasConfig.engineUrl, false, true);
          }
        }}
      />

      {/* Vector PDF basemap replacement (standard floor, background only) */}
      <PdfBasemapModal
        open={pdfBasemapOpen}
        floor={workspace.standard_floor}
        engineBaseUrl={effectiveEngineBaseUrl}
        isEngineOnline={isEngineOnline}
        onReconnectEngine={() => runSingleEngineProbe(gasConfig.engineUrl, true, false)}
        apiSecret={gasConfig.secret}
        hasBackup={pdfBackup !== null}
        initialFile={pendingPdfBasemapFile}
        onClose={() => closeModalWithHistory('pdf_basemap')}
        onApply={handleApplyPdfBasemap}
        onRestore={handleRestorePdfBasemap}
      />

      {/* Append Conflict Resolution Modal (略過 / 建立新層) */}
      {pendingAppendConflict && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          onClick={() => closeModalWithHistory('append_conflict')}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-slate-900 border border-amber-500/50 shadow-2xl p-5 space-y-4"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0" />
                <h3 className="text-sm font-extrabold text-white">
                  偵測到同名樓層或門窗編號衝突
                </h3>
              </div>
              <button
                type="button"
                onClick={() => closeModalWithHistory('append_conflict')}
                className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2 text-xs text-slate-300">
              {pendingAppendConflict.duplicateFloorNames.length > 0 && (
                <div className="rounded-xl bg-slate-950 border border-slate-800 p-2.5 space-y-1">
                  <div className="font-bold text-amber-300">
                    同名樓層（{pendingAppendConflict.duplicateFloorNames.length} 個）：
                  </div>
                  <div className="text-[11px] text-slate-300">
                    {pendingAppendConflict.duplicateFloorNames.join('、')}
                  </div>
                </div>
              )}
              {pendingAppendConflict.conflictingCodes.length > 0 && (
                <div className="rounded-xl bg-slate-950 border border-slate-800 p-2.5 space-y-1 max-h-36 overflow-y-auto">
                  <div className="font-bold text-amber-300">
                    同名但尺寸不同編號（{pendingAppendConflict.conflictingCodes.length} 個）：
                  </div>
                  {pendingAppendConflict.conflictingCodes.map((c) => (
                    <div key={c.code} className="text-[11px] font-mono text-slate-300">
                      • {c.code}：既有 {c.existingSize} vs 新檔 {c.incomingSize}
                    </div>
                  ))}
                </div>
              )}
              <p className="text-[11px] text-slate-400">
                追加不會覆寫既有請款單價與停用狀態。請選擇如何處理上述衝突項目：
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => closeModalWithHistory('append_conflict')}
                className="py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => {
                  const pending = pendingAppendConflict;
                  setPendingAppendConflict(null);
                  handleDwgBatchImported(pending.result, {
                    floorConflictPolicy: 'rename',
                    codeConflictPolicy: 'keep_existing',
                  });
                }}
                className="py-2 px-3 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-extrabold"
              >
                沿用既有尺寸並合併（推薦）
              </button>
              <button
                type="button"
                onClick={() => {
                  const pending = pendingAppendConflict;
                  setPendingAppendConflict(null);
                  handleDwgBatchImported(pending.result, {
                    floorConflictPolicy: 'rename',
                    codeConflictPolicy: 'split',
                  });
                }}
                className="py-2 px-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold"
              >
                建立新層並拆分
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Builder Quote Template Library Manager & PDF Import Modal */}
      <QuoteTemplateManagerModal
        open={quoteManagerOpen}
        templates={quoteTemplates}
        activeTemplateId={workspace.active_quote_template_id ?? null}
        computed={computed}
        customCategories={customCategories}
        engineBaseUrl={engineInfo.activeUrl}
        apiSecret={gasConfig.secret}
        isSyncingCloud={syncingTemplates}
        onClose={() => closeModalWithHistory('quote_manager')}
        onSaveTemplates={handleSaveQuoteTemplates}
        onApplyTemplate={handleApplyQuoteTemplate}
        onRefreshFromCloud={() => syncTemplatesFromCloud(gasConfig, false)}
      />

      {/* Lobby Delete Project Confirmation Modal */}
      <DeleteProjectConfirmModal
        card={pendingDeleteCard}
        isDeleting={Boolean(deletingLobbyProjectId)}
        error={deleteProjectError}
        onCancel={handleCancelDeleteLobbyProject}
        onConfirm={() => void handleConfirmDeleteLobbyProject()}
      />

      {/* Cloud Save Conflict Protection Modal */}
      {saveConflict && (() => {
        const diffLabel = formatTimeDiffLabel(
          saveConflict.cloud_updated_at,
          saveConflict.local_base_updated_at
        );
        const currentDevice = getDeviceIdentity();
        const isSelfSource = saveConflict.cloud_source === currentDevice.label;
        const cloudTotal = saveConflict.cloud_confirmed_total;
        const localTotal = saveConflict.local_total;
        const totalDiff =
          cloudTotal !== undefined ? localTotal - cloudTotal : undefined;

        return (
          <div
            className="fixed inset-0 z-[120] pointer-events-auto flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
            onClick={() => {
              if (forcingOverwrite || reloadingConflictLatest) return;
              closeModalWithHistory('save_conflict');
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-md pointer-events-auto rounded-t-3xl sm:rounded-2xl bg-slate-900 border border-amber-500/60 shadow-2xl p-5 space-y-4 safe-bottom"
            >
              <div className="flex items-start gap-3">
                <div className="p-2.5 rounded-xl bg-amber-500/20 text-amber-300 shrink-0">
                  <AlertTriangle className="w-6 h-6" />
                </div>
                <div className="space-y-1">
                  <h3 className="text-base font-extrabold text-white">
                    ⚠️ 雲端存檔衝突保護（防覆蓋提醒）
                  </h3>
                  <p className="text-xs text-slate-300 leading-relaxed">
                    {saveConflict.message || '雲端已有較新版本，直接存檔可能會覆蓋其他裝置剛剛的修改。'}
                  </p>
                </div>
              </div>

              <div className="rounded-xl bg-slate-950 border border-slate-800 p-3.5 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400 shrink-0">雲端最後更新時間</span>
                  <span className="font-mono font-bold text-amber-300 text-right">
                    {formatTaiwanDateTime(saveConflict.cloud_updated_at)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400 shrink-0">雲端更新來源裝置</span>
                  <span className="font-bold text-slate-100 text-right break-words">
                    {saveConflict.cloud_source || '其他裝置'}
                    {isSelfSource && (
                      <span className="ml-1 text-[10px] font-semibold text-amber-300">（此裝置）</span>
                    )}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-800/80">
                  <span className="text-slate-500 shrink-0">本機載入基準版本</span>
                  <span className="font-mono text-slate-300 text-right">
                    {saveConflict.local_base_updated_at
                      ? formatTaiwanDateTime(saveConflict.local_base_updated_at)
                      : '無'}
                  </span>
                </div>
                {diffLabel && (
                  <div className="flex justify-end">
                    <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/35 text-[10.5px] font-bold text-amber-200">
                      {diffLabel}
                    </span>
                  </div>
                )}
                <div className="pt-1.5 border-t border-slate-800/80 space-y-1">
                  <div className="text-[11px] font-semibold text-slate-400">未稅總價對比</div>
                  <div className="flex items-center justify-between gap-2 font-mono">
                    <span className="text-slate-300">
                      雲端{' '}
                      <strong className="text-amber-300">
                        {cloudTotal !== undefined ? `$${Number(cloudTotal).toLocaleString()}` : '查詢中'}
                      </strong>
                    </span>
                    <span className="text-slate-600">vs</span>
                    <span className="text-slate-300">
                      本機{' '}
                      <strong className="text-emerald-300">
                        ${Number(localTotal).toLocaleString()}
                      </strong>
                    </span>
                  </div>
                  {totalDiff !== undefined && totalDiff !== 0 && (
                    <div className="text-right text-[10.5px] font-mono text-slate-400">
                      本機較雲端 {totalDiff > 0 ? `+$${totalDiff.toLocaleString()}` : `-$${Math.abs(totalDiff).toLocaleString()}`}
                    </div>
                  )}
                </div>
              </div>

              {conflictModalError && (
                <div className="rounded-xl bg-rose-500/15 border border-rose-500/50 px-3.5 py-2.5 text-xs text-rose-200 font-semibold leading-relaxed break-words">
                  {conflictModalError}
                </div>
              )}

              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  disabled={loadingProject || forcingOverwrite || reloadingConflictLatest}
                  onClick={() => void handleDiscardAndReloadCloudLatest()}
                  className="w-full py-3 px-4 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-1.5 transition touch-manipulation"
                >
                  <RefreshCw className={`w-4 h-4 ${reloadingConflictLatest ? 'animate-spin' : ''}`} />
                  {reloadingConflictLatest ? '正在載入雲端最新版...' : '🔄 放棄本地修改，載入雲端最新版'}
                </button>

                <button
                  type="button"
                  disabled={forcingOverwrite || reloadingConflictLatest}
                  onClick={() => {
                    const stateToForce = workspaceRef.current || saveConflict.pendingState;
                    void handleSaveToCloud(stateToForce, true, false);
                  }}
                  className="w-full py-3 px-4 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 disabled:opacity-50 border border-rose-500/50 text-rose-200 font-extrabold text-xs flex items-center justify-center gap-1.5 transition touch-manipulation"
                >
                  <AlertTriangle className="w-4 h-4" />
                  {forcingOverwrite ? '正在強制覆蓋雲端...' : '⚠️ 確認以目前畫面強制覆蓋雲端'}
                </button>

                <button
                  type="button"
                  disabled={forcingOverwrite || reloadingConflictLatest}
                  onClick={() => closeModalWithHistory('save_conflict')}
                  className="w-full py-2 text-xs text-slate-400 hover:text-white disabled:opacity-50 touch-manipulation"
                >
                  暫時取消，返回畫面檢視
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* GAS Settings Modal */}
      <SettingsModal
        open={settingsOpen}
        onClose={() => closeModalWithHistory('settings')}
        config={gasConfig}
        isDemoMode={isDemoMode}
        activeProjectName={workspace.project_name}
        showDeleteCurrent={appView === 'workspace'}
        onSaveAndConnect={(cfg) => connectToGas(cfg)}
        onSwitchDemo={() => {
          const demoWs = createDemoWorkspace();
          workspaceRef.current = demoWs;
          setWorkspace(demoWs);
          setIsDemoMode(true);
          setHasUnsavedChanges(false);
          setAutoSaveState('idle');
          setActiveLoadedProjectKey('__demo__');
          setAppView('workspace');
          replaceNavState({
            kind: 'workspace',
            projectId: '__demo__',
            step: activeTab,
            floorId: demoWs.standard_floor.id,
            inspectFloorId: null,
            modal: null,
          });
          showToast('info', '已切換至 Demo 範例案場');
        }}
        onClearConfig={() => {
          clearGasConfig();
          clearProjectMetaCache();
          clearAllUncertainSelfSaves();
          void clearAllCachedProjects();
          void clearAllFloorPdfBasemaps();
          setGasConfig({ url: '', secret: '', engineUrl: '' });
          setProjects([]);
          setProjectOrder([]);
          setWorkflowProgressMeta({});
          setCloudNewerNotice(null);
          clearAutoSaveTimer();
          pendingDirtyRef.current = false;
          setAutoSaveState('idle');
          setAutoSaveError(null);
          setSyncStatus('idle');
          setIsDemoMode(true);
          setActiveLoadedProjectKey(null);
          rewindToLobbyHistory();
          void runSingleEngineProbe('', false);
          showToast('info', '已清除本機憑證與快取並切回 Demo 模式');
        }}
        onForceRefreshApp={async () => {
          showToast('info', '正在強制更新前端程式並清理圖面快取（保留連線設定）...');
          await forceRefreshAppPreservingCredentials({ clearVisualCaches: true });
        }}
        onDeleteCurrentProject={handleDeleteCurrentProject}
      />

      {/* Bottom Lightweight Lobby Exit Toast ("再按一次返回鍵離開") */}
      {exitToastVisible && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[130] pointer-events-none px-4"
        >
          <div className="rounded-full bg-slate-900/95 border border-slate-700 px-4 py-2 text-xs font-bold text-slate-100 shadow-2xl backdrop-blur-md whitespace-nowrap">
            再按一次返回鍵離開
          </div>
        </div>
      )}

      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-16 left-1/2 -translate-x-1/2 z-[140] w-[92%] max-w-md pointer-events-none"
        >
          <div
            className={`pointer-events-auto rounded-2xl px-4 py-3 border shadow-2xl backdrop-blur-md text-xs font-semibold flex items-center justify-between gap-2.5 ${
              toast.type === 'success'
                ? 'bg-emerald-950/95 border-emerald-500/50 text-emerald-100'
                : toast.type === 'error'
                  ? 'bg-rose-950/95 border-rose-500/50 text-rose-100'
                  : 'bg-slate-900/95 border-sky-500/40 text-sky-100'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {toast.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : toast.type === 'error' ? (
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-sky-400 shrink-0" />
              )}
              <span className="leading-snug break-words">{toast.text}</span>
            </div>
            {toast.action && (
              <button
                type="button"
                onClick={() => {
                  const fn = toast.action?.onClick;
                  setToast(null);
                  fn?.();
                }}
                className="shrink-0 px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold text-[11px] shadow-sm transition active:scale-95"
              >
                {toast.action.label}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
