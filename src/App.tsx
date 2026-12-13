import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Building2,
  Calculator,
  CheckCircle2,
  CloudOff,
  Download,
  Lock,
  Map as MapIcon,
  RefreshCw,
  Save,
  Settings,
  Upload,
} from 'lucide-react';
import { BillingTab } from './components/BillingTab';
import { DwgImportModal } from './components/DwgImportModal';
import { FloorPlanTab } from './components/FloorPlanTab';
import { FloorsTab } from './components/FloorsTab';
import { ScheduleTab } from './components/ScheduleTab';
import { SettingsModal } from './components/SettingsModal';
import {
  absorbUrlCredentials,
  clearGasConfig,
  deleteProjectInCloud,
  fetchCloudTemplates,
  fetchProjectList,
  fetchProjectState,
  loadCachedCustomBlocks,
  loadCachedTemplates,
  pingGas,
  saveCachedCustomBlocks,
  saveCachedTemplates,
  saveCloudTemplates,
  saveGasConfig,
  saveProjectToCloud,
  updateItemStatusInCloud,
} from './services/gasApi';
import {
  checkLocalEngineHealth,
  detectMobileOrTablet,
  type LocalEngineStatus,
} from './services/localEngineApi';
import type {
  BillingItemConfig,
  BlockDefinition,
  BuilderTemplate,
  FloorPlanData,
  GasConfig,
  ProjectListItem,
  ScheduleEntry,
  SpaceBaseOverrides,
  WorkspaceState,
} from './types/project';
import { calculateProject } from './utils/calcEngine';
import {
  adaptCloudPayloadToWorkspace,
  buildGasSavePayload,
} from './utils/cloudAdapter';
import {
  BUILTIN_BLOCKS,
  createBlockBillingItem,
  createDemoWorkspace,
  DEFAULT_TEMPLATES,
} from './utils/demoData';
import { exportProjectToExcel } from './utils/excelExporter';

type ActiveTab = 'schedule' | 'map' | 'floors' | 'billing';

interface ToastMessage {
  id: number;
  type: 'success' | 'error' | 'info';
  text: string;
}

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('billing');
  const [gasConfig, setGasConfig] = useState<GasConfig>({ url: '', secret: '' });
  const [isDemoMode, setIsDemoMode] = useState(true);

  const [projects, setProjects] = useState<ProjectListItem[]>([]);
  const [workspace, setWorkspace] = useState<WorkspaceState>(() => createDemoWorkspace());
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  const [templates, setTemplates] = useState<BuilderTemplate[]>(
    () => loadCachedTemplates() ?? DEFAULT_TEMPLATES
  );
  const [customBlocks, setCustomBlocks] = useState<BlockDefinition[]>(() =>
    loadCachedCustomBlocks()
  );

  // UI states
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [dwgImportOpen, setDwgImportOpen] = useState(false);
  const [engineStatus, setEngineStatus] = useState<LocalEngineStatus>(() =>
    detectMobileOrTablet() ? 'mobile_locked' : 'checking'
  );
  const [inspectFloorId, setInspectFloorId] = useState<string | null>(null);
  const [loadingProject, setLoadingProject] = useState(false);
  const [savingCloud, setSavingCloud] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [syncingTemplates, setSyncingTemplates] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const showToast = useCallback((type: ToastMessage['type'], text: string) => {
    const id = Date.now();
    setToast({ id, type, text });
    setTimeout(() => {
      setToast((prev) => (prev?.id === id ? null : prev));
    }, 3600);
  }, []);

  // Real-time pure frontend mathjs calculation engine
  const computed = useMemo(() => calculateProject(workspace), [workspace]);

  const mutateWorkspace = useCallback((updater: (prev: WorkspaceState) => WorkspaceState) => {
    setWorkspace((prev) => ({
      ...updater(prev),
      updated_at: new Date().toISOString(),
    }));
    setHasUnsavedChanges(true);
  }, []);

  // Sync templates from GAS
  const syncTemplatesFromCloud = useCallback(
    async (cfg: GasConfig, silent = false) => {
      if (!cfg.url) return;
      setSyncingTemplates(true);
      try {
        const res = await fetchCloudTemplates(cfg);
        if (res.templates.length > 0) {
          setTemplates(res.templates);
          saveCachedTemplates(res.templates);
        }
        if (res.custom_blocks.length > 0) {
          setCustomBlocks(res.custom_blocks);
          saveCachedCustomBlocks(res.custom_blocks);
        }
        if (!silent) showToast('success', '已從雲端同步最新建商範本與積木庫');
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

  // Connect to GAS (ping -> list -> get -> get_templates)
  const connectToGas = useCallback(
    async (cfg: GasConfig, preferredProjectName?: string) => {
      setLoadingProject(true);
      try {
        await pingGas(cfg);
        saveGasConfig(cfg);
        setGasConfig(cfg);
        const list = await fetchProjectList(cfg);
        setProjects(list);

        if (list.length > 0) {
          const targetName =
            preferredProjectName && list.some((p) => p.project_name === preferredProjectName)
              ? preferredProjectName
              : list[0].project_name;
          const ws = await fetchProjectState(cfg, targetName);
          setWorkspace(ws);
          setIsDemoMode(false);
          setHasUnsavedChanges(false);
          showToast('success', `已載入雲端案場：${ws.project_name}`);
        } else {
          setIsDemoMode(false);
          showToast('info', '雲端連線成功，但試算表尚無案場資料（顯示目前工作區）');
        }

        void syncTemplatesFromCloud(cfg, true);
      } finally {
        setLoadingProject(false);
      }
    },
    [showToast, syncTemplatesFromCloud]
  );

  // Local ODA engine heartbeat (strictly desktop-only; mobile/tablet NEVER sends 127.0.0.1 requests)
  const probeLocalEngine = useCallback(async (showResultToast = false) => {
    if (detectMobileOrTablet()) {
      setEngineStatus('mobile_locked');
      return;
    }
    setEngineStatus('checking');
    const health = await checkLocalEngineHealth(1500);
    if (!health) {
      setEngineStatus('offline');
      if (showResultToast) {
        showToast(
          'info',
          '⚪ 未偵測到本機引擎：請確認電腦已執行 start_engine_silent.vbs，並在 Chrome 提示存取本機網路時點選「允許」'
        );
      }
      return;
    }
    if (health.oda_ready) {
      setEngineStatus('ready');
      if (showResultToast) {
        showToast('success', '🟢 本機 ODA 引擎已連線，已解鎖電腦端匯入 DWG 功能');
      }
    } else {
      setEngineStatus('oda_missing');
      if (showResultToast) {
        showToast('error', '本機引擎已啟動，但 ODA File Converter 路徑尚未就緒');
      }
    }
  }, [showToast]);

  // Startup: absorb ?url=&secret=, auto-connect GAS if configured, and probe local engine on desktop only
  useEffect(() => {
    const { bound, config } = absorbUrlCredentials();
    setGasConfig(config);
    if (bound) {
      showToast('success', '已透過網址參數完成一鍵綁定並自動清除敏感參數');
    }
    if (config.url) {
      connectToGas(config).catch((err) => {
        setIsDemoMode(true);
        showToast(
          'error',
          `雲端連線失敗（已切回 Demo 模式）：${err instanceof Error ? err.message : '未知錯誤'}`
        );
      });
    }
    if (!detectMobileOrTablet()) {
      void probeLocalEngine(false);
    } else {
      setEngineStatus('mobile_locked');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleDwgImportClick = () => {
    if (engineStatus === 'mobile_locked') {
      showToast('info', '🔒 本機 CAD 轉檔僅限電腦端操作；請先於電腦匯入並儲存至雲端');
      return;
    }
    if (engineStatus !== 'ready') {
      showToast(
        'info',
        engineStatus === 'oda_missing'
          ? '⚠️ 本機引擎已啟動但 ODA 尚未就緒，請檢查本機 ODA File Converter 設定'
          : '🔒 請確認電腦已執行 start_engine_silent.vbs，並在 Chrome 首次提示存取本機網路時點選「允許」'
      );
      return;
    }
    setDwgImportOpen(true);
  };

  const handleDwgParsedSuccess = (payload: Record<string, unknown>, fallbackName: string) => {
    try {
      const ws = adaptCloudPayloadToWorkspace(payload, fallbackName);
      setWorkspace(ws);
      setIsDemoMode(false);
      setHasUnsavedChanges(true);
      setActiveTab('map');
      showToast(
        'success',
        `✅ 已完成本機 DWG 解析並載入「${ws.project_name}」！微調分戶後請按「💾 儲存至雲端」交棒給手機`
      );
    } catch (err) {
      showToast(
        'error',
        err instanceof Error ? err.message : '載入本機解析結果失敗'
      );
    }
  };

  const handleSelectProject = async (projectName: string) => {
    if (projectName === '__demo__') {
      setWorkspace(createDemoWorkspace());
      setIsDemoMode(true);
      setHasUnsavedChanges(false);
      showToast('info', '已切換至內建範例案場 (Demo Mode)');
      return;
    }
    if (!gasConfig.url) return;
    setLoadingProject(true);
    try {
      const ws = await fetchProjectState(gasConfig, projectName);
      setWorkspace(ws);
      setIsDemoMode(false);
      setHasUnsavedChanges(false);
      showToast('success', `已切換案場：${ws.project_name}`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '讀取案場失敗');
    } finally {
      setLoadingProject(false);
    }
  };

  const handleRefreshProject = async () => {
    if (isDemoMode || !gasConfig.url) {
      setWorkspace(createDemoWorkspace());
      setHasUnsavedChanges(false);
      showToast('info', '已重設範例案場資料');
      return;
    }
    await connectToGas(gasConfig, workspace.project_name).catch((err) =>
      showToast('error', err instanceof Error ? err.message : '重整失敗')
    );
  };

  const handleDeleteCurrentProject = async () => {
    if (isDemoMode || !gasConfig.url) return;
    const targetName = workspace.project_name;
    const res = await deleteProjectInCloud(gasConfig, targetName);
    showToast('success', res.message || `已刪除雲端案場：${targetName}`);
    const list = await fetchProjectList(gasConfig);
    setProjects(list);
    if (list.length > 0) {
      const ws = await fetchProjectState(gasConfig, list[0].project_name);
      setWorkspace(ws);
      setHasUnsavedChanges(false);
    } else {
      setWorkspace(createDemoWorkspace());
      setIsDemoMode(true);
      setHasUnsavedChanges(false);
    }
  };

  // Build exact GAS v2.0 compatible save_project payload & POST
  const handleSaveToCloud = useCallback(
    async (overrideState?: WorkspaceState) => {
      const targetState = overrideState ?? workspace;
      const freshComputed = calculateProject(targetState);
      const payload = buildGasSavePayload(targetState, freshComputed);

      // Expose last generated payload in window for quick debugging/verification
      (window as unknown as Record<string, unknown>).__LAST_SAVE_PAYLOAD__ = payload;

      if (isDemoMode || !gasConfig.url) {
        setHasUnsavedChanges(false);
        showToast(
          'info',
          `Demo 模式已重算並暫存本機（確定總價 $${freshComputed.summary.self_total.toLocaleString()}）；綁定 GAS 後即即時寫回試算表`
        );
        return;
      }

      setSavingCloud(true);
      try {
        const res = await saveProjectToCloud(gasConfig, payload);
        setHasUnsavedChanges(false);
        // Ensure newly imported local project is reflected in project dropdown
        setProjects((prev) => {
          const exists = prev.some((p) => p.project_name === targetState.project_name);
          if (exists) {
            return prev.map((p) =>
              p.project_name === targetState.project_name
                ? {
                    ...p,
                    updated_at: res.updated_at || new Date().toISOString(),
                    confirmed_total: freshComputed.summary.self_total,
                  }
                : p
            );
          }
          return [
            {
              project_name: targetState.project_name,
              updated_at: res.updated_at || new Date().toISOString(),
              confirmed_total: freshComputed.summary.self_total,
            },
            ...prev,
          ];
        });
        showToast(
          'success',
          res.message || '✅ 已同步寫回 Google 試算表（含三張分頁與完整快照）'
        );
      } catch (err) {
        showToast('error', err instanceof Error ? err.message : '儲存至雲端失敗');
      } finally {
        setSavingCloud(false);
      }
    },
    [workspace, isDemoMode, gasConfig, showToast]
  );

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

  // Tab 1 handlers
  const handleUpdateScheduleEntry = (code: string, patch: Partial<ScheduleEntry>) => {
    mutateWorkspace((prev) => ({
      ...prev,
      schedule_dict: {
        ...prev.schedule_dict,
        [code]: {
          ...prev.schedule_dict[code],
          ...patch,
        },
      },
    }));
  };

  const handleAddScheduleEntry = (entry: ScheduleEntry) => {
    mutateWorkspace((prev) => ({
      ...prev,
      schedule_dict: {
        ...prev.schedule_dict,
        [entry.code]: entry,
      },
    }));
    showToast('success', `已新增門窗編號 ${entry.code}`);
  };

  // Tab 2 & 3 floor handlers
  const handleUpdateStandardFloor = (updater: (prev: FloorPlanData) => FloorPlanData) => {
    mutateWorkspace((prev) => ({
      ...prev,
      standard_floor: updater(prev.standard_floor),
    }));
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

  const handleUpdateUnitsList = (nextUnits: string[]) => {
    mutateWorkspace((prev) => ({
      ...prev,
      units_list: nextUnits,
    }));
  };

  const handleAddUnit = (unitName: string) => {
    mutateWorkspace((prev) => {
      if (prev.units_list.includes(unitName)) return prev;
      const next = [...prev.units_list];
      const pubIdx = next.findIndex((u) => u.includes('公設'));
      if (pubIdx >= 0) next.splice(pubIdx, 0, unitName);
      else next.push(unitName);
      return { ...prev, units_list: next };
    });
  };

  // Tab 4 billing handlers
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
    const nextWorkspace: WorkspaceState = {
      ...workspace,
      updated_at: new Date().toISOString(),
      billing_items: workspace.billing_items.map((item) =>
        item.id === updatedItem.id ? updatedItem : item
      ),
    };
    setWorkspace(nextWorkspace);
    setHasUnsavedChanges(true);

    if (saveCloudImmediately) {
      // Check if ONLY responsibility status / note changed and no other dirty edits exist
      const onlyStatusOrRemarkChanged =
        !hasUnsavedChanges &&
        prevItem !== undefined &&
        prevItem.name === updatedItem.name &&
        prevItem.unit === updatedItem.unit &&
        prevItem.unit_price === updatedItem.unit_price &&
        prevItem.loss_factor === updatedItem.loss_factor &&
        prevItem.formula === updatedItem.formula &&
        prevItem.link_mode === updatedItem.link_mode &&
        prevItem.base_multiplier === updatedItem.base_multiplier &&
        prevItem.manual_qty === updatedItem.manual_qty &&
        JSON.stringify(prevItem.exhaust_config) === JSON.stringify(updatedItem.exhaust_config) &&
        JSON.stringify(prevItem.sanitary_config) === JSON.stringify(updatedItem.sanitary_config);

      if (onlyStatusOrRemarkChanged && !isDemoMode && gasConfig.url) {
        setSavingCloud(true);
        updateItemStatusInCloud(gasConfig, {
          project_name: nextWorkspace.project_name,
          item_id: updatedItem.id,
          status: updatedItem.responsibility,
          remark: updatedItem.note,
        })
          .then(() => {
            setHasUnsavedChanges(false);
            showToast('success', `✅ 已即時更新「${updatedItem.name}」介面狀態並同步試算表`);
          })
          .catch((err) => {
            showToast('error', err instanceof Error ? err.message : '更新介面狀態失敗');
          })
          .finally(() => {
            setSavingCloud(false);
          });
      } else {
        void handleSaveToCloud(nextWorkspace);
      }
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

  const handleApplyTemplate = (tpl: BuilderTemplate) => {
    mutateWorkspace((prev) => {
      const nextItems = prev.billing_items.map((item) => {
        const ov = tpl.item_overrides?.[item.id];
        if (!ov) return item;
        return {
          ...item,
          ...(ov.enabled !== undefined ? { enabled: ov.enabled } : {}),
          ...(ov.unit_price !== undefined ? { unit_price: ov.unit_price } : {}),
          ...(ov.loss_factor !== undefined ? { loss_factor: ov.loss_factor } : {}),
          ...(ov.formula !== undefined ? { formula: ov.formula } : {}),
          ...(ov.responsibility !== undefined ? { responsibility: ov.responsibility } : {}),
          ...(ov.note !== undefined ? { note: ov.note } : {}),
          ...(ov.exhaust_config ? { exhaust_config: structuredClone(ov.exhaust_config) } : {}),
          ...(ov.sanitary_config ? { sanitary_config: structuredClone(ov.sanitary_config) } : {}),
        };
      });

      const existingIds = new Set(nextItems.map((i) => i.id));
      const allBlocks = [...BUILTIN_BLOCKS, ...customBlocks];
      for (const blkId of tpl.included_block_ids || []) {
        const expectedBillId = blkId.startsWith('bill_') ? blkId : `bill_${blkId}`;
        if (!existingIds.has(expectedBillId)) {
          const def = allBlocks.find((b) => b.id === blkId);
          if (def) {
            nextItems.push(createBlockBillingItem(def));
            existingIds.add(expectedBillId);
          }
        }
      }

      return { ...prev, billing_items: nextItems };
    });
    showToast('success', `已套用建商範本「${tpl.name}」並重新試算`);
  };

  const handleSaveAsTemplate = async (name: string, description: string) => {
    const overrides: BuilderTemplate['item_overrides'] = {};
    const includedBlockIds: string[] = [];

    for (const item of workspace.billing_items) {
      overrides[item.id] = {
        enabled: item.enabled,
        unit_price: item.unit_price,
        loss_factor: item.loss_factor,
        formula: item.formula,
        responsibility: item.responsibility,
        note: item.note,
        ...(item.exhaust_config ? { exhaust_config: structuredClone(item.exhaust_config) } : {}),
        ...(item.sanitary_config
          ? { sanitary_config: structuredClone(item.sanitary_config) }
          : {}),
      };
      if (item.kind === 'block' && item.enabled) {
        includedBlockIds.push(item.id.replace(/^bill_/, ''));
      }
    }

    const newTpl: BuilderTemplate = {
      id: `tpl_${Date.now()}`,
      name,
      description,
      updated_at: new Date().toISOString(),
      item_overrides: overrides,
      included_block_ids: includedBlockIds,
    };

    const nextTemplates = [newTpl, ...templates];
    setTemplates(nextTemplates);
    saveCachedTemplates(nextTemplates);

    if (!isDemoMode && gasConfig.url) {
      try {
        await saveCloudTemplates(gasConfig, nextTemplates, customBlocks);
        showToast('success', `已將「${name}」同步儲存至雲端建商範本`);
      } catch (err) {
        showToast(
          'error',
          `本機已存，但雲端同步失敗：${err instanceof Error ? err.message : ''}`
        );
      }
    } else {
      showToast('success', `已儲存範本「${name}」（連線 GAS 後將自動同步雲端）`);
    }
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

  const navItems: { id: ActiveTab; label: string; short: string; icon: React.ReactNode; badge?: number }[] = [
    {
      id: 'schedule',
      label: '門窗字典',
      short: '字典',
      icon: <BookOpen className="w-4 h-4 sm:w-5 sm:h-5" />,
    },
    {
      id: 'map',
      label: '2D 平面分戶',
      short: '平面圖',
      icon: <MapIcon className="w-4 h-4 sm:w-5 sm:h-5" />,
    },
    {
      id: 'floors',
      label: '非標準層',
      short: '樓層',
      icon: <Building2 className="w-4 h-4 sm:w-5 sm:h-5" />,
    },
    {
      id: 'billing',
      label: '請款報價台',
      short: '請款',
      icon: <Calculator className="w-4 h-4 sm:w-5 sm:h-5" />,
      badge: computed.summary.pending_count > 0 ? computed.summary.pending_count : undefined,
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

            {isDemoMode && (
              <span className="hidden xl:inline-flex shrink-0 items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/35 text-[10px] font-bold text-amber-300">
                <CloudOff className="w-3 h-3" />
                Demo
              </span>
            )}
          </div>

          {/* Right: Compact Action Buttons */}
          <div className="flex items-center gap-1.5 shrink-0">
            {/* Import DWG Button (Unlocked blue on Desktop w/ ODA ready; Locked gray on Mobile or Offline) */}
            <button
              type="button"
              onClick={handleDwgImportClick}
              className={`px-2.5 sm:px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition ${
                engineStatus === 'ready'
                  ? 'bg-sky-500 hover:bg-sky-400 text-slate-950 border-sky-300 shadow-md shadow-sky-950/50'
                  : 'bg-slate-900/70 text-slate-500 border-slate-800 hover:text-slate-300'
              }`}
              title={
                engineStatus === 'ready'
                  ? '透過本機 ODA 引擎匯入 DWG / DXF 解析'
                  : engineStatus === 'mobile_locked'
                    ? '本機 CAD 轉檔僅限電腦端操作'
                    : '本機引擎離線（點擊查看啟動說明）'
              }
            >
              {engineStatus === 'ready' ? (
                <Upload className="w-4 h-4" />
              ) : (
                <Lock className="w-3.5 h-3.5" />
              )}
              <span className="hidden sm:inline">匯入 DWG</span>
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

            <button
              type="button"
              onClick={() => void handleSaveToCloud()}
              disabled={savingCloud}
              className={`relative px-2.5 sm:px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition ${
                hasUnsavedChanges
                  ? 'bg-sky-500 hover:bg-sky-400 text-slate-950 border-sky-300 shadow-lg shadow-sky-950/60'
                  : 'bg-slate-900 hover:bg-slate-800 text-slate-200 border-slate-700'
              }`}
              title="儲存至雲端 Google 試算表"
            >
              <Save className="w-4 h-4" />
              <span className="hidden sm:inline">{savingCloud ? '儲存中...' : '儲存至雲端'}</span>
              {hasUnsavedChanges && (
                <span
                  className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-orange-500 ring-2 ring-slate-950 animate-pulse"
                  aria-label="尚有未儲存變更"
                />
              )}
            </button>

            <button
              type="button"
              onClick={() => void handleExportExcel()}
              disabled={exportingExcel}
              className="px-2.5 sm:px-3 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-300 text-xs font-bold flex items-center gap-1.5 transition"
              title="匯出活公式 Excel (.xlsx)"
            >
              <Download className={`w-4 h-4 ${exportingExcel ? 'animate-bounce' : ''}`} />
              <span className="hidden sm:inline">{exportingExcel ? '產出中...' : '匯出 Excel'}</span>
            </button>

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

        {/* Desktop / Tablet Top Secondary Tab Bar (md+) */}
        <div className="hidden md:block border-t border-slate-900 bg-slate-950/60">
          <div className="max-w-7xl mx-auto px-4 flex items-center gap-1.5 py-1.5">
            {navItems.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`relative px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition ${
                    active
                      ? 'bg-sky-500/15 text-sky-300 border border-sky-500/40'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900 border border-transparent'
                  }`}
                >
                  {tab.icon}
                  <span>{tab.label}</span>
                  {tab.badge !== undefined && (
                    <span className="px-1.5 py-0.2 rounded-full bg-amber-400 text-slate-950 text-[10px] font-extrabold">
                      {tab.badge}
                    </span>
                  )}
                </button>
              );
            })}

            <div className="ml-auto flex items-center gap-3 text-xs text-slate-400">
              {/* Desktop-only Local ODA Engine Status Capsule */}
              {engineStatus !== 'mobile_locked' && (
                <div className="inline-flex shrink-0 items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-bold bg-slate-900/90 border-slate-800">
                  {engineStatus === 'ready' ? (
                    <span className="text-emerald-300 flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                      🟢 本機 ODA 引擎已連線
                    </span>
                  ) : engineStatus === 'checking' ? (
                    <span className="text-slate-400">偵測本機引擎中...</span>
                  ) : (
                    <>
                      <span className="text-slate-400 flex items-center gap-1">
                        ⚪ {engineStatus === 'oda_missing' ? '本機 ODA 未就緒' : '本機引擎離線'}
                      </span>
                      <button
                        type="button"
                        onClick={() => void probeLocalEngine(true)}
                        className="ml-0.5 px-1.5 py-0.5 rounded-md bg-slate-800 hover:bg-slate-700 text-sky-300 text-[10px] font-bold transition"
                        title="重新偵測本機 ODA 引擎"
                      >
                        重測
                      </button>
                    </>
                  )}
                </div>
              )}

              <span>
                本包未稅{' '}
                <strong className="font-mono text-emerald-300 text-sm">
                  ${computed.summary.self_total.toLocaleString()}
                </strong>
              </span>
            </div>
          </div>
        </div>
      </header>

      {/* ================================================================= */}
      {/* MAIN CONTENT VIEWPORT                                             */}
      {/* ================================================================= */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-4 pt-3.5 pb-24 md:pb-8">
        {activeTab === 'schedule' && (
          <ScheduleTab
            scheduleDict={workspace.schedule_dict}
            matrixRows={computed.matrix_rows}
            onUpdateEntry={handleUpdateScheduleEntry}
            onAddEntry={handleAddScheduleEntry}
          />
        )}

        {activeTab === 'map' && (
          <FloorPlanTab
            floor={workspace.standard_floor}
            unitsList={workspace.units_list}
            scheduleDict={workspace.schedule_dict}
            spaceBases={computed.space_bases}
            onUpdateFloor={handleUpdateStandardFloor}
            onAddUnit={handleAddUnit}
            onUpdateUnitsList={handleUpdateUnitsList}
            onChangeStdFloors={(n) =>
              handleUpdateStandardFloor((prev) => ({ ...prev, multiplier: n }))
            }
          />
        )}

        {activeTab === 'floors' && (
          <FloorsTab
            floors={workspace.non_standard_floors}
            scheduleDict={workspace.schedule_dict}
            onToggleFloor={(id, enabled) =>
              handleUpdateNonStandardFloor(id, (prev) => ({ ...prev, enabled }))
            }
            onChangeMultiplier={(id, multiplier) =>
              handleUpdateNonStandardFloor(id, (prev) => ({ ...prev, multiplier }))
            }
            onInspectFloor={(id) => setInspectFloorId(id)}
          />
        )}

        {activeTab === 'billing' && (
          <BillingTab
            billingItems={workspace.billing_items}
            computed={computed}
            unitsList={workspace.units_list}
            spaceBaseOverrides={workspace.space_base_overrides}
            templates={templates}
            customBlocks={customBlocks}
            isSavingCloud={savingCloud}
            isSyncingTemplates={syncingTemplates}
            onUpdateSpaceBaseOverrides={handleUpdateSpaceBaseOverrides}
            onUpdateBillingItem={handleUpdateBillingItem}
            onAddBillingItem={handleAddBillingItem}
            onDeleteBillingItem={handleDeleteBillingItem}
            onApplyTemplate={handleApplyTemplate}
            onSaveAsTemplate={handleSaveAsTemplate}
            onCreateCustomBlock={handleCreateCustomBlock}
            onRefreshTemplates={() => syncTemplatesFromCloud(gasConfig, false)}
          />
        )}
      </main>

      {/* ================================================================= */}
      {/* MOBILE FIXED BOTTOM TAB BAR                                       */}
      {/* ================================================================= */}
      <nav
        aria-label="主功能頁籤"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-slate-950/95 backdrop-blur-lg border-t border-slate-800 safe-bottom"
      >
        <div className="grid grid-cols-4 h-16 px-1">
          {navItems.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`relative flex flex-col items-center justify-center gap-1 rounded-xl transition ${
                  active ? 'text-sky-400' : 'text-slate-500 hover:text-slate-300'
                }`}
              >
                <div className="relative">
                  {tab.icon}
                  {tab.badge !== undefined && (
                    <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-amber-400 text-slate-950 text-[10px] font-extrabold flex items-center justify-center">
                      {tab.badge}
                    </span>
                  )}
                </div>
                <span className={`text-[11px] ${active ? 'font-extrabold' : 'font-medium'}`}>
                  {tab.short}
                </span>
                {active && (
                  <span className="absolute bottom-1 w-6 h-0.5 rounded-full bg-sky-400" />
                )}
              </button>
            );
          })}
        </div>
      </nav>

      {/* Non-Standard Floor 2D Map Modal */}
      {inspectedFloor && (
        <div className="fixed inset-0 z-40 bg-slate-950/95 overflow-y-auto p-3 sm:p-5">
          <div className="max-w-6xl mx-auto">
            <FloorPlanTab
              floor={inspectedFloor}
              unitsList={[...workspace.units_list, '店面A', '店面B'].filter(
                (v, i, a) => a.indexOf(v) === i
              )}
              scheduleDict={workspace.schedule_dict}
              spaceBases={computed.space_bases}
              onUpdateFloor={(updater) =>
                handleUpdateNonStandardFloor(inspectedFloor.id, updater)
              }
              onAddUnit={handleAddUnit}
              onUpdateUnitsList={handleUpdateUnitsList}
              headerBadge={`非標準層 ×${inspectedFloor.multiplier}`}
              onCloseModal={() => setInspectFloorId(null)}
            />
          </div>
        </div>
      )}

      {/* Desktop DWG Import Modal */}
      <DwgImportModal
        open={dwgImportOpen}
        onClose={() => setDwgImportOpen(false)}
        onParsedSuccess={handleDwgParsedSuccess}
      />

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
          setGasConfig({ url: '', secret: '' });
          setProjects([]);
          setIsDemoMode(true);
          showToast('info', '已清除本機 GAS 憑證並切回 Demo 模式');
        }}
        onDeleteCurrentProject={handleDeleteCurrentProject}
      />

      {/* Toast Notification */}
      {toast && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-50 w-[92%] max-w-md pointer-events-none">
          <div
            className={`rounded-2xl px-4 py-3 border shadow-2xl backdrop-blur-md text-xs font-semibold flex items-center gap-2.5 ${
              toast.type === 'success'
                ? 'bg-emerald-950/90 border-emerald-500/50 text-emerald-100'
                : toast.type === 'error'
                  ? 'bg-rose-950/90 border-rose-500/50 text-rose-100'
                  : 'bg-slate-900/95 border-sky-500/40 text-sky-100'
            }`}
          >
            {toast.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : toast.type === 'error' ? (
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-sky-400 shrink-0" />
            )}
            <span>{toast.text}</span>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
