import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Plus,
  Ruler,
  Search,
  SlidersHorizontal,
  Sparkles,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import type {
  DoorCategory,
  MatrixRow,
  ScheduleEntry,
} from '../types/project';
import { roundTo } from '../utils/calcEngine';
import {
  ADD_CUSTOM_CATEGORY_SENTINEL,
  DEFAULT_CATEGORY_BADGE_COLORS,
  getCategoryBadgeClass,
  isDefaultCategory,
} from '../utils/categories';

interface ScheduleTabProps {
  scheduleDict: Record<string, ScheduleEntry>;
  matrixRows: MatrixRow[];
  customCategories: string[];
  allCategories: DoorCategory[];
  usedCategories: Set<string>;
  onUpdateEntry: (code: string, patch: Partial<ScheduleEntry>) => void;
  onAddEntry: (entry: ScheduleEntry) => void;
  onAddCustomCategory: (name: string) => DoorCategory | null;
  onDeleteCustomCategory: (name: string) => void;
}

export const CATEGORY_BADGE_COLORS = DEFAULT_CATEGORY_BADGE_COLORS;

export const ScheduleTab: React.FC<ScheduleTabProps> = ({
  scheduleDict,
  matrixRows,
  customCategories,
  allCategories,
  usedCategories,
  onUpdateEntry,
  onAddEntry,
  onAddCustomCategory,
  onDeleteCustomCategory,
}) => {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'全部' | DoorCategory>('全部');
  const [expandedCode, setExpandedCode] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);

  // Category manager panel & inline dropdown prompt modal
  const [showCatManager, setShowCatManager] = useState(false);
  const [newCatInput, setNewCatInput] = useState('');
  const [catPromptTarget, setCatPromptTarget] = useState<
    { type: 'entry'; code: string } | { type: 'newForm' } | null
  >(null);
  const [catPromptDraft, setCatPromptDraft] = useState('');

  const [newCode, setNewCode] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [newW, setNewW] = useState('1.2');
  const [newH, setNewH] = useState('2.1');
  const [newCat, setNewCat] = useState<DoorCategory>('鋁門窗');
  const [newInt, setNewInt] = useState(true);

  // Aggregate usage metrics per code across all active floors
  const usageByCode = useMemo(() => {
    const map: Record<string, { qty: number; totalM: number; cai: number }> = {};
    for (const row of matrixRows) {
      if (!map[row.code]) map[row.code] = { qty: 0, totalM: 0, cai: 0 };
      map[row.code].qty += row.total_qty;
      map[row.code].totalM = roundTo(map[row.code].totalM + row.total_m, 2);
      map[row.code].cai = roundTo(map[row.code].cai + row.cai, 1);
    }
    return map;
  }, [matrixRows]);

  const entries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return Object.values(scheduleDict)
      .filter((entry) => {
        if (categoryFilter !== '全部' && entry.category !== categoryFilter) {
          return false;
        }
        if (!q) return true;
        return (
          entry.code.toLowerCase().includes(q) ||
          (entry.label || '').toLowerCase().includes(q) ||
          entry.category.toLowerCase().includes(q) ||
          (entry.note || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.code.localeCompare(b.code, 'zh-Hant', { numeric: true }));
  }, [scheduleDict, search, categoryFilter]);

  const handleCreateCustomCategoryInline = (e: React.FormEvent) => {
    e.preventDefault();
    const added = onAddCustomCategory(newCatInput);
    if (added) {
      setNewCatInput('');
    }
  };

  const handleConfirmCatPrompt = (e: React.FormEvent) => {
    e.preventDefault();
    const added = onAddCustomCategory(catPromptDraft);
    if (!added) return;
    if (catPromptTarget?.type === 'entry') {
      onUpdateEntry(catPromptTarget.code, { category: added });
    } else if (catPromptTarget?.type === 'newForm') {
      setNewCat(added);
    }
    setCatPromptDraft('');
    setCatPromptTarget(null);
  };

  const handleCreateEntry = (e: React.FormEvent) => {
    e.preventDefault();
    const code = newCode.trim().toUpperCase();
    if (!code) return;
    onAddEntry({
      code,
      label: newLabel.trim() || undefined,
      width: Math.max(0.1, parseFloat(newW) || 1.0),
      height: Math.max(0.1, parseFloat(newH) || 2.1),
      category: newCat,
      need_interior_caulk: newInt,
    });
    setNewCode('');
    setNewLabel('');
    setShowAddForm(false);
    setExpandedCode(code);
  };

  return (
    <div className="space-y-4 pb-6">
      {/* Header & Search */}
      <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-100 flex items-center gap-2">
              <Ruler className="w-4 h-4 text-sky-400" />
              鋁門窗細項
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              修改門窗寬高、工項分類或室內側開關，即時連動重算全案米數、才數與請款金額
            </p>
          </div>
          <button
            onClick={() => setShowAddForm((v) => !v)}
            className="shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/30 text-xs font-semibold transition"
          >
            <Plus className="w-4 h-4" />
            新增編號
          </button>
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜尋編號（如 W1、D3、FD1）或名稱..."
            className="w-full rounded-xl bg-slate-950 border border-slate-800 pl-10 pr-4 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
          />
        </div>

        {/* Category Filter Pills + Add Custom Category Button */}
        <div className="flex items-center gap-1.5">
          <div className="flex-1 min-w-0 flex gap-1.5 overflow-x-auto pb-1 no-scrollbar">
            {(['全部', ...allCategories] as const).map((cat) => {
              const active = categoryFilter === cat;
              const isCustom = cat !== '全部' && !isDefaultCategory(cat);
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-medium border transition ${
                    active
                      ? 'bg-sky-500 text-slate-950 border-sky-400 font-bold'
                      : isCustom
                        ? `${getCategoryBadgeClass(cat, customCategories)} opacity-85 hover:opacity-100`
                        : 'bg-slate-950/70 text-slate-400 border-slate-800 hover:text-slate-200'
                  }`}
                >
                  {cat}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => setShowCatManager((v) => !v)}
            className={`shrink-0 px-2.5 py-1.5 rounded-full text-xs font-bold border inline-flex items-center gap-1 transition mb-1 ${
              showCatManager
                ? 'bg-orange-500 text-slate-950 border-orange-300'
                : 'bg-orange-500/15 hover:bg-orange-500/25 text-orange-300 border-orange-500/40'
            }`}
          >
            <Plus className="w-3.5 h-3.5" />
            新增分類
          </button>
        </div>

        {/* Inline Custom Category Manager Panel */}
        {showCatManager && (
          <div className="rounded-xl bg-slate-950 border border-orange-500/40 p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-bold text-orange-300 flex items-center gap-1.5">
                <Tag className="w-3.5 h-3.5" />
                管理自訂工項分類（同步至標準層明細、請款報價台與雲端存檔）
              </div>
              <button
                type="button"
                onClick={() => setShowCatManager(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-white"
                aria-label="關閉分類管理"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <form onSubmit={handleCreateCustomCategoryInline} className="flex gap-2">
              <input
                type="text"
                value={newCatInput}
                onChange={(e) => setNewCatInput(e.target.value)}
                placeholder="輸入新分類名稱（例如：廚房門、儲藏室門）"
                className="flex-1 min-w-0 rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-orange-400 focus:outline-none"
              />
              <button
                type="submit"
                disabled={!newCatInput.trim()}
                className="shrink-0 px-3.5 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 disabled:opacity-40 text-slate-950 font-extrabold text-xs transition"
              >
                ＋ 新增
              </button>
            </form>

            {customCategories.length > 0 ? (
              <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-800/80">
                {customCategories.map((cat) => {
                  const inUse = usedCategories.has(cat);
                  return (
                    <span
                      key={cat}
                      className={`inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-full text-xs font-semibold border ${getCategoryBadgeClass(
                        cat,
                        customCategories
                      )}`}
                    >
                      <span>{cat}</span>
                      {inUse ? (
                        <span className="text-[10px] opacity-75 px-1">使用中</span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            if (categoryFilter === cat) setCategoryFilter('全部');
                            onDeleteCustomCategory(cat);
                          }}
                          title={`刪除未使用的自訂分類「${cat}」`}
                          aria-label={`刪除分類 ${cat}`}
                          className="p-0.5 rounded-full hover:bg-black/30 transition"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </span>
                  );
                })}
              </div>
            ) : (
              <p className="text-[11px] text-slate-500">
                尚未建立自訂分類。新增後可刪除尚未使用的自訂分類；原有 7 個預設分類將永久保留。
              </p>
            )}
          </div>
        )}

        {/* Quick Add Form */}
        {showAddForm && (
          <form
            onSubmit={handleCreateEntry}
            className="rounded-xl bg-slate-950 border border-sky-500/40 p-3.5 space-y-3"
          >
            <div className="text-xs font-bold text-sky-300 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5" />
              新增門窗編號至字典
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <input
                required
                value={newCode}
                onChange={(e) => setNewCode(e.target.value)}
                placeholder="編號 (如 W5)"
                className="rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-sm text-slate-100"
              />
              <input
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
                placeholder="名稱說明"
                className="rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-sm text-slate-100"
              />
              <input
                type="number"
                step="0.01"
                value={newW}
                onChange={(e) => setNewW(e.target.value)}
                placeholder="寬 (m)"
                className="rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-sm text-slate-100"
              />
              <input
                type="number"
                step="0.01"
                value={newH}
                onChange={(e) => setNewH(e.target.value)}
                placeholder="高 (m)"
                className="rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-sm text-slate-100"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <select
                value={newCat}
                onChange={(e) => {
                  if (e.target.value === ADD_CUSTOM_CATEGORY_SENTINEL) {
                    setCatPromptDraft('');
                    setCatPromptTarget({ type: 'newForm' });
                  } else {
                    setNewCat(e.target.value as DoorCategory);
                  }
                }}
                className="rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-slate-100"
              >
                {allCategories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
                <option value={ADD_CUSTOM_CATEGORY_SENTINEL}>＋ 新增自訂分類...</option>
              </select>
              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newInt}
                  onChange={(e) => setNewInt(e.target.checked)}
                  className="rounded border-slate-600 bg-slate-900 text-sky-500"
                />
                施作室內側矽膠
              </label>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddForm(false)}
                  className="px-3 py-1.5 rounded-lg text-xs text-slate-400 hover:text-white"
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-lg bg-sky-500 text-slate-950 font-bold text-xs"
                >
                  建立
                </button>
              </div>
            </div>
          </form>
        )}
      </div>

      {/* Dictionary Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {entries.map((entry) => {
          const isOpen = expandedCode === entry.code;
          const usage = usageByCode[entry.code] || { qty: 0, totalM: 0, cai: 0 };
          const singlePerim = roundTo(2 * (entry.width + entry.height), 2);
          const singleCai = roundTo(entry.width * entry.height * 10.89, 1);

          return (
            <div
              key={entry.code}
              className={`rounded-2xl border transition overflow-hidden ${
                isOpen
                  ? 'bg-slate-900 border-sky-500/60 shadow-lg shadow-sky-950/30'
                  : 'bg-slate-900/75 border-slate-800 hover:border-slate-700'
              }`}
            >
              {/* Card Summary Row */}
              <button
                type="button"
                onClick={() => setExpandedCode(isOpen ? null : entry.code)}
                className="w-full text-left p-4 flex items-center justify-between gap-3"
              >
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono text-base font-extrabold text-white tracking-tight">
                      {entry.code}
                    </span>
                    <span
                      className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${getCategoryBadgeClass(
                        entry.category,
                        customCategories
                      )}`}
                    >
                      {entry.category}
                    </span>
                    {entry.need_interior_caulk && (
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-teal-500/15 text-teal-300 border border-teal-500/30">
                        含室內側
                      </span>
                    )}
                  </div>

                  <div className="text-xs text-slate-400 truncate">
                    {entry.label || '未命名門窗'} · 寬{' '}
                    <span className="text-slate-200 font-semibold">{entry.width.toFixed(2)}m</span> × 高{' '}
                    <span className="text-slate-200 font-semibold">{entry.height.toFixed(2)}m</span>
                  </div>

                  <div className="flex items-center gap-3 text-[11px] text-slate-400 pt-0.5">
                    <span>
                      全案 <strong className="text-slate-200">{usage.qty}</strong> 樘
                    </span>
                    <span>
                      矽膠 <strong className="text-sky-300">{usage.totalM.toLocaleString()} M</strong>
                    </span>
                    {(entry.category === '鋁門窗' || entry.category === '工作陽台三合一門') && (
                      <span>
                        面積 <strong className="text-amber-300">{usage.cai.toLocaleString()} 才</strong>
                      </span>
                    )}
                  </div>
                </div>

                <div className="shrink-0 p-2 rounded-xl bg-slate-800/70 text-slate-400">
                  {isOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </div>
              </button>

              {/* Inline Expanded Editor */}
              {isOpen && (
                <div className="px-4 pb-4 pt-3 border-t border-slate-800/90 bg-slate-950/60 space-y-3.5">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-[11px] font-medium text-slate-400">寬度 Width (m)</label>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateEntry(entry.code, {
                              width: Math.max(0.1, roundTo(entry.width - 0.05, 2)),
                            })
                          }
                          className="w-9 h-10 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold"
                        >
                          -
                        </button>
                        <input
                          type="number"
                          step="0.01"
                          min="0.05"
                          value={entry.width}
                          onChange={(e) => {
                            const val = parseFloat(e.target.value);
                            if (Number.isFinite(val) && val > 0) {
                              onUpdateEntry(entry.code, { width: val });
                            }
                          }}
                          className="w-full h-10 text-center rounded-lg bg-slate-900 border border-slate-700 text-sm font-mono font-bold text-white focus:border-sky-400 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateEntry(entry.code, {
                              width: roundTo(entry.width + 0.05, 2),
                            })
                          }
                          className="w-9 h-10 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold"
                        >
                          +
                        </button>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label className="text-[11px] font-medium text-slate-400">高度 Height (m)</label>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateEntry(entry.code, {
                              height: Math.max(0.1, roundTo(entry.height - 0.05, 2)),
                            })
                          }
                          className="w-9 h-10 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold"
                        >
                          -
                        </button>
                        <input
                          type="number"
                          step="0.01"
                          min="0.05"
                          value={entry.height}
                          onChange={(e) => {
                            const val = parseFloat(e.target.value);
                            if (Number.isFinite(val) && val > 0) {
                              onUpdateEntry(entry.code, { height: val });
                            }
                          }}
                          className="w-full h-10 text-center rounded-lg bg-slate-900 border border-slate-700 text-sm font-mono font-bold text-white focus:border-sky-400 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateEntry(entry.code, {
                              height: roundTo(entry.height + 0.05, 2),
                            })
                          }
                          className="w-9 h-10 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold"
                        >
                          +
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-[11px] font-medium text-slate-400 flex items-center gap-1">
                        <SlidersHorizontal className="w-3 h-3" />
                        工項分類
                      </label>
                      <select
                        value={entry.category}
                        aria-label={`${entry.code} 工項分類`}
                        onChange={(e) => {
                          if (e.target.value === ADD_CUSTOM_CATEGORY_SENTINEL) {
                            setCatPromptDraft('');
                            setCatPromptTarget({ type: 'entry', code: entry.code });
                          } else {
                            onUpdateEntry(entry.code, {
                              category: e.target.value as DoorCategory,
                            });
                          }
                        }}
                        className="w-full h-10 rounded-lg bg-slate-900 border border-slate-700 px-3 text-sm text-slate-100 focus:border-sky-400 focus:outline-none"
                      >
                        {allCategories.map((cat) => (
                          <option key={cat} value={cat}>
                            {cat}
                          </option>
                        ))}
                        <option value={ADD_CUSTOM_CATEGORY_SENTINEL}>＋ 新增自訂分類...</option>
                      </select>
                    </div>

                    <div className="space-y-1">
                      <label className="text-[11px] font-medium text-slate-400">室內側施作規則</label>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateEntry(entry.code, {
                            need_interior_caulk: !entry.need_interior_caulk,
                          })
                        }
                        className={`w-full h-10 rounded-lg border px-3 flex items-center justify-between text-xs font-semibold transition ${
                          entry.need_interior_caulk
                            ? 'bg-teal-500/15 border-teal-500/50 text-teal-200'
                            : 'bg-slate-900 border-slate-700 text-slate-400'
                        }`}
                      >
                        <span>施作室內側矽利康</span>
                        <span
                          className={`w-9 h-5 rounded-full p-0.5 transition flex items-center ${
                            entry.need_interior_caulk
                              ? 'bg-teal-400 justify-end'
                              : 'bg-slate-700 justify-start'
                          }`}
                        >
                          <span className="w-4 h-4 rounded-full bg-slate-950 block shadow" />
                        </span>
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-slate-400 bg-slate-900/90 rounded-lg px-3 py-2 border border-slate-800">
                    <span>單樘四邊周長：{singlePerim} M</span>
                    <span>單樘面積：{singleCai} 才</span>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {entries.length === 0 && (
        <div className="rounded-2xl border border-dashed border-slate-800 p-10 text-center text-sm text-slate-500">
          找不到符合條件的門窗編號
        </div>
      )}

      {/* Modal: Quick Add Custom Category from Dropdown */}
      {catPromptTarget && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setCatPromptTarget(null)}
        >
          <form
            onSubmit={handleConfirmCatPrompt}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-sm rounded-t-3xl sm:rounded-2xl bg-slate-900 border border-orange-500/50 shadow-2xl p-5 space-y-4 safe-bottom"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                <Tag className="w-4 h-4 text-orange-400" />
                ＋ 新增自訂工項分類
              </h3>
              <button
                type="button"
                onClick={() => setCatPromptTarget(null)}
                className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-400">
              {catPromptTarget.type === 'entry'
                ? `建立後將立即套用至門窗編號「${catPromptTarget.code}」，並同步連動標準層明細與請款報價台。`
                : '建立後將立即選用至新門窗表單，並同步至全站分類選單。'}
            </p>
            <input
              type="text"
              autoFocus
              required
              value={catPromptDraft}
              onChange={(e) => setCatPromptDraft(e.target.value)}
              placeholder="輸入分類名稱（如：廚房門）"
              className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-orange-400 focus:outline-none"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setCatPromptTarget(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-400 hover:text-white"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={!catPromptDraft.trim()}
                className="px-4 py-2 rounded-xl bg-orange-500 hover:bg-orange-400 disabled:opacity-40 text-slate-950 font-extrabold text-xs transition"
              >
                確認新增並套用
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
