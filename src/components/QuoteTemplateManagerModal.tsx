import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  FileSpreadsheet,
  FileText,
  FileUp,
  FolderKanban,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import type {
  ComputedProjectResult,
  QuoteEquipmentLink,
  QuoteTemplate,
  QuoteTemplateItem,
} from '../types/project';
import { getAllBillingSourceOptions } from '../utils/billingSources';
import {
  parseQuotePdfFile,
  parseQuoteTextLines,
  type ParsedQuoteItemDraft,
} from '../utils/pdfQuoteParser';
import {
  autoMatchQuoteItemSource,
  BUILTIN_QUOTE_TEMPLATES,
  createBlankQuoteTemplateItem,
  EQUIPMENT_LINK_LABELS,
  formatQuoteItemSourceSummary,
} from '../utils/quoteTemplates';

interface QuoteTemplateManagerModalProps {
  open: boolean;
  templates: QuoteTemplate[];
  activeTemplateId: string | null;
  computed: ComputedProjectResult;
  customCategories: string[];
  engineBaseUrl: string | null;
  apiSecret: string;
  isSyncingCloud: boolean;
  onClose: () => void;
  onSaveTemplates: (nextTemplates: QuoteTemplate[], toastMsg?: string) => Promise<void>;
  onApplyTemplate: (template: QuoteTemplate) => void;
  onRefreshFromCloud: () => Promise<void>;
}

const SAMPLE_PASTE_TEXT = `1. 鋁門窗塞水路矽膠 M 66
2. 浴廚室內門窗矽膠 M 50
3. 金屬門框矽膠 M 50
4. 玄關門外框矽膠 M 50
5. 防火門矽膠 M 50
6. 馬桶底座矽膠 座 115
7. 下崁臉盆矽膠 只 90
8. 排煙罩矽膠 只 60
9. 木門框底座矽膠 樘 70
10. 鋁門窗拆紙 才 2.7`;

export const QuoteTemplateManagerModal: React.FC<QuoteTemplateManagerModalProps> = ({
  open,
  templates,
  activeTemplateId,
  computed,
  customCategories,
  engineBaseUrl,
  apiSecret,
  isSyncingCloud,
  onClose,
  onSaveTemplates,
  onApplyTemplate,
  onRefreshFromCloud,
}) => {
  const [selectedId, setSelectedId] = useState<string>(
    activeTemplateId || templates[0]?.id || ''
  );
  const [draft, setDraft] = useState<QuoteTemplate | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  // Source picker sub-modal state (works for both main editor and PDF import preview)
  const [sourcePickerTarget, setSourcePickerTarget] = useState<
    | { scope: 'editor'; itemId: string }
    | { scope: 'import'; itemId: string }
    | null
  >(null);

  // PDF / Text Import sub-view state
  const [viewMode, setViewMode] = useState<'editor' | 'import'>('editor');
  const [importingPdf, setImportingPdf] = useState(false);
  const [importTitle, setImportTitle] = useState('');
  const [importModeLabel, setImportModeLabel] = useState<string>('');
  const [importWarning, setImportWarning] = useState<string | null>(null);
  const [pasteText, setPasteText] = useState('');
  const [importDraftItems, setImportDraftItems] = useState<ParsedQuoteItemDraft[]>([]);
  const pdfInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const targetId =
      (activeTemplateId && templates.some((t) => t.id === activeTemplateId)
        ? activeTemplateId
        : null) ||
      (selectedId && templates.some((t) => t.id === selectedId) ? selectedId : null) ||
      templates[0]?.id ||
      '';
    setSelectedId(targetId);
    const found = templates.find((t) => t.id === targetId) || null;
    setDraft(found ? structuredClone(found) : null);
    setDirty(false);
    setViewMode('editor');
    setSourcePickerTarget(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Keep draft synced if templates refresh externally and user has no unsaved local edit
  useEffect(() => {
    if (!open || dirty) return;
    const found = templates.find((t) => t.id === selectedId) || templates[0] || null;
    if (found) {
      setSelectedId(found.id);
      setDraft(structuredClone(found));
    }
  }, [templates, selectedId, open, dirty]);

  const allSourceOptions = useMemo(
    () =>
      getAllBillingSourceOptions(
        computed.space_bases,
        computed.cad_metrics,
        customCategories
      ),
    [computed.space_bases, computed.cad_metrics, customCategories]
  );

  const groupedSourceOptions = useMemo(() => {
    const groups: Array<{
      title: '門窗米數與才數' | '門窗樘數' | '空間基數';
      items: typeof allSourceOptions;
    }> = [
      { title: '門窗米數與才數', items: [] },
      { title: '門窗樘數', items: [] },
      { title: '空間基數', items: [] },
    ];
    for (const opt of allSourceOptions) {
      const g = groups.find((x) => x.title === opt.group);
      if (g) g.items.push(opt);
    }
    return groups;
  }, [allSourceOptions]);

  if (!open) return null;

  const selectTemplate = (id: string) => {
    const found = templates.find((t) => t.id === id);
    if (!found) return;
    setSelectedId(id);
    setDraft(structuredClone(found));
    setDirty(false);
    setViewMode('editor');
  };

  const updateDraft = (updater: (prev: QuoteTemplate) => QuoteTemplate) => {
    setDraft((prev) => (prev ? updater(prev) : prev));
    setDirty(true);
  };

  const handleCreateBlankTemplate = () => {
    const newTpl: QuoteTemplate = {
      id: `qt_custom_${Date.now()}`,
      name: `新建設報價單 ${templates.length + 1}`,
      builder_name: '',
      description: '自訂建商報價單範本',
      updated_at: new Date().toISOString(),
      is_builtin: false,
      items: [createBlankQuoteTemplateItem(1)],
    };
    const next = [...templates, newTpl];
    void onSaveTemplates(next, `已新增空白範本「${newTpl.name}」`);
    setSelectedId(newTpl.id);
    setDraft(structuredClone(newTpl));
    setDirty(false);
    setViewMode('editor');
  };

  const handleDuplicateCurrent = () => {
    if (!draft) return;
    const copy: QuoteTemplate = {
      ...structuredClone(draft),
      id: `qt_copy_${Date.now()}`,
      name: `${draft.name} (複製)`,
      is_builtin: false,
      updated_at: new Date().toISOString(),
    };
    const next = [...templates, copy];
    void onSaveTemplates(next, `已複製範本為「${copy.name}」`);
    setSelectedId(copy.id);
    setDraft(structuredClone(copy));
    setDirty(false);
  };

  const handleDeleteCurrent = () => {
    if (!draft) return;
    if (templates.length <= 1) return;
    if (!window.confirm(`確定要刪除報價單範本「${draft.name}」嗎？`)) return;
    const next = templates.filter((t) => t.id !== draft.id);
    void onSaveTemplates(next, `已刪除範本「${draft.name}」`);
    const fallback = next[0] || null;
    setSelectedId(fallback?.id || '');
    setDraft(fallback ? structuredClone(fallback) : null);
    setDirty(false);
  };

  const handleSaveCurrentDraft = async () => {
    if (!draft) return;
    const cleaned: QuoteTemplate = {
      ...draft,
      name: draft.name.trim() || '未命名建商報價單',
      updated_at: new Date().toISOString(),
      items: draft.items
        .filter((it) => it.name.trim() !== '')
        .map((it) => ({
          ...it,
          name: it.name.trim(),
          unit: it.unit.trim() || 'M',
          unit_price: Math.max(0, Number(it.unit_price) || 0),
        })),
    };
    const exists = templates.some((t) => t.id === cleaned.id);
    const next = exists
      ? templates.map((t) => (t.id === cleaned.id ? cleaned : t))
      : [...templates, cleaned];
    setSaving(true);
    try {
      await onSaveTemplates(next, `已儲存建商報價單「${cleaned.name}」`);
      setDraft(structuredClone(cleaned));
      setDirty(false);
    } finally {
      setSaving(false);
    }
  };

  const handleApplyCurrent = async () => {
    if (!draft) return;
    let target = draft;
    if (dirty) {
      const cleaned: QuoteTemplate = {
        ...draft,
        name: draft.name.trim() || '未命名建商報價單',
        updated_at: new Date().toISOString(),
        items: draft.items.filter((it) => it.name.trim() !== ''),
      };
      const exists = templates.some((t) => t.id === cleaned.id);
      const next = exists
        ? templates.map((t) => (t.id === cleaned.id ? cleaned : t))
        : [...templates, cleaned];
      await onSaveTemplates(next);
      target = cleaned;
      setDirty(false);
    }
    onApplyTemplate(target);
    onClose();
  };

  const handleUpdateEditorItem = (
    itemId: string,
    patch: Partial<QuoteTemplateItem>,
    autoMatchIfNameChanged = false
  ) => {
    updateDraft((prev) => ({
      ...prev,
      items: prev.items.map((it) => {
        if (it.id !== itemId) return it;
        const merged = { ...it, ...patch };
        if (autoMatchIfNameChanged && merged.name.trim()) {
          const matched = autoMatchQuoteItemSource(merged.name, merged.unit);
          return {
            ...merged,
            source_mode: matched.source_mode,
            source_keys: matched.source_keys,
            equipment_link: matched.equipment_link,
            default_manual_qty: matched.default_manual_qty ?? 0,
          };
        }
        return merged;
      }),
    }));
  };

  // =========================================================================
  // PDF & Pasted-Text Import Handlers
  // =========================================================================

  const openImportView = () => {
    setViewMode('import');
    setImportWarning(null);
    setImportModeLabel('');
    setImportTitle('');
    setImportDraftItems([]);
    setPasteText('');
  };

  const handlePdfFileSelected = async (file: File | null) => {
    if (!file) return;
    setImportingPdf(true);
    setImportWarning(null);
    try {
      const res = await parseQuotePdfFile(file, {
        engineBaseUrl,
        apiSecret,
      });
      setImportTitle(res.title);
      setImportDraftItems(res.items);
      if (res.rawText) {
        setPasteText(res.rawText);
      }
      if (res.mode === 'pdf_text') {
        setImportModeLabel(`PDF 內嵌文字解析成功（共辨識 ${res.items.length} 項）`);
      } else if (res.mode === 'ocr_engine') {
        setImportModeLabel(`電腦 OCR 辨識成功（共辨識 ${res.items.length} 項）`);
      } else {
        setImportModeLabel('待手動貼上或調整文字解析');
      }
      if (res.warning) {
        setImportWarning(res.warning);
      }
    } catch (err) {
      setImportWarning(
        err instanceof Error ? err.message : 'PDF 讀取失敗，請改用下方貼上文字快速解析'
      );
    } finally {
      setImportingPdf(false);
    }
  };

  const handleParsePastedText = () => {
    if (!pasteText.trim()) {
      setImportWarning('請先貼上報價單文字（每行包含品項名稱、單位、未稅單價）');
      return;
    }
    const parsed = parseQuoteTextLines(pasteText, importTitle.trim() || '匯入建商報價單');
    setImportTitle(importTitle.trim() || parsed.title);
    setImportDraftItems(parsed.items);
    if (parsed.items.length === 0) {
      setImportWarning(
        '未能辨識出有效品項列，請確認每行包含「品項名稱 單位 單價」（例如：鋁門窗塞水路矽膠 M 66）'
      );
      setImportModeLabel('');
    } else {
      setImportWarning(null);
      setImportModeLabel(`文字解析成功（共辨識 ${parsed.items.length} 項並完成自動配對）`);
    }
  };

  const handleConfirmImportTemplate = async () => {
    const selectedItems = importDraftItems
      .filter((it) => it.selected && it.name.trim() !== '')
      .map((it): QuoteTemplateItem => ({
        id: it.id,
        name: it.name.trim(),
        unit: it.unit.trim() || 'M',
        unit_price: Math.max(0, Number(it.unit_price) || 0),
        loss_factor: 1.0,
        source_mode: it.source_mode,
        source_keys: [...it.source_keys],
        equipment_link: it.equipment_link,
        default_manual_qty: it.default_manual_qty ?? 0,
      }));

    if (selectedItems.length === 0) {
      setImportWarning('請至少勾選一項有效品項再存入範本庫');
      return;
    }

    const newTpl: QuoteTemplate = {
      id: `qt_import_${Date.now()}`,
      name: importTitle.trim() || `匯入報價單 (${selectedItems.length}項)`,
      builder_name: '',
      description: `PDF / 文字匯入（${selectedItems.length} 項，已自動配對來源）`,
      updated_at: new Date().toISOString(),
      is_builtin: false,
      items: selectedItems,
    };

    const next = [...templates, newTpl];
    setSaving(true);
    try {
      await onSaveTemplates(next, `已匯入並儲存建商報價單「${newTpl.name}」（${selectedItems.length} 項）`);
      setSelectedId(newTpl.id);
      setDraft(structuredClone(newTpl));
      setDirty(false);
      setViewMode('editor');
    } finally {
      setSaving(false);
    }
  };

  // Current item being edited in Source Picker sub-modal
  const activePickerItem: QuoteTemplateItem | null = (() => {
    if (!sourcePickerTarget) return null;
    if (sourcePickerTarget.scope === 'editor') {
      return draft?.items.find((i) => i.id === sourcePickerTarget.itemId) || null;
    }
    return importDraftItems.find((i) => i.id === sourcePickerTarget.itemId) || null;
  })();

  const applyPickerPatch = (patch: Partial<QuoteTemplateItem>) => {
    if (!sourcePickerTarget) return;
    if (sourcePickerTarget.scope === 'editor') {
      handleUpdateEditorItem(sourcePickerTarget.itemId, patch, false);
    } else {
      setImportDraftItems((prev) =>
        prev.map((it) => {
          if (it.id !== sourcePickerTarget.itemId) return it;
          const next = { ...it, ...patch };
          return {
            ...next,
            matched_summary: formatQuoteItemSourceSummary(next),
          };
        })
      );
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-3 md:p-5"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-5xl h-[94vh] sm:h-[88vh] rounded-t-3xl sm:rounded-2xl bg-slate-900 border border-slate-700/90 shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Top Modal Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-800 bg-slate-950/90 flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-extrabold text-white flex items-center gap-2">
              <FolderKanban className="w-4 h-4 text-violet-400 shrink-0" />
              <span className="truncate">管理建商報價單範本庫</span>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-violet-500/15 text-violet-300 border border-violet-500/35">
                共 {templates.length} 套
              </span>
            </h2>
            <p className="text-[11px] text-slate-400 mt-0.5 truncate">
              自訂單價、綁定中文算量來源、支援 PDF 匯入與自動關鍵字配對，並同步 Google 試算表
            </p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={isSyncingCloud}
              onClick={() => void onRefreshFromCloud()}
              className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700/80 transition"
              title="從 Google 試算表同步最新報價單範本庫"
              aria-label="從雲端同步報價單範本"
            >
              <RefreshCw className={`w-4 h-4 ${isSyncingCloud ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white transition"
              aria-label="關閉建商報價單管理視窗"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Main Split Layout: Responsive top-list on narrow phones, left sidebar on tablet/desktop */}
        <div className="flex-1 flex flex-col md:flex-row overflow-hidden">
          {/* Template Selector Rail */}
          <div className="md:w-64 lg:w-72 shrink-0 border-b md:border-b-0 md:border-r border-slate-800 bg-slate-950/60 p-3 flex flex-col gap-2.5">
            {/* Primary Action Buttons */}
            <div className="grid grid-cols-2 md:grid-cols-1 gap-1.5">
              <button
                type="button"
                onClick={openImportView}
                className={`py-2 px-3 rounded-xl border text-xs font-extrabold flex items-center justify-center gap-1.5 transition ${
                  viewMode === 'import'
                    ? 'bg-sky-500 text-slate-950 border-sky-400 shadow'
                    : 'bg-sky-500/15 hover:bg-sky-500/25 border-sky-500/40 text-sky-200'
                }`}
              >
                <FileUp className="w-3.5 h-3.5 shrink-0" />
                📄 匯入 PDF 報價單
              </button>
              <button
                type="button"
                onClick={handleCreateBlankTemplate}
                className="py-2 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs font-bold flex items-center justify-center gap-1.5 transition"
              >
                <Plus className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                新增空白範本
              </button>
            </div>

            {/* Template List (horizontal scroll pills on narrow phone, vertical list on md+) */}
            <div className="flex md:flex-col gap-1.5 overflow-x-auto md:overflow-y-auto pb-1 md:pb-0 md:flex-1">
              {templates.map((tpl) => {
                const isSelected = viewMode === 'editor' && selectedId === tpl.id;
                const isActiveOnSite = activeTemplateId === tpl.id;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => selectTemplate(tpl.id)}
                    className={`shrink-0 md:shrink text-left px-3 py-2 rounded-xl border transition min-w-[170px] md:min-w-0 ${
                      isSelected
                        ? 'bg-violet-500/20 border-violet-400/70 text-white shadow-sm'
                        : 'bg-slate-900/80 border-slate-800 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-xs font-bold truncate">{tpl.name}</span>
                      <span className="text-[10px] font-mono text-slate-400 shrink-0">
                        {tpl.items.length}項
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 mt-1">
                      {isActiveOnSite && (
                        <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/35">
                          本案使用中
                        </span>
                      )}
                      {tpl.is_builtin && (
                        <span className="text-[9px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">
                          內建
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right Pane: Either PDF Import View OR Template Editor */}
          <div className="flex-1 flex flex-col overflow-hidden bg-slate-900/40">
            {viewMode === 'import' ? (
              <div className="flex-1 overflow-y-auto p-3.5 sm:p-4 space-y-4">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div>
                    <h3 className="text-sm font-extrabold text-sky-300 flex items-center gap-1.5">
                      <FileText className="w-4 h-4" />
                      📄 匯入 PDF 報價單（自動萃取品項＋關鍵字配對來源）
                    </h3>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      優先以瀏覽器 `pdf.js` 解析文字型 PDF；掃描圖片型自動透過電腦引擎 OCR（離線時可直接貼上報價文字）
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setViewMode('editor')}
                    className="text-xs px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
                  >
                    返回範本編輯
                  </button>
                </div>

                {/* Upload PDF Dropzone + Paste Text Fallback */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                  {/* PDF Upload Box */}
                  <div className="rounded-2xl border-2 border-dashed border-sky-500/40 bg-slate-950/70 p-4 flex flex-col justify-between gap-3">
                    <input
                      ref={pdfInputRef}
                      type="file"
                      accept=".pdf,application/pdf"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0] || null;
                        void handlePdfFileSelected(f);
                        e.target.value = '';
                      }}
                    />
                    <div className="space-y-1.5">
                      <div className="text-xs font-bold text-slate-100 flex items-center gap-1.5">
                        <FileUp className="w-4 h-4 text-sky-400" />
                        方式一：上傳建設公司／工程行報價單 PDF
                      </div>
                      <p className="text-[11px] text-slate-400">
                        {engineBaseUrl
                          ? '🟢 電腦 OCR 引擎在線，文字型與掃描型 PDF 皆可自動辨識'
                          : '🟠 電腦引擎離線：可直接解析內嵌文字型 PDF；掃描圖片型請改用右側貼上文字'}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={importingPdf}
                      onClick={() => pdfInputRef.current?.click()}
                      className="w-full py-2.5 px-4 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-1.5 transition"
                    >
                      {importingPdf ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          正在解析 PDF 報價單...
                        </>
                      ) : (
                        <>
                          <FileUp className="w-4 h-4" />
                          選擇 PDF 檔案開始解析
                        </>
                      )}
                    </button>
                  </div>

                  {/* Paste Text Fallback Box */}
                  <div className="rounded-2xl border border-slate-800 bg-slate-950/70 p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                        <ClipboardPaste className="w-3.5 h-3.5 text-amber-400" />
                        方式二：貼上報價文字快速解析
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setImportTitle('範例建商報價單');
                          setPasteText(SAMPLE_PASTE_TEXT);
                        }}
                        className="text-[10px] text-sky-400 hover:underline font-semibold"
                      >
                        填入範例格式
                      </button>
                    </div>
                    <textarea
                      rows={4}
                      value={pasteText}
                      onChange={(e) => setPasteText(e.target.value)}
                      placeholder="貼上報價文字，每行包含「品項名稱 單位 未稅單價」，例如：&#10;鋁門窗塞水路矽膠 M 66&#10;馬桶底座矽膠 座 103"
                      className="w-full rounded-xl bg-slate-900 border border-slate-700 p-2.5 text-[11px] font-mono text-slate-100 placeholder:text-slate-600 focus:border-sky-400 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleParsePastedText}
                      className="w-full py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 font-bold text-xs flex items-center justify-center gap-1.5 transition"
                    >
                      <Wand2 className="w-3.5 h-3.5" />
                      解析文字並自動配對計算來源
                    </button>
                  </div>
                </div>

                {importWarning && (
                  <div className="rounded-xl bg-amber-500/10 border border-amber-500/40 px-3.5 py-2.5 text-xs text-amber-200">
                    ⚠️ {importWarning}
                  </div>
                )}

                {importModeLabel && (
                  <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/35 px-3.5 py-2 text-xs text-emerald-300 font-semibold flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    {importModeLabel}
                  </div>
                )}

                {/* Preview & Verification Table */}
                {importDraftItems.length > 0 && (
                  <div className="rounded-2xl border border-slate-800 bg-slate-950/80 overflow-hidden space-y-3 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex-1 min-w-[200px] space-y-1">
                        <label className="text-[11px] font-semibold text-slate-400">
                          新範本名稱（自動偵測標題，可修改）
                        </label>
                        <input
                          type="text"
                          value={importTitle}
                          onChange={(e) => setImportTitle(e.target.value)}
                          placeholder="輸入建商報價單範本名稱"
                          className="w-full rounded-xl bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs font-bold text-white focus:border-sky-400 focus:outline-none"
                        />
                      </div>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleConfirmImportTemplate()}
                        className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-extrabold text-xs flex items-center gap-1.5 shadow transition self-end"
                      >
                        <Check className="w-4 h-4" />
                        確認存入建商範本庫 ({importDraftItems.filter((i) => i.selected).length} 項)
                      </button>
                    </div>

                    <div className="overflow-x-auto rounded-xl border border-slate-800">
                      <table className="w-full border-collapse text-xs min-w-[680px]">
                        <thead>
                          <tr className="bg-slate-900 text-[11px] text-slate-400 border-b border-slate-800 whitespace-nowrap">
                            <th className="px-2 py-2 text-center w-10">納入</th>
                            <th className="px-2.5 py-2 text-left min-w-[210px]">品項名稱</th>
                            <th className="px-2 py-2 text-center w-16">單位</th>
                            <th className="px-2 py-2 text-right w-24">未稅單價</th>
                            <th className="px-2.5 py-2 text-left min-w-[200px]">自動配對計算來源（點擊可調）</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/70">
                          {importDraftItems.map((row) => (
                            <tr
                              key={row.id}
                              className={row.selected ? 'bg-slate-950/60' : 'opacity-45 bg-slate-950/20'}
                            >
                              <td className="px-2 py-2 text-center">
                                <input
                                  type="checkbox"
                                  checked={row.selected}
                                  onChange={(e) =>
                                    setImportDraftItems((prev) =>
                                      prev.map((x) =>
                                        x.id === row.id ? { ...x, selected: e.target.checked } : x
                                      )
                                    )
                                  }
                                  className="rounded border-slate-600 bg-slate-900 text-sky-500"
                                />
                              </td>
                              <td className="px-2 py-1.5">
                                <input
                                  type="text"
                                  value={row.name}
                                  onChange={(e) => {
                                    const nextName = e.target.value;
                                    const matched = autoMatchQuoteItemSource(nextName, row.unit);
                                    setImportDraftItems((prev) =>
                                      prev.map((x) =>
                                        x.id === row.id
                                          ? {
                                              ...x,
                                              name: nextName,
                                              source_mode: matched.source_mode,
                                              source_keys: matched.source_keys,
                                              equipment_link: matched.equipment_link,
                                              matched_summary: matched.summaryLabel,
                                            }
                                          : x
                                      )
                                    );
                                  }}
                                  className="w-full rounded-lg bg-slate-900 border border-slate-800 px-2 py-1 text-xs text-white focus:border-sky-400 focus:outline-none"
                                />
                              </td>
                              <td className="px-2 py-1.5">
                                <input
                                  type="text"
                                  value={row.unit}
                                  onChange={(e) =>
                                    setImportDraftItems((prev) =>
                                      prev.map((x) =>
                                        x.id === row.id ? { ...x, unit: e.target.value } : x
                                      )
                                    )
                                  }
                                  className="w-full text-center rounded-lg bg-slate-900 border border-slate-800 px-1.5 py-1 text-xs text-slate-200"
                                />
                              </td>
                              <td className="px-2 py-1.5">
                                <input
                                  type="number"
                                  step="0.1"
                                  min="0"
                                  value={row.unit_price}
                                  onChange={(e) =>
                                    setImportDraftItems((prev) =>
                                      prev.map((x) =>
                                        x.id === row.id
                                          ? { ...x, unit_price: Math.max(0, Number(e.target.value) || 0) }
                                          : x
                                      )
                                    )
                                  }
                                  className="w-full text-right font-mono rounded-lg bg-slate-900 border border-slate-800 px-2 py-1 text-xs text-amber-300 font-bold"
                                />
                              </td>
                              <td className="px-2.5 py-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setSourcePickerTarget({ scope: 'import', itemId: row.id })
                                  }
                                  className={`text-left text-[11px] px-2 py-1 rounded-lg border inline-flex items-center gap-1 transition ${
                                    row.source_mode === 'cad_sources'
                                      ? 'bg-sky-500/15 border-sky-500/40 text-sky-200 hover:bg-sky-500/25'
                                      : 'bg-violet-500/15 border-violet-500/40 text-violet-200 hover:bg-violet-500/25'
                                  }`}
                                >
                                  <SlidersHorizontal className="w-3 h-3 shrink-0" />
                                  <span>{formatQuoteItemSourceSummary(row)}</span>
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            ) : draft ? (
              <>
                {/* Template Meta & Toolbar */}
                <div className="p-3.5 border-b border-slate-800 bg-slate-950/40 space-y-2.5 shrink-0">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <label className="text-[10px] font-semibold text-slate-400 block mb-1">
                        報價單範本名稱
                      </label>
                      <input
                        type="text"
                        value={draft.name}
                        onChange={(e) => updateDraft((p) => ({ ...p, name: e.target.value }))}
                        className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs sm:text-sm font-bold text-white focus:border-violet-400 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-semibold text-slate-400 block mb-1">
                        建商／說明備註
                      </label>
                      <input
                        type="text"
                        value={draft.description || ''}
                        onChange={(e) =>
                          updateDraft((p) => ({ ...p, description: e.target.value }))
                        }
                        placeholder="例：台中議價版、含拆紙"
                        className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs text-slate-200 focus:border-violet-400 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <button
                        type="button"
                        onClick={handleDuplicateCurrent}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[11px] font-semibold inline-flex items-center gap-1"
                      >
                        <Copy className="w-3 h-3" />
                        複製範本
                      </button>
                      {BUILTIN_QUOTE_TEMPLATES.some((b) => b.id === draft.id) && (
                        <button
                          type="button"
                          onClick={() => {
                            const builtin = BUILTIN_QUOTE_TEMPLATES.find((b) => b.id === draft.id);
                            if (!builtin) return;
                            updateDraft((p) => ({
                              ...p,
                              items: p.items.map((it) => {
                                const bItem = builtin.items.find(
                                  (bi) => bi.id === it.id || bi.name.trim() === it.name.trim()
                                );
                                if (!bItem) return it;
                                return {
                                  ...it,
                                  source_mode: bItem.source_mode,
                                  source_keys: [...bItem.source_keys],
                                  equipment_link: bItem.equipment_link,
                                };
                              }),
                            }));
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-cyan-200 text-[11px] font-semibold inline-flex items-center gap-1"
                          title="將此內建範本各品項的資料來源還原為最新預設乾／濕配對（保留你修改過的單價與名稱）"
                        >
                          <RefreshCw className="w-3 h-3" />
                          還原內建預設來源
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={templates.length <= 1}
                        onClick={handleDeleteCurrent}
                        className="px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/35 text-rose-300 disabled:opacity-35 text-[11px] font-semibold inline-flex items-center gap-1"
                      >
                        <Trash2 className="w-3 h-3" />
                        刪除範本
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5 flex-wrap">
                      <button
                        type="button"
                        disabled={saving || !dirty}
                        onClick={() => void handleSaveCurrentDraft()}
                        className={`px-3 py-1.5 rounded-lg text-[11px] font-extrabold inline-flex items-center gap-1 transition ${
                          dirty
                            ? 'bg-amber-400 hover:bg-amber-300 text-slate-950 shadow'
                            : 'bg-slate-800 text-slate-500 cursor-default'
                        }`}
                      >
                        <Save className="w-3.5 h-3.5" />
                        {saving ? '儲存中...' : dirty ? '儲存變更（同步雲端）' : '已儲存'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleApplyCurrent()}
                        className="px-3 py-1.5 rounded-lg bg-violet-500 hover:bg-violet-400 text-slate-950 text-[11px] font-extrabold inline-flex items-center gap-1 shadow transition"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5" />
                        套用至目前工地
                      </button>
                    </div>
                  </div>
                </div>

                {/* Editable Quote Items Matrix Table */}
                <div className="flex-1 overflow-auto p-3">
                  <div className="rounded-xl border border-slate-800 bg-slate-950/75 overflow-x-auto">
                    <table className="w-full border-collapse text-xs min-w-[700px]">
                      <thead>
                        <tr className="bg-slate-900/95 border-b border-slate-800 text-[11px] text-slate-400 whitespace-nowrap">
                          <th className="px-2 py-2 text-center w-10">#</th>
                          <th className="px-2.5 py-2 text-left min-w-[210px]">品項名稱</th>
                          <th className="px-2 py-2 text-center w-16">單位</th>
                          <th className="px-2 py-2 text-right w-24">未稅單價</th>
                          <th className="px-2.5 py-2 text-left min-w-[200px]">綁定計算來源</th>
                          <th className="px-2 py-2 text-center w-16">操作</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/70">
                        {draft.items.map((item, idx) => (
                          <tr key={item.id} className="hover:bg-slate-900/50">
                            <td className="px-2 py-2 text-center font-mono text-[11px] text-slate-500">
                              {idx + 1}
                            </td>
                            <td className="px-2 py-1.5">
                              <input
                                type="text"
                                value={item.name}
                                placeholder="輸入報價品項名稱..."
                                onChange={(e) =>
                                  handleUpdateEditorItem(item.id, { name: e.target.value }, false)
                                }
                                onBlur={() => {
                                  if (item.name.trim() && item.source_keys.length === 0 && item.source_mode === 'cad_sources') {
                                    handleUpdateEditorItem(item.id, {}, true);
                                  }
                                }}
                                className="w-full min-w-[190px] rounded-lg bg-slate-900 border border-slate-800 px-2.5 py-1.5 text-xs font-semibold text-white focus:border-sky-400 focus:outline-none"
                              />
                            </td>
                            <td className="px-1.5 py-1.5">
                              <input
                                type="text"
                                value={item.unit}
                                onChange={(e) =>
                                  handleUpdateEditorItem(item.id, { unit: e.target.value })
                                }
                                className="w-full text-center rounded-lg bg-slate-900 border border-slate-800 px-1.5 py-1.5 text-xs text-slate-200 focus:border-sky-400 focus:outline-none"
                              />
                            </td>
                            <td className="px-1.5 py-1.5">
                              <input
                                type="number"
                                step="0.1"
                                min="0"
                                value={item.unit_price}
                                onChange={(e) =>
                                  handleUpdateEditorItem(item.id, {
                                    unit_price: Math.max(0, Number(e.target.value) || 0),
                                  })
                                }
                                className="w-full text-right font-mono font-bold rounded-lg bg-slate-900 border border-slate-800 px-2 py-1.5 text-xs text-amber-300 focus:border-sky-400 focus:outline-none"
                              />
                            </td>
                            <td className="px-2 py-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  setSourcePickerTarget({ scope: 'editor', itemId: item.id })
                                }
                                className={`text-left text-[11px] px-2.5 py-1.5 rounded-lg border inline-flex items-center gap-1.5 transition max-w-[240px] ${
                                  item.source_mode === 'cad_sources'
                                    ? 'bg-sky-500/15 border-sky-500/35 text-sky-200 hover:bg-sky-500/25'
                                    : 'bg-violet-500/15 border-violet-500/35 text-violet-200 hover:bg-violet-500/25'
                                }`}
                              >
                                <SlidersHorizontal className="w-3 h-3 shrink-0" />
                                <span className="truncate">
                                  {formatQuoteItemSourceSummary(item)}
                                </span>
                              </button>
                            </td>
                            <td className="px-1.5 py-1.5 text-center whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleUpdateEditorItem(item.id, {}, true)}
                                  className="p-1.5 rounded-lg bg-slate-800 hover:bg-sky-500/20 text-sky-300 transition"
                                  title="依品項名稱關鍵字自動配對計算來源"
                                  aria-label={`自動配對 ${item.name}`}
                                >
                                  <Sparkles className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateDraft((p) => ({
                                      ...p,
                                      items: p.items.filter((x) => x.id !== item.id),
                                    }))
                                  }
                                  className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 transition"
                                  title="刪除此品項列"
                                  aria-label={`刪除 ${item.name}`}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      updateDraft((p) => ({
                        ...p,
                        items: [...p.items, createBlankQuoteTemplateItem(p.items.length + 1)],
                      }))
                    }
                    className="mt-2.5 w-full py-2.5 rounded-xl border border-dashed border-slate-700 hover:border-sky-500/60 bg-slate-950/40 hover:bg-sky-500/10 text-xs font-bold text-slate-300 hover:text-sky-200 flex items-center justify-center gap-1.5 transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    新增品項列
                  </button>
                </div>
              </>
            ) : (
              <div className="flex-1 flex items-center justify-center text-sm text-slate-500">
                請選擇或新增建商報價單範本
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ================================================================ */}
      {/* SOURCE PICKER SUB-MODAL (CAD 中文來源多選 / 設備與其他獨立品項)    */}
      {/* ================================================================ */}
      {sourcePickerTarget && activePickerItem && (
        <div
          className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-4"
          onClick={() => setSourcePickerTarget(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl max-h-[85vh] flex flex-col overflow-hidden"
          >
            <div className="px-4 py-3.5 border-b border-slate-800 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h4 className="text-sm font-bold text-white truncate">
                  設定計算來源：{activePickerItem.name || '未命名品項'}
                </h4>
                <p className="text-[11px] text-slate-400">
                  選擇連動 CAD 門窗算量（可多選加總），或設為「設備與其他」獨立品項
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSourcePickerTarget(null)}
                className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto space-y-3 flex-1">
              {/* Mode Switch */}
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-950 border border-slate-800">
                <button
                  type="button"
                  onClick={() =>
                    applyPickerPatch({
                      source_mode: 'cad_sources',
                      source_keys:
                        activePickerItem.source_keys.length > 0
                          ? activePickerItem.source_keys
                          : ['alum_exterior_m'],
                    })
                  }
                  className={`py-2 px-3 rounded-lg text-xs font-extrabold transition ${
                    activePickerItem.source_mode === 'cad_sources'
                      ? 'bg-sky-500 text-slate-950'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  CAD 門窗算量來源
                </button>
                <button
                  type="button"
                  onClick={() =>
                    applyPickerPatch({
                      source_mode: 'equipment',
                      source_keys: [],
                      equipment_link: activePickerItem.equipment_link || 'manual_zero',
                    })
                  }
                  className={`py-2 px-3 rounded-lg text-xs font-extrabold transition ${
                    activePickerItem.source_mode === 'equipment'
                      ? 'bg-violet-500 text-slate-950'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  設備與其他獨立品項
                </button>
              </div>

              {activePickerItem.source_mode === 'equipment' ? (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-bold text-slate-400">
                    設備與其他預設連動方式
                  </div>
                  {(Object.keys(EQUIPMENT_LINK_LABELS) as QuoteEquipmentLink[]).map((linkKey) => {
                    const selected = (activePickerItem.equipment_link || 'manual_zero') === linkKey;
                    return (
                      <button
                        key={linkKey}
                        type="button"
                        onClick={() => applyPickerPatch({ equipment_link: linkKey })}
                        className={`w-full text-left px-3 py-2.5 rounded-xl border text-xs font-semibold flex items-center justify-between transition ${
                          selected
                            ? 'bg-violet-500/20 border-violet-400 text-violet-100'
                            : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                        }`}
                      >
                        <span>{EQUIPMENT_LINK_LABELS[linkKey]}</span>
                        {selected && <Check className="w-4 h-4 text-violet-300" />}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="space-y-3">
                  {groupedSourceOptions.map((grp) => (
                    <div key={grp.title} className="space-y-1.5">
                      <div className="text-[11px] font-bold text-slate-400">{grp.title}</div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        {grp.items.map((opt) => {
                          const checked = activePickerItem.source_keys.includes(opt.key);
                          return (
                            <label
                              key={opt.key}
                              className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl border cursor-pointer text-xs transition ${
                                checked
                                  ? 'bg-sky-500/15 border-sky-400/70 text-sky-100 font-bold'
                                  : 'bg-slate-950/80 border-slate-800 text-slate-300 hover:border-slate-700'
                              }`}
                            >
                              <span className="flex items-center gap-2 min-w-0">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => {
                                    const nextKeys = checked
                                      ? activePickerItem.source_keys.filter((k) => k !== opt.key)
                                      : [...activePickerItem.source_keys, opt.key];
                                    applyPickerPatch({ source_keys: nextKeys });
                                  }}
                                  className="rounded border-slate-600 bg-slate-900 text-sky-500 shrink-0"
                                />
                                <span className="truncate">{opt.label}</span>
                              </span>
                              <span className="font-mono text-[10px] text-sky-300 shrink-0">
                                {opt.value.toLocaleString()}
                                {opt.unit}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="p-3.5 border-t border-slate-800 bg-slate-950/90 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  const matched = autoMatchQuoteItemSource(
                    activePickerItem.name,
                    activePickerItem.unit
                  );
                  applyPickerPatch({
                    source_mode: matched.source_mode,
                    source_keys: matched.source_keys,
                    equipment_link: matched.equipment_link,
                  });
                }}
                className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-sky-300 text-xs font-bold inline-flex items-center gap-1"
              >
                <Sparkles className="w-3.5 h-3.5" />
                依名稱自動配對
              </button>
              <button
                type="button"
                onClick={() => setSourcePickerTarget(null)}
                className="px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-extrabold"
              >
                完成設定
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
