import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  Building2,
  Calculator,
  CheckCircle2,
  CloudOff,
  FolderOpen,
  Map as MapIcon,
  RefreshCw,
  Save,
  Settings,
  ShieldCheck,
  Undo2,
  Wrench,
  X,
} from 'lucide-react';
import { AiAuditCenterDrawer } from './components/AiAuditCenterDrawer';
import { BillingTab, type AllocationRuleUpdateParams } from './components/BillingTab';
import type { HotspotAllocationToggleParams } from './components/BillingHotspotDrawer';
import { DwgImportModal, type DwgBatchImportResult } from './components/DwgImportModal';
import {
  detectDwgMergeConflicts,
  mergeParsedDwgIntoProject,
} from './utils/dwgMerge';
import { EquipmentTab } from './components/EquipmentTab';
import { FloorPlanTab } from './components/FloorPlanTab';
import { FloorsTab } from './components/FloorsTab';
import { PdfBasemapModal } from './components/PdfBasemapModal';
import {
  ProjectAssetsModal,
  type PdfPlansBatchImportResult,
} from './components/ProjectAssetsModal';
import { QuoteTemplateManagerModal } from './components/QuoteTemplateManagerModal';
import { ScheduleTab } from './components/ScheduleTab';
import { SettingsModal } from './components/SettingsModal';
import {
  absorbUrlCredentials,
  clearGasConfig,
  deleteProjectInCloud,
  fetchCloudQuoteTemplates,
  fetchCloudTemplates,
  fetchProjectList,
  fetchProjectState,
  loadCachedCustomBlocks,
  loadCachedQuoteTemplates,
  loadCachedTemplates,
  pingGas,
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
  detectMobileOrTablet,
  LOCAL_ENGINE_BASE_URL,
  normalizeBaseUrl,
  normalizePdfSourceName,
  probeEngineOnce,
  type EngineConnectionInfo,
  type ParsedPdfPlanPage,
} from './services/localEngineApi';
import type { DimensionCheckResponse } from './types/audit';
import type {
  AiAuditDecision,
  BillingItemConfig,
  BlockDefinition,
  BuilderTemplate,
  CadLayer,
  DoorCategory,
  FloorPlanData,
  GasConfig,
  ProjectListItem,
  QuoteTemplate,
  ScheduleEntry,
  SpaceBaseOverrides,
  WorkspaceState,
} from './types/project';
import { calculateProject } from './utils/calcEngine';
import {
  clearAllCachedProjects,
  clearProjectMetaCache,
  deleteCachedProject,
  getCachedProject,
  loadCachedProjectListMeta,
  loadLastActiveProjectId,
  putCachedProject,
  saveCachedProjectListMeta,
  saveLastActiveProjectId,
  type CachedProjectRecord,
} from './utils/projectCache';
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
  adaptParsedFloorData,
  buildGasSavePayload,
} from './utils/cloudAdapter';
import {
  createDemoWorkspace,
  DEFAULT_TEMPLATES,
} from './utils/demoData';
import { exportProjectToExcel } from './utils/excelExporter';
import {
  applyDefaultAllocationsToWorkspace,
  buildDefaultAllocationsForCategory,
  getEffectiveMarkerAllocations,
  isScheduleEntryWetZone,
} from './utils/quoteAllocations';
import { isPublicUnit } from './utils/geometry';
import {
  buildBillingItemsFromQuoteTemplate,
  mergeWithBuiltinQuoteTemplates,
} from './utils/quoteTemplates';

type ActiveTab = 'map' | 'floors' | 'schedule' | 'equipment' | 'billing';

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

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('billing');
  const [gasConfig, setGasConfig] = useState<GasConfig>({ url: '', secret: '', engineUrl: '' });
  const [isDemoMode, setIsDemoMode] = useState(true);

  const [projects, setProjects] = useState<ProjectListItem[]>(() => loadCachedProjectListMeta());
  const [workspace, setWorkspace] = useState<WorkspaceState>(() => createDemoWorkspace());
  const [lastSyncedUpdatedAt, setLastSyncedUpdatedAt] = useState<string>('');
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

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
  const autoSaveTimerRef = useRef<number | null>(null);
  const savingInFlightRef = useRef(false);
  const inFlightSavePromiseRef = useRef<Promise<boolean> | null>(null);
  const pendingDirtyRef = useRef(false);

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
    message: string;
    pendingState: WorkspaceState;
  } | null>(null);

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
  const [pendingPdfAppendConflict, setPendingPdfAppendConflict] = useState<{
    result: PdfPlansBatchImportResult;
    duplicates: Array<{
      key: string;
      sourceFile: string;
      pageNumber: number;
      incomingTitle: string;
      existingFloorName: string;
    }>;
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

  const customCategories = useMemo(
    () =>
      collectCustomCategories(workspace.custom_categories || [], workspace.schedule_dict, [
        workspace.standard_floor,
        ...workspace.non_standard_floors,
      ]),
    [
      workspace.custom_categories,
      workspace.schedule_dict,
      workspace.standard_floor,
      workspace.non_standard_floors,
    ]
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
    for (const fl of [workspace.standard_floor, ...workspace.non_standard_floors]) {
      for (const m of fl.markers) {
        if (m.override_category) used.add(m.override_category);
      }
    }
    return used;
  }, [workspace.schedule_dict, workspace.standard_floor, workspace.non_standard_floors]);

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
          setLastSyncedUpdatedAt('');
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
            const hasVersionDiff = Boolean(cloudTs) && cloudTs !== localTs;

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
                setLastSyncedUpdatedAt(ts);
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
            (!targetMeta.updated_at || existingCache.updatedAt === targetMeta.updated_at)
          ) {
            setWorkspace(existingCache.workspace);
            setLastSyncedUpdatedAt(existingCache.updatedAt);
            setIsDemoMode(false);
            setHasUnsavedChanges(false);
            setCloudNewerNotice(null);
            saveLastActiveProjectId(targetId);
            setSyncStatus('synced');
            if (!options?.silentToast) {
              showToast('success', `⚡ 已載入案場：${existingCache.workspace.project_name}`);
            }
            void syncTemplatesFromCloud(cfg, true);
            return;
          }
        }

        const { ws, ts } = await loadSingleProjectFromCloudOrLegacy(targetId, targetMeta);
        setWorkspace(ws);
        setLastSyncedUpdatedAt(ts);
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

  // Connect from Settings Modal (verifies ping + syncs list & active project)
  const connectToGas = useCallback(
    async (cfg: GasConfig, preferredProjectName?: string) => {
      await syncWithCloud(cfg, {
        preferredProjectId: preferredProjectName,
        verifyPing: true,
        forceRefresh: false,
        silentToast: false,
      });
    },
    [syncWithCloud]
  );

  // Startup (once): 0-second IndexedDB instant render (Stale-While-Revalidate) + background ?action=list check
  useEffect(() => {
    let cancelled = false;

    const boot = async () => {
      const { bound, config } = absorbUrlCredentials();
      setGasConfig(config);
      if (bound) {
        showToast('success', '已透過網址參數完成一鍵綁定並自動清除敏感參數');
      }

      if (!config.url) {
        void runSingleEngineProbe(config.engineUrl, false);
        return;
      }

      // Phase 1 (< 0.1s): Instantly hydrate last active project from IndexedDB without blocking spinner!
      const cachedMeta = loadCachedProjectListMeta();
      if (cachedMeta.length > 0) {
        setProjects(cachedMeta);
      }
      const lastId = loadLastActiveProjectId() || cachedMeta[0]?.project_name || '';
      let cachedSnap: CachedProjectRecord | null = null;
      if (lastId) {
        cachedSnap = await getCachedProject(lastId);
        if (!cancelled && cachedSnap) {
          setWorkspace(cachedSnap.workspace);
          setLastSyncedUpdatedAt(cachedSnap.updatedAt);
          setIsDemoMode(false);
          setHasUnsavedChanges(false);
        }
      }

      if (cancelled) return;

      // Phase 2: Silent background ?action=list & version check
      syncWithCloud(config, {
        preferredProjectId: lastId || undefined,
        cachedDisplayed: cachedSnap,
        forceRefresh: false,
        verifyPing: false,
        silentToast: Boolean(cachedSnap),
      }).catch((err) => {
        if (cancelled) return;
        setIsDemoMode(true);
        showToast(
          'error',
          `雲端連線失敗（已切回 Demo 模式）：${err instanceof Error ? err.message : '未知錯誤'}`
        );
      });
    };

    void boot();
    return () => {
      cancelled = true;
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
    setDwgImportOpen(true);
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
      codeConflictPolicy: 'split' | 'skip';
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
        setWorkspace(syncCustomCategoriesAndBilling(finalWs));
        setLastSyncedUpdatedAt('');
        setIsDemoMode(false);
        markWorkspaceDirty();
        setActiveTab('map');
      } else {
        mutateWorkspace(() => finalWs);
        setActiveTab('floors');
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

  const normalizePdfSourcePageKey = (sourceFile?: string, sourcePage?: number): string => {
    const cleanFile = normalizePdfSourceName(sourceFile || '').toLowerCase();
    const p = Number.isFinite(Number(sourcePage)) ? Math.floor(Number(sourcePage)) : 0;
    return cleanFile && p > 0 ? `${cleanFile}::${p}` : '';
  };

  const convertParsedPdfPageToFloorPlan = (
    page: ParsedPdfPlanPage,
    index: number,
    isStandard: boolean
  ): FloorPlanData => {
    const raw: Record<string, unknown> = {
      ...(page.rawPage || {}),
      id: `pdf_${Date.now()}_${index + 1}_p${page.pageNumber}`,
      name: page.floorTitle,
      is_standard: isStandard,
      enabled: true,
      multiplier: 1,
      ...(page.bounds ? { bounds: page.bounds } : {}),
      ...(page.yUp !== undefined ? { y_up: page.yUp } : {}),
      ...(page.walls ? { walls: page.walls } : {}),
      ...(page.cadLayers ? { cadLayers: page.cadLayers } : {}),
      ...(page.markers ? { markers: page.markers } : {}),
      ...(page.spaces ? { spaces: page.spaces } : {}),
      ...(page.bathrooms ? { bathrooms: page.bathrooms } : {}),
      ...(page.zones ? { zones: page.zones } : {}),
      ...(page.unitMarkers ? { unit_markers: page.unitMarkers } : {}),
    };
    const floor = adaptParsedFloorData(raw, index, isStandard);
    return {
      ...floor,
      name: page.floorTitle,
      is_standard: isStandard,
      enabled: true,
      multiplier: 1,
      sourceType: 'pdf',
      sourceFile: page.sourceFile,
      sourcePage: page.pageNumber,
      hasTextLayer: page.hasTextLayer,
    };
  };

  const handlePdfPlansImported = (
    result: PdfPlansBatchImportResult,
    conflictPolicy?: 'overwrite' | 'new_floor' | 'skip'
  ): boolean => {
    if (!result.pages || result.pages.length === 0) return false;
    try {
      if (result.mode === 'new') {
        const floors = result.pages.map((p, idx) =>
          convertParsedPdfPageToFloorPlan(p, idx, idx === 0)
        );
        const standardFloor = floors[0];
        const nonStandardFloors = floors.slice(1);
        const allUnitNames = new Set<string>();
        for (const fl of floors) {
          for (const m of fl.markers) {
            if (m.unit && m.unit.trim()) allUnitNames.add(m.unit.trim());
          }
          for (const z of fl.zones) {
            if (z.unit && z.unit.trim()) allUnitNames.add(z.unit.trim());
          }
        }
        const incomingSeed = result.scheduleDict
          ? adaptCloudPayloadToWorkspace(
              { schedule_dict: result.scheduleDict },
              result.projectName
            )
          : createDemoWorkspace();

        const basePayloadWs: WorkspaceState = {
          ...createDemoWorkspace(),
          project_name: result.projectName,
          units_list:
            allUnitNames.size > 0
              ? Array.from(allUnitNames)
              : incomingSeed.units_list,
          schedule_dict: result.scheduleDict ? incomingSeed.schedule_dict : {},
          standard_floor: standardFloor,
          non_standard_floors: nonStandardFloors,
          billing_items: incomingSeed.billing_items,
        };

        let finalWs = basePayloadWs;
        let appliedTplName = '';
        if (result.selectedQuoteTemplateId) {
          const tpl = quoteTemplates.find((t) => t.id === result.selectedQuoteTemplateId);
          if (tpl) {
            finalWs = applyDefaultAllocationsToWorkspace(
              {
                ...finalWs,
                active_quote_template_id: tpl.id,
                billing_items: buildBillingItemsFromQuoteTemplate(tpl, finalWs.billing_items),
              },
              { overwriteExisting: true }
            );
            appliedTplName = tpl.name;
          }
        } else {
          finalWs = applyDefaultAllocationsToWorkspace(finalWs, { overwriteExisting: false });
        }

        setWorkspace(syncCustomCategoriesAndBilling(finalWs));
        setLastSyncedUpdatedAt('');
        setIsDemoMode(false);
        markWorkspaceDirty();
        setActiveTab(nonStandardFloors.length > 0 ? 'floors' : 'map');

        const noTextCount = floors.filter((f) => f.hasTextLayer === false).length;
        const warnText =
          noTextCount > 0 ? `（注意：${noTextCount} 頁無文字層，僅供底圖檢視）` : '';
        const tplNote = appliedTplName ? `，套用「${appliedTplName}」` : '';
        showToast(
          noTextCount > 0 ? 'info' : 'success',
          `✓ 已匯入原生向量 PDF（共 ${floors.length} 頁獨立樓層・免對點）${tplNote}${warnText}`
        );
        return true;
      }

      // Append mode: deduplicate by sourceFile + sourcePage
      const existingByKey = new Map<string, FloorPlanData>();
      const allExistingFloors = [workspace.standard_floor, ...workspace.non_standard_floors];
      for (const fl of allExistingFloors) {
        const key = normalizePdfSourcePageKey(fl.sourceFile, fl.sourcePage);
        if (key && !existingByKey.has(key)) {
          existingByKey.set(key, fl);
        }
      }

      const duplicates: Array<{
        key: string;
        sourceFile: string;
        pageNumber: number;
        incomingTitle: string;
        existingFloorName: string;
      }> = [];
      for (const p of result.pages) {
        const key = normalizePdfSourcePageKey(p.sourceFile, p.pageNumber);
        const hit = key ? existingByKey.get(key) : undefined;
        if (hit) {
          duplicates.push({
            key,
            sourceFile: p.sourceFile,
            pageNumber: p.pageNumber,
            incomingTitle: p.floorTitle,
            existingFloorName: hit.name,
          });
        }
      }

      if (duplicates.length > 0 && !conflictPolicy) {
        setPendingPdfAppendConflict({ result, duplicates });
        return true;
      }

      let overwrittenCount = 0;
      let addedCount = 0;
      let skippedCount = 0;

      mutateWorkspace((prev) => {
        let nextStd = prev.standard_floor;
        let nextNonStd = [...prev.non_standard_floors];
        const existingNames = new Set(
          [nextStd, ...nextNonStd].map((f) => f.name.trim())
        );

        const makeUniqueFloorName = (base: string) => {
          const clean = base.trim() || 'PDF 樓層';
          if (!existingNames.has(clean)) {
            existingNames.add(clean);
            return clean;
          }
          let n = 2;
          while (existingNames.has(`${clean} (${n})`)) n += 1;
          const unique = `${clean} (${n})`;
          existingNames.add(unique);
          return unique;
        };

        result.pages.forEach((p, idx) => {
          const key = normalizePdfSourcePageKey(p.sourceFile, p.pageNumber);
          const converted = convertParsedPdfPageToFloorPlan(p, idx, false);
          const matchStd =
            key && normalizePdfSourcePageKey(nextStd.sourceFile, nextStd.sourcePage) === key;
          const matchNonIdx = key
            ? nextNonStd.findIndex(
                (fl) => normalizePdfSourcePageKey(fl.sourceFile, fl.sourcePage) === key
              )
            : -1;
          const isDuplicate = matchStd || matchNonIdx >= 0;

          if (isDuplicate && conflictPolicy === 'skip') {
            skippedCount += 1;
            return;
          }

          if (isDuplicate && conflictPolicy === 'overwrite') {
            if (matchStd) {
              nextStd = {
                ...nextStd,
                bounds: converted.bounds,
                walls: converted.walls,
                cadLayers: converted.cadLayers,
                markers: converted.markers,
                spaces: converted.spaces,
                bathrooms: converted.bathrooms,
                zones: converted.zones,
                unit_markers: converted.unit_markers,
                y_up: converted.y_up,
                sourceType: 'pdf',
                sourceFile: p.sourceFile,
                sourcePage: p.pageNumber,
                hasTextLayer: p.hasTextLayer,
              };
            } else if (matchNonIdx >= 0) {
              const target = nextNonStd[matchNonIdx];
              nextNonStd[matchNonIdx] = {
                ...target,
                bounds: converted.bounds,
                walls: converted.walls,
                cadLayers: converted.cadLayers,
                markers: converted.markers,
                spaces: converted.spaces,
                bathrooms: converted.bathrooms,
                zones: converted.zones,
                unit_markers: converted.unit_markers,
                y_up: converted.y_up,
                sourceType: 'pdf',
                sourceFile: p.sourceFile,
                sourcePage: p.pageNumber,
                hasTextLayer: p.hasTextLayer,
              };
            }
            overwrittenCount += 1;
            return;
          }

          const uniqueName = makeUniqueFloorName(converted.name);
          nextNonStd = [
            ...nextNonStd,
            {
              ...converted,
              name: uniqueName,
              is_standard: false,
            },
          ];
          addedCount += 1;
        });

        let nextScheduleDict = prev.schedule_dict;
        if (result.scheduleDict) {
          const parsedSchedule = adaptCloudPayloadToWorkspace(
            { schedule_dict: result.scheduleDict },
            prev.project_name
          ).schedule_dict;
          nextScheduleDict = { ...parsedSchedule, ...prev.schedule_dict };
        }

        return applyDefaultAllocationsToWorkspace(
          {
            ...prev,
            standard_floor: nextStd,
            non_standard_floors: nextNonStd,
            schedule_dict: nextScheduleDict,
          },
          { overwriteExisting: false }
        );
      });

      setActiveTab('floors');
      showToast(
        'success',
        `✓ PDF 追加完成：新增 ${addedCount} 層、覆蓋更新 ${overwrittenCount} 層${
          skippedCount > 0 ? `、略過 ${skippedCount} 層` : ''
        }`
      );
      return true;
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '匯入多頁 PDF 失敗');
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
  const handleSelectProject = async (projectName: string) => {
    if (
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
          return;
        }
      }
    }

    clearAutoSaveTimer();
    pendingDirtyRef.current = false;
    setAutoSaveError(null);

    if (projectName === '__demo__') {
      setWorkspace(createDemoWorkspace());
      setLastSyncedUpdatedAt('');
      setIsDemoMode(true);
      setHasUnsavedChanges(false);
      setAutoSaveState('idle');
      setCloudNewerNotice(null);
      saveLastActiveProjectId('');
      showToast('info', '已切換至內建範例案場 (Demo Mode)');
      return;
    }
    if (!gasConfig.url) return;

    setCloudNewerNotice(null);
    saveLastActiveProjectId(projectName);

    const listMeta = projects.find((p) => p.project_name === projectName);
    const cloudTs = (listMeta?.updated_at || '').trim();

    // 1. Check IndexedDB cache first -> 0-second switch with ZERO network traffic when up-to-date!
    const cached = await getCachedProject(projectName);
    if (cached && (!cloudTs || cached.updatedAt === cloudTs)) {
      setWorkspace(cached.workspace);
      setLastSyncedUpdatedAt(cached.updatedAt || cloudTs);
      setIsDemoMode(false);
      setHasUnsavedChanges(false);
      setSyncStatus('synced');
      setAutoSaveState('synced');
      showToast('success', `⚡ 本機快取秒開：${cached.workspace.project_name}`);
      return;
    }

    // 2. Cache miss or stale version -> on-demand download of ONLY this single project
    setLoadingProject(true);
    setSyncStatus('fetching_project');
    try {
      const { workspace: ws, serverUpdatedAt } = await fetchProjectState(gasConfig, projectName);
      const effectiveTs = serverUpdatedAt || cloudTs;
      await putCachedProject(projectName, ws, effectiveTs);
      setWorkspace(ws);
      setLastSyncedUpdatedAt(effectiveTs);
      setIsDemoMode(false);
      setHasUnsavedChanges(false);
      setSyncStatus('synced');
      setAutoSaveState('synced');
      showToast('success', `已載入雲端案場：${ws.project_name}`);
    } catch (err) {
      // If offline but stale cache exists, still let user open the cached copy safely!
      if (cached) {
        setWorkspace(cached.workspace);
        setLastSyncedUpdatedAt(cached.updatedAt);
        setIsDemoMode(false);
        setHasUnsavedChanges(false);
        setSyncStatus('offline');
        setAutoSaveState('idle');
        showToast('info', `雲端無法連線，已開啟本機快取版本：${cached.workspace.project_name}`);
      } else {
        setSyncStatus('offline');
        setAutoSaveState('idle');
        showToast('error', err instanceof Error ? err.message : '讀取案場失敗');
      }
    } finally {
      setLoadingProject(false);
    }
  };

  // Manual Force Refresh: bypasses cache and pulls fresh `?action=list` + current project `?action=get&id=`
  const handleRefreshProject = async () => {
    if (isDemoMode || !gasConfig.url) {
      setWorkspace(createDemoWorkspace());
      setLastSyncedUpdatedAt('');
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
      await putCachedProject(targetId, ws, effectiveTs);
      setWorkspace(ws);
      setLastSyncedUpdatedAt(effectiveTs);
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

  const handleDeleteCurrentProject = async () => {
    if (isDemoMode || !gasConfig.url) return;
    const targetName = workspace.project_name;
    const res = await deleteProjectInCloud(gasConfig, targetName);
    await deleteCachedProject(targetName);
    setCloudNewerNotice(null);
    showToast('success', res.message || `已刪除雲端案場：${targetName}`);
    const { projects: list } = await fetchProjectList(gasConfig);
    setProjects(list);
    saveCachedProjectListMeta(list);
    if (list.length > 0) {
      const nextId = list[0].project_name;
      saveLastActiveProjectId(nextId);
      const cachedNext = await getCachedProject(nextId);
      if (cachedNext && (!list[0].updated_at || cachedNext.updatedAt === list[0].updated_at)) {
        setWorkspace(cachedNext.workspace);
        setLastSyncedUpdatedAt(cachedNext.updatedAt);
        setHasUnsavedChanges(false);
      } else {
        const { workspace: ws, serverUpdatedAt } = await fetchProjectState(gasConfig, nextId);
        const effTs = serverUpdatedAt || list[0].updated_at || '';
        await putCachedProject(nextId, ws, effTs);
        setWorkspace(ws);
        setLastSyncedUpdatedAt(effTs);
        setHasUnsavedChanges(false);
      }
    } else {
      saveLastActiveProjectId('');
      setWorkspace(createDemoWorkspace());
      setLastSyncedUpdatedAt('');
      setIsDemoMode(true);
      setHasUnsavedChanges(false);
    }
  };

  // Build exact GAS v2.0 compatible save_project payload & POST (with CONFLICT overwrite guard & concurrency queue)
  const handleSaveToCloud = useCallback(
    async (
      overrideState?: WorkspaceState,
      forceOverwrite = false,
      silent = false
    ): Promise<boolean> => {
      clearAutoSaveTimer();

      if (savingInFlightRef.current) {
        pendingDirtyRef.current = true;
        if (inFlightSavePromiseRef.current) {
          return inFlightSavePromiseRef.current;
        }
        return false;
      }

      const targetState = overrideState ?? workspaceRef.current;
      const freshComputed = calculateProject(targetState);
      const payload = buildGasSavePayload(targetState, freshComputed);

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

      const runSave = async (): Promise<boolean> => {
        savingInFlightRef.current = true;
        pendingDirtyRef.current = false;
        setSavingCloud(true);
        setAutoSaveState('saving');
        setAutoSaveError(null);
        try {
          const res = await saveProjectToCloud(gasConfig, payload, {
            expected_updated_at: forceOverwrite ? undefined : lastSyncedUpdatedAtRef.current,
            force_overwrite: forceOverwrite,
          });
          const newTs = String(res.updatedAt || res.updated_at || new Date().toISOString()).trim();
          if (newTs) {
            lastSyncedUpdatedAtRef.current = newTs;
            setLastSyncedUpdatedAt(newTs);
          }
          setLastCloudSyncDisplay(new Date().toLocaleTimeString('zh-TW', { hour12: false }));
          setSaveConflict(null);
          setCloudNewerNotice(null);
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

          // Ensure newly imported local project is reflected in project dropdown & localStorage meta
          setProjects((prev) => {
            const exists = prev.some((p) => p.project_name === targetState.project_name);
            const nextList = exists
              ? prev.map((p) =>
                  p.project_name === targetState.project_name
                    ? {
                        ...p,
                        updated_at: newTs,
                        confirmed_total: freshComputed.summary.self_total,
                      }
                    : p
                )
              : [
                  {
                    project_name: targetState.project_name,
                    updated_at: newTs,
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
            setSaveConflict({
              cloud_updated_at: err.cloud_updated_at,
              cloud_source: err.cloud_source,
              message: err.message,
              pendingState: targetState,
            });
            setAutoSaveState('error');
            setAutoSaveError('雲端已有較新版本，請確認是否覆蓋');
          } else {
            const msg = err instanceof Error ? err.message : '儲存至雲端失敗';
            setAutoSaveState('error');
            setAutoSaveError(msg);
            showToast('error', msg);
          }
          return false;
        } finally {
          savingInFlightRef.current = false;
          inFlightSavePromiseRef.current = null;
          setSavingCloud(false);
          if (pendingDirtyRef.current) {
            pendingDirtyRef.current = false;
            window.setTimeout(() => {
              void handleSaveToCloud(workspaceRef.current, false, true);
            }, 50);
          }
        }
      };

      const p = runSave();
      inFlightSavePromiseRef.current = p;
      return p;
    },
    [clearAutoSaveTimer, isDemoMode, gasConfig, showToast]
  );

  // 3-second debounced auto-save whenever user edits occur
  useEffect(() => {
    if (dirtySeq === 0 || !hasUnsavedChanges || isDemoMode || !gasConfig.url) {
      return;
    }
    clearAutoSaveTimer();
    if (savingInFlightRef.current) {
      pendingDirtyRef.current = true;
      return;
    }
    setAutoSaveState('pending');
    autoSaveTimerRef.current = window.setTimeout(() => {
      autoSaveTimerRef.current = null;
      void handleSaveToCloud(workspaceRef.current, false, true);
    }, 3000);

    return () => {
      clearAutoSaveTimer();
    };
  }, [dirtySeq, hasUnsavedChanges, isDemoMode, gasConfig.url, clearAutoSaveTimer, handleSaveToCloud]);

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

      const nextEntry: ScheduleEntry = {
        code: existing?.code || entryKey,
        label: existing?.label,
        width: existing?.width ?? fallbackW,
        height: existing?.height ?? fallbackH,
        category: existing?.category ?? '落地窗、房間窗',
        need_interior_caulk: existing?.need_interior_caulk ?? false,
        ...existing,
        ...patch,
        ...(patch.category !== undefined ? { raw_category: undefined } : {}),
      };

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

      return {
        ...prev,
        schedule_dict: {
          ...prev.schedule_dict,
          [entryKey]: nextEntry,
        },
        ...(nextDecisions !== prev.ai_audit_decisions
          ? { ai_audit_decisions: nextDecisions }
          : {}),
        standard_floor: syncFloorMarkers(prev.standard_floor),
        non_standard_floors: prev.non_standard_floors.map(syncFloorMarkers),
      };
    });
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
      };
      return {
        ...prev,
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

      return {
        ...prev,
        schedule_dict: nextDict,
        hidden_schedule_codes: nextHidden,
        ai_audit_decisions: nextDecisions,
        standard_floor: stripFloorMarkers(prev.standard_floor),
        non_standard_floors: prev.non_standard_floors.map(stripFloorMarkers),
      };
    });
    showToast('info', `已刪除編號 ${targetNorm} 並清理平面圖殘留標點`);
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
    non_standard_floors: FloorPlanData[];
  }) => {
    mutateWorkspace((prev) => ({
      ...prev,
      schedule_dict: snap.schedule_dict,
      standard_floor: snap.standard_floor,
      non_standard_floors: snap.non_standard_floors,
    }));
  };

  // Tab 2 & 3 floor handlers
  const handleUpdateStandardFloor = (updater: (prev: FloorPlanData) => FloorPlanData) => {
    mutateWorkspace((prev) => ({
      ...prev,
      standard_floor: updater(prev.standard_floor),
    }));
  };

  const handleApplyPdfBasemap = (layers: CadLayer[]) => {
    const sf = workspace.standard_floor;
    setPdfBackup((prev) => prev ?? { cadLayers: sf.cadLayers, hiddenLayers: sf.hiddenLayers });
    handleUpdateStandardFloor((f) => ({ ...f, cadLayers: layers, hiddenLayers: [] }));
    showToast(
      'success',
      `已替換標準層底圖（${layers.length} 個圖層），標點與報價未變動。請肉眼確認沒跑位後再「儲存至雲端」`
    );
  };

  const handleRestorePdfBasemap = () => {
    if (!pdfBackup) return;
    const snap = pdfBackup;
    handleUpdateStandardFloor((f) => ({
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
    mutateWorkspace((prev) => ({
      ...prev,
      non_standard_floors: prev.non_standard_floors.map((fl) =>
        fl.id === floorId ? updater(fl) : fl
      ),
    }));
  };

  // Atomically promote a non-standard floor to standard_floor and demote previous standard_floor
  const handleSetAsStandardFloor = (floorId: string) => {
    const targetFloor = workspace.non_standard_floors.find((fl) => fl.id === floorId);
    if (!targetFloor) return;

    mutateWorkspace((prev) => {
      const target = prev.non_standard_floors.find((fl) => fl.id === floorId);
      if (!target) return prev;

      const demotedStd: FloorPlanData = {
        ...prev.standard_floor,
        is_standard: false,
      };
      const promotedStd: FloorPlanData = {
        ...target,
        is_standard: true,
        is_duplicate_standard: false,
        enabled: true,
      };

      const remainingNonStd = prev.non_standard_floors.filter((fl) => fl.id !== floorId);
      const nextNonStd = [demotedStd, ...remainingNonStd];

      // Ensure units referenced on the newly promoted standard floor exist in units_list
      const unitSet = new Set(prev.units_list);
      for (const m of promotedStd.markers) {
        if (m.unit) unitSet.add(m.unit);
        if (m.override_unit) unitSet.add(m.override_unit);
      }
      for (const b of promotedStd.bathrooms) {
        if (b.unit) unitSet.add(b.unit);
        if (b.override_unit) unitSet.add(b.override_unit);
      }
      for (const z of promotedStd.zones) {
        if (z.unit) unitSet.add(z.unit);
      }

      return {
        ...prev,
        units_list: Array.from(unitSet),
        standard_floor: promotedStd,
        non_standard_floors: nextNonStd,
      };
    });

    if (inspectFloorId === floorId) {
      setInspectFloorId(null);
    }
    showToast('success', `⭐ 已將「${targetFloor.name}」設為標準層`);
  };

  const handleRenameFloor = (floorId: string, nextName: string) => {
    const clean = nextName.trim();
    if (!clean) return;
    mutateWorkspace((prev) => {
      if (prev.standard_floor.id === floorId) {
        return { ...prev, standard_floor: { ...prev.standard_floor, name: clean } };
      }
      return {
        ...prev,
        non_standard_floors: prev.non_standard_floors.map((fl) =>
          fl.id === floorId ? { ...fl, name: clean } : fl
        ),
      };
    });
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

      return {
        ...prev,
        units_list: nextUnitsList,
        deletedUnits: nextDeleted,
        standard_floor: cleanFloor(prev.standard_floor),
        non_standard_floors: prev.non_standard_floors.map(cleanFloor),
      };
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
        return {
          ...prev,
          standard_floor: patchFloor(prev.standard_floor),
          non_standard_floors: prev.non_standard_floors.map(patchFloor),
        };
      }

      const found = findScheduleEntry(prev.schedule_dict, params.code);
      if (!found || !Array.isArray(found.entry.quoteAllocations)) return prev;
      return {
        ...prev,
        schedule_dict: {
          ...prev.schedule_dict,
          [found.key]: {
            ...found.entry,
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
      `已更新 ${params.code}${params.isPerMarkerOverride ? ' (局部客製)' : ''}：×${params.nextMultiplier} 並即時重算`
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
        const baseAllocs = getEffectiveMarkerAllocations(m, prev.schedule_dict).allocations;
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

      return {
        ...prev,
        standard_floor: patchTargetFloor(prev.standard_floor),
        non_standard_floors: prev.non_standard_floors.map(patchTargetFloor),
      };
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
    if (floorId === workspace.standard_floor.id) {
      handleUpdateStandardFloor((prev) => ({
        ...prev,
        markers: prev.markers.map((m) =>
          m.id === markerId ? { ...m, ignored } : m
        ),
      }));
    } else {
      handleUpdateNonStandardFloor(floorId, (prev) => ({
        ...prev,
        markers: prev.markers.map((m) =>
          m.id === markerId ? { ...m, ignored } : m
        ),
      }));
    }
  };

  const handleJumpToFloor2D = (floorId: string, code: string) => {
    setJumpHighlightCode(code);
    if (floorId === workspace.standard_floor.id) {
      setInspectFloorId(null);
      setActiveTab('map');
    } else {
      setInspectFloorId(floorId);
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
    const nextWorkspace: WorkspaceState = {
      ...workspace,
      updated_at: new Date().toISOString(),
      billing_items: workspace.billing_items.map((item) =>
        item.id === updatedItem.id ? updatedItem : item
      ),
    };
    setWorkspace(nextWorkspace);
    workspaceRef.current = nextWorkspace;
    markWorkspaceDirty();

    if (saveCloudImmediately) {
      void handleSaveToCloud(nextWorkspace);
    }
  };

  const handleAddBillingItem = (newItem: BillingItemConfig) => {
    mutateWorkspace((prev) => ({
      ...prev,
      billing_items: [...prev.billing_items, newItem],
    }));
    showToast('success', `已加入積木工項：${newItem.name}`);
  };

  const handleDeleteBillingItem = (itemId: string) => {
    mutateWorkspace((prev) => ({
      ...prev,
      billing_items: prev.billing_items.filter((i) => i.id !== itemId),
    }));
    showToast('info', '已移除該積木工項');
  };

  const handleSaveQuoteTemplates = useCallback(
    async (nextQuoteTemplates: QuoteTemplate[], toastMsg?: string) => {
      setQuoteTemplates(nextQuoteTemplates);
      saveCachedQuoteTemplates(nextQuoteTemplates);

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

  const navItems: { id: ActiveTab; label: string; icon: React.ReactNode }[] = [
    {
      id: 'map',
      label: '標準層',
      icon: <MapIcon className="w-4 h-4" />,
    },
    {
      id: 'floors',
      label: '非標準層',
      icon: <Building2 className="w-4 h-4" />,
    },
    {
      id: 'schedule',
      label: '鋁門窗細項',
      icon: <BookOpen className="w-4 h-4" />,
    },
    {
      id: 'equipment',
      label: '設備與其他',
      icon: <Wrench className="w-4 h-4" />,
    },
    {
      id: 'billing',
      label: '請款報價台',
      icon: <Calculator className="w-4 h-4" />,
    },
  ];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col overflow-x-clip">
      {/* ================================================================= */}
      {/* TOP COMPACT ACTION BAR                                            */}
      {/* ================================================================= */}
      <header className="sticky top-0 z-30 bg-slate-950/90 backdrop-blur-md border-b border-slate-800/90 safe-top">
        <div className="max-w-7xl mx-auto px-2.5 sm:px-4 h-14 flex items-center justify-between gap-2">
          {/* Left: Project Selector Dropdown */}
          <div className="flex items-center gap-2 min-w-0 flex-1 max-w-md">
            <select
              value={isDemoMode ? '__demo__' : workspace.project_name}
              onChange={(e) => void handleSelectProject(e.target.value)}
              aria-label="切換案場"
              className="w-full min-w-0 truncate rounded-xl bg-slate-900 border border-slate-700/90 px-2.5 sm:px-3 py-1.5 text-xs sm:text-sm font-bold text-slate-100 focus:outline-none focus:border-sky-400"
            >
              {!isDemoMode &&
                !projects.some((p) => p.project_name === workspace.project_name) && (
                  <option value={workspace.project_name}>
                    🆕 {workspace.project_name}（尚未存雲端）
                  </option>
                )}
              {projects.map((p) => (
                <option key={p.project_name} value={p.project_name}>
                  ☁️ {p.project_name}
                  {p.confirmed_total != null
                    ? ` ($${Number(p.confirmed_total).toLocaleString()})`
                    : ''}
                </option>
              ))}
              <option value="__demo__">🧪 範例案場 — 翡翠森活 15F (Demo)</option>
            </select>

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
            {/* Unified Project Assets + Engine Online/Offline Indicator */}
            {(() => {
              const bv = engineInfo.backendVersion
                ? engineInfo.backendVersion.startsWith('v')
                  ? engineInfo.backendVersion
                  : `v${engineInfo.backendVersion}`
                : '';
              const onlineTitle =
                bv || engineInfo.startedAt || engineInfo.geminiModel
                  ? `後端版本：${bv || '未知'}｜啟動時間：${engineInfo.startedAt || '未知'}｜AI 模型：${engineInfo.geminiModel || '未知'}（${engineInfo.channel === 'remote' ? '遠端 HTTPS' : '本機'}）— 點擊管理專案圖資`
                  : `🟢 電腦在線（${engineInfo.channel === 'remote' ? '遠端 HTTPS' : '本機'}）— 點擊管理專案圖資`;
              return (
                <button
                  type="button"
                  onClick={() => setProjectAssetsOpen(true)}
                  aria-label="專案圖資"
                  title={
                    isEngineOnline
                      ? onlineTitle
                      : '🟠 電腦離線・暫停上傳與本機解析（仍可檢視說明）'
                  }
                  className={`px-2.5 sm:px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition whitespace-nowrap ${
                    isEngineOnline
                      ? 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/45 text-emerald-200'
                      : 'bg-slate-900/80 hover:bg-slate-800 border-amber-500/45 text-slate-300'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      engineInfo.state === 'checking'
                        ? 'bg-sky-400 animate-ping'
                        : isEngineOnline
                          ? 'bg-emerald-400'
                          : 'bg-amber-400'
                    }`}
                  />
                  <FolderOpen className="w-4 h-4 shrink-0" />
                  <span className="hidden sm:inline">專案圖資</span>
                </button>
              );
            })()}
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
              onClick={() => setAuditCenterOpen(true)}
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

            {/* Unified Cloud Sync Status + Save to Cloud Button */}
            {(() => {
              const isErr = !isDemoMode && Boolean(gasConfig.url) && autoSaveState === 'error';
              const isSavingOrPending =
                !isDemoMode &&
                Boolean(gasConfig.url) &&
                (savingCloud ||
                  autoSaveState === 'saving' ||
                  hasUnsavedChanges ||
                  autoSaveState === 'pending');
              const isSynced =
                !isDemoMode && Boolean(gasConfig.url) && !isErr && !isSavingOrPending;

              const btnClass = isErr
                ? 'bg-rose-500/20 hover:bg-rose-500/30 border-rose-500/55 text-rose-200'
                : isSavingOrPending
                  ? 'bg-amber-500 hover:bg-amber-400 text-slate-950 border-amber-300 shadow-md shadow-amber-950/40'
                  : isSynced
                    ? 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/45 text-emerald-300'
                    : hasUnsavedChanges
                      ? 'bg-amber-500 hover:bg-amber-400 text-slate-950 border-amber-300'
                      : 'bg-slate-900 hover:bg-slate-800 text-slate-200 border-slate-700';

              const btnTitle = isErr
                ? autoSaveError || '雲端同步失敗，點擊立即重試'
                : savingCloud || autoSaveState === 'saving'
                  ? '雲端同步中…'
                  : hasUnsavedChanges || autoSaveState === 'pending'
                    ? '有變更（3秒後自動儲存），點擊可立即儲存至雲端'
                    : lastCloudSyncDisplay
                      ? `最後同步時間：${lastCloudSyncDisplay}，點擊可手動儲存`
                      : lastSyncedUpdatedAt
                        ? `最後同步：${lastSyncedUpdatedAt}，點擊可手動儲存`
                        : '儲存至雲端 Google 試算表';

              return (
                <button
                  type="button"
                  onClick={() => void handleSaveToCloud(undefined, false, false)}
                  disabled={savingCloud}
                  className={`relative px-2.5 sm:px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition whitespace-nowrap ${btnClass}`}
                  title={btnTitle}
                >
                  {savingCloud || autoSaveState === 'saving' ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : (
                    <Save className="w-4 h-4" />
                  )}
                  <span className="hidden sm:inline">
                    {isErr
                      ? '同步失敗・重試'
                      : savingCloud || autoSaveState === 'saving'
                        ? '儲存中...'
                        : '儲存至雲端'}
                  </span>
                  {(hasUnsavedChanges || autoSaveState === 'pending') &&
                    !savingCloud &&
                    autoSaveState !== 'saving' &&
                    !isErr && (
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
              onClick={() => setSettingsOpen(true)}
              className="p-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white transition"
              title="GAS 雲端設定"
              aria-label="設定"
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Unified 5-Tab Sticky Top Bar (All Screen Sizes: Foldable Cover / Unfolded / Desktop) */}
        <nav
          aria-label="主功能頁籤"
          className="border-t border-slate-800/80 bg-slate-950/90"
        >
          <div className="max-w-7xl mx-auto px-1 sm:px-4 py-1.5 flex items-center gap-1 md:gap-1.5">
            <div className="grid grid-cols-5 md:flex md:items-center gap-0.5 sm:gap-1 md:gap-1.5 w-full md:w-auto overflow-x-auto no-scrollbar">
              {navItems.map((tab) => {
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`relative min-w-0 flex items-center justify-center gap-1 md:gap-1.5 px-0.5 sm:px-2.5 md:px-3.5 py-2 rounded-xl text-[10.5px] sm:text-xs tracking-tighter sm:tracking-normal font-bold whitespace-nowrap transition ${
                      active
                        ? 'bg-sky-500/15 text-sky-300 border border-sky-500/40'
                        : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900 border border-transparent'
                    }`}
                  >
                    <span className="hidden sm:inline-flex shrink-0">{tab.icon}</span>
                    <span className="truncate">{tab.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="hidden md:flex ml-auto items-center gap-3 text-xs text-slate-400 shrink-0">
              <span>
                未稅總計{' '}
                <strong className="font-mono text-emerald-300 text-sm">
                  ${computed.summary.self_total.toLocaleString()}
                </strong>
              </span>
            </div>
          </div>
        </nav>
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
                  setSettingsOpen(true);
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

      {/* ================================================================= */}
      {/* MAIN CONTENT VIEWPORT                                             */}
      {/* ================================================================= */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-4 pt-3.5 pb-6 sm:pb-8">
        {activeTab === 'map' && (
          <FloorPlanTab
            floor={workspace.standard_floor}
            allFloors={[workspace.standard_floor, ...workspace.non_standard_floors]}
            unitsList={workspace.units_list}
            deletedUnits={workspace.deletedUnits || []}
            scheduleDict={workspace.schedule_dict}
            billingItems={workspace.billing_items}
            customCategories={customCategories}
            allCategories={allCategories}
            spaceBases={computed.space_bases}
            initialHighlightCode={jumpHighlightCode}
            projectName={workspace.project_name}
            engineBaseUrl={engineInfo.activeUrl || gasConfig.engineUrl || ''}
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
            onChangeStdFloors={(n) =>
              handleUpdateStandardFloor((prev) => ({ ...prev, multiplier: n }))
            }
          />
        )}

        {activeTab === 'floors' && (
          <FloorsTab
            standardFloorName={workspace.standard_floor.name}
            standardFloorMultiplier={workspace.standard_floor.multiplier}
            floors={workspace.non_standard_floors}
            scheduleDict={workspace.schedule_dict}
            onToggleFloor={(id, enabled) =>
              handleUpdateNonStandardFloor(id, (prev) => ({ ...prev, enabled }))
            }
            onChangeMultiplier={(id, multiplier) =>
              handleUpdateNonStandardFloor(id, (prev) => ({ ...prev, multiplier }))
            }
            onInspectFloor={(id) => {
              setJumpHighlightCode(null);
              setInspectFloorId(id);
            }}
            onSetAsStandardFloor={handleSetAsStandardFloor}
            onDeleteFloor={handleDeleteNonStandardFloor}
            onRenameFloor={handleRenameFloor}
            onToggleSubStandard={handleToggleSubStandardFloor}
          />
        )}

        {activeTab === 'schedule' && (
          <ScheduleTab
            scheduleDict={workspace.schedule_dict}
            matrixRows={computed.matrix_rows}
            standardFloor={workspace.standard_floor}
            nonStandardFloors={workspace.non_standard_floors}
            spaceBases={computed.space_bases}
            customCategories={customCategories}
            allCategories={allCategories}
            usedCategories={usedCategories}
            onUpdateEntry={handleUpdateScheduleEntry}
            onAddEntry={handleAddScheduleEntry}
            onAddCustomCategory={handleAddCustomCategory}
            onDeleteCustomCategory={handleDeleteCustomCategory}
            onToggleMarkerIgnored={handleToggleMarkerIgnored}
            onJumpToFloor2D={handleJumpToFloor2D}
            onOpenAuditCenter={() => setAuditCenterOpen(true)}
            dimensionAuditResult={dimensionAuditResult}
            aiAuditDecisions={workspace.ai_audit_decisions || {}}
            onApplyAiDimension={handleApplyAiDimension}
            onSkipAiDimension={handleSkipAiDimension}
            onResetAiDecision={handleResetAiDimensionDecision}
            hiddenCodes={workspace.hidden_schedule_codes || []}
            onToggleHideCode={handleToggleHideScheduleCode}
            onRestoreAllHiddenCodes={handleRestoreAllHiddenScheduleCodes}
            onDeleteEntry={handleDeleteScheduleEntry}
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
            onUpdateSpaceBaseOverrides={handleUpdateSpaceBaseOverrides}
            onUpdateBillingItem={handleUpdateBillingItem}
            onAddBillingItem={handleAddBillingItem}
            onDeleteBillingItem={handleDeleteBillingItem}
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
            onUpdateAllocationRule={handleUpdateAllocationRule}
            onDeleteBillingItem={handleDeleteBillingItem}
            onApplyQuoteTemplate={handleApplyQuoteTemplate}
            onOpenQuoteManager={() => setQuoteManagerOpen(true)}
            onSyncPriceToQuoteTemplate={handleSyncPriceToQuoteTemplate}
            onOpenEquipmentTab={() => setActiveTab('equipment')}
            onExportExcel={() => void handleExportExcel()}
            exportingExcel={exportingExcel}
            standardFloor={workspace.standard_floor}
            nonStandardFloors={workspace.non_standard_floors}
            scheduleDict={workspace.schedule_dict}
            allCategories={allCategories}
            onUpdateFloor={(floorId, updater) =>
              floorId === workspace.standard_floor.id
                ? handleUpdateStandardFloor(updater)
                : handleUpdateNonStandardFloor(floorId, updater)
            }
            onToggleHotspotAllocation={handleToggleHotspotAllocation}
          />
        )}
      </main>

      {/* Non-Standard Floor 2D Map Modal */}
      {inspectedFloor && (
        <div className="fixed inset-0 z-40 bg-slate-950/95 overflow-y-auto p-3 sm:p-5">
          <div className="max-w-6xl mx-auto">
            <FloorPlanTab
              floor={inspectedFloor}
              standardFloorRef={workspace.standard_floor}
              allFloors={[workspace.standard_floor, ...workspace.non_standard_floors]}
              unitsList={workspace.units_list}
              deletedUnits={workspace.deletedUnits || []}
              scheduleDict={workspace.schedule_dict}
              billingItems={workspace.billing_items}
              customCategories={customCategories}
              allCategories={allCategories}
              spaceBases={computed.space_bases}
              initialHighlightCode={jumpHighlightCode}
              projectName={workspace.project_name}
              engineBaseUrl={engineInfo.activeUrl || gasConfig.engineUrl || ''}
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
              onChangeStdFloors={(n) =>
                handleUpdateNonStandardFloor(inspectedFloor.id, (prev) => ({
                  ...prev,
                  multiplier: n,
                }))
              }
              headerBadge={`非標準層 ×${inspectedFloor.multiplier}`}
              onCloseModal={() => {
                setInspectFloorId(null);
                setJumpHighlightCode(null);
              }}
            />
          </div>
        </div>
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
        onClose={() => setDwgImportOpen(false)}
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
        isPurePdfProject={workspace.standard_floor?.sourceType === 'pdf'}
        onSelectProject={handleSelectProject}
        onBatchImported={(res) => handleDwgBatchImported(res)}
        onPdfPlansImported={(res) => handlePdfPlansImported(res)}
        onClose={() => setProjectAssetsOpen(false)}
        onOpenDwgImport={handleDwgImportClick}
        onOpenPdfBasemapWithFile={(file) => {
          setPendingPdfBasemapFile(file ?? null);
          setPdfBasemapOpen(true);
        }}
        onRestorePdfBasemap={handleRestorePdfBasemap}
        onOpenAuditCenter={() => setAuditCenterOpen(true)}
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
        onClose={() => setAuditCenterOpen(false)}
        onOpenProjectAssets={() => setProjectAssetsOpen(true)}
        onJumpCategoryAudit={() => {
          setAuditCenterOpen(false);
          setActiveTab('map');
          setCategoryAuditNonce((n) => n + 1);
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
        onClose={() => {
          setPdfBasemapOpen(false);
          setPendingPdfBasemapFile(null);
        }}
        onApply={handleApplyPdfBasemap}
        onRestore={handleRestorePdfBasemap}
      />

      {/* Append Conflict Resolution Modal (略過 / 建立新層) */}
      {pendingAppendConflict && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          onClick={() => setPendingAppendConflict(null)}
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
                onClick={() => setPendingAppendConflict(null)}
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
                onClick={() => setPendingAppendConflict(null)}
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
                    floorConflictPolicy: 'skip',
                    codeConflictPolicy: 'skip',
                  });
                }}
                className="py-2 px-3 rounded-xl bg-slate-700 hover:bg-slate-600 text-white text-xs font-extrabold"
              >
                略過重複項目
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

      {/* PDF Append Deduplication Conflict Modal (覆蓋更新 / 建立新層 / 略過) */}
      {pendingPdfAppendConflict && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          onClick={() => setPendingPdfAppendConflict(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-slate-900 border border-emerald-500/50 shadow-2xl p-5 space-y-4"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0" />
                <h3 className="text-sm font-extrabold text-white">
                  偵測到重複的 PDF 來源頁碼（{pendingPdfAppendConflict.duplicates.length} 頁）
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPendingPdfAppendConflict(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2 text-xs text-slate-300">
              <div className="rounded-xl bg-slate-950 border border-slate-800 p-2.5 space-y-1 max-h-40 overflow-y-auto">
                {pendingPdfAppendConflict.duplicates.map((dup) => (
                  <div key={dup.key} className="text-[11px] text-slate-300">
                    • <span className="font-mono text-emerald-300">{dup.sourceFile} P{dup.pageNumber}</span>
                    ：既有「<strong className="text-white">{dup.existingFloorName}</strong>」
                  </div>
                ))}
              </div>
              <p className="text-[11px] text-slate-400">
                為避免產生雙胞胎樓層卡片，請選擇處理重複頁面的方式（不會覆蓋既有請款單價）：
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => {
                  const pending = pendingPdfAppendConflict;
                  setPendingPdfAppendConflict(null);
                  handlePdfPlansImported(pending.result, 'overwrite');
                }}
                className="py-2 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold"
              >
                覆蓋更新
              </button>
              <button
                type="button"
                onClick={() => {
                  const pending = pendingPdfAppendConflict;
                  setPendingPdfAppendConflict(null);
                  handlePdfPlansImported(pending.result, 'new_floor');
                }}
                className="py-2 px-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold"
              >
                建立新層
              </button>
              <button
                type="button"
                onClick={() => {
                  const pending = pendingPdfAppendConflict;
                  setPendingPdfAppendConflict(null);
                  handlePdfPlansImported(pending.result, 'skip');
                }}
                className="py-2 px-3 rounded-xl bg-slate-700 hover:bg-slate-600 text-white text-xs font-extrabold"
              >
                略過重複頁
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
        onClose={() => setQuoteManagerOpen(false)}
        onSaveTemplates={handleSaveQuoteTemplates}
        onApplyTemplate={handleApplyQuoteTemplate}
        onRefreshFromCloud={() => syncTemplatesFromCloud(gasConfig, false)}
      />

      {/* Cloud Save Conflict Protection Modal */}
      {saveConflict && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setSaveConflict(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-slate-900 border border-amber-500/60 shadow-2xl p-5 space-y-4 safe-bottom"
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

            <div className="rounded-xl bg-slate-950 border border-slate-800 p-3.5 space-y-1.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">雲端最後更新時間</span>
                <span className="font-mono font-bold text-amber-300">
                  {saveConflict.cloud_updated_at || '未知'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">雲端更新來源裝置</span>
                <span className="font-bold text-slate-100">
                  {saveConflict.cloud_source || '其他裝置'}
                </span>
              </div>
              <div className="flex items-center justify-between pt-1 border-t border-slate-800/80">
                <span className="text-slate-500">本機載入基準版本</span>
                <span className="font-mono text-slate-400">
                  {lastSyncedUpdatedAt || '無'}
                </span>
              </div>
            </div>

            <div className="space-y-2 pt-1">
              <button
                type="button"
                disabled={loadingProject}
                onClick={() => {
                  const projectName = saveConflict.pendingState.project_name;
                  setSaveConflict(null);
                  void handleSelectProject(projectName);
                }}
                className="w-full py-3 px-4 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-1.5 transition"
              >
                <RefreshCw className="w-4 h-4" />
                🔄 放棄本地修改，載入雲端最新版
              </button>

              <button
                type="button"
                disabled={savingCloud}
                onClick={() => {
                  const stateToForce = saveConflict.pendingState;
                  void handleSaveToCloud(stateToForce, true);
                }}
                className="w-full py-3 px-4 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/50 text-rose-200 font-extrabold text-xs flex items-center justify-center gap-1.5 transition"
              >
                <AlertTriangle className="w-4 h-4" />
                ⚠️ 確認以目前畫面強制覆蓋雲端
              </button>

              <button
                type="button"
                onClick={() => setSaveConflict(null)}
                className="w-full py-2 text-xs text-slate-400 hover:text-white"
              >
                暫時取消，返回畫面檢視
              </button>
            </div>
          </div>
        </div>
      )}

      {/* GAS Settings Modal */}
      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        config={gasConfig}
        isDemoMode={isDemoMode}
        activeProjectName={workspace.project_name}
        onSaveAndConnect={(cfg) => connectToGas(cfg)}
        onSwitchDemo={() => {
          setWorkspace(createDemoWorkspace());
          setIsDemoMode(true);
          setHasUnsavedChanges(false);
          showToast('info', '已切換至 Demo 範例案場');
        }}
        onClearConfig={() => {
          clearGasConfig();
          clearProjectMetaCache();
          void clearAllCachedProjects();
          setGasConfig({ url: '', secret: '', engineUrl: '' });
          setProjects([]);
          setCloudNewerNotice(null);
          clearAutoSaveTimer();
          pendingDirtyRef.current = false;
          setAutoSaveState('idle');
          setAutoSaveError(null);
          setSyncStatus('idle');
          setIsDemoMode(true);
          void runSingleEngineProbe('', false);
          showToast('info', '已清除本機憑證與快取並切回 Demo 模式');
        }}
        onDeleteCurrentProject={handleDeleteCurrentProject}
      />

      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-16 left-1/2 -translate-x-1/2 z-[70] w-[92%] max-w-md pointer-events-none"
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
