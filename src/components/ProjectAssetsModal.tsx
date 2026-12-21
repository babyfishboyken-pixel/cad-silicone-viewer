import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileCode2,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Layers,
  Loader2,
  Map as MapIcon,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  deleteDoorWindowPdfViaEngine,
  getDoorWindowPdfStatusViaEngine,
  uploadDoorWindowPdfViaEngine,
} from '../services/localEngineApi';
import type { DoorWindowPdfStatus } from '../types/audit';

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
  onClose: () => void;
  onOpenDwgImport: () => void;
  onOpenPdfBasemap: () => void;
  onRestorePdfBasemap: () => void;
  onOpenAuditCenter: () => void;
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
  onClose,
  onOpenDwgImport,
  onOpenPdfBasemap,
  onRestorePdfBasemap,
  onOpenAuditCenter,
  onNotify,
}) => {
  const [pdfStatus, setPdfStatus] = useState<DoorWindowPdfStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);

  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [appendMode, setAppendMode] = useState(false);
  const [selectedPages, setSelectedPages] = useState('');
  const [uploading, setUploading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const refreshStatus = useCallback(async () => {
    if (!isEngineOnline || !engineBaseUrl || !projectName.trim()) {
      setPdfStatus(null);
      setStatusError(null);
      return;
    }
    setStatusLoading(true);
    setStatusError(null);
    try {
      const st = await getDoorWindowPdfStatusViaEngine(
        engineBaseUrl,
        apiSecret,
        projectName
      );
      setPdfStatus(st);
    } catch (err) {
      setStatusError(
        err instanceof Error ? err.message : '無法查詢門窗表 PDF 狀態'
      );
    } finally {
      setStatusLoading(false);
    }
  }, [isEngineOnline, engineBaseUrl, apiSecret, projectName]);

  useEffect(() => {
    if (open) {
      setSelectedFiles([]);
      setSelectedPages('');
      setStatusError(null);
      void refreshStatus();
    }
  }, [open, refreshStatus]);

  if (!open) return null;

  const handleFilesChosen = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const pdfs = Array.from(fileList).filter((f) =>
      f.name.toLowerCase().endsWith('.pdf')
    );
    if (pdfs.length === 0) {
      setStatusError('僅支援選擇 .pdf 格式檔案。');
      return;
    }
    setStatusError(null);
    setSelectedFiles(pdfs);
  };

  const handleUploadDoorWindowPdf = async () => {
    if (selectedFiles.length === 0) return;
    setUploading(true);
    setStatusError(null);
    try {
      const nextStatus = await uploadDoorWindowPdfViaEngine(
        engineBaseUrl,
        apiSecret,
        {
          projectName,
          files: selectedFiles,
          selectedPages: selectedPages.trim() || undefined,
          append: appendMode,
        }
      );
      setPdfStatus(nextStatus);
      setSelectedFiles([]);
      setSelectedPages('');
      onNotify?.(
        'success',
        `已上傳門窗表 PDF（共 ${nextStatus.total_pages} 頁，${nextStatus.pdf_size_kb} KB）`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '門窗表 PDF 上傳失敗';
      setStatusError(msg);
      onNotify?.('error', msg);
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteDoorWindowPdf = async (keepCache: boolean) => {
    setDeleting(true);
    setStatusError(null);
    try {
      const nextStatus = await deleteDoorWindowPdfViaEngine(
        engineBaseUrl,
        apiSecret,
        projectName,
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
      const msg = err instanceof Error ? err.message : '清除門窗表 PDF 失敗';
      setStatusError(msg);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="專案圖資管理"
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-4xl rounded-t-3xl sm:rounded-2xl bg-slate-900 border border-slate-700/90 shadow-2xl max-h-[92vh] flex flex-col overflow-hidden"
      >
        {/* Modal Header */}
        <div className="px-5 py-4 border-b border-slate-800 bg-slate-950/75 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <FolderOpen className="w-5 h-5 text-sky-400 shrink-0" />
              <h2 className="text-base font-extrabold text-white">專案圖資</h2>
              <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-slate-800 text-sky-300 border border-slate-700 truncate max-w-[220px]">
                {isDemoMode ? '範例案場 (Demo)' : projectName || '未命名案場'}
              </span>
            </div>
            <p className="text-xs text-slate-400">
              4 項圖資皆為獨立選填，可一次匯入新案場，亦可隨時單獨更新任一項而不影響其餘資料。
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="關閉專案圖資"
            className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 safe-bottom">
          {!isEngineOnline && (
            <div className="rounded-xl bg-amber-950/40 border border-amber-500/40 px-3.5 py-2.5 text-xs text-amber-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <span>
                家裡電腦轉檔引擎目前離線或未啟動，需連線至本機／Tailscale 引擎才能匯入 DWG、替換 PDF 底圖或管理門窗表 PDF。
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {/* Slot 1: Floor Plan DWG */}
            <div className="rounded-2xl bg-slate-950/80 border border-slate-800 p-4 flex flex-col justify-between gap-3">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-sky-300">
                    <Layers className="w-4 h-4" />
                    1. 平面圖 DWG
                  </span>
                  <span className="text-[10.5px] font-bold px-2 py-0.5 rounded-full bg-slate-800 text-slate-300">
                    標準層 + {nonStandardFloorCount} 非標準層
                  </span>
                </div>
                <div className="text-xs text-slate-300">
                  目前標準層：<span className="font-bold text-white">{standardFloorName || '尚未載入'}</span>
                </div>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  沿用既有單檔／多檔排程匯入與樓層追加流程，自動擷取門窗標點、空間名稱與浴廁。
                </p>
              </div>
              <button
                type="button"
                disabled={!isEngineOnline}
                onClick={() => {
                  onClose();
                  onOpenDwgImport();
                }}
                className="w-full py-2.5 px-3 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-40 disabled:cursor-not-allowed text-slate-950 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition"
              >
                <Upload className="w-4 h-4" />
                匯入 / 追加平面圖 DWG
              </button>
            </div>

            {/* Slot 2: Door/Window Detail DWG */}
            <div className="rounded-2xl bg-slate-950/80 border border-slate-800 p-4 flex flex-col justify-between gap-3">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-indigo-300">
                    <FileCode2 className="w-4 h-4" />
                    2. 門窗詳圖 DWG
                  </span>
                  <span className="text-[10.5px] font-bold px-2 py-0.5 rounded-full bg-slate-800 text-slate-300">
                    目前 {scheduleCodeCount} 項編號
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  解析門窗編號字典與預設寬高尺寸，支援與平面圖 DWG 合併或單獨追加更新字典。
                </p>
              </div>
              <button
                type="button"
                disabled={!isEngineOnline}
                onClick={() => {
                  onClose();
                  onOpenDwgImport();
                }}
                className="w-full py-2.5 px-3 rounded-xl bg-indigo-500/20 hover:bg-indigo-500/30 disabled:opacity-40 disabled:cursor-not-allowed border border-indigo-500/45 text-indigo-200 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition"
              >
                <FileSpreadsheet className="w-4 h-4" />
                匯入 / 更新門窗詳圖 DWG
              </button>
            </div>

            {/* Slot 3: Floor Plan Vector PDF Basemap */}
            <div className="rounded-2xl bg-slate-950/80 border border-slate-800 p-4 flex flex-col justify-between gap-3">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-cyan-300">
                    <MapIcon className="w-4 h-4" />
                    3. 平面圖 PDF（底圖）
                  </span>
                  <span className="text-[10.5px] font-bold px-2 py-0.5 rounded-full bg-slate-800 text-slate-300">
                    {basemapLayerCount} 個底圖圖層
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  用向量 PDF 替換標準層背景牆線並進行兩點對齊，完全不動既有門窗標點、尺寸、公式與報價。
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!isEngineOnline}
                  onClick={() => {
                    onClose();
                    onOpenPdfBasemap();
                  }}
                  className="flex-1 py-2.5 px-3 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 disabled:opacity-40 disabled:cursor-not-allowed border border-cyan-500/45 text-cyan-200 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition"
                >
                  <MapIcon className="w-4 h-4" />
                  替換 / 對齊 PDF 底圖
                </button>
                {hasBasemapBackup && (
                  <button
                    type="button"
                    onClick={() => {
                      onRestorePdfBasemap();
                      onClose();
                    }}
                    title="還原為替換前的底圖"
                    className="py-2.5 px-2.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-200 text-xs font-bold inline-flex items-center gap-1 shrink-0 transition"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    還原
                  </button>
                )}
              </div>
            </div>

            {/* Slot 4: Door/Window Schedule PDF (for AI Dimension Audit) */}
            <div className="rounded-2xl bg-slate-950/80 border border-emerald-500/35 p-4 flex flex-col justify-between gap-3">
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-emerald-300">
                    <FileText className="w-4 h-4" />
                    4. 門窗表 PDF（供 AI 核對尺寸）
                  </span>
                  {statusLoading && (
                    <Loader2 className="w-3.5 h-3.5 text-emerald-400 animate-spin" />
                  )}
                </div>

                {/* Current Status Box */}
                {pdfStatus && (pdfStatus.has_pdf_file || pdfStatus.has_cached_dimensions) ? (
                  <div className="rounded-xl bg-slate-900 border border-slate-800 p-2.5 space-y-1 text-[11px]">
                    {pdfStatus.has_pdf_file ? (
                      <div className="flex items-center gap-1.5 text-emerald-300 font-bold">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">
                          {pdfStatus.file_names.join('、') || 'door_window.pdf'}
                        </span>
                      </div>
                    ) : (
                      <div className="text-slate-400 font-semibold">
                        暫存 PDF 已清除（僅保留辨識快取）
                      </div>
                    )}
                    <div className="text-slate-400 flex flex-wrap gap-x-2.5 gap-y-0.5">
                      {pdfStatus.has_pdf_file && (
                        <>
                          <span>共 {pdfStatus.total_pages} 頁</span>
                          <span>{pdfStatus.pdf_size_kb} KB</span>
                        </>
                      )}
                      {pdfStatus.uploaded_at && <span>上傳：{pdfStatus.uploaded_at}</span>}
                    </div>
                    <div className="text-slate-400">
                      辨識快取：
                      {pdfStatus.has_cached_dimensions ? (
                        <span className="text-cyan-300 font-bold">
                          已快取 {pdfStatus.cached_code_count} 個編號
                        </span>
                      ) : (
                        <span className="text-slate-500">尚未辨識（核對時自動辨識）</span>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="rounded-xl bg-slate-900/70 border border-dashed border-slate-800 px-3 py-2 text-[11px] text-slate-400">
                    本案尚未上傳門窗表 PDF。上傳後可於「AI 核對中心」比對系統尺寸與圖表是否相符。
                  </div>
                )}

                {statusError && (
                  <div className="rounded-lg bg-rose-950/40 border border-rose-500/40 px-2.5 py-2 text-[11px] text-rose-200">
                    {statusError}
                  </div>
                )}

                {/* Upload Dropzone & Controls */}
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/pdf,.pdf"
                  multiple
                  className="hidden"
                  onChange={(e) => handleFilesChosen(e.target.files)}
                />
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => isEngineOnline && fileInputRef.current?.click()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      if (isEngineOnline) fileInputRef.current?.click();
                    }
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOver(true);
                  }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOver(false);
                    if (isEngineOnline) handleFilesChosen(e.dataTransfer.files);
                  }}
                  className={`rounded-xl border border-dashed px-3 py-2.5 text-center text-[11px] cursor-pointer transition ${
                    dragOver
                      ? 'border-emerald-400 bg-emerald-500/15 text-emerald-200'
                      : 'border-slate-700 bg-slate-900/60 hover:border-emerald-500/50 text-slate-300'
                  } ${!isEngineOnline ? 'opacity-50 pointer-events-none' : ''}`}
                >
                  {selectedFiles.length > 0 ? (
                    <span className="font-bold text-emerald-300">
                      已選 {selectedFiles.length} 份：{selectedFiles.map((f) => f.name).join('、')}
                    </span>
                  ) : (
                    <span>點擊或拖放門窗表 PDF（支援一次選多份）</span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <div className="inline-flex rounded-lg bg-slate-900 border border-slate-700 p-0.5">
                    <button
                      type="button"
                      onClick={() => setAppendMode(false)}
                      className={`px-2 py-1 rounded-md font-bold transition ${
                        !appendMode
                          ? 'bg-emerald-500 text-slate-950'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      覆蓋舊檔
                    </button>
                    <button
                      type="button"
                      onClick={() => setAppendMode(true)}
                      className={`px-2 py-1 rounded-md font-bold transition ${
                        appendMode
                          ? 'bg-emerald-500 text-slate-950'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      追加併入
                    </button>
                  </div>
                  <input
                    type="text"
                    value={selectedPages}
                    onChange={(e) => setSelectedPages(e.target.value)}
                    placeholder="選填頁碼 (如 1,3)"
                    className="flex-1 min-w-[110px] rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1 text-[11px] text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
                  />
                </div>

                <p className="text-[10.5px] text-slate-500">
                  💡 上傳不呼叫 AI（$0），僅於執行核對時辨識。
                </p>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={!isEngineOnline || selectedFiles.length === 0 || uploading}
                    onClick={() => void handleUploadDoorWindowPdf()}
                    className="flex-1 py-2 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition"
                  >
                    {uploading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Upload className="w-3.5 h-3.5" />
                    )}
                    {uploading ? '上傳儲存中...' : '儲存門窗表 PDF'}
                  </button>
                  {(pdfStatus?.has_pdf_file || pdfStatus?.has_cached_dimensions) && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenAuditCenter();
                      }}
                      className="py-2 px-3 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-500/45 text-cyan-200 text-xs font-bold inline-flex items-center gap-1 shrink-0 transition"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      去核對
                    </button>
                  )}
                </div>

                {pdfStatus && (pdfStatus.has_pdf_file || pdfStatus.has_cached_dimensions) && (
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      disabled={!isEngineOnline || !pdfStatus.has_pdf_file || deleting}
                      onClick={() => void handleDeleteDoorWindowPdf(true)}
                      className="flex-1 py-1.5 px-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-40 border border-slate-700 text-[10.5px] font-bold text-slate-300 inline-flex items-center justify-center gap-1"
                    >
                      <Trash2 className="w-3 h-3" />
                      清除暫存 PDF（保留辨識快取）
                    </button>
                    <button
                      type="button"
                      disabled={!isEngineOnline || deleting}
                      onClick={() => void handleDeleteDoorWindowPdf(false)}
                      className="py-1.5 px-2.5 rounded-lg bg-rose-950/40 hover:bg-rose-950/70 disabled:opacity-40 border border-rose-500/40 text-[10.5px] font-bold text-rose-200 inline-flex items-center justify-center gap-1"
                    >
                      <Trash2 className="w-3 h-3" />
                      完全清除（含快取）
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
