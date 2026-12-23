import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileCode2,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  FolderPlus,
  Layers,
  Loader2,
  Map as MapIcon,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import {
  deleteDoorWindowPdfViaEngine,
  getDoorWindowPdfStatusViaEngine,
  maskUrlForDiagnostic,
  normalizePdfSourceName,
  parseCadFilesForViewer,
  parsePdfPlansViaEngine,
  uploadDoorWindowPdfViaEngine,
  wakeUpEngineProbe,
  type EngineConnectionInfo,
  type ParsedPdfPlanPage,
} from '../services/localEngineApi';
import type { DoorWindowPdfStatus } from '../types/audit';
import type { ProjectListItem, QuoteTemplate } from '../types/project';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';
import type { DwgBatchImportItemResult, DwgBatchImportResult } from './DwgImportModal';

export interface PdfPlansBatchImportResult {
  mode: 'new' | 'append';
  projectName: string;
  selectedQuoteTemplateId?: string | null;
  pages: ParsedPdfPlanPage[];
  scheduleDict?: Record<string, unknown>;
}

type FlowStep = 'choose' | 'new' | 'append_pick' | 'append';
type SlotKey = 'plan_pdf' | 'plan_dwg' | 'schedule_dwg' | 'basemap_pdf' | 'schedule_pdf';

interface PdfPlanQueueItem {
  key: string;
  file: File;
  status: 'waiting' | 'parsing' | 'done' | 'failed';
  error?: string;
  pages?: ParsedPdfPlanPage[];
  scheduleDict?: Record<string, unknown>;
}

interface DwgQueueItem {
  key: string;
  file: File;
  sectionLabel: string;
  status: 'waiting' | 'parsing' | 'done' | 'failed';
  error?: string;
  payload?: Record<string, unknown>;
}

const isCadFile = (f: File) => /\.(dwg|dxf)$/i.test(f.name);
const isPdfFile = (f: File) => /\.pdf$/i.test(f.name);
const stripCadExt = (name: string) => name.replace(/\.(dwg|dxf)$/i, '').trim();

interface ProjectAssetsModalProps {
  open: boolean;
  projectName: string;
  isDemoMode: boolean;
  isEngineOnline: boolean;
  engineBaseUrl: string;
  apiSecret: string;
  standardFloorName: string;
  nonStandardFloorCount: number;
  scheduleCodeCount: number;
  basemapLayerCount: number;
  hasBasemapBackup: boolean;
  projects: ProjectListItem[];
  quoteTemplates: QuoteTemplate[];
  defaultQuoteTemplateId?: string | null;
  activeBillingItemCount: number;
  activeQuoteTemplateName?: string;
  isPurePdfProject?: boolean;
  onSelectProject: (projectName: string) => Promise<void> | void;
  onBatchImported: (result: DwgBatchImportResult) => boolean;
  onPdfPlansImported?: (result: PdfPlansBatchImportResult) => boolean;
  onClose: () => void;
  onOpenDwgImport: () => void;
  onOpenPdfBasemapWithFile: (file?: File) => void;
  onRestorePdfBasemap: () => void;
  onOpenAuditCenter: () => void;
  onReconnectEngine?: () => Promise<EngineConnectionInfo>;
  onNotify?: (type: 'success' | 'error' | 'info', text: string) => void;
}

export const ProjectAssetsModal: React.FC<ProjectAssetsModalProps> = ({
  open,
  projectName,
  isDemoMode,
  isEngineOnline,
  engineBaseUrl,
  apiSecret,
  standardFloorName,
  nonStandardFloorCount,
  scheduleCodeCount,
  basemapLayerCount,
  hasBasemapBackup,
  projects,
  quoteTemplates,
  defaultQuoteTemplateId,
  activeBillingItemCount,
  activeQuoteTemplateName,
  isPurePdfProject = false,
  onSelectProject,
  onBatchImported,
  onPdfPlansImported,
  onClose,
  onOpenPdfBasemapWithFile,
  onRestorePdfBasemap,
  onOpenAuditCenter,
  onReconnectEngine,
  onNotify,
}) => {
  const [flowStep, setFlowStep] = useState<FlowStep>('choose');

  // New project settings
  const [newProjectName, setNewProjectName] = useState('');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [unitDivisor, setUnitDivisor] = useState<100 | 1000 | 1>(100);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(
    defaultQuoteTemplateId || quoteTemplates[0]?.id || ''
  );

  // Append target picker loading
  const [switchingProject, setSwitchingProject] = useState(false);

  // Primary Slot: Multi-page Vector PDF Plans
  const [pdfPlanQueue, setPdfPlanQueue] = useState<PdfPlanQueueItem[]>([]);
  const [pdfPlanParsing, setPdfPlanParsing] = useState(false);
  const [pdfPlanProgress, setPdfPlanProgress] = useState('');
  const [showDwgMixBasemap, setShowDwgMixBasemap] = useState(false);

  // Fallback Slots: DWG queue + optional schedule DWG
  const [planQueue, setPlanQueue] = useState<DwgQueueItem[]>([]);
  const [scheduleDwgFile, setScheduleDwgFile] = useState<File | null>(null);
  const [dwgParsing, setDwgParsing] = useState(false);
  const [dwgProgress, setDwgProgress] = useState('');

  // Slot 4: Door/Window Schedule PDF
  const [pdfStatus, setPdfStatus] = useState<DoorWindowPdfStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const [selectedPdfFiles, setSelectedPdfFiles] = useState<File[]>([]);
  const [appendPdfMode, setAppendPdfMode] = useState(false);
  const [selectedPages, setSelectedPages] = useState('');
  const [uploadingPdf, setUploadingPdf] = useState(false);
  const [deletingPdf, setDeletingPdf] = useState(false);
  const [confirmClearAllPdf, setConfirmClearAllPdf] = useState(false);

  // Drag & Drop & Error & Wake-Up state
  const [dragOverSlot, setDragOverSlot] = useState<SlotKey | null>(null);
  const [slotError, setSlotError] = useState<string | null>(null);
  const [reconnecting, setReconnecting] = useState(false);
  const [wakeupPrompt, setWakeupPrompt] = useState<{
    kind: 'plan_pdf' | 'dwg' | 'schedule_pdf';
    retryKey?: string;
    message: string;
  } | null>(null);

  const planPdfInputRef = useRef<HTMLInputElement | null>(null);
  const planInputRef = useRef<HTMLInputElement | null>(null);
  const scheduleDwgInputRef = useRef<HTMLInputElement | null>(null);
  const basemapPdfInputRef = useRef<HTMLInputElement | null>(null);
  const schedulePdfInputRef = useRef<HTMLInputElement | null>(null);

  const effectiveProjectName =
    flowStep === 'new' ? newProjectName.trim() : projectName.trim();

  const refreshPdfStatus = useCallback(async () => {
    if (!engineBaseUrl.trim() || !projectName.trim() || flowStep === 'new') {
      setPdfStatus(null);
      return;
    }
    setStatusLoading(true);
    try {
      const st = await getDoorWindowPdfStatusViaEngine(
        engineBaseUrl,
        apiSecret,
        projectName
      );
      setPdfStatus(st);
    } catch {
      // ignore on idle open
    } finally {
      setStatusLoading(false);
    }
  }, [engineBaseUrl, apiSecret, projectName, flowStep]);

  useEffect(() => {
    if (open) {
      setFlowStep('choose');
      setNewProjectName('');
      setAdvancedOpen(false);
      setPlanQueue([]);
      setPdfPlanQueue([]);
      setPdfPlanParsing(false);
      setPdfPlanProgress('');
      setShowDwgMixBasemap(false);
      setScheduleDwgFile(null);
      setDwgParsing(false);
      setDwgProgress('');
      setSelectedPdfFiles([]);
      setSelectedPages('');
      setSlotError(null);
      setDragOverSlot(null);
      setSelectedTemplateId(defaultQuoteTemplateId || quoteTemplates[0]?.id || '');
    }
  }, [open, defaultQuoteTemplateId, quoteTemplates]);

  useEffect(() => {
    if (open && flowStep === 'append') {
      void refreshPdfStatus();
    }
  }, [open, flowStep, refreshPdfStatus]);

  if (!open) return null;

  const handlePlanPdfFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const all = Array.from(fileList);
    const valid = all.filter(isPdfFile);
    if (valid.length === 0) {
      setSlotError('「平面圖 PDF」僅支援 .pdf 格式檔案。');
      return;
    }
    if (valid.length < all.length) {
      setSlotError('部分檔案非 .pdf 格式，已自動略過。');
    } else {
      setSlotError(null);
    }
    setPdfPlanQueue((prev) => {
      const seen = new Set(prev.map((q) => q.key));
      const next = [...prev];
      for (const f of valid) {
        const key = `${f.name}__${f.size}`;
        if (!seen.has(key)) {
          seen.add(key);
          next.push({
            key,
            file: f,
            status: 'waiting',
          });
        }
      }
      return next;
    });
    if (flowStep === 'new' && !newProjectName.trim() && valid[0]) {
      setNewProjectName(normalizePdfSourceName(valid[0].name));
    }
  };

  const handleRunPdfPlanParse = async (forceSend = false, retryOnlyKey?: string) => {
    if (!engineBaseUrl.trim()) {
      setSlotError('尚未設定電腦轉檔引擎網址，請先點右上角「⚙️ 設定」填入 Tailscale 電腦網址。');
      return;
    }
    if (pdfPlanQueue.length === 0) {
      setSlotError('請先拖放或選擇至少 1 份「平面圖 PDF」。');
      return;
    }
    const targetName =
      flowStep === 'new' ? newProjectName.trim() : projectName.trim();
    if (!targetName) {
      setSlotError('請先輸入案場名稱。');
      return;
    }

    setSlotError(null);
    setWakeupPrompt(null);

    if (!forceSend && !isEngineOnline) {
      setPdfPlanParsing(true);
      setPdfPlanProgress('正在喚醒並檢查電腦轉檔引擎連線...');
      const health = await wakeUpEngineProbe(engineBaseUrl, 4500);
      if (!health) {
        setPdfPlanParsing(false);
        setPdfPlanProgress('');
        setWakeupPrompt({
          kind: 'plan_pdf',
          retryKey: retryOnlyKey,
          message: `喚醒電腦引擎逾時或無法連線（目標：${maskUrlForDiagnostic(engineBaseUrl)}），您的 PDF 檔案與設定均已保留，請選擇「重新連線」或「仍要嘗試傳送」。`,
        });
        return;
      }
    }

    setPdfPlanParsing(true);
    const snapshot = [...pdfPlanQueue];
    try {
      for (let i = 0; i < snapshot.length; i++) {
        const item = snapshot[i];
        if (retryOnlyKey && item.key !== retryOnlyKey) continue;
        if (!retryOnlyKey && item.status === 'done' && item.pages && item.pages.length > 0) {
          continue;
        }

        setPdfPlanProgress(`正在解析向量 PDF (${i + 1}/${snapshot.length})：${item.file.name}`);
        setPdfPlanQueue((prev) =>
          prev.map((q) =>
            q.key === item.key ? { ...q, status: 'parsing', error: undefined } : q
          )
        );
        try {
          const parsed = await parsePdfPlansViaEngine(
            engineBaseUrl,
            apiSecret,
            item.file,
            targetName
          );
          const doneItem: PdfPlanQueueItem = {
            ...item,
            status: 'done',
            error: undefined,
            pages: parsed.pages,
            scheduleDict: parsed.scheduleDict,
          };
          setPdfPlanQueue((prev) =>
            prev.map((q) => (q.key === item.key ? doneItem : q))
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'PDF 平面圖解析失敗';
          const failItem: PdfPlanQueueItem = {
            ...item,
            status: 'failed',
            error: msg,
          };
          setPdfPlanQueue((prev) =>
            prev.map((q) => (q.key === item.key ? failItem : q))
          );
        }
      }
    } finally {
      setPdfPlanParsing(false);
      setPdfPlanProgress('');
    }
  };

  const parsedPdfPagesPreview = pdfPlanQueue.flatMap((q) => q.pages || []);

  const handleConfirmImportPdfPlans = () => {
    if (!onPdfPlansImported) return;
    const targetName =
      flowStep === 'new' ? newProjectName.trim() : projectName.trim();
    if (!targetName) {
      setSlotError('請先輸入案場名稱。');
      return;
    }
    if (parsedPdfPagesPreview.length === 0) return;
    const mergedScheduleDict: Record<string, unknown> = {};
    for (const q of pdfPlanQueue) {
      if (q.scheduleDict) {
        Object.assign(mergedScheduleDict, q.scheduleDict);
      }
    }
    const ok = onPdfPlansImported({
      mode: flowStep === 'new' ? 'new' : 'append',
      projectName: targetName,
      selectedQuoteTemplateId: flowStep === 'new' ? selectedTemplateId || null : null,
      pages: parsedPdfPagesPreview,
      scheduleDict:
        Object.keys(mergedScheduleDict).length > 0 ? mergedScheduleDict : undefined,
    });
    if (ok) {
      onClose();
    }
  };

  const handlePlanFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const all = Array.from(fileList);
    const valid = all.filter(isCadFile);
    if (valid.length === 0) {
      setSlotError('「平面圖 DWG」僅支援 .dwg 或 .dxf 格式檔案。');
      return;
    }
    if (valid.length < all.length) {
      setSlotError('部分檔案非 .dwg / .dxf 格式，已自動略過。');
    } else {
      setSlotError(null);
    }
    setPlanQueue((prev) => {
      const seen = new Set(prev.map((q) => q.key));
      const next = [...prev];
      for (const f of valid) {
        const key = `${f.name}__${f.size}`;
        if (!seen.has(key)) {
          seen.add(key);
          next.push({
            key,
            file: f,
            sectionLabel: stripCadExt(f.name),
            status: 'waiting',
          });
        }
      }
      return next;
    });
    if (flowStep === 'new' && !newProjectName.trim() && valid[0]) {
      setNewProjectName(stripCadExt(valid[0].name));
    }
  };

  const handleScheduleDwgFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const f = fileList[0];
    if (!isCadFile(f)) {
      setSlotError('「門窗詳圖 DWG」僅支援 .dwg 或 .dxf 格式檔案。');
      return;
    }
    setSlotError(null);
    setScheduleDwgFile(f);
  };

  const handleBasemapPdfFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const f = fileList[0];
    if (!isPdfFile(f)) {
      setSlotError('「平面圖 PDF（底圖）」僅支援 .pdf 格式檔案。');
      return;
    }
    setSlotError(null);
    onClose();
    onOpenPdfBasemapWithFile(f);
  };

  const handleSchedulePdfFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const all = Array.from(fileList);
    const pdfs = all.filter(isPdfFile);
    if (pdfs.length === 0) {
      setSlotError('「門窗表 PDF」僅支援 .pdf 格式檔案。');
      return;
    }
    if (pdfs.length < all.length) {
      setSlotError('部分檔案非 .pdf 格式，已自動略過。');
    } else {
      setSlotError(null);
    }
    setSelectedPdfFiles(pdfs);
  };

  const handleReconnectClick = async () => {
    if (!onReconnectEngine) return;
    setReconnecting(true);
    try {
      const info = await onReconnectEngine();
      if (info.state === 'online') {
        setWakeupPrompt(null);
        setSlotError(null);
      }
    } finally {
      setReconnecting(false);
    }
  };

  const handleRunDwgParse = async (forceSend = false, retryOnlyKey?: string) => {
    if (!engineBaseUrl.trim()) {
      setSlotError('尚未設定電腦轉檔引擎網址，請先點右上角「⚙️ 設定」填入 Tailscale 電腦網址。');
      return;
    }
    if (planQueue.length === 0) {
      setSlotError('請先拖放或選擇至少 1 份「平面圖 DWG」。');
      return;
    }
    const targetName =
      flowStep === 'new' ? newProjectName.trim() : projectName.trim();
    if (!targetName) {
      setSlotError('請先輸入案場名稱。');
      return;
    }

    setSlotError(null);
    setWakeupPrompt(null);

    if (!forceSend && !isEngineOnline) {
      setDwgParsing(true);
      setDwgProgress('正在喚醒並檢查電腦轉檔引擎連線...');
      const health = await wakeUpEngineProbe(engineBaseUrl, 4500);
      if (!health) {
        setDwgParsing(false);
        setDwgProgress('');
        setWakeupPrompt({
          kind: 'dwg',
          retryKey: retryOnlyKey,
          message: `喚醒電腦引擎逾時或無法連線（目標：${maskUrlForDiagnostic(engineBaseUrl)}），您的檔案與設定均已保留，請選擇「重新連線」或「仍要嘗試傳送」。`,
        });
        return;
      }
    }

    setDwgParsing(true);
    const snapshot = [...planQueue];
    const updatedMap = new Map<string, DwgQueueItem>();
    for (const item of snapshot) {
      updatedMap.set(item.key, item);
    }

    try {
      for (let i = 0; i < snapshot.length; i++) {
        const item = snapshot[i];
        if (retryOnlyKey && item.key !== retryOnlyKey) continue;
        if (!retryOnlyKey && item.status === 'done' && item.payload) continue;

        setDwgProgress(`正在解析 (${i + 1}/${snapshot.length})：${item.file.name}`);
        setPlanQueue((prev) =>
          prev.map((q) =>
            q.key === item.key ? { ...q, status: 'parsing', error: undefined } : q
          )
        );
        try {
          const parsed = await parseCadFilesForViewer({
            engineBaseUrl,
            apiSecret,
            scheduleFile: i === 0 ? scheduleDwgFile : null,
            planFiles: [item.file],
            projectName: targetName,
            unitDivisor,
          });
          const doneItem: DwgQueueItem = {
            ...item,
            status: 'done',
            error: undefined,
            payload: parsed.payload,
          };
          updatedMap.set(item.key, doneItem);
          setPlanQueue((prev) =>
            prev.map((q) => (q.key === item.key ? doneItem : q))
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : '解析失敗';
          const failItem: DwgQueueItem = {
            ...item,
            status: 'failed',
            error: msg,
          };
          updatedMap.set(item.key, failItem);
          setPlanQueue((prev) =>
            prev.map((q) => (q.key === item.key ? failItem : q))
          );
        }
      }

      const finalItems = snapshot.map((s) => updatedMap.get(s.key) || s);
      const results: DwgBatchImportItemResult[] = finalItems
        .filter((it) => it.payload || it.error)
        .map((it, idx) => ({
          fileName: it.file.name,
          role: idx === 0 && flowStep === 'new' ? 'main' : 'append',
          sectionLabel: it.sectionLabel,
          payload: it.payload,
          error: it.error,
        }));

      const anyFailed = finalItems.some((it) => it.status === 'failed');
      const anyOk = results.some((r) => r.payload);
      if (anyOk && !anyFailed) {
        const imported = onBatchImported({
          mode: flowStep === 'new' ? 'new' : 'append',
          projectName: targetName,
          selectedQuoteTemplateId: flowStep === 'new' ? selectedTemplateId || null : null,
          forceSplit: false,
          items: results,
        });
        if (imported) {
          onClose();
        }
      } else if (anyOk && anyFailed) {
        setSlotError('部分檔案解析失敗，您可以針對失敗項目點擊「重試此檔」，或仍可先匯入已成功檔案。');
      } else {
        setSlotError('DWG 解析失敗，請檢視各檔錯誤訊息並重試。');
      }
    } finally {
      setDwgParsing(false);
      setDwgProgress('');
    }
  };

  const handleImportSucceededDwg = () => {
    const targetName =
      flowStep === 'new' ? newProjectName.trim() : projectName.trim();
    if (!targetName) return;
    const results: DwgBatchImportItemResult[] = planQueue
      .filter((it) => it.payload)
      .map((it, idx) => ({
        fileName: it.file.name,
        role: idx === 0 && flowStep === 'new' ? 'main' : 'append',
        sectionLabel: it.sectionLabel,
        payload: it.payload,
        error: it.error,
      }));
    if (results.length === 0) return;
    const imported = onBatchImported({
      mode: flowStep === 'new' ? 'new' : 'append',
      projectName: targetName,
      selectedQuoteTemplateId: flowStep === 'new' ? selectedTemplateId || null : null,
      forceSplit: false,
      items: results,
    });
    if (imported) onClose();
  };

  const handleUploadDoorWindowPdf = async (forceSend = false) => {
    if (selectedPdfFiles.length === 0) return;
    if (!effectiveProjectName) {
      setSlotError('請先填入或選擇案場名稱，再上傳門窗表 PDF。');
      return;
    }
    if (!engineBaseUrl.trim()) {
      setSlotError('尚未設定電腦轉檔引擎網址，請先點右上角「⚙️ 設定」填入 Tailscale 電腦網址。');
      return;
    }

    setSlotError(null);
    setWakeupPrompt(null);

    if (!forceSend && !isEngineOnline) {
      setUploadingPdf(true);
      const health = await wakeUpEngineProbe(engineBaseUrl, 4500);
      if (!health) {
        setUploadingPdf(false);
        setWakeupPrompt({
          kind: 'schedule_pdf',
          message: `喚醒電腦引擎逾時或無法連線（目標：${maskUrlForDiagnostic(engineBaseUrl)}），已選 PDF 檔案已保留。`,
        });
        return;
      }
    }

    setUploadingPdf(true);
    try {
      const nextStatus = await uploadDoorWindowPdfViaEngine(
        engineBaseUrl,
        apiSecret,
        {
          projectName: effectiveProjectName,
          files: selectedPdfFiles,
          selectedPages: selectedPages.trim() || undefined,
          append: appendPdfMode,
        }
      );
      setPdfStatus(nextStatus);
      setSelectedPdfFiles([]);
      setSelectedPages('');
      onNotify?.(
        'success',
        `已上傳門窗表 PDF（共 ${nextStatus.total_pages} 頁，${nextStatus.pdf_size_kb} KB）`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '門窗表 PDF 上傳失敗';
      setSlotError(msg);
      onNotify?.('error', msg);
    } finally {
      setUploadingPdf(false);
    }
  };

  const handleDeleteDoorWindowPdf = async (keepCache: boolean) => {
    setDeletingPdf(true);
    setSlotError(null);
    try {
      const nextStatus = await deleteDoorWindowPdfViaEngine(
        engineBaseUrl,
        apiSecret,
        effectiveProjectName || projectName,
        keepCache
      );
      setPdfStatus(nextStatus);
      onNotify?.(
        'info',
        keepCache
          ? '已清除暫存 PDF 檔案（已保留辨識快取）'
          : '已完全清除門窗表 PDF 與辨識快取'
      );
    } catch (err) {
      setSlotError(err instanceof Error ? err.message : '清除門窗表 PDF 失敗');
    } finally {
      setDeletingPdf(false);
    }
  };

  const dropHandlers = (slot: SlotKey, onFiles: (fl: FileList | null) => void) => ({
    onDragOver: (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (dragOverSlot !== slot) setDragOverSlot(slot);
    },
    onDragLeave: (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (dragOverSlot === slot) setDragOverSlot(null);
    },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setDragOverSlot(null);
      onFiles(e.dataTransfer.files);
    },
  });

  const render4SlotGrid = () => (
    <div className="space-y-4">
      <div
        className={`rounded-xl border px-3.5 py-2 text-xs flex items-center justify-between gap-2 flex-wrap ${
          isEngineOnline
            ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-200'
            : 'bg-amber-500/10 border-amber-500/40 text-amber-200'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          {isEngineOnline ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
          )}
          <span className="truncate">
            {isEngineOnline
              ? `引擎在線（${maskUrlForDiagnostic(engineBaseUrl)}）`
              : `引擎未連線或待喚醒（${maskUrlForDiagnostic(engineBaseUrl)}）— 仍可先選檔暫存`}
          </span>
        </div>
        {onReconnectEngine && (
          <button
            type="button"
            disabled={reconnecting}
            onClick={() => void handleReconnectClick()}
            className="px-2.5 py-1 rounded-lg bg-slate-900/90 hover:bg-slate-800 border border-slate-700 text-slate-100 text-[11px] font-bold inline-flex items-center gap-1 shrink-0"
          >
            <RefreshCw className={`w-3 h-3 ${reconnecting ? 'animate-spin' : ''}`} />
            {reconnecting ? '重連中...' : '重新連線'}
          </button>
        )}
      </div>

      {wakeupPrompt && (
        <div className="rounded-xl bg-amber-500/15 border border-amber-500/50 p-3.5 space-y-2.5 text-xs text-amber-100">
          <div className="font-bold flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <span>{wakeupPrompt.message}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {onReconnectEngine && (
              <button
                type="button"
                disabled={reconnecting}
                onClick={() => void handleReconnectClick()}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-bold"
              >
                {reconnecting ? '重連中...' : '重新連線'}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                const prompt = wakeupPrompt;
                setWakeupPrompt(null);
                if (prompt.kind === 'plan_pdf') {
                  void handleRunPdfPlanParse(true, prompt.retryKey);
                } else if (prompt.kind === 'dwg') {
                  void handleRunDwgParse(true, prompt.retryKey);
                } else {
                  void handleUploadDoorWindowPdf(true);
                }
              }}
              className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold"
            >
              仍要嘗試傳送 (Force Send)
            </button>
            <button
              type="button"
              onClick={() => setWakeupPrompt(null)}
              className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-slate-300"
            >
              取消
            </button>
          </div>
        </div>
      )}

      {slotError && (
        <div className="rounded-xl bg-rose-500/15 border border-rose-500/45 px-3.5 py-2.5 text-xs text-rose-200 flex items-center justify-between gap-2">
          <span>{slotError}</span>
          <button type="button" onClick={() => setSlotError(null)} className="text-rose-300 hover:text-white">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        {/* Primary Slot: 平面圖 PDF（主力・支援多頁自動逐頁拆層、免對點） */}
        <div
          {...dropHandlers('plan_pdf', handlePlanPdfFiles)}
          className={`md:col-span-2 rounded-2xl border p-4 flex flex-col justify-between gap-3 transition ${
            dragOverSlot === 'plan_pdf'
              ? 'bg-emerald-500/15 border-emerald-400 ring-2 ring-emerald-400/50'
              : 'bg-slate-950/90 border-emerald-500/40'
          }`}
        >
          <div className="space-y-2.5">
            <div className="flex items-start justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-emerald-500/20 border border-emerald-500/45 flex items-center justify-center text-emerald-300 shrink-0">
                  <FileText className="w-4 h-4" />
                </div>
                <div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <h3 className="text-xs font-extrabold text-white">
                      1. 平面圖 PDF（支援多頁自動逐頁拆層）
                    </h3>
                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 border border-emerald-500/45 text-emerald-300 text-[9.5px] font-extrabold">
                      主力推薦 · 免對點
                    </span>
                  </div>
                  <p className="text-[10.5px] text-slate-400">
                    {flowStep === 'new'
                      ? '直接由向量 PDF 逐頁拆出樓層與標點（原生已對齊，無需兩點對齊或輸入比例尺）'
                      : `追加多頁向量 PDF 至「${projectName}」，自動依檔名＋頁碼去重`}
                  </p>
                </div>
              </div>
            </div>

            <input
              ref={planPdfInputRef}
              type="file"
              accept=".pdf"
              multiple
              className="hidden"
              onChange={(e) => {
                handlePlanPdfFiles(e.target.files);
                e.target.value = '';
              }}
            />

            <button
              type="button"
              onClick={() => planPdfInputRef.current?.click()}
              className="w-full py-3.5 px-3 rounded-xl border border-dashed border-emerald-500/50 hover:border-emerald-400 bg-slate-900/70 hover:bg-slate-900 text-xs text-slate-200 flex flex-col items-center gap-1 transition"
            >
              <Upload className="w-4 h-4 text-emerald-400" />
              <span className="font-bold">點擊選檔或拖曳向量平面圖 .pdf 至此（支援多頁／多檔）</span>
            </button>

            {pdfPlanQueue.length > 0 && (
              <div className="space-y-1.5 max-h-40 overflow-y-auto pr-0.5">
                {pdfPlanQueue.map((item) => (
                  <div
                    key={item.key}
                    className={`rounded-lg border px-2.5 py-1.5 space-y-1 text-[11px] ${
                      item.status === 'failed'
                        ? 'bg-rose-950/30 border-rose-500/45'
                        : item.status === 'done'
                          ? 'bg-emerald-950/25 border-emerald-500/35'
                          : 'bg-slate-900 border-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-slate-200 font-medium flex items-center gap-1.5">
                        {item.status === 'parsing' && (
                          <Loader2 className="w-3 h-3 animate-spin text-emerald-400 shrink-0" />
                        )}
                        {item.status === 'done' && (
                          <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />
                        )}
                        {item.status === 'failed' && (
                          <XCircle className="w-3 h-3 text-rose-400 shrink-0" />
                        )}
                        <span className="truncate">{item.file.name}</span>
                        {item.pages && (
                          <span className="text-[10px] text-emerald-300 font-mono shrink-0">
                            ({item.pages.length} 頁)
                          </span>
                        )}
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        {item.status === 'failed' && (
                          <button
                            type="button"
                            disabled={pdfPlanParsing}
                            onClick={() => void handleRunPdfPlanParse(false, item.key)}
                            className="px-2 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 font-bold text-[10px]"
                          >
                            重試此檔
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={pdfPlanParsing}
                          onClick={() =>
                            setPdfPlanQueue((prev) => prev.filter((q) => q.key !== item.key))
                          }
                          className="text-slate-500 hover:text-rose-400 shrink-0"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    {item.error && (
                      <div className="text-[10px] text-rose-300 break-words leading-snug">
                        {item.error}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {parsedPdfPagesPreview.length > 0 && (
              <div className="rounded-xl bg-slate-900/90 border border-slate-800 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-extrabold text-emerald-300">
                    拆層預覽：共 {parsedPdfPagesPreview.length} 頁獨立樓層（免對點）
                  </span>
                  {parsedPdfPagesPreview.some((p) => !p.hasTextLayer) && (
                    <span className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-500/45 text-amber-200 font-bold text-[10px]">
                      ⚠️ 部分頁面無文字層（可能為掃描檔）
                    </span>
                  )}
                </div>
                <div className="max-h-36 overflow-y-auto space-y-1 pr-0.5">
                  {parsedPdfPagesPreview.map((p, idx) => (
                    <div
                      key={`${p.sourceFile}_${p.pageNumber}_${idx}`}
                      className="flex items-center justify-between gap-2 rounded-lg bg-slate-950/80 border border-slate-800/80 px-2.5 py-1.5 text-[11px]"
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 font-mono text-[10px] shrink-0">
                          P{p.pageNumber}
                        </span>
                        <span className="font-bold text-white truncate">{p.floorTitle}</span>
                        {!p.hasTextLayer && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-500/40 text-amber-200 text-[9.5px] font-bold shrink-0">
                            無文字層（僅供底圖）
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-slate-400 font-mono shrink-0">
                        {p.markers?.length ?? 0} 標點 · {p.cadLayers?.length ?? 0} 圖層
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={pdfPlanParsing || pdfPlanQueue.length === 0}
              onClick={() => void handleRunPdfPlanParse(false)}
              className="flex-1 py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-extrabold text-xs inline-flex items-center justify-center gap-1.5 transition"
            >
              {pdfPlanParsing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  {pdfPlanProgress || '正在解析向量 PDF 平面圖...'}
                </>
              ) : (
                <>
                  <FileText className="w-4 h-4" />
                  {parsedPdfPagesPreview.length > 0
                    ? `重新解析未完成 PDF（已就緒 ${parsedPdfPagesPreview.length} 頁）`
                    : `解析平面圖 PDF（${pdfPlanQueue.length} 份）`}
                </>
              )}
            </button>
            {parsedPdfPagesPreview.length > 0 && onPdfPlansImported && (
              <button
                type="button"
                disabled={pdfPlanParsing}
                onClick={handleConfirmImportPdfPlans}
                className="px-4 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-slate-950 font-extrabold text-xs inline-flex items-center gap-1.5 transition"
              >
                <CheckCircle2 className="w-4 h-4" />
                {flowStep === 'new'
                  ? `建立新案場（${parsedPdfPagesPreview.length} 頁）`
                  : `匯入並追加 ${parsedPdfPagesPreview.length} 頁樓層`}
              </button>
            )}
          </div>
        </div>

        {/* Fallback Slot 2: 平面圖 DWG (備援 / 混用補件) */}
        <div
          {...dropHandlers('plan_dwg', handlePlanFiles)}
          className={`rounded-2xl border p-4 flex flex-col justify-between gap-3 transition ${
            dragOverSlot === 'plan_dwg'
              ? 'bg-sky-500/15 border-sky-400 ring-2 ring-sky-400/50'
              : 'bg-slate-950/75 border-slate-800'
          }`}
        >
          <div className="space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-sky-500/15 border border-sky-500/40 flex items-center justify-center text-sky-400">
                  <FileCode2 className="w-4 h-4" />
                </div>
                <div>
                  <div className="flex items-center gap-1.5">
                    <h3 className="text-xs font-extrabold text-white">2. 平面圖 DWG</h3>
                    <span className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300 text-[9.5px] font-extrabold">
                      備援 / 混用補件
                    </span>
                  </div>
                  <p className="text-[10.5px] text-slate-400">
                    {flowStep === 'new'
                      ? '第 1 份為主案場標準層，其餘自動合併為非標準層'
                      : `目前：${standardFloorName} + ${nonStandardFloorCount} 張非標準層`}
                  </p>
                </div>
              </div>
            </div>

            <input
              ref={planInputRef}
              type="file"
              accept=".dwg,.dxf"
              multiple
              className="hidden"
              onChange={(e) => {
                handlePlanFiles(e.target.files);
                e.target.value = '';
              }}
            />

            <button
              type="button"
              onClick={() => planInputRef.current?.click()}
              className="w-full py-3 px-3 rounded-xl border border-dashed border-slate-700 hover:border-sky-400/70 bg-slate-900/60 hover:bg-slate-900 text-xs text-slate-300 flex flex-col items-center gap-1 transition"
            >
              <Upload className="w-4 h-4 text-sky-400" />
              <span className="font-bold">點擊選檔或拖曳 .dwg / .dxf 至此（可多檔）</span>
            </button>

            {planQueue.length > 0 && (
              <div className="space-y-1.5 max-h-40 overflow-y-auto pr-0.5">
                {planQueue.map((item, idx) => (
                  <div
                    key={item.key}
                    className={`rounded-lg border px-2.5 py-1.5 space-y-1 text-[11px] ${
                      item.status === 'failed'
                        ? 'bg-rose-950/30 border-rose-500/45'
                        : item.status === 'done'
                          ? 'bg-emerald-950/25 border-emerald-500/35'
                          : 'bg-slate-900 border-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-slate-200 font-medium flex items-center gap-1">
                        {item.status === 'parsing' && (
                          <Loader2 className="w-3 h-3 animate-spin text-sky-400 shrink-0" />
                        )}
                        {item.status === 'done' && (
                          <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />
                        )}
                        {item.status === 'failed' && (
                          <XCircle className="w-3 h-3 text-rose-400 shrink-0" />
                        )}
                        {idx === 0 && flowStep === 'new' ? '★ ' : ''}
                        {item.file.name}
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        {item.status === 'failed' && (
                          <button
                            type="button"
                            disabled={dwgParsing}
                            onClick={() => void handleRunDwgParse(false, item.key)}
                            className="px-2 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 font-bold text-[10px]"
                          >
                            重試此檔
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={dwgParsing}
                          onClick={() =>
                            setPlanQueue((prev) => prev.filter((q) => q.key !== item.key))
                          }
                          className="text-slate-500 hover:text-rose-400 shrink-0"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    {item.error && (
                      <div className="text-[10px] text-rose-300 break-words leading-snug">
                        {item.error}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Slot 2: 門窗詳圖 DWG (字典) */}
        <div
          {...dropHandlers('schedule_dwg', handleScheduleDwgFiles)}
          className={`rounded-2xl border p-4 flex flex-col justify-between gap-3 transition ${
            dragOverSlot === 'schedule_dwg'
              ? 'bg-indigo-500/15 border-indigo-400 ring-2 ring-indigo-400/50'
              : 'bg-slate-950/75 border-slate-800'
          }`}
        >
          <div className="space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-indigo-500/15 border border-indigo-500/40 flex items-center justify-center text-indigo-400">
                  <Layers className="w-4 h-4" />
                </div>
                <div>
                  <div className="flex items-center gap-1.5">
                    <h3 className="text-xs font-extrabold text-white">3. 門窗詳圖 DWG</h3>
                    <span className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300 text-[9.5px] font-extrabold">
                      備援 / 混用補件
                    </span>
                  </div>
                  <p className="text-[10.5px] text-slate-400">
                    {flowStep === 'new'
                      ? '選填 · 含門窗表尺寸與大樣分類字典'
                      : `目前門窗字典：${scheduleCodeCount} 個編號`}
                  </p>
                </div>
              </div>
            </div>

            <input
              ref={scheduleDwgInputRef}
              type="file"
              accept=".dwg,.dxf"
              className="hidden"
              onChange={(e) => {
                handleScheduleDwgFiles(e.target.files);
                e.target.value = '';
              }}
            />

            <button
              type="button"
              onClick={() => scheduleDwgInputRef.current?.click()}
              className="w-full py-3 px-3 rounded-xl border border-dashed border-slate-700 hover:border-indigo-400/70 bg-slate-900/60 hover:bg-slate-900 text-xs text-slate-300 flex flex-col items-center gap-1 transition"
            >
              <Upload className="w-4 h-4 text-indigo-400" />
              <span className="font-bold">
                {scheduleDwgFile ? scheduleDwgFile.name : '點擊選檔或拖曳詳圖 .dwg / .dxf 至此'}
              </span>
            </button>

            {scheduleDwgFile && (
              <div className="flex items-center justify-between text-[11px] text-indigo-200 bg-indigo-500/10 border border-indigo-500/30 rounded-lg px-2.5 py-1">
                <span className="truncate">{scheduleDwgFile.name}</span>
                <button
                  type="button"
                  onClick={() => setScheduleDwgFile(null)}
                  className="text-indigo-300 hover:text-white shrink-0"
                >
                  移除
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Full-width DWG Run Bar when any DWG is queued */}
        <div className="md:col-span-2 flex flex-wrap gap-2">
          <button
            type="button"
            disabled={dwgParsing || planQueue.length === 0}
            onClick={() => void handleRunDwgParse(false)}
            className="flex-1 py-2.5 px-4 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-slate-950 font-extrabold text-xs inline-flex items-center justify-center gap-1.5 transition"
          >
            {dwgParsing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                {dwgProgress || '正在透過本機引擎解析 DWG...'}
              </>
            ) : flowStep === 'new' ? (
              <>
                <FolderPlus className="w-4 h-4" />
                解析並建立新案場（{planQueue.length} 份平面圖{scheduleDwgFile ? ' + 詳圖字典' : ''}）
              </>
            ) : (
              <>
                <Plus className="w-4 h-4" />
                解析並追加合併至「{projectName}」（{planQueue.length} 份）
              </>
            )}
          </button>
          {planQueue.some((q) => q.status === 'done' && q.payload) &&
            planQueue.some((q) => q.status === 'failed') && (
              <button
                type="button"
                disabled={dwgParsing}
                onClick={handleImportSucceededDwg}
                className="px-3 py-2.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/45 text-emerald-200 font-bold text-xs"
              >
                匯入已成功檔案
              </button>
            )}
        </div>

        {/* Slot 4: 外部 PDF 底圖替換（僅 DWG 混用時使用） */}
        {isPurePdfProject && flowStep === 'append' ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-950/55 p-4 flex flex-col justify-between gap-2">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <MapIcon className="w-4 h-4 text-emerald-400 shrink-0" />
                  <h3 className="text-xs font-bold text-slate-200">
                    進階：DWG 標點混用外部 PDF 底圖
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowDwgMixBasemap((v) => !v)}
                  className="text-[11px] font-bold text-sky-300 hover:text-sky-200 inline-flex items-center gap-0.5 shrink-0"
                >
                  {showDwgMixBasemap ? (
                    <>
                      收合 <ChevronUp className="w-3.5 h-3.5" />
                    </>
                  ) : (
                    <>
                      展開對齊工具 <ChevronDown className="w-3.5 h-3.5" />
                    </>
                  )}
                </button>
              </div>
              <p className="text-[10.5px] text-slate-400">
                本案已為原生向量 PDF（免對點），通常無需手動兩點對齊替換底圖。
              </p>
            </div>
            {showDwgMixBasemap && (
              <div
                {...dropHandlers('basemap_pdf', handleBasemapPdfFiles)}
                className="pt-2 border-t border-slate-800 space-y-2"
              >
                <input
                  ref={basemapPdfInputRef}
                  type="file"
                  accept=".pdf"
                  className="hidden"
                  onChange={(e) => {
                    handleBasemapPdfFiles(e.target.files);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => basemapPdfInputRef.current?.click()}
                  className="w-full py-2.5 px-3 rounded-xl border border-dashed border-slate-700 hover:border-emerald-400/70 bg-slate-900/60 text-xs text-slate-300 flex items-center justify-center gap-1.5"
                >
                  <Upload className="w-3.5 h-3.5 text-emerald-400" />
                  點擊選檔或拖曳外部 .pdf 兩點對齊替換底圖
                </button>
                {hasBasemapBackup && (
                  <button
                    type="button"
                    onClick={onRestorePdfBasemap}
                    className="w-full py-1.5 px-3 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-200 font-bold text-[11px] inline-flex items-center justify-center gap-1"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    還原替換前底圖
                  </button>
                )}
              </div>
            )}
          </div>
        ) : (
          <div
            {...dropHandlers('basemap_pdf', handleBasemapPdfFiles)}
            className={`rounded-2xl border p-4 flex flex-col justify-between gap-3 transition ${
              dragOverSlot === 'basemap_pdf'
                ? 'bg-emerald-500/15 border-emerald-400 ring-2 ring-emerald-400/50'
                : 'bg-slate-950/75 border-slate-800'
            }`}
          >
            <div className="space-y-2.5">
              <div className="flex items-start gap-2">
                <div className="w-8 h-8 rounded-xl bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center text-emerald-400 shrink-0">
                  <MapIcon className="w-4 h-4" />
                </div>
                <div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <h3 className="text-xs font-extrabold text-white">4. 外部 PDF 底圖（兩點對齊）</h3>
                    <span className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300 text-[9.5px] font-extrabold">
                      DWG 混用補件
                    </span>
                  </div>
                  <p className="text-[10.5px] text-slate-400">
                    僅替換 DWG 案場底圖線條（目前 {basemapLayerCount} 層），保留所有標點與報價
                  </p>
                </div>
              </div>

              <input
                ref={basemapPdfInputRef}
                type="file"
                accept=".pdf"
                className="hidden"
                onChange={(e) => {
                  handleBasemapPdfFiles(e.target.files);
                  e.target.value = '';
                }}
              />

              <button
                type="button"
                disabled={flowStep === 'new'}
                onClick={() => basemapPdfInputRef.current?.click()}
                className="w-full py-3 px-3 rounded-xl border border-dashed border-slate-700 hover:border-emerald-400/70 disabled:opacity-40 bg-slate-900/60 hover:bg-slate-900 text-xs text-slate-300 flex flex-col items-center gap-1 transition"
              >
                <Upload className="w-4 h-4 text-emerald-400" />
                <span className="font-bold">
                  {flowStep === 'new'
                    ? '請先建立案場後再套用外部 PDF 底圖'
                    : '點擊選檔或拖曳向量 .pdf 替換底圖'}
                </span>
              </button>
            </div>

            {hasBasemapBackup && flowStep !== 'new' && (
              <button
                type="button"
                onClick={onRestorePdfBasemap}
                className="w-full py-1.5 px-3 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-200 font-bold text-[11px] inline-flex items-center justify-center gap-1 transition"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                還原替換前底圖
              </button>
            )}
          </div>
        )}

        {/* Slot 4: 門窗表 PDF (核對) */}
        <div
          {...dropHandlers('schedule_pdf', handleSchedulePdfFiles)}
          className={`rounded-2xl border p-4 flex flex-col justify-between gap-3 transition ${
            dragOverSlot === 'schedule_pdf'
              ? 'bg-cyan-500/15 border-cyan-400 ring-2 ring-cyan-400/50'
              : 'bg-slate-950/75 border-slate-800'
          }`}
        >
          <div className="space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-cyan-500/15 border border-cyan-500/40 flex items-center justify-center text-cyan-400 shrink-0">
                  <FileSpreadsheet className="w-4 h-4" />
                </div>
                <div>
                  <div className="flex items-center gap-1.5">
                    <h3 className="text-xs font-extrabold text-white">5. 門窗表 PDF</h3>
                    <span className="px-1.5 py-0.5 rounded bg-cyan-500/20 border border-cyan-500/40 text-cyan-300 text-[9.5px] font-extrabold">
                      核對
                    </span>
                  </div>
                  <p className="text-[10.5px] text-slate-400">
                    供 AI 尺寸核對使用（上傳 $0，不寫入雲端試算表）
                  </p>
                </div>
              </div>
              {statusLoading && <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-400" />}
            </div>

            {pdfStatus && (pdfStatus.has_pdf_file || pdfStatus.has_cached_dimensions) && (
              <div className="rounded-xl bg-slate-900 border border-slate-800 px-3 py-2 text-[11px] space-y-1">
                {pdfStatus.has_pdf_file && (
                  <div className="flex items-center gap-1.5 text-emerald-300 font-bold truncate">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">
                      {pdfStatus.file_names.join('、')} ({pdfStatus.total_pages} 頁 ·{' '}
                      {pdfStatus.pdf_size_kb} KB)
                    </span>
                  </div>
                )}
                {pdfStatus.has_cached_dimensions && (
                  <div className="text-cyan-300">
                    已快取 {pdfStatus.cached_code_count} 個編號尺寸
                  </div>
                )}
              </div>
            )}

            <input
              ref={schedulePdfInputRef}
              type="file"
              accept=".pdf"
              multiple
              className="hidden"
              onChange={(e) => {
                handleSchedulePdfFiles(e.target.files);
                e.target.value = '';
              }}
            />

            <button
              type="button"
              disabled={isDemoMode}
              onClick={() => schedulePdfInputRef.current?.click()}
              className="w-full py-2.5 px-3 rounded-xl border border-dashed border-slate-700 hover:border-cyan-400/70 disabled:opacity-40 bg-slate-900/60 hover:bg-slate-900 text-xs text-slate-300 flex flex-col items-center gap-1 transition"
            >
              <Upload className="w-4 h-4 text-cyan-400" />
              <span className="font-bold">
                {selectedPdfFiles.length > 0
                  ? `已選 ${selectedPdfFiles.length} 份 PDF：${selectedPdfFiles.map((f) => f.name).join('、')}`
                  : '點擊選檔或拖曳門窗表 .pdf 至此（可多檔）'}
              </span>
            </button>

            <div className="grid grid-cols-2 gap-1.5 text-[11px]">
              <button
                type="button"
                onClick={() => setAppendPdfMode(false)}
                className={`py-1 px-2 rounded-lg border font-bold ${
                  !appendPdfMode
                    ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
                    : 'bg-slate-900 border-slate-800 text-slate-400'
                }`}
              >
                覆蓋舊檔
              </button>
              <button
                type="button"
                onClick={() => setAppendPdfMode(true)}
                className={`py-1 px-2 rounded-lg border font-bold ${
                  appendPdfMode
                    ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
                    : 'bg-slate-900 border-slate-800 text-slate-400'
                }`}
              >
                追加併入
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={selectedPages}
                onChange={(e) => setSelectedPages(e.target.value)}
                placeholder="指定頁碼（選填，如 1,3）"
                className="flex-1 min-w-0 rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-[11px] text-white placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
              />
              <button
                type="button"
                disabled={uploadingPdf || selectedPdfFiles.length === 0}
                onClick={() => void handleUploadDoorWindowPdf(false)}
                className="px-3 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-40 text-slate-950 font-extrabold text-[11px] shrink-0"
              >
                {uploadingPdf ? '上傳中...' : '上傳 PDF'}
              </button>
            </div>
          </div>

          {pdfStatus && (pdfStatus.has_pdf_file || pdfStatus.has_cached_dimensions) && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {pdfStatus.has_pdf_file && (
                <button
                  type="button"
                  disabled={deletingPdf}
                  onClick={() => void handleDeleteDoorWindowPdf(true)}
                  className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[10.5px] font-bold inline-flex items-center gap-1"
                >
                  <FileText className="w-3 h-3" />
                  清除暫存（保留快取）
                </button>
              )}
              <button
                type="button"
                disabled={deletingPdf}
                onClick={() => setConfirmClearAllPdf(true)}
                className="px-2 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-rose-200 text-[10.5px] font-bold inline-flex items-center gap-1"
              >
                <Trash2 className="w-3 h-3" />
                完全清除（含快取）
              </button>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenAuditCenter();
                }}
                className="ml-auto px-2 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-cyan-200 text-[10.5px] font-bold inline-flex items-center gap-1"
              >
                <Sparkles className="w-3 h-3" />
                AI 核對
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-4xl max-h-[92vh] rounded-t-3xl sm:rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-800 flex items-center justify-between gap-3 bg-slate-950/60">
          <div className="flex items-center gap-2.5 min-w-0">
            {flowStep !== 'choose' && (
              <button
                type="button"
                onClick={() => {
                  setSlotError(null);
                  setFlowStep(flowStep === 'append' ? 'append_pick' : 'choose');
                }}
                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 shrink-0"
                title="返回上一步"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <FolderOpen className="w-5 h-5 text-sky-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-extrabold text-white truncate">
                {flowStep === 'choose'
                  ? '新增案場／專案圖資'
                  : flowStep === 'new'
                    ? '新建案 — 4 格圖資匯入'
                    : flowStep === 'append_pick'
                      ? '追加至既有案場 — 選擇目標案場'
                      : `補件追加 — ${projectName}`}
              </h2>
              <p className="text-[11px] text-slate-400 truncate">
                {flowStep === 'choose'
                  ? '請選擇「新建案」或「追加至既有案場」'
                  : flowStep === 'new'
                    ? '建立全新案場，設定單位與報價範本後上傳圖檔'
                    : flowStep === 'append_pick'
                      ? '確認目標案場，保留既有報價與停用狀態'
                      : '拖放或點擊補件（僅追加新樓層／補齊缺號，不覆寫單價）'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 overflow-y-auto flex-1 space-y-4">
          {flowStep === 'choose' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 py-2">
              <button
                type="button"
                onClick={() => setFlowStep('new')}
                className="rounded-2xl border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/15 hover:border-sky-400 p-5 text-left space-y-2 transition"
              >
                <div className="w-10 h-10 rounded-xl bg-sky-500/20 border border-sky-400/40 flex items-center justify-center text-sky-300">
                  <FolderPlus className="w-5 h-5" />
                </div>
                <div className="text-sm font-extrabold text-white">🆕 新建案</div>
                <p className="text-xs text-slate-300 leading-relaxed">
                  建立全新建案，自訂案場名稱、圖面單位（cm / mm）與建商報價單範本，並匯入 4 格圖資。
                </p>
              </button>

              <button
                type="button"
                onClick={() => setFlowStep('append_pick')}
                className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/15 hover:border-emerald-400 p-5 text-left space-y-2 transition"
              >
                <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center text-emerald-300">
                  <Plus className="w-5 h-5" />
                </div>
                <div className="text-sm font-extrabold text-white">➕ 追加至既有案場</div>
                <p className="text-xs text-slate-300 leading-relaxed">
                  先選擇並確認目標案場，保留既有單價、報價品項與停用狀態，再補件合併新樓層或換底圖。
                </p>
              </button>
            </div>
          )}

          {flowStep === 'new' && (
            <div className="space-y-4">
              <div className="rounded-2xl bg-slate-950/80 border border-slate-800 p-4 space-y-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-200">
                    案場名稱 <span className="text-rose-400">*</span>
                  </label>
                  <input
                    type="text"
                    value={newProjectName}
                    onChange={(e) => setNewProjectName(e.target.value)}
                    placeholder="輸入新建案名稱（若先拖入 PDF / DWG 也會自動帶入檔名）"
                    className="w-full rounded-xl bg-slate-900 border border-slate-700 px-3.5 py-2 text-sm text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => setAdvancedOpen((v) => !v)}
                  className="text-xs font-semibold text-sky-300 hover:text-sky-200 inline-flex items-center gap-1"
                >
                  {advancedOpen ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                  進階設定：圖面單位（{unitDivisor === 100 ? 'cm' : unitDivisor === 1000 ? 'mm' : 'm'}）· 建商報價單範本
                </button>

                {advancedOpen && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div className="space-y-1">
                      <label className="text-[11px] font-semibold text-slate-400">
                        CAD 圖面單位
                      </label>
                      <div className="grid grid-cols-3 gap-1.5">
                        {(
                          [
                            [100, 'cm'],
                            [1000, 'mm'],
                            [1, 'm'],
                          ] as const
                        ).map(([val, lbl]) => (
                          <button
                            key={val}
                            type="button"
                            onClick={() => setUnitDivisor(val)}
                            className={`py-1.5 rounded-lg border text-xs font-bold ${
                              unitDivisor === val
                                ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                                : 'bg-slate-900 border-slate-700 text-slate-400'
                            }`}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] font-semibold text-slate-400">
                        建商報價單範本
                      </label>
                      <select
                        value={selectedTemplateId}
                        onChange={(e) => setSelectedTemplateId(e.target.value)}
                        className="w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs text-white focus:border-sky-400 focus:outline-none"
                      >
                        <option value="">（不套用範本，使用預設報價項目）</option>
                        {quoteTemplates.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}（{t.items.length} 項）
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}
              </div>

              {render4SlotGrid()}
            </div>
          )}

          {flowStep === 'append_pick' && (
            <div className="space-y-4">
              <div className="rounded-2xl bg-slate-950/80 border border-slate-800 p-4 space-y-3">
                <label className="text-xs font-bold text-slate-200 block">
                  選擇要追加的目標案場
                </label>
                <select
                  value={isDemoMode ? '' : projectName}
                  disabled={switchingProject}
                  onChange={async (e) => {
                    const nextName = e.target.value;
                    if (!nextName || nextName === projectName) return;
                    setSwitchingProject(true);
                    try {
                      await onSelectProject(nextName);
                    } finally {
                      setSwitchingProject(false);
                    }
                  }}
                  className="w-full rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-sm text-white focus:border-emerald-400 focus:outline-none"
                >
                  {isDemoMode && <option value="">請選擇既有案場...</option>}
                  {!isDemoMode &&
                    !projects.some((p) => p.project_name === projectName) && (
                      <option value={projectName}>{projectName}（目前開啟）</option>
                    )}
                  {projects.map((p) => (
                    <option key={p.project_name} value={p.project_name}>
                      {p.project_name}
                      {p.confirmed_total != null
                        ? ` ($${Number(p.confirmed_total).toLocaleString()})`
                        : ''}
                    </option>
                  ))}
                </select>

                {/* Secondary Confirmation Summary */}
                <div className="rounded-xl bg-slate-900 border border-emerald-500/35 p-3.5 space-y-2 text-xs">
                  <div className="font-extrabold text-emerald-300">
                    目標案場確認：{isDemoMode ? '尚未選擇' : projectName}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px] text-slate-300">
                    <div>
                      樓層數：
                      <strong className="text-white">
                        {standardFloorName} + {nonStandardFloorCount} 張非標準層
                      </strong>
                    </div>
                    <div>
                      門窗字典：<strong className="text-white">{scheduleCodeCount} 編號</strong>
                    </div>
                    <div>
                      報價單摘要：
                      <strong className="text-white">
                        {activeQuoteTemplateName || '自訂'}（{activeBillingItemCount} 項）
                      </strong>
                    </div>
                  </div>
                  <div className="text-[11px] text-slate-400 pt-1 border-t border-slate-800">
                    追加模式將保留既有請款單價、報價項目與停用狀態；若偵測到同名樓層或編號衝突，將跳出「略過／建立新層」供確認。
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={isDemoMode || switchingProject || !projectName.trim()}
                    onClick={() => setFlowStep('append')}
                    className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-extrabold text-xs transition"
                  >
                    {switchingProject ? '載入案場中...' : '確認目標案場，進入補件區 →'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {flowStep === 'append' && render4SlotGrid()}
        </div>
      </div>

      {/* Two-step confirmation for clearing Door/Window Schedule PDF + Cache */}
      <ConfirmDeleteModal
        open={confirmClearAllPdf}
        title="完全清除門窗表 PDF 與快取？"
        description={
          <>
            確定要清除「<strong className="text-white">{effectiveProjectName || projectName}</strong>」的門窗表 PDF 暫存檔及 AI 辨識快取（共{' '}
            <strong className="font-mono text-amber-300">
              {pdfStatus?.cached_code_count ?? 0}
            </strong>{' '}
            個快取編號）嗎？
          </>
        }
        impactNote="清除後下次執行 AI 尺寸核對需重新上傳並辨識 PDF（不影響系統既有的門窗尺寸與報價金額）。"
        confirmText="確認完全清除"
        onCancel={() => setConfirmClearAllPdf(false)}
        onConfirm={() => {
          setConfirmClearAllPdf(false);
          void handleDeleteDoorWindowPdf(false);
        }}
      />
    </div>
  );
};
