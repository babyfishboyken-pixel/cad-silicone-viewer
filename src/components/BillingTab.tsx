import React, { useMemo, useState } from 'react';
import {
  BarChart3,
  BookmarkCheck,
  Calculator,
  Check,
  CloudUpload,
  FolderKanban,
  Pencil,
  RefreshCw,
  Trash2,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import type {
  BillingItemConfig,
  BlockLinkMode,
  BuilderTemplate,
  ComputedBillingRow,
  ComputedProjectResult,
  SanitaryMode,
} from '../types/project';
import {
  buildItemBreakdownLines,
  getAllBillingSourceOptions,
  getBillingSourceLabel,
  getBillingSourceValue,
  inferSourceKeysFromItem,
} from '../utils/billingSources';
import { evaluateBillingItem } from '../utils/calcEngine';
import { getCategoryBadgeClass } from '../utils/categories';
import { isPublicUnit } from '../utils/geometry';

type BillingSubTab = 'overview' | 'breakdown';

interface BillingTabProps {
  billingItems: BillingItemConfig[];
  computed: ComputedProjectResult;
  unitsList: string[];
  customCategories?: string[];
  templates: BuilderTemplate[];
  isSavingCloud: boolean;
  isSyncingTemplates: boolean;
  onUpdateBillingItem: (item: BillingItemConfig, saveCloudImmediately?: boolean) => void;
  onDeleteBillingItem: (itemId: string) => void;
  onApplyTemplate: (template: BuilderTemplate) => void;
  onSaveAsTemplate: (name: string, description: string) => Promise<void>;
  onRefreshTemplates: () => Promise<void>;
  onOpenEquipmentTab: () => void;
}

export const BillingTab: React.FC<BillingTabProps> = ({
  billingItems,
  computed,
  unitsList,
  customCategories = [],
  templates,
  isSavingCloud,
  isSyncingTemplates,
  onUpdateBillingItem,
  onDeleteBillingItem,
  onApplyTemplate,
  onSaveAsTemplate,
  onRefreshTemplates,
  onOpenEquipmentTab,
}) => {
  const [subTab, setSubTab] = useState<BillingSubTab>('overview');
  const [editingItem, setEditingItem] = useState<BillingItemConfig | null>(null);
  const [showTemplatesDrawer, setShowTemplatesDrawer] = useState(false);

  // New template form
  const [tplName, setTplName] = useState('');
  const [tplDesc, setTplDesc] = useState('');
  const [savingTpl, setSavingTpl] = useState(false);

  const residentialUnits = useMemo(
    () => unitsList.filter((u) => !isPublicUnit(u)),
    [unitsList]
  );

  const computedMap = useMemo(() => {
    const map = new Map<string, ComputedBillingRow>();
    for (const r of computed.billing_items) map.set(r.id, r);
    return map;
  }, [computed.billing_items]);

  const enabledItems = useMemo(
    () => billingItems.filter((item) => item.enabled),
    [billingItems]
  );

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

  // Live preview for the currently edited item inside the bottom drawer
  const draftPreview = useMemo(() => {
    if (!editingItem) return null;
    return evaluateBillingItem(
      editingItem,
      computed.space_bases,
      computed.formula_scope,
      computed.cad_metrics
    );
  }, [editingItem, computed.space_bases, computed.formula_scope, computed.cad_metrics]);

  const { summary, space_bases } = computed;

  const openEditor = (item: BillingItemConfig) => {
    const copy = structuredClone(item);
    // Pre-populate Chinese source_keys for CAD items so checkboxes reflect current logic immediately
    if (copy.kind.startsWith('cad_') && !Array.isArray(copy.source_keys)) {
      copy.source_keys = inferSourceKeysFromItem(copy);
    }
    setEditingItem(copy);
  };

  const toggleSourceKey = (key: string) => {
    if (!editingItem) return;
    const current = Array.isArray(editingItem.source_keys)
      ? editingItem.source_keys
      : inferSourceKeysFromItem(editingItem);
    const next = current.includes(key)
      ? current.filter((k) => k !== key)
      : [...current, key];
    setEditingItem({
      ...editingItem,
      manual_qty_override: null,
      source_keys: next,
    });
  };

  const handleSaveTemplateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tplName.trim()) return;
    setSavingTpl(true);
    try {
      await onSaveAsTemplate(tplName.trim(), tplDesc.trim() || '從現場案場儲存之建商範本');
      setTplName('');
      setTplDesc('');
    } finally {
      setSavingTpl(false);
    }
  };

  const useChineseSourcesUI =
    editingItem !== null &&
    (editingItem.kind.startsWith('cad_') ||
      (editingItem.kind === 'block' && editingItem.link_mode === 'formula'));

  return (
    <div className="space-y-4 pb-6">
      {/* Clean Dual Total Board: 未稅總計 / 含稅總計 */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="rounded-2xl p-4 border bg-gradient-to-br from-slate-900 to-slate-900/90 border-emerald-500/35 shadow-lg shadow-emerald-950/20">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span className="font-bold text-emerald-300">未稅總計</span>
            <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 font-semibold">
              {enabledItems.length} 項工項
            </span>
          </div>
          <div className="text-3xl sm:text-4xl font-mono font-extrabold text-white tracking-tight mt-1.5">
            ${summary.self_total.toLocaleString()}
          </div>
          <div className="text-[11px] text-slate-400 mt-1 flex items-center justify-between">
            <span>
              標準層 {space_bases.standard_floors}F · {space_bases.total_units} 戶 ·{' '}
              {space_bases.total_baths} 浴 · {space_bases.total_kitchens} 廚
            </span>
          </div>
        </div>

        <div className="rounded-2xl p-4 border bg-slate-900/90 border-slate-800">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span className="font-bold text-sky-300">含稅總計（5% 營業稅）</span>
            <span className="px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 font-mono">
              稅額 ${summary.self_tax_5pct.toLocaleString()}
            </span>
          </div>
          <div className="text-3xl sm:text-4xl font-mono font-extrabold text-sky-200 tracking-tight mt-1.5">
            ${summary.self_total_with_tax.toLocaleString()}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            所有啟用之門窗與設備品項即時加總
          </div>
        </div>
      </div>

      {/* Sub-Tab Switcher Bar (📊 報價總覽 / 🧮 計算基礎) + Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div
          role="tablist"
          aria-label="請款報價子分頁"
          className="inline-flex items-center rounded-xl bg-slate-900 border border-slate-800 p-1 gap-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'overview'}
            onClick={() => setSubTab('overview')}
            className={`px-3.5 py-2 rounded-lg text-xs font-extrabold inline-flex items-center gap-1.5 transition ${
              subTab === 'overview'
                ? 'bg-sky-500 text-slate-950 shadow'
                : 'text-slate-400 hover:text-slate-100'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5" />
            📊 報價總覽
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'breakdown'}
            onClick={() => setSubTab('breakdown')}
            className={`px-3.5 py-2 rounded-lg text-xs font-extrabold inline-flex items-center gap-1.5 transition ${
              subTab === 'breakdown'
                ? 'bg-sky-500 text-slate-950 shadow'
                : 'text-slate-400 hover:text-slate-100'
            }`}
          >
            <Calculator className="w-3.5 h-3.5" />
            🧮 計算基礎
          </button>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          <button
            type="button"
            onClick={onOpenEquipmentTab}
            className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-sky-300 text-xs font-bold transition"
          >
            <Wrench className="w-3.5 h-3.5" />
            設備與其他
          </button>
          <button
            type="button"
            onClick={() => setShowTemplatesDrawer(true)}
            className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-violet-500/15 hover:bg-violet-500/25 border border-violet-500/40 text-violet-300 text-xs font-bold transition"
          >
            <FolderKanban className="w-4 h-4" />
            雲端建商範本
          </button>
        </div>
      </div>

      {/* ================================================================ */}
      {/* SUB-TAB 1: 📊 報價總覽 (High-Density Engineering Matrix Table)   */}
      {/* ================================================================ */}
      {subTab === 'overview' && (
        <>
          {enabledItems.length > 0 ? (
            <div className="rounded-2xl border border-slate-800 bg-slate-950/80 overflow-hidden shadow-lg shadow-slate-950/30">
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-900/95 text-[11px] text-slate-400 border-b border-slate-800 whitespace-nowrap">
                      <th className="sticky left-0 z-10 bg-slate-900 text-left py-2.5 pl-3.5 pr-2.5 font-bold text-slate-200 border-r border-slate-800/80 min-w-[168px] sm:min-w-[230px]">
                        工項名稱
                      </th>
                      <th className="py-2.5 px-2.5 text-right font-semibold text-slate-300">
                        實作數量
                      </th>
                      <th className="py-2.5 px-2.5 text-right font-semibold text-slate-300">
                        單價
                      </th>
                      <th className="py-2.5 pl-2.5 pr-3.5 text-right font-bold text-emerald-300">
                        小計金額
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/75">
                    {enabledItems.map((item) => {
                      const row = computedMap.get(item.id);
                      if (!row) return null;

                      return (
                        <tr
                          key={item.id}
                          onClick={() => openEditor(item)}
                          className="group cursor-pointer hover:bg-sky-500/10 active:bg-sky-500/15 transition"
                        >
                          {/* Column 1: 工項名稱 (Sticky Left) */}
                          <td className="sticky left-0 z-10 bg-slate-950 group-hover:bg-[#0d1c2e] py-2.5 pl-3.5 pr-2.5 border-r border-slate-800/80 transition">
                            <div className="space-y-0.5 max-w-[210px] sm:max-w-[340px]">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-bold text-slate-100 text-xs sm:text-[13px] leading-snug">
                                  {item.name}
                                </span>
                                <span className="text-[9.5px] px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-400 whitespace-nowrap">
                                  {item.category_group}
                                </span>
                                {item.kind === 'cad_custom_category' &&
                                  item.custom_category_name && (
                                    <span
                                      className={`text-[9.5px] font-bold px-1.5 py-0.5 rounded-full border whitespace-nowrap ${getCategoryBadgeClass(
                                        item.custom_category_name,
                                        customCategories
                                      )}`}
                                    >
                                      {computed.cad_metrics.custom_category_metrics?.[
                                        item.custom_category_name
                                      ]?.qty ?? 0}{' '}
                                      樘
                                    </span>
                                  )}
                                {item.manual_qty_override != null && (
                                  <span className="text-[9.5px] font-bold px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40 whitespace-nowrap">
                                    手動
                                  </span>
                                )}
                              </div>
                              {item.note && (
                                <div className="text-[10.5px] text-slate-400 truncate">
                                  {item.note}
                                </div>
                              )}
                            </div>
                          </td>

                          {/* Column 2: 實作數量 */}
                          <td className="py-2.5 px-2.5 text-right font-mono whitespace-nowrap align-middle">
                            <div className="font-bold text-slate-100">
                              {row.effective_qty.toLocaleString()}{' '}
                              <span className="text-[10.5px] font-sans text-slate-400">
                                {row.unit}
                              </span>
                            </div>
                            {row.loss_factor !== 1 && (
                              <div className="text-[10px] text-sky-300/80">
                                損耗×{row.loss_factor}
                              </div>
                            )}
                          </td>

                          {/* Column 3: 單價 */}
                          <td className="py-2.5 px-2.5 text-right font-mono text-slate-300 whitespace-nowrap align-middle">
                            ${row.unit_price.toLocaleString()}
                          </td>

                          {/* Column 4: 小計金額 */}
                          <td className="py-2.5 pl-2.5 pr-3.5 text-right font-mono whitespace-nowrap align-middle">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <span className="text-sm font-extrabold text-emerald-300">
                                ${row.amount.toLocaleString()}
                              </span>
                              <Pencil className="w-3 h-3 text-slate-600 group-hover:text-sky-400 transition shrink-0" />
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot className="border-t-2 border-slate-700/90 bg-slate-900/95">
                    <tr>
                      <td
                        colSpan={3}
                        className="py-2.5 px-3.5 text-right text-xs font-bold text-slate-300 whitespace-nowrap"
                      >
                        未稅總計（共 {enabledItems.length} 項）
                      </td>
                      <td className="py-2.5 pl-2.5 pr-3.5 text-right font-mono text-base font-extrabold text-emerald-300 whitespace-nowrap">
                        ${summary.self_total.toLocaleString()}
                      </td>
                    </tr>
                    <tr className="border-t border-slate-800/90 bg-slate-950/90">
                      <td
                        colSpan={3}
                        className="py-2.5 px-3.5 text-right text-xs font-extrabold text-sky-200 whitespace-nowrap"
                      >
                        含稅總計（5% 營業稅 ${summary.self_tax_5pct.toLocaleString()}）
                      </td>
                      <td className="py-2.5 pl-2.5 pr-3.5 text-right font-mono text-base font-extrabold text-white whitespace-nowrap">
                        ${summary.self_total_with_tax.toLocaleString()}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-slate-800 p-10 text-center text-sm text-slate-500">
              目前尚未啟用任何請款工項
            </div>
          )}
        </>
      )}

      {/* ================================================================ */}
      {/* SUB-TAB 2: 🧮 計算基礎 (Transparent Itemized Breakdown)          */}
      {/* ================================================================ */}
      {subTab === 'breakdown' && (
        <div className="space-y-3">
          {enabledItems.map((item, idx) => {
            const row = computedMap.get(item.id);
            if (!row) return null;
            const lines = buildItemBreakdownLines(item, computed);

            return (
              <div
                key={item.id}
                className="rounded-2xl border border-slate-800 bg-slate-900/90 overflow-hidden"
              >
                {/* Item Breakdown Header */}
                <div className="px-4 py-3 bg-slate-950/70 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0 flex-wrap">
                    <span className="w-6 h-6 rounded-lg bg-sky-500/15 border border-sky-500/35 text-sky-300 font-mono text-xs font-extrabold flex items-center justify-center shrink-0">
                      {idx + 1}
                    </span>
                    <h3 className="text-sm font-extrabold text-white">{item.name}</h3>
                    <span className="text-xs font-mono font-bold text-sky-300">
                      {row.raw_qty.toLocaleString()} {row.unit}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono text-base font-extrabold text-emerald-300">
                      ${row.amount.toLocaleString()}
                    </span>
                    <button
                      type="button"
                      onClick={() => openEditor(item)}
                      className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-sky-300 text-[11px] font-bold inline-flex items-center gap-1 transition"
                    >
                      <Pencil className="w-3 h-3" />
                      調整來源
                    </button>
                  </div>
                </div>

                {/* Source Lines */}
                <div className="divide-y divide-slate-800/60 px-4">
                  {lines.map((line, lIdx) => (
                    <div
                      key={`${item.id}_line_${lIdx}`}
                      className="py-2.5 flex items-start justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="font-semibold text-slate-200 flex items-center gap-1.5">
                          <span className="w-1.5 h-1.5 rounded-full bg-sky-400 shrink-0" />
                          <span>{line.label}</span>
                        </div>
                        {line.detail && (
                          <div className="text-[11px] text-slate-400 pl-3 leading-relaxed">
                            {line.detail}
                          </div>
                        )}
                      </div>
                      <span className="font-mono font-bold text-slate-100 shrink-0">
                        {line.valueText}
                      </span>
                    </div>
                  ))}
                </div>

                {/* Subtotal Formula Strip */}
                <div className="px-4 py-2.5 bg-slate-950/90 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-slate-400 font-mono">
                    小計：{row.raw_qty.toLocaleString()} {row.unit} × 損耗 {row.loss_factor.toFixed(2)} × $
                    {row.unit_price.toLocaleString()}/{row.unit}
                  </span>
                  <span className="font-mono font-extrabold text-emerald-300">
                    ＝ ${row.amount.toLocaleString()}
                  </span>
                </div>
              </div>
            );
          })}

          {/* Breakdown Grand Total Card */}
          <div className="rounded-2xl border border-emerald-500/40 bg-emerald-950/20 p-4 space-y-1.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-slate-300 font-semibold">全案未稅總計</span>
              <span className="font-mono text-base font-extrabold text-emerald-300">
                ${summary.self_total.toLocaleString()}
              </span>
            </div>
            <div className="flex items-center justify-between text-slate-400">
              <span>營業稅 (5%)</span>
              <span className="font-mono">${summary.self_tax_5pct.toLocaleString()}</span>
            </div>
            <div className="flex items-center justify-between pt-1.5 border-t border-emerald-500/25">
              <span className="text-white font-extrabold">含稅總計</span>
              <span className="font-mono text-lg font-extrabold text-white">
                ${summary.self_total_with_tax.toLocaleString()}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================ */}
      {/* BOTTOM EDIT DRAWER FOR SELECTED BILLING ITEM                      */}
      {/* ================================================================ */}
      {editingItem && draftPreview && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setEditingItem(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-xl rounded-t-3xl sm:rounded-2xl bg-slate-900 border-t sm:border border-slate-700 shadow-2xl max-h-[92vh] flex flex-col overflow-hidden"
          >
            {/* Drawer Header */}
            <div className="px-5 py-4 border-b border-slate-800 flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="text-[11px] text-sky-400 font-semibold">
                  {editingItem.category_group} · 現場即時試算編輯
                </div>
                <input
                  value={editingItem.name}
                  onChange={(e) =>
                    setEditingItem({ ...editingItem, name: e.target.value })
                  }
                  className="mt-0.5 w-full bg-transparent text-base font-extrabold text-white focus:outline-none focus:border-b focus:border-sky-400"
                />
              </div>
              <button
                type="button"
                onClick={() => setEditingItem(null)}
                className="p-2 rounded-xl bg-slate-800 text-slate-400 hover:text-white shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Live Preview Banner */}
            <div className="px-5 py-3 bg-slate-950/90 border-b border-slate-800 flex items-center justify-between gap-2">
              <div className="text-xs text-slate-400">
                實作數量：
                <strong className="text-white font-mono text-sm ml-1">
                  {draftPreview.effective_qty.toLocaleString()} {editingItem.unit}
                </strong>
                {editingItem.loss_factor !== 1 && (
                  <span className="ml-1.5 text-[11px] text-slate-500">
                    (淨量 {draftPreview.raw_qty} × {editingItem.loss_factor})
                  </span>
                )}
              </div>
              <div className="font-mono text-xl font-extrabold text-emerald-300">
                ${draftPreview.amount.toLocaleString()}
              </div>
            </div>

            {/* Drawer Scroll Body */}
            <div className="p-5 space-y-5 overflow-y-auto flex-1">
              {/* 1. Price, Loss Factor & Unit */}
              <div className="grid grid-cols-3 gap-2.5">
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-400">單價 ($)</label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={editingItem.unit_price}
                    onChange={(e) =>
                      setEditingItem({
                        ...editingItem,
                        unit_price: Math.max(0, Number(e.target.value) || 0),
                      })
                    }
                    className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm font-mono font-bold text-white focus:border-sky-400 focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-400">損耗係數</label>
                  <input
                    type="number"
                    min="0.1"
                    step="0.01"
                    value={editingItem.loss_factor}
                    onChange={(e) =>
                      setEditingItem({
                        ...editingItem,
                        loss_factor: Math.max(0.1, Number(e.target.value) || 1),
                      })
                    }
                    className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm font-mono font-bold text-white focus:border-sky-400 focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-400">單位</label>
                  <input
                    type="text"
                    value={editingItem.unit}
                    onChange={(e) => setEditingItem({ ...editingItem, unit: e.target.value })}
                    className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm font-bold text-white focus:border-sky-400 focus:outline-none"
                  />
                </div>
              </div>

              {/* 2. Simple Plain Note Input (Responsibility UI completely removed) */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-300">備註</label>
                <input
                  type="text"
                  value={editingItem.note}
                  onChange={(e) => setEditingItem({ ...editingItem, note: e.target.value })}
                  placeholder="輸入施工或報價備註（選填）..."
                  className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3.5 py-2 text-xs text-slate-100 placeholder:text-slate-600 focus:border-sky-400 focus:outline-none"
                />
              </div>

              {/* 3A. Chinese Source Checkboxes + Manual Override (replaces English mathjs input) */}
              {useChineseSourcesUI && (
                <div className="rounded-2xl bg-slate-950 border border-slate-800 p-3.5 space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-xs font-bold text-sky-300 flex items-center gap-1.5">
                      <Calculator className="w-3.5 h-3.5" />
                      資料來源勾選（中文）
                    </span>
                    <div className="inline-flex rounded-lg bg-slate-900 border border-slate-800 p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() =>
                          setEditingItem({
                            ...editingItem,
                            manual_qty_override: null,
                            source_keys: Array.isArray(editingItem.source_keys)
                              ? editingItem.source_keys
                              : inferSourceKeysFromItem(editingItem),
                          })
                        }
                        className={`px-2.5 py-1 rounded-md font-bold transition ${
                          editingItem.manual_qty_override == null
                            ? 'bg-sky-500 text-slate-950'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        勾選來源加總
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setEditingItem({
                            ...editingItem,
                            manual_qty_override: draftPreview.raw_qty,
                          })
                        }
                        className={`px-2.5 py-1 rounded-md font-bold transition ${
                          editingItem.manual_qty_override != null
                            ? 'bg-amber-400 text-slate-950'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        手動固定數量
                      </button>
                    </div>
                  </div>

                  {editingItem.manual_qty_override != null ? (
                    <div className="rounded-xl bg-slate-900 border border-amber-500/40 p-3 space-y-2">
                      <label className="text-xs text-amber-200 font-semibold block">
                        手動指定固定淨數量（{editingItem.unit}）
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="0.1"
                        value={editingItem.manual_qty_override}
                        onChange={(e) =>
                          setEditingItem({
                            ...editingItem,
                            manual_qty_override: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                        className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm font-mono font-bold text-white focus:border-amber-400 focus:outline-none"
                      />
                    </div>
                  ) : (
                    <>
                      <div className="space-y-3 max-h-64 overflow-y-auto pr-1">
                        {groupedSourceOptions.map((grp) => (
                          <div key={grp.title} className="space-y-1.5">
                            <div className="text-[11px] font-bold text-slate-400">
                              {grp.title}
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                              {grp.items.map((opt) => {
                                const selectedKeys = Array.isArray(editingItem.source_keys)
                                  ? editingItem.source_keys
                                  : inferSourceKeysFromItem(editingItem);
                                const checked = selectedKeys.includes(opt.key);
                                return (
                                  <label
                                    key={opt.key}
                                    className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl border cursor-pointer text-xs transition ${
                                      checked
                                        ? 'bg-sky-500/15 border-sky-400/70 text-sky-100 font-bold'
                                        : 'bg-slate-900/80 border-slate-800 text-slate-300 hover:border-slate-700'
                                    }`}
                                  >
                                    <span className="flex items-center gap-2 min-w-0">
                                      <input
                                        type="checkbox"
                                        checked={checked}
                                        onChange={() => toggleSourceKey(opt.key)}
                                        className="rounded border-slate-600 bg-slate-950 text-sky-500 shrink-0"
                                      />
                                      <span className="truncate">{opt.label}</span>
                                    </span>
                                    <span className="font-mono text-[11px] text-sky-300 shrink-0">
                                      ({opt.value.toLocaleString()}
                                      {opt.unit})
                                    </span>
                                  </label>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>

                      {/* Live Chinese Sum Formula Preview */}
                      <div className="rounded-xl bg-slate-900 border border-slate-800 px-3 py-2 text-[11px] text-slate-300 leading-relaxed">
                        <span className="text-slate-500 font-semibold mr-1.5">中文加總算式：</span>
                        {(() => {
                          const keys = Array.isArray(editingItem.source_keys)
                            ? editingItem.source_keys
                            : inferSourceKeysFromItem(editingItem);
                          if (keys.length === 0) {
                            return <span className="text-amber-300">尚未勾選任何來源（0）</span>;
                          }
                          return (
                            <>
                              {keys.map((k, idx) => {
                                const val = getBillingSourceValue(
                                  k,
                                  space_bases,
                                  computed.cad_metrics
                                );
                                return (
                                  <React.Fragment key={k}>
                                    {idx > 0 && <span className="text-sky-400 mx-1">＋</span>}
                                    <span>
                                      {getBillingSourceLabel(k)} ({val.toLocaleString()})
                                    </span>
                                  </React.Fragment>
                                );
                              })}
                              <span className="text-emerald-300 font-mono font-extrabold ml-1.5">
                                ＝ {draftPreview.raw_qty.toLocaleString()} {editingItem.unit}
                              </span>
                            </>
                          );
                        })()}
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* 3B. Exhaust Hood Configurator */}
              {editingItem.kind === 'exhaust_hood' && editingItem.exhaust_config && (
                <div className="rounded-2xl bg-slate-950 border border-sky-500/30 p-3.5 space-y-3">
                  <div className="text-xs font-bold text-sky-300">排煙罩配料勾選</div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {(
                      [
                        { key: 'toilet_exhaust', label: '廁所排氣', sub: `+${space_bases.total_baths} 處` },
                        { key: 'range_hood', label: '抽油煙機', sub: `+${space_bases.total_kitchens} 處` },
                        { key: 'water_heater', label: '熱水器強排', sub: `+${space_bases.total_units} 處` },
                      ] as const
                    ).map((opt) => {
                      const checked = editingItem.exhaust_config![opt.key];
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() =>
                            setEditingItem({
                              ...editingItem,
                              manual_qty_override: null,
                              exhaust_config: {
                                ...editingItem.exhaust_config!,
                                [opt.key]: !checked,
                              },
                            })
                          }
                          className={`p-2.5 rounded-xl border text-left transition ${
                            checked
                              ? 'bg-sky-500/15 border-sky-400 text-sky-200'
                              : 'bg-slate-900 border-slate-800 text-slate-500'
                          }`}
                        >
                          <div className="flex items-center justify-between text-xs font-bold">
                            <span>{opt.label}</span>
                            <span>{checked ? '✓' : '—'}</span>
                          </div>
                          <div className="text-[11px] opacity-80 mt-0.5">{opt.sub}</div>
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className="text-xs text-slate-300">1F 公設／店面補數</span>
                    <input
                      type="number"
                      value={editingItem.exhaust_config.floor1_extra}
                      onChange={(e) =>
                        setEditingItem({
                          ...editingItem,
                          manual_qty_override: null,
                          exhaust_config: {
                            ...editingItem.exhaust_config!,
                            floor1_extra: parseInt(e.target.value, 10) || 0,
                          },
                        })
                      }
                      className="w-24 text-center rounded-lg bg-slate-900 border border-slate-700 py-1.5 text-sm font-mono font-bold text-white"
                    />
                  </div>
                </div>
              )}

              {/* 3C. Sanitary Configurator */}
              {(editingItem.kind === 'toilet_base' || editingItem.kind === 'undermount_basin') &&
                editingItem.sanitary_config && (
                  <div className="rounded-2xl bg-slate-950 border border-cyan-500/30 p-3.5 space-y-3">
                    <div className="text-xs font-bold text-cyan-300">衛浴底座／下崁臉盆配料模式</div>
                    <div className="grid grid-cols-2 gap-2">
                      {(
                        [
                          { id: 'all_dry', label: '全乾式 (=總浴廁)', sub: `${space_bases.total_baths} 座` },
                          { id: 'master_only', label: '僅主浴 (=總戶數)', sub: `${space_bases.total_units} 座` },
                          { id: 'per_unit', label: '各戶自訂', sub: `× ${space_bases.standard_floors} 層` },
                          { id: 'manual', label: '手動輸入', sub: '直接填總數' },
                        ] as { id: SanitaryMode; label: string; sub: string }[]
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() =>
                            setEditingItem({
                              ...editingItem,
                              manual_qty_override: null,
                              sanitary_config: {
                                ...editingItem.sanitary_config!,
                                mode: m.id,
                              },
                            })
                          }
                          className={`p-2.5 rounded-xl border text-left transition ${
                            editingItem.sanitary_config!.mode === m.id
                              ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
                              : 'bg-slate-900 border-slate-800 text-slate-400'
                          }`}
                        >
                          <div className="text-xs font-bold">{m.label}</div>
                          <div className="text-[10px] opacity-75">{m.sub}</div>
                        </button>
                      ))}
                    </div>

                    {editingItem.sanitary_config.mode === 'per_unit' && (
                      <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5 pt-1">
                        {residentialUnits.map((u) => {
                          const val = editingItem.sanitary_config!.per_unit_counts?.[u] ?? 0;
                          return (
                            <div
                              key={u}
                              className="flex items-center justify-between rounded-lg bg-slate-900 border border-slate-800 px-2 py-1"
                            >
                              <span className="text-[11px] font-mono font-bold text-slate-300">{u}</span>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setEditingItem({
                                      ...editingItem,
                                      manual_qty_override: null,
                                      sanitary_config: {
                                        ...editingItem.sanitary_config!,
                                        per_unit_counts: {
                                          ...editingItem.sanitary_config!.per_unit_counts,
                                          [u]: Math.max(0, val - 1),
                                        },
                                      },
                                    })
                                  }
                                  className="w-5 h-5 rounded bg-slate-800 text-xs text-slate-300"
                                >
                                  -
                                </button>
                                <span className="text-[11px] font-mono w-4 text-center text-white font-bold">
                                  {val}
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setEditingItem({
                                      ...editingItem,
                                      manual_qty_override: null,
                                      sanitary_config: {
                                        ...editingItem.sanitary_config!,
                                        per_unit_counts: {
                                          ...editingItem.sanitary_config!.per_unit_counts,
                                          [u]: val + 1,
                                        },
                                      },
                                    })
                                  }
                                  className="w-5 h-5 rounded bg-slate-800 text-xs text-slate-300"
                                >
                                  +
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {editingItem.sanitary_config.mode === 'manual' && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs text-slate-300">手動總數量</span>
                        <input
                          type="number"
                          min="0"
                          value={editingItem.sanitary_config.manual_qty}
                          onChange={(e) =>
                            setEditingItem({
                              ...editingItem,
                              manual_qty_override: null,
                              sanitary_config: {
                                ...editingItem.sanitary_config!,
                                manual_qty: Math.max(0, Number(e.target.value) || 0),
                              },
                            })
                          }
                          className="w-28 text-center rounded-lg bg-slate-900 border border-slate-700 py-1.5 text-sm font-mono font-bold text-white"
                        />
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-800">
                      <span className="text-xs text-slate-300">1F 公廁增減數</span>
                      <input
                        type="number"
                        value={editingItem.sanitary_config.floor1_delta}
                        onChange={(e) =>
                          setEditingItem({
                            ...editingItem,
                            manual_qty_override: null,
                            sanitary_config: {
                              ...editingItem.sanitary_config!,
                              floor1_delta: parseInt(e.target.value, 10) || 0,
                            },
                          })
                        }
                        className="w-24 text-center rounded-lg bg-slate-900 border border-slate-700 py-1.5 text-sm font-mono font-bold text-white"
                      />
                    </div>
                  </div>
                )}

              {/* 3D. Block Link Mode Configurator */}
              {editingItem.kind === 'block' && editingItem.link_mode !== 'formula' && (
                <div className="rounded-2xl bg-slate-950 border border-slate-800 p-3.5 space-y-3">
                  <div className="text-xs font-bold text-slate-200">數量連動方式</div>
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={editingItem.link_mode || 'manual'}
                      onChange={(e) =>
                        setEditingItem({
                          ...editingItem,
                          manual_qty_override: null,
                          link_mode: e.target.value as BlockLinkMode,
                        })
                      }
                      className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-slate-100"
                    >
                      <option value="manual">手動固定數量</option>
                      <option value="per_unit">連動總戶數 ({space_bases.total_units})</option>
                      <option value="per_bath">連動總浴廁數 ({space_bases.total_baths})</option>
                      <option value="per_kitchen">連動總廚房數 ({space_bases.total_kitchens})</option>
                      <option value="per_floor">
                        連動總樓層數 ({computed.cad_metrics.active_floors_total_mult})
                      </option>
                      <option value="formula">自訂中文來源勾選</option>
                    </select>

                    {editingItem.link_mode === 'manual' ? (
                      <input
                        type="number"
                        step="0.5"
                        min="0"
                        value={editingItem.manual_qty ?? 0}
                        onChange={(e) =>
                          setEditingItem({
                            ...editingItem,
                            manual_qty_override: null,
                            manual_qty: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                        placeholder="手動數量"
                        className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs font-mono font-bold text-white"
                      />
                    ) : (
                      <input
                        type="number"
                        step="0.1"
                        min="0"
                        value={editingItem.base_multiplier ?? 1}
                        onChange={(e) =>
                          setEditingItem({
                            ...editingItem,
                            manual_qty_override: null,
                            base_multiplier: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                        placeholder="倍率"
                        className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs font-mono font-bold text-white"
                      />
                    )}
                  </div>
                </div>
              )}

              {/* Disable / Delete actions */}
              <div className="flex items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    onUpdateBillingItem({ ...editingItem, enabled: false }, false);
                    setEditingItem(null);
                  }}
                  className="text-xs text-slate-400 hover:text-amber-300 transition"
                >
                  停用此工項（暫不計入報價）
                </button>
                {editingItem.kind === 'block' && (
                  <button
                    type="button"
                    onClick={() => {
                      onDeleteBillingItem(editingItem.id);
                      setEditingItem(null);
                    }}
                    className="inline-flex items-center gap-1.5 text-xs text-rose-400 hover:text-rose-300"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    永久移除此積木
                  </button>
                )}
              </div>
            </div>

            {/* Bottom Dual Action Buttons */}
            <div className="p-4 border-t border-slate-800 bg-slate-950/95 grid grid-cols-1 sm:grid-cols-2 gap-2.5 safe-bottom">
              <button
                type="button"
                onClick={() => {
                  onUpdateBillingItem(editingItem, false);
                  setEditingItem(null);
                }}
                className="py-3 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 font-bold text-xs flex items-center justify-center gap-1.5 transition"
              >
                <Check className="w-4 h-4 text-sky-400" />
                套用變更（暫存）
              </button>
              <button
                type="button"
                disabled={isSavingCloud}
                onClick={() => {
                  onUpdateBillingItem(editingItem, true);
                  setEditingItem(null);
                }}
                className="py-3 px-4 rounded-xl bg-gradient-to-r from-sky-500 to-cyan-400 hover:from-sky-400 hover:to-cyan-300 disabled:opacity-50 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-1.5 shadow-lg shadow-sky-950/50 transition"
              >
                <Zap className="w-4 h-4" />
                ⚡ 直接儲存並同步試算表
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================ */}
      {/* CLOUD BUILDER TEMPLATES DRAWER (📁 雲端建商範本)                  */}
      {/* ================================================================ */}
      {showTemplatesDrawer && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setShowTemplatesDrawer(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-xl rounded-t-3xl sm:rounded-2xl bg-slate-900 border border-slate-700 max-h-[90vh] flex flex-col overflow-hidden shadow-2xl"
          >
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <FolderKanban className="w-4 h-4 text-violet-400" />
                  雲端建商範本（跨手機／平板共享）
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  一鍵套用建商專屬單價、開關與配料組合
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={isSyncingTemplates}
                  onClick={() => void onRefreshTemplates()}
                  className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300"
                  title="從雲端重新同步範本"
                >
                  <RefreshCw className={`w-4 h-4 ${isSyncingTemplates ? 'animate-spin' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={() => setShowTemplatesDrawer(false)}
                  className="p-2 rounded-xl bg-slate-800 text-slate-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-4 space-y-4 overflow-y-auto flex-1 safe-bottom">
              {/* Save Current Project as Template */}
              <form
                onSubmit={handleSaveTemplateSubmit}
                className="rounded-2xl bg-slate-950 border border-violet-500/35 p-3.5 space-y-2.5"
              >
                <div className="text-xs font-bold text-violet-300 flex items-center gap-1.5">
                  <CloudUpload className="w-3.5 h-3.5" />
                  將目前單價與配料儲存為新雲端範本
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    required
                    value={tplName}
                    onChange={(e) => setTplName(e.target.value)}
                    placeholder="範本名稱（如：櫻花標準包）"
                    className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white"
                  />
                  <input
                    value={tplDesc}
                    onChange={(e) => setTplDesc(e.target.value)}
                    placeholder="簡短說明（選填）"
                    className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white"
                  />
                </div>
                <button
                  type="submit"
                  disabled={savingTpl}
                  className="w-full py-2 rounded-xl bg-violet-500 hover:bg-violet-400 disabled:opacity-50 text-slate-950 font-extrabold text-xs transition"
                >
                  {savingTpl ? '同步儲存中...' : '儲存至雲端建商範本'}
                </button>
              </form>

              {/* Templates List */}
              <div className="space-y-2">
                {templates.map((tpl) => (
                  <div
                    key={tpl.id}
                    className="rounded-xl bg-slate-950 border border-slate-800 p-3.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-sm font-bold text-white flex items-center gap-1.5">
                        <BookmarkCheck className="w-4 h-4 text-violet-400 shrink-0" />
                        <span className="truncate">{tpl.name}</span>
                      </div>
                      <p className="text-[11px] text-slate-400">{tpl.description}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onApplyTemplate(tpl);
                        setShowTemplatesDrawer(false);
                      }}
                      className="shrink-0 px-3.5 py-2 rounded-xl bg-violet-500/20 hover:bg-violet-500/30 border border-violet-500/40 text-violet-200 text-xs font-bold transition"
                    >
                      套用
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
