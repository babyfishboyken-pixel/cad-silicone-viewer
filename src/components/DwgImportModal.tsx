import React, { useRef, useState } from 'react';
import {
  CloudUpload,
  FileCode2,
  FolderOpen,
  Layers,
  Loader2,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  enqueueCloudJob,
  uploadQueueFile,
  type ActiveQueueJob,
} from '../services/gasApi';
import { parseCadFilesForViewer } from '../services/localEngineApi';
import type { GasConfig } from '../types/project';

const MAX_CLOUD_FILE_BYTES = 15 * 1024 * 1024; // 15 MB per file limit for cloud queue

interface DwgImportModalProps {
  open: boolean;
  mode: 'local' | 'cloud_queue';
  gasConfig: GasConfig;
  onClose: () => void;
  onParsedSuccess: (payload: Record<string, unknown>, fallbackName: string) => void;
  onJobEnqueued: (job: ActiveQueueJob) => void;
}

function stripExt(filename: string): string {
  return filename.replace(/\.(dwg|dxf)$/i, '').trim();
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const DwgImportModal: React.FC<DwgImportModalProps> = ({
  open,
  mode,
  gasConfig,
  onClose,
  onParsedSuccess,
  onJobEnqueued,
}) => {
  const [scheduleFile, setScheduleFile] = useState<File | null>(null);
  const [planFiles, setPlanFiles] = useState<File[]>([]);
  const [projectName, setProjectName] = useState('');
  const [unitDivisor, setUnitDivisor] = useState<100 | 1000 | 1>(100);
  const [busy, setBusy] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [progressPct, setProgressPct] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [dragZone, setDragZone] = useState<'none' | 'schedule' | 'plan'>('none');

  const scheduleInputRef = useRef<HTMLInputElement | null>(null);
  const planInputRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  const isCloud = mode === 'cloud_queue';
  const isCadFile = (file: File) => /\.(dwg|dxf)$/i.test(file.name);

  const validateCloudSize = (file: File): string | null => {
    if (isCloud && file.size > MAX_CLOUD_FILE_BYTES) {
      return `檔案「${file.name}」大小為 ${formatBytes(file.size)}，超過雲端排隊單檔 15 MB 上限。`;
    }
    return null;
  };

  const handleScheduleSelect = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const f = Array.from(files).find(isCadFile) || files[0];
    const sizeErr = validateCloudSize(f);
    if (sizeErr) {
      setError(sizeErr);
      return;
    }
    setScheduleFile(f);
    setError(null);
    if (!projectName.trim() && planFiles.length === 0) {
      setProjectName(stripExt(f.name));
    }
  };

  const handlePlanSelect = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const incoming = Array.from(files).filter(isCadFile);
    if (incoming.length === 0) {
      setError('請選擇 .dwg 或 .dxf 圖檔');
      return;
    }
    for (const f of incoming) {
      const sizeErr = validateCloudSize(f);
      if (sizeErr) {
        setError(sizeErr);
        return;
      }
    }
    setError(null);
    setPlanFiles((prev) => {
      const existingNames = new Set(prev.map((p) => `${p.name}_${p.size}`));
      const merged = [...prev];
      for (const f of incoming) {
        if (!existingNames.has(`${f.name}_${f.size}`)) {
          merged.push(f);
        }
      }
      return merged;
    });
    if (!projectName.trim()) {
      setProjectName(stripExt(incoming[0].name));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!scheduleFile && planFiles.length === 0) {
      setError('請至少選擇一份「建築平面配置圖」或「門窗詳圖」(.dwg / .dxf)');
      return;
    }

    const fallbackName =
      projectName.trim() ||
      (planFiles[0]
        ? stripExt(planFiles[0].name)
        : scheduleFile
          ? stripExt(scheduleFile.name)
          : '新匯入案場');

    setBusy(true);
    setError(null);
    setProgressPct(5);

    try {
      if (!isCloud) {
        // Desktop Local ODA Direct Mode
        setProgressText('正在透過本機 ODA 引擎轉檔並解析圖面...');
        setProgressPct(40);
        const res = await parseCadFilesForViewer({
          scheduleFile,
          planFiles,
          projectName: fallbackName,
          unitDivisor,
        });
        setProgressPct(100);
        onParsedSuccess(res.payload, fallbackName);
      } else {
        // Mobile / Cloud Queue Mode: upload_queue_file -> enqueue_job
        const totalFiles = (scheduleFile ? 1 : 0) + planFiles.length;
        let uploadedCount = 0;
        let scheduleFileId = '';
        const planFileIds: string[] = [];

        if (scheduleFile) {
          uploadedCount += 1;
          setProgressText(`正在上傳第 ${uploadedCount}/${totalFiles} 個檔案：${scheduleFile.name}...`);
          setProgressPct(Math.round((uploadedCount / (totalFiles + 1)) * 90));
          const up = await uploadQueueFile(gasConfig, scheduleFile);
          scheduleFileId = up.file_id;
        }

        for (const pf of planFiles) {
          uploadedCount += 1;
          setProgressText(`正在上傳第 ${uploadedCount}/${totalFiles} 個檔案：${pf.name}...`);
          setProgressPct(Math.round((uploadedCount / (totalFiles + 1)) * 90));
          const up = await uploadQueueFile(gasConfig, pf);
          planFileIds.push(up.file_id);
        }

        setProgressText('檔案上傳完成，正在送入雲端轉檔排隊佇列...');
        setProgressPct(95);
        const enq = await enqueueCloudJob(gasConfig, {
          project_name: fallbackName,
          unit_divisor: unitDivisor,
          schedule_file_id: scheduleFileId,
          plan_file_ids: planFileIds,
        });

        setProgressPct(100);
        onJobEnqueued({
          job_id: enq.job_id,
          project_name: fallbackName,
          status: 'pending',
          created_at: enq.created_at,
          updated_at: enq.created_at,
          message: '已排入雲端佇列，等待電腦接單...',
        });
      }

      setScheduleFile(null);
      setPlanFiles([]);
      setProjectName('');
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isCloud
            ? '雲端排隊上傳失敗，請檢查網路與 GAS 連線設定'
            : '本機 ODA 轉檔失敗，請確認本機引擎執行中且檔案未損毀'
      );
    } finally {
      setBusy(false);
      setProgressText('');
      setProgressPct(0);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
      onClick={() => !busy && onClose()}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-xl rounded-t-3xl sm:rounded-2xl bg-slate-900 border border-slate-700/80 shadow-2xl overflow-hidden max-h-[92vh] flex flex-col"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <div
              className={`p-2 rounded-xl ${
                isCloud
                  ? 'bg-violet-500/15 text-violet-300'
                  : 'bg-sky-500/15 text-sky-400'
              }`}
            >
              {isCloud ? <CloudUpload className="w-5 h-5" /> : <Upload className="w-5 h-5" />}
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-100">
                {isCloud ? '☁️ 雲端排隊轉檔 DWG / DXF' : '電腦端匯入 DWG / DXF 解析'}
              </h2>
              <p
                className={`text-xs ${
                  isCloud ? 'text-violet-300/90' : 'text-emerald-400'
                }`}
              >
                {isCloud
                  ? '上傳至雲端佇列，由電腦背景 ODA 引擎自動接單轉檔（單檔限 15MB 內）'
                  : '🟢 已連線本機 ODA 引擎（127.0.0.1:8000）· 極速直傳 5～10 秒載入'}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 disabled:opacity-40 transition"
            aria-label="關閉匯入視窗"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-5 space-y-4 overflow-y-auto flex-1">
          {isCloud && (
            <div className="rounded-xl bg-violet-500/10 border border-violet-500/30 px-3.5 py-2.5 text-[11px] text-violet-200 leading-relaxed">
              💡 <strong>離線排隊支援：</strong>送出後系統每 5 秒自動追蹤轉檔進度；若家裡電腦目前關機，可先關閉網頁，任務將保留在佇列中待電腦開機後自動完成並寫入 Google 試算表。
            </div>
          )}

          {/* Zone 1: Schedule / Detail Drawing */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
              <FileCode2 className="w-3.5 h-3.5 text-amber-400" />
              ① 門窗詳圖 / 門窗表（.dwg / .dxf，選填建議提供）
            </label>
            <input
              ref={scheduleInputRef}
              type="file"
              accept=".dwg,.dxf"
              className="hidden"
              onChange={(e) => {
                handleScheduleSelect(e.target.files);
                e.target.value = '';
              }}
            />
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragZone('schedule');
              }}
              onDragLeave={() => setDragZone('none')}
              onDrop={(e) => {
                e.preventDefault();
                setDragZone('none');
                handleScheduleSelect(e.dataTransfer.files);
              }}
              onClick={() => !busy && scheduleInputRef.current?.click()}
              className={`rounded-2xl border-2 border-dashed p-4 transition cursor-pointer ${
                dragZone === 'schedule'
                  ? 'border-amber-400 bg-amber-500/10'
                  : scheduleFile
                    ? 'border-emerald-500/50 bg-emerald-950/20'
                    : 'border-slate-700 bg-slate-950/70 hover:border-slate-500'
              }`}
            >
              {scheduleFile ? (
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-emerald-300 truncate">
                      📄 {scheduleFile.name}
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      {formatBytes(scheduleFile.size)} · 點擊可更換檔案
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(ev) => {
                      ev.stopPropagation();
                      setScheduleFile(null);
                    }}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10"
                    title="移除門窗詳圖"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <div className="text-center py-1 space-y-1">
                  <FolderOpen className="w-6 h-6 text-slate-500 mx-auto" />
                  <div className="text-xs font-semibold text-slate-300">
                    點選或拖曳門窗詳圖（.dwg / .dxf）
                  </div>
                  <div className="text-[11px] text-slate-500">
                    自動建立鋁門窗白名單尺寸細項{isCloud ? ' · 單檔限 15MB 內' : ''}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Zone 2: Floor Plans (Multi-select) */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-sky-400" />
              ② 建築平面配置圖（支援多選 .dwg / .dxf）
            </label>
            <input
              ref={planInputRef}
              type="file"
              accept=".dwg,.dxf"
              multiple
              className="hidden"
              onChange={(e) => {
                handlePlanSelect(e.target.files);
                e.target.value = '';
              }}
            />
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragZone('plan');
              }}
              onDragLeave={() => setDragZone('none')}
              onDrop={(e) => {
                e.preventDefault();
                setDragZone('none');
                handlePlanSelect(e.dataTransfer.files);
              }}
              onClick={() => !busy && planInputRef.current?.click()}
              className={`rounded-2xl border-2 border-dashed p-4 transition cursor-pointer ${
                dragZone === 'plan'
                  ? 'border-sky-400 bg-sky-500/10'
                  : planFiles.length > 0
                    ? 'border-sky-500/50 bg-sky-950/20'
                    : 'border-slate-700 bg-slate-950/70 hover:border-slate-500'
              }`}
            >
              {planFiles.length > 0 ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[11px] text-sky-300 font-semibold">
                    <span>已選擇 {planFiles.length} 份平面圖（點擊空白處可繼續加選）</span>
                    <button
                      type="button"
                      onClick={(ev) => {
                        ev.stopPropagation();
                        setPlanFiles([]);
                      }}
                      className="text-rose-400 hover:underline"
                    >
                      清空全部
                    </button>
                  </div>
                  <div className="space-y-1.5 max-h-32 overflow-y-auto">
                    {planFiles.map((f, idx) => (
                      <div
                        key={`${f.name}_${f.size}`}
                        onClick={(ev) => ev.stopPropagation()}
                        className="flex items-center justify-between gap-2 rounded-xl bg-slate-900/90 border border-slate-800 px-3 py-1.5 text-xs"
                      >
                        <span className="truncate text-slate-200 font-medium">
                          {idx + 1}. {f.name}{' '}
                          <span className="text-slate-500 text-[10px]">
                            ({formatBytes(f.size)})
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setPlanFiles((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="p-1 text-slate-400 hover:text-rose-400"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="text-center py-2 space-y-1">
                  <Upload className="w-6 h-6 text-sky-400/80 mx-auto" />
                  <div className="text-xs font-semibold text-slate-300">
                    點選或拖曳一份或多份平面配置圖
                  </div>
                  <div className="text-[11px] text-slate-500">
                    自動辨識標準層、非標準層、牆體細線、門窗標點與浴廁空間
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Project Name & Drawing Unit */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-300">案場名稱（選填）</label>
              <input
                type="text"
                disabled={busy}
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                placeholder="預設自動帶入圖檔名稱"
                className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white placeholder:text-slate-600 focus:border-sky-400 focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-300">圖面單位</label>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setUnitDivisor(100)}
                  className={`py-2 px-2 rounded-xl text-xs font-bold border transition ${
                    unitDivisor === 100
                      ? 'bg-sky-500 text-slate-950 border-sky-300'
                      : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-600'
                  }`}
                >
                  公分 cm ÷ 100
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setUnitDivisor(1000)}
                  className={`py-2 px-2 rounded-xl text-xs font-bold border transition ${
                    unitDivisor === 1000
                      ? 'bg-sky-500 text-slate-950 border-sky-300'
                      : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-600'
                  }`}
                >
                  公釐 mm ÷ 1000
                </button>
              </div>
            </div>
          </div>

          {/* Progress Banner */}
          {busy && (
            <div className="rounded-xl bg-sky-500/15 border border-sky-500/40 p-3.5 space-y-2">
              <div className="flex items-center gap-2.5 text-xs text-sky-100 font-bold">
                <Loader2 className="w-4 h-4 text-sky-400 animate-spin shrink-0" />
                <span className="truncate">{progressText || '處理中...'}</span>
              </div>
              <div className="h-1.5 rounded-full bg-slate-950 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-sky-400 to-cyan-300 transition-all duration-300"
                  style={{ width: `${Math.max(8, progressPct)}%` }}
                />
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-xl bg-rose-500/15 border border-rose-500/35 px-3.5 py-2.5 text-xs text-rose-200">
              ⚠️ {error}
            </div>
          )}

          {/* Submit Action */}
          <div className="pt-2 border-t border-slate-800 flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 text-xs font-bold"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={busy || (!scheduleFile && planFiles.length === 0)}
              className={`px-5 py-2.5 rounded-xl disabled:opacity-40 text-slate-950 font-extrabold text-xs flex items-center gap-1.5 shadow-lg transition ${
                isCloud
                  ? 'bg-gradient-to-r from-violet-400 to-sky-400 hover:from-violet-300 hover:to-sky-300'
                  : 'bg-gradient-to-r from-sky-500 to-cyan-400 hover:from-sky-400 hover:to-cyan-300'
              }`}
            >
              {busy ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  {isCloud ? '上傳排隊中...' : '解析轉檔中...'}
                </>
              ) : (
                <>
                  {isCloud ? <CloudUpload className="w-4 h-4" /> : <Sparkles className="w-4 h-4" />}
                  {isCloud ? '送入雲端排隊轉檔' : '開始解析並載入工作台'}
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
