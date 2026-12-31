import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Crown,
  FileCode2,
  FileSpreadsheet,
  FolderOpen,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import {
  maskUrlForDiagnostic,
  parseCadFilesForViewer,
  wakeUpEngineProbe,
  type EngineConnectionInfo,
} from '../services/localEngineApi';
import type { QuoteTemplate } from '../types/project';

export type DwgImportMode = 'new' | 'append';

export interface DwgBatchImportItemResult {
  fileName: string;
  role: 'main' | 'append';
  sectionLabel: string;
  payload?: Record<string, unknown>;
  error?: string;
}

export interface DwgBatchImportResult {
  mode: DwgImportMode;
  projectName: string;
  selectedQuoteTemplateId: string | null;
  forceSplit: boolean;
  items: DwgBatchImportItemResult[];
}

interface DwgImportModalProps {
  open: boolean;
  engineBaseUrl: string;
  engineChannel: 'local' | 'remote' | null;
  isEngineOnline?: boolean;
  onReconnectEngine?: () => Promise<EngineConnectionInfo>;
  apiSecret: string;
  quoteTemplates: QuoteTemplate[];
  defaultQuoteTemplateId?: string | null;
  /** Currently opened project name (null/empty when none — disables 追加 mode) */
  activeProjectName?: string | null;
  canAppend: boolean;
  onClose: () => void;
  /** Returns true when at least one file was merged into the workspace */
  onBatchImported: (result: DwgBatchImportResult) => boolean;
}

type QueueStatus = 'waiting' | 'parsing' | 'done' | 'failed';

interface QueueItem {
  key: string;
  file: File;
  label: string;
  status: QueueStatus;
  error?: string;
}

function stripExt(filename: string): string {
  return filename.replace(/\.(dwg|dxf)$/i, '').trim();
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const isCadFile = (file: File) => /\.(dwg|dxf)$/i.test(file.name);
const fileKey = (f: File) => `${f.name}__${f.size}`;

export const DwgImportModal: React.FC<DwgImportModalProps> = ({
  open,
  engineBaseUrl,
  engineChannel: _engineChannel,
  isEngineOnline = false,
  onReconnectEngine,
  apiSecret,
  quoteTemplates,
  defaultQuoteTemplateId,
  activeProjectName,
  canAppend,
  onClose,
  onBatchImported,
}) => {
  const [mode, setMode] = useState<DwgImportMode>('new');
  const [scheduleFile, setScheduleFile] = useState<File | null>(null);
  const [queue, setQueue] = useState<(QueueItem & { payload?: Record<string, unknown> })[]>([]);
  const [projectName, setProjectName] = useState('');
  const [unitDivisor, setUnitDivisor] = useState<100 | 1000 | 1>(100);
  const [forceSplit, setForceSplit] = useState(false);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(
    defaultQuoteTemplateId || quoteTemplates[0]?.id || ''
  );
  const [parsing, setParsing] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reconnecting, setReconnecting] = useState(false);
  const [wakeupPrompt, setWakeupPrompt] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const scheduleInputRef = useRef<HTMLInputElement | null>(null);
  const queueInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (open) {
      setSelectedTemplateId(
        (defaultQuoteTemplateId && quoteTemplates.some((t) => t.id === defaultQuoteTemplateId)
          ? defaultQuoteTemplateId
          : quoteTemplates[0]?.id) || ''
      );
      if (!canAppend) setMode('new');
    }
  }, [open, defaultQuoteTemplateId, quoteTemplates, canAppend]);

  if (!open) return null;

  const handleScheduleSelect = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const f = Array.from(files).find(isCadFile) || files[0];
    setScheduleFile(f);
    setError(null);
  };

  const addToQueue = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const incoming = Array.from(files).filter(isCadFile);
    if (incoming.length === 0) {
      setError('請選擇 .dwg 圖檔');
      return;
    }
    setError(null);
    const existing = new Set(queue.map((q) => q.key));
    const additions: QueueItem[] = [];
    let dupCount = 0;
    for (const f of incoming) {
      const k = fileKey(f);
      if (existing.has(k)) {
        dupCount += 1;
        continue;
      }
      existing.add(k);
      additions.push({ key: k, file: f, label: '', status: 'waiting' });
    }
    setQueue((prev) => [...prev, ...additions.filter((a) => !prev.some((p) => p.key === a.key))]);
    setNotice(dupCount > 0 ? `已略過 ${dupCount} 份重複檔案（同檔名且同大小）` : null);
    if (!projectName.trim() && queue.length === 0 && mode === 'new' && additions[0]) {
      setProjectName(stripExt(additions[0].file.name));
    }
  };

  const updateItem = (key: string, patch: Partial<QueueItem>) => {
    setQueue((prev) => prev.map((q) => (q.key === key ? { ...q, ...patch } : q)));
  };

  const setAsMain = (key: string) => {
    setQueue((prev) => {
      const idx = prev.findIndex((q) => q.key === key);
      if (idx <= 0) return prev;
      const next = [...prev];
      const [item] = next.splice(idx, 1);
      next.unshift(item);
      return next;
    });
  };

  const roleLabel = (idx: number): { text: string; isMain: boolean } => {
    if (mode === 'new' && idx === 0) return { text: '主檔', isMain: true };
    const n = mode === 'new' ? idx : idx + 1;
    return { text: `追加 #${n}`, isMain: false };
  };

  const showSplitOption = queue.length > 1 || mode === 'append';
  const appendDisabled = !canAppend;

  const runBatch = async (forceSend = false, retryKey?: string) => {
    if (queue.length === 0) {
      setError('請至少加入一份 .dwg 圖檔');
      return;
    }
    if (mode === 'append' && appendDisabled) {
      setError('目前沒有開啟中的案場，請改用「建立新案場」');
      return;
    }
    if (!engineBaseUrl.trim()) {
      setError('尚未設定電腦轉檔引擎網址，請先點右上角「⚙️ 設定」填入 Tailscale 電腦網址。');
      return;
    }

    const fallbackName =
      projectName.trim() || (queue[0] ? stripExt(queue[0].file.name) : '新匯入案場');

    setError(null);
    setNotice(null);
    setWakeupPrompt(null);

    if (!forceSend && !isEngineOnline) {
      setParsing(true);
      setProgressText('正在喚醒並檢查電腦轉檔引擎連線...');
      const health = await wakeUpEngineProbe(engineBaseUrl, 4500);
      if (!health) {
        setParsing(false);
        setProgressText('');
        setWakeupPrompt(
          `喚醒電腦轉檔引擎逾時或失敗（目標：${maskUrlForDiagnostic(engineBaseUrl)}），已選圖檔與設定皆已保留。`
        );
        return;
      }
    }

    setParsing(true);
    const controller = new AbortController();
    abortRef.current = controller;
    const snapshot = [...queue];
    const updatedMap = new Map<string, QueueItem & { payload?: Record<string, unknown> }>();
    for (const q of snapshot) updatedMap.set(q.key, q);

    // STRICTLY SEQUENTIAL parsing to avoid overloading the ODA engine memory/CPU
    for (let i = 0; i < snapshot.length; i += 1) {
      if (controller.signal.aborted) break;
      const item = snapshot[i];
      if (retryKey && item.key !== retryKey) continue;
      if (!retryKey && item.status === 'done' && item.payload) continue;

      const role = mode === 'new' && i === 0 ? 'main' : 'append';
      setProgressText(`正在解析第 ${i + 1} / ${snapshot.length} 份：${item.file.name}...`);
      updateItem(item.key, { status: 'parsing', error: undefined });
      try {
        const res = await parseCadFilesForViewer({
          engineBaseUrl,
          apiSecret,
          scheduleFile,
          planFiles: [item.file],
          projectName: role === 'main' ? fallbackName : stripExt(item.file.name),
          unitDivisor,
          signal: controller.signal,
          onProgress: (st) => {
            const elapsedStr = st.elapsed_s > 0 ? ` · 已耗時 ${st.elapsed_s.toFixed(0)}s` : '';
            setProgressText(
              `正在解析第 ${i + 1} / ${snapshot.length} 份：${item.file.name}（${st.current_stage}${elapsedStr}）`
            );
          },
        });
        const doneItem = { ...item, status: 'done' as const, error: undefined, payload: res.payload };
        updatedMap.set(item.key, doneItem);
        setQueue((prev) => prev.map((q) => (q.key === item.key ? doneItem : q)));
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : '電腦 ODA 轉檔失敗，請確認檔案未損毀';
        const failItem = { ...item, status: 'failed' as const, error: msg };
        updatedMap.set(item.key, failItem);
        setQueue((prev) => prev.map((q) => (q.key === item.key ? failItem : q)));
        if (controller.signal.aborted) break;
      }
    }

    abortRef.current = null;
    setProgressText('');
    setParsing(false);

    const finalItems = snapshot.map((s) => updatedMap.get(s.key) || s);
    const results: DwgBatchImportItemResult[] = finalItems
      .filter((it) => it.payload || it.error)
      .map((it, idx) => ({
        fileName: it.file.name,
        role: mode === 'new' && idx === 0 ? 'main' : 'append',
        sectionLabel: it.label.trim(),
        payload: it.payload,
        error: it.error,
      }));

    const anyOk = results.some((r) => r.payload);
    if (!anyOk) {
      setError('所有檔案皆解析失敗，請檢視各檔錯誤訊息或點擊「重試此檔」');
      return;
    }

    if (finalItems.some((it) => it.status === 'failed')) {
      setError('部分檔案解析失敗，請點擊「重試此檔」再試一次');
      return;
    }

    const merged = onBatchImported({
      mode,
      projectName: fallbackName,
      selectedQuoteTemplateId: selectedTemplateId || null,
      forceSplit,
      items: results,
    });

    if (merged) {
      setScheduleFile(null);
      setQueue([]);
      setProjectName('');
      setForceSplit(false);
      onClose();
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await runBatch(false);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
      onClick={() => !parsing && onClose()}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-xl rounded-t-3xl sm:rounded-2xl bg-slate-900 border border-slate-700/80 shadow-2xl overflow-hidden max-h-[92vh] flex flex-col"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 border-b border-slate-800">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-sky-500/15 text-sky-400 shrink-0">
              <Upload className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-100">多份 DWG 批次匯入</h2>
              <div className="flex items-center gap-2">
                <p className={`text-[11px] truncate ${isEngineOnline ? 'text-emerald-400' : 'text-amber-300'}`}>
                  {isEngineOnline ? '🟢 在線' : '🟠 待喚醒'} · {maskUrlForDiagnostic(engineBaseUrl)}
                </p>
                {onReconnectEngine && (
                  <button
                    type="button"
                    disabled={reconnecting || parsing}
                    onClick={async () => {
                      setReconnecting(true);
                      try {
                        await onReconnectEngine();
                      } finally {
                        setReconnecting(false);
                      }
                    }}
                    className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-[10px] font-bold inline-flex items-center gap-1"
                  >
                    <RefreshCw className={`w-2.5 h-2.5 ${reconnecting ? 'animate-spin' : ''}`} />
                    重新連線
                  </button>
                )}
              </div>
            </div>
          </div>
          <button
            type="button"
            disabled={parsing}
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 disabled:opacity-40 transition"
            aria-label="關閉匯入視窗"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1">
          {wakeupPrompt && (
            <div className="rounded-xl bg-amber-500/15 border border-amber-500/50 p-3 space-y-2 text-xs text-amber-100">
              <div>{wakeupPrompt}</div>
              <div className="flex flex-wrap gap-2">
                {onReconnectEngine && (
                  <button
                    type="button"
                    onClick={async () => {
                      setWakeupPrompt(null);
                      setReconnecting(true);
                      try {
                        await onReconnectEngine();
                      } finally {
                        setReconnecting(false);
                      }
                    }}
                    className="px-2.5 py-1 rounded-lg bg-slate-800 text-white font-bold"
                  >
                    重新連線
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void runBatch(true)}
                  className="px-2.5 py-1 rounded-lg bg-amber-500 text-slate-950 font-extrabold"
                >
                  仍要嘗試傳送 (Force Send)
                </button>
                <button
                  type="button"
                  onClick={() => setWakeupPrompt(null)}
                  className="px-2.5 py-1 rounded-lg bg-slate-900 text-slate-300"
                >
                  取消
                </button>
              </div>
            </div>
          )}
          {/* Mode Switch */}
          <div className="space-y-1.5">
            <div role="group" aria-label="匯入模式" className="grid grid-cols-2 gap-1.5 rounded-2xl bg-slate-950 border border-slate-800 p-1">
              <button
                type="button"
                disabled={parsing}
                onClick={() => setMode('new')}
                aria-pressed={mode === 'new'}
                className={`py-2 px-2 rounded-xl text-xs font-extrabold transition ${
                  mode === 'new' ? 'bg-sky-500 text-slate-950 shadow' : 'text-slate-300 hover:text-white'
                }`}
              >
                建立新案場
              </button>
              <button
                type="button"
                disabled={parsing || appendDisabled}
                onClick={() => setMode('append')}
                aria-pressed={mode === 'append'}
                title={appendDisabled ? '目前尚未開啟案場，無法追加' : undefined}
                className={`py-2 px-2 rounded-xl text-xs font-extrabold transition disabled:opacity-40 disabled:cursor-not-allowed ${
                  mode === 'append' ? 'bg-emerald-400 text-slate-950 shadow' : 'text-slate-300 hover:text-white'
                }`}
              >
                ➕ 追加至目前案場
              </button>
            </div>
            {mode === 'append' ? (
              <p className="text-[11px] text-emerald-300 px-1 truncate">
                追加目標：<strong>{activeProjectName}</strong>（所有平面圖將併入「非標準層」）
              </p>
            ) : appendDisabled ? (
              <p className="text-[11px] text-slate-500 px-1">
                ※ 尚未開啟雲端／匯入案場，「追加至目前案場」暫不可用
              </p>
            ) : null}
          </div>

          {/* Shared schedule drawing (optional, preserved) */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
              <FileCode2 className="w-3.5 h-3.5 text-amber-400" />
              共用門窗詳圖 / 門窗表（選填，每份解析皆會附帶）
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
              onClick={() => !parsing && scheduleInputRef.current?.click()}
              className={`rounded-xl border border-dashed px-3 py-2.5 cursor-pointer transition ${
                scheduleFile
                  ? 'border-emerald-500/50 bg-emerald-950/20'
                  : 'border-slate-700 bg-slate-950/70 hover:border-slate-500'
              }`}
            >
              {scheduleFile ? (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-emerald-300 truncate min-w-0">
                    📄 {scheduleFile.name}{' '}
                    <span className="text-slate-500 font-normal">({formatBytes(scheduleFile.size)})</span>
                  </span>
                  <button
                    type="button"
                    disabled={parsing}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      setScheduleFile(null);
                    }}
                    className="p-1 rounded-lg text-slate-400 hover:text-rose-400 shrink-0"
                    aria-label="移除門窗詳圖"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-2 text-[11px] text-slate-400">
                  <FolderOpen className="w-4 h-4 text-slate-500 shrink-0" />
                  點選加入門窗詳圖（未提供時由平面圖自動辨識）
                </div>
              )}
            </div>
          </div>

          {/* DWG Queue */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-200 flex items-center justify-between gap-1.5">
              <span className="flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-sky-400" />
                DWG 待匯入佇列（{queue.length} 份）
              </span>
              {queue.length > 0 && !parsing && (
                <button
                  type="button"
                  onClick={() => setQueue([])}
                  className="text-[11px] text-rose-400 hover:underline font-semibold"
                >
                  清空全部
                </button>
              )}
            </label>
            <input
              ref={queueInputRef}
              type="file"
              accept=".dwg,.dxf"
              multiple
              className="hidden"
              onChange={(e) => {
                addToQueue(e.target.files);
                e.target.value = '';
              }}
            />

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                if (!parsing) addToQueue(e.dataTransfer.files);
              }}
              className={`rounded-2xl border-2 border-dashed p-2.5 space-y-2 transition ${
                dragOver ? 'border-sky-400 bg-sky-500/10' : 'border-slate-700 bg-slate-950/60'
              }`}
            >
              {queue.length === 0 && (
                <div className="text-center py-3 space-y-1">
                  <Upload className="w-6 h-6 text-sky-400/80 mx-auto" />
                  <div className="text-xs font-semibold text-slate-300">
                    可一次選取多份 .dwg（或拖曳至此）
                  </div>
                  <div className="text-[11px] text-slate-500">
                    將逐份依序解析，單檔失敗不影響其他檔案
                  </div>
                </div>
              )}

              {queue.map((q, idx) => {
                const role = roleLabel(idx);
                return (
                  <div
                    key={q.key}
                    className={`rounded-xl border px-2.5 py-2 space-y-1.5 ${
                      q.status === 'failed'
                        ? 'bg-rose-950/30 border-rose-500/45'
                        : q.status === 'done'
                          ? 'bg-emerald-950/25 border-emerald-500/40'
                          : q.status === 'parsing'
                            ? 'bg-sky-950/40 border-sky-400/60'
                            : 'bg-slate-900/90 border-slate-800'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`shrink-0 px-1.5 py-0.5 rounded-md text-[10px] font-extrabold leading-none ${
                          role.isMain
                            ? 'bg-amber-400 text-slate-950'
                            : 'bg-emerald-500/20 text-emerald-200 border border-emerald-500/40'
                        }`}
                      >
                        {role.isMain && <Crown className="inline w-2.5 h-2.5 mr-0.5 -mt-0.5" />}
                        {role.text}
                      </span>
                      <span className="flex-1 min-w-0 text-xs text-slate-100 font-medium truncate" title={q.file.name}>
                        {q.file.name}
                      </span>
                      <span className="shrink-0 text-[10px] text-slate-500 font-mono">
                        {formatBytes(q.file.size)}
                      </span>
                      <span className="shrink-0 text-[10px] font-bold">
                        {q.status === 'waiting' && <span className="text-slate-400">等待中</span>}
                        {q.status === 'parsing' && (
                          <span className="text-sky-300 inline-flex items-center gap-0.5">
                            <Loader2 className="w-3 h-3 animate-spin" />
                            解析中
                          </span>
                        )}
                        {q.status === 'done' && (
                          <span className="text-emerald-300 inline-flex items-center gap-0.5">
                            <CheckCircle2 className="w-3 h-3" />
                            完成
                          </span>
                        )}
                        {q.status === 'failed' && (
                          <span className="text-rose-300 inline-flex items-center gap-0.5">
                            <XCircle className="w-3 h-3" />
                            失敗
                          </span>
                        )}
                      </span>
                      <button
                        type="button"
                        disabled={parsing}
                        onClick={() => setQueue((prev) => prev.filter((x) => x.key !== q.key))}
                        className="shrink-0 p-1 rounded-lg text-slate-400 hover:text-rose-400 disabled:opacity-30"
                        aria-label={`移除 ${q.file.name}`}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {!role.isMain && (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          disabled={parsing}
                          value={q.label}
                          onChange={(e) => updateItem(q.key, { label: e.target.value })}
                          placeholder="區段標籤／後綴（選填，如 17-26F、1F公設）"
                          className="flex-1 min-w-0 rounded-lg bg-slate-950 border border-slate-700 px-2 py-1 text-[11px] text-white placeholder:text-slate-600 focus:border-emerald-400 focus:outline-none"
                        />
                        {mode === 'new' && (
                          <button
                            type="button"
                            disabled={parsing}
                            onClick={() => setAsMain(q.key)}
                            className="shrink-0 px-2 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-200 text-[10px] font-bold disabled:opacity-40"
                          >
                            設為主檔
                          </button>
                        )}
                      </div>
                    )}

                    {q.error && (
                      <div className="flex items-center justify-between gap-2 text-[10.5px] text-rose-300 break-words">
                        <span>⚠️ {q.error}</span>
                        <button
                          type="button"
                          disabled={parsing}
                          onClick={() => void runBatch(false, q.key)}
                          className="shrink-0 px-2 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 font-bold text-[10px]"
                        >
                          重試此檔
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}

              <button
                type="button"
                disabled={parsing}
                onClick={() => queueInputRef.current?.click()}
                className="w-full py-2.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/60 text-sky-100 text-xs font-extrabold flex items-center justify-center gap-1.5 disabled:opacity-40 transition"
              >
                <Plus className="w-4 h-4" />
                {queue.length === 0 ? '選擇 DWG 檔案（可多選）' : '➕ 增加其餘 DWG'}
              </button>
            </div>
            {notice && <p className="text-[11px] text-amber-300 px-1">{notice}</p>}
          </div>

          {/* Same-name split option */}
          {showSplitOption && (
            <label className="flex items-start gap-2 rounded-xl bg-slate-950 border border-slate-800 px-3 py-2.5 cursor-pointer">
              <input
                type="checkbox"
                disabled={parsing}
                checked={forceSplit}
                onChange={(e) => setForceSplit(e.target.checked)}
                className="mt-0.5 rounded border-slate-600 bg-slate-900 text-sky-500 shrink-0"
              />
              <span className="text-xs text-slate-200 leading-snug">
                <strong>同名編號強制獨立拆分（避免不同圖檔共用尺寸）</strong>
                <span className="block text-[10.5px] text-slate-500 mt-0.5">
                  未勾選時：同名且寬高一致（誤差 ≤ 0.005m）沿用原編號；尺寸不同仍會自動加後綴拆分
                </span>
              </span>
            </label>
          )}

          {/* Project Name & Unit */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {mode === 'new' && (
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-300">案場名稱（選填）</label>
                <input
                  type="text"
                  disabled={parsing}
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  placeholder="預設帶入主檔檔名"
                  className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white placeholder:text-slate-600 focus:border-sky-400 focus:outline-none"
                />
              </div>
            )}
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-300">圖面單位</label>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  disabled={parsing}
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
                  disabled={parsing}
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

          {/* Builder Quote Template Selection (preserved; applies to 新案場) */}
          {mode === 'new' && (
            <div className="space-y-1.5 rounded-2xl bg-violet-500/10 border border-violet-500/35 p-3">
              <label className="text-xs font-bold text-violet-200 flex items-center gap-1.5">
                <FileSpreadsheet className="w-3.5 h-3.5 text-violet-400" />
                套用建商報價單（轉檔完成自動建立報價與設備項目）
              </label>
              <select
                aria-label="匯入 DWG 套用建商報價單"
                disabled={parsing}
                value={selectedTemplateId}
                onChange={(e) => setSelectedTemplateId(e.target.value)}
                className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-xs font-bold text-white focus:border-violet-400 focus:outline-none"
              >
                <option value="">（使用電腦引擎預設報價結構）</option>
                {quoteTemplates.map((tpl) => (
                  <option key={tpl.id} value={tpl.id}>
                    {tpl.name}（{tpl.items.length} 項）
                  </option>
                ))}
              </select>
            </div>
          )}

          {parsing && (
            <div className="rounded-xl bg-sky-500/15 border border-sky-500/40 p-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <Loader2 className="w-5 h-5 text-sky-400 animate-spin shrink-0" />
                <div className="text-xs text-sky-100 leading-relaxed min-w-0">
                  <div className="font-bold break-words">{progressText || '正在解析...'}</div>
                  <div className="text-[11px] text-sky-200/80 mt-0.5">
                    背景非同步轉檔中（無 120 秒超時限制），請稍候
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="shrink-0 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-bold"
              >
                取消等待
              </button>
            </div>
          )}

          {error && (
            <div className="rounded-xl bg-rose-500/15 border border-rose-500/35 px-3.5 py-2.5 text-xs text-rose-200">
              ⚠️ {error}
            </div>
          )}

          <div className="pt-2 border-t border-slate-800 flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={parsing}
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 text-xs font-bold"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={parsing || queue.length === 0 || (mode === 'append' && appendDisabled)}
              className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-sky-500 to-cyan-400 hover:from-sky-400 hover:to-cyan-300 disabled:opacity-40 text-slate-950 font-extrabold text-xs flex items-center gap-1.5 shadow-lg shadow-sky-950/50 transition"
            >
              {parsing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  解析中...
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  開始匯入（共 {queue.length} 份）
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
