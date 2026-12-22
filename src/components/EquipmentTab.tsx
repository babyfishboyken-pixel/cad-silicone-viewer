import React, { useMemo, useState } from 'react';
import {
  Blocks,
  ChevronDown,
  ChevronUp,
  Minus,
  Plus,
  RotateCcw,
  Sliders,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import type {
  BillingItemConfig,
  BlockDefinition,
  BlockLinkMode,
  ComputedProjectResult,
  SanitaryMode,
  SpaceBaseOverrides,
} from '../types/project';
import { evaluateBillingItem } from '../utils/calcEngine';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';
import { BUILTIN_BLOCKS, createBlockBillingItem } from '../utils/demoData';
import { isPublicUnit } from '../utils/geometry';

interface EquipmentTabProps {
  billingItems: BillingItemConfig[];
  computed: ComputedProjectResult;
  unitsList: string[];
  spaceBaseOverrides: SpaceBaseOverrides;
  customBlocks: BlockDefinition[];
  onUpdateSpaceBaseOverrides: (overrides: SpaceBaseOverrides) => void;
  onUpdateBillingItem: (item: BillingItemConfig, saveCloudImmediately?: boolean) => void;
  onAddBillingItem: (item: BillingItemConfig) => void;
  onDeleteBillingItem: (itemId: string) => void;
  onCreateCustomBlock: (block: BlockDefinition) => Promise<void>;
}

export const EquipmentTab: React.FC<EquipmentTabProps> = ({
  billingItems,
  computed,
  unitsList,
  spaceBaseOverrides,
  customBlocks,
  onUpdateSpaceBaseOverrides,
  onUpdateBillingItem,
  onAddBillingItem,
  onDeleteBillingItem,
  onCreateCustomBlock,
}) => {
  const [basesExpanded, setBasesExpanded] = useState(true);
  const [expandedItemId, setExpandedItemId] = useState<string | null>(null);
  const [showLibraryDrawer, setShowLibraryDrawer] = useState(false);
  const [pendingDeleteItem, setPendingDeleteItem] = useState<{
    item: BillingItemConfig;
    qty: number;
    amount: number;
  } | null>(null);

  // Custom new equipment item form
  const [showNewForm, setShowNewForm] = useState(false);
  const [nbName, setNbName] = useState('');
  const [nbUnit, setNbUnit] = useState('座');
  const [nbPrice, setNbPrice] = useState('350');
  const [nbLinkMode, setNbLinkMode] = useState<BlockLinkMode>('per_bath');
  const [nbMult, setNbMult] = useState('1');
  const [nbNote, setNbNote] = useState('');

  const { space_bases, cad_metrics, formula_scope } = computed;

  const residentialUnits = useMemo(
    () => unitsList.filter((u) => !isPublicUnit(u)),
    [unitsList]
  );

  // All non-CAD (non-door/window) equipment & other items
  const equipmentItems = useMemo(
    () => billingItems.filter((item) => !item.kind.startsWith('cad_')),
    [billingItems]
  );

  const enabledCount = equipmentItems.filter((i) => i.enabled).length;
  const equipmentSubtotal = useMemo(() => {
    return equipmentItems
      .filter((i) => i.enabled)
      .reduce((sum, item) => {
        const res = evaluateBillingItem(item, space_bases, formula_scope, cad_metrics);
        return sum + res.amount;
      }, 0);
  }, [equipmentItems, space_bases, formula_scope, cad_metrics]);

  const allLibraryBlocks = useMemo(
    () => [...BUILTIN_BLOCKS, ...customBlocks],
    [customBlocks]
  );

  const existingIds = useMemo(
    () => new Set(billingItems.map((i) => i.id)),
    [billingItems]
  );

  const hasAnyOverride = Object.values(spaceBaseOverrides).some((v) => v != null);

  const handleCreateCustomEquipment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nbName.trim()) return;
    const newBlock: BlockDefinition = {
      id: `custom_${Date.now()}`,
      name: nbName.trim(),
      unit: nbUnit.trim() || '式',
      default_price: Math.max(0, Number(nbPrice) || 0),
      default_loss_factor: 1.0,
      link_mode: nbLinkMode,
      base_multiplier: Math.max(0.1, Number(nbMult) || 1),
      manual_qty: nbLinkMode === 'manual' ? Math.max(0, Number(nbMult) || 0) : 0,
      default_responsibility: 'self',
      default_note: nbNote.trim() || '自訂設備品項',
      is_custom: true,
    };
    await onCreateCustomBlock(newBlock);
    onAddBillingItem(createBlockBillingItem(newBlock));
    setNbName('');
    setNbNote('');
    setShowNewForm(false);
    setShowLibraryDrawer(false);
  };

  return (
    <div className="space-y-4 pb-6">
      {/* Header Summary */}
      <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-100 flex items-center gap-2">
            <Wrench className="w-4 h-4 text-sky-400" />
            設備與其他（非門窗品項）
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            集中管理馬桶底座、下崁臉盆、排煙罩、浴缸、淋浴門檻、陰角矽利康等非門窗工項與空間基數
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs">
            <span className="text-slate-400">已啟用 </span>
            <strong className="text-emerald-400">{enabledCount}</strong>
            <span className="text-slate-500"> / {equipmentItems.length} 項</span>
          </div>
          <div className="px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs">
            <span className="text-slate-400">小計 </span>
            <strong className="font-mono text-emerald-300">
              ${equipmentSubtotal.toLocaleString()}
            </strong>
          </div>
          <button
            type="button"
            onClick={() => setShowLibraryDrawer(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-extrabold transition"
          >
            <Plus className="w-4 h-4" />
            新增設備／積木品項
          </button>
        </div>
      </div>

      {/* Space Bases Section (總戶數 / 總浴廁 / 總廚房 / 標準層數) */}
      <div className="rounded-2xl bg-slate-900/90 border border-slate-800 overflow-hidden">
        <button
          type="button"
          onClick={() => setBasesExpanded((v) => !v)}
          className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left hover:bg-slate-800/40 transition"
        >
          <div className="flex items-center gap-2 flex-wrap text-xs">
            <span className="font-bold text-slate-200 flex items-center gap-1.5">
              <Sliders className="w-3.5 h-3.5 text-sky-400" />
              全案空間基數
            </span>
            <span className="px-2 py-0.5 rounded-lg bg-slate-950 border border-slate-800 text-slate-200">
              標準層 <strong className="text-sky-300 font-mono">{space_bases.standard_floors}</strong>
            </span>
            <span className="px-2 py-0.5 rounded-lg bg-slate-950 border border-slate-800 text-slate-200">
              總戶數 <strong className="text-sky-300 font-mono">{space_bases.total_units}</strong>
            </span>
            <span className="px-2 py-0.5 rounded-lg bg-slate-950 border border-slate-800 text-slate-200">
              總浴廁 <strong className="text-cyan-300 font-mono">{space_bases.total_baths}</strong>
            </span>
            <span className="px-2 py-0.5 rounded-lg bg-slate-950 border border-slate-800 text-slate-200">
              總廚房 <strong className="text-emerald-300 font-mono">{space_bases.total_kitchens}</strong>
            </span>
            {hasAnyOverride && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 font-bold">
                已手動覆寫
              </span>
            )}
          </div>
          {basesExpanded ? (
            <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
          )}
        </button>

        {basesExpanded && (
          <div className="px-4 pb-4 pt-2 border-t border-slate-800 bg-slate-950/60 space-y-3">
            <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
              <span>可直接手動覆寫基數，留空則依標準層與非標準層自動計算</span>
              {hasAnyOverride && (
                <button
                  type="button"
                  onClick={() => onUpdateSpaceBaseOverrides({})}
                  className="inline-flex items-center gap-1 text-sky-400 hover:underline shrink-0"
                >
                  <RotateCcw className="w-3 h-3" />
                  還原自動
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {(
                [
                  {
                    key: 'standard_floors',
                    label: '標準層數',
                    auto: space_bases.auto_values.standard_floors,
                    cur: space_bases.standard_floors,
                  },
                  {
                    key: 'total_units',
                    label: '總戶數',
                    auto: space_bases.auto_values.total_units,
                    cur: space_bases.total_units,
                  },
                  {
                    key: 'total_baths',
                    label: '總浴廁數',
                    auto: space_bases.auto_values.total_baths,
                    cur: space_bases.total_baths,
                  },
                  {
                    key: 'total_kitchens',
                    label: '總廚房數',
                    auto: space_bases.auto_values.total_kitchens,
                    cur: space_bases.total_kitchens,
                  },
                ] as const
              ).map((field) => {
                const overridden = spaceBaseOverrides[field.key] != null;
                return (
                  <div
                    key={field.key}
                    className={`rounded-xl p-2.5 border ${
                      overridden
                        ? 'bg-amber-500/10 border-amber-500/40'
                        : 'bg-slate-900 border-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
                      <span>{field.label}</span>
                      <span className="text-[10px] text-slate-500">自動:{field.auto}</span>
                    </div>
                    <input
                      type="number"
                      min="0"
                      value={overridden ? String(spaceBaseOverrides[field.key]) : ''}
                      placeholder={String(field.cur)}
                      onChange={(e) => {
                        const raw = e.target.value;
                        onUpdateSpaceBaseOverrides({
                          ...spaceBaseOverrides,
                          [field.key]: raw === '' ? null : Math.max(0, parseInt(raw, 10) || 0),
                        });
                      }}
                      className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-sm font-mono font-bold text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
                    />
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Equipment & Non-Window Items — High-Density Matrix Table */}
      <div className="rounded-2xl border border-slate-800 bg-slate-950/80 overflow-hidden shadow-lg shadow-slate-950/30">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="bg-slate-900/95 text-[11px] text-slate-400 border-b border-slate-800 whitespace-nowrap">
                <th className="py-2.5 pl-3 pr-2 text-center font-bold text-slate-300 w-14">
                  啟用
                </th>
                <th className="py-2.5 px-2 text-left font-bold text-slate-200 min-w-[148px] sm:min-w-[220px]">
                  品項名稱 / 基準
                </th>
                <th className="py-2.5 px-2 text-center font-semibold text-slate-300">
                  數量調整
                </th>
                <th className="py-2.5 pl-2 pr-3 text-right font-semibold text-slate-300">
                  單位 / 操作
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/75">
              {equipmentItems.map((item) => {
                const preview = evaluateBillingItem(item, space_bases, formula_scope, cad_metrics);
                const isExpanded = expandedItemId === item.id;
                const isManualOverride = item.manual_qty_override != null;

                const basisLabel = isManualOverride
                  ? '手動指定'
                  : item.kind === 'exhaust_hood'
                    ? '排煙罩配料'
                    : item.kind === 'toilet_base' || item.kind === 'undermount_basin'
                      ? item.sanitary_config?.mode === 'all_dry'
                        ? '依總浴廁數'
                        : item.sanitary_config?.mode === 'master_only'
                          ? '依總戶數'
                          : item.sanitary_config?.mode === 'per_unit'
                            ? '各戶自訂'
                            : '手動指定'
                      : item.link_mode === 'per_bath'
                        ? '依總浴廁數'
                        : item.link_mode === 'per_unit'
                          ? '依總戶數'
                          : item.link_mode === 'per_kitchen'
                            ? '依總廚房數'
                            : item.link_mode === 'per_floor'
                              ? '依總樓層數'
                              : '手動指定';

                return (
                  <React.Fragment key={item.id}>
                    <tr
                      className={`transition ${
                        !item.enabled
                          ? 'opacity-45 bg-slate-950/40'
                          : isExpanded
                            ? 'bg-sky-500/10'
                            : 'hover:bg-slate-900/70'
                      }`}
                    >
                      {/* Col 1: 啟用 Toggle */}
                      <td className="py-2.5 pl-3 pr-2 text-center align-middle">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={item.enabled}
                          aria-label={`啟用或停用 ${item.name}`}
                          onClick={() => onUpdateBillingItem({ ...item, enabled: !item.enabled })}
                          className={`mx-auto w-10 h-5.5 rounded-full p-0.5 transition flex items-center ${
                            item.enabled ? 'bg-sky-500 justify-end' : 'bg-slate-700 justify-start'
                          }`}
                        >
                          <span className="w-4.5 h-4.5 rounded-full bg-white shadow block" />
                        </button>
                      </td>

                      {/* Col 2: 品項名稱 / 基準 */}
                      <td className="py-2.5 px-2 align-middle">
                        <button
                          type="button"
                          onClick={() => setExpandedItemId(isExpanded ? null : item.id)}
                          className="text-left group space-y-0.5 max-w-[180px] sm:max-w-[290px]"
                        >
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-bold text-slate-100 group-hover:text-sky-300 transition leading-snug">
                              {item.name}
                            </span>
                            {isManualOverride && (
                              <span className="text-[9.5px] font-bold px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40 whitespace-nowrap">
                                手動覆寫
                              </span>
                            )}
                          </div>
                          <div className="text-[10.5px] text-slate-400 flex items-center gap-1.5 flex-wrap">
                            <span className="px-1.5 py-0.2 rounded bg-slate-900 border border-slate-800 text-slate-300">
                              {basisLabel}
                            </span>
                            <span className="font-mono text-slate-400">
                              ${item.unit_price.toLocaleString()}
                            </span>
                            <span className="text-slate-600">·</span>
                            <span
                              className={`font-mono font-bold ${
                                item.enabled ? 'text-emerald-300' : 'text-slate-500'
                              }`}
                            >
                              ${preview.amount.toLocaleString()}
                            </span>
                          </div>
                        </button>
                      </td>

                      {/* Col 3: 數量調整 (- [input] +) */}
                      <td className="py-2.5 px-2 text-center align-middle whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <div className="inline-flex items-center rounded-lg bg-slate-900 border border-slate-700/90 overflow-hidden">
                            <button
                              type="button"
                              aria-label={`減少 ${item.name} 數量`}
                              onClick={() => {
                                const next = Math.max(0, Math.round(preview.raw_qty) - 1);
                                onUpdateBillingItem({ ...item, manual_qty_override: next });
                              }}
                              className="w-7 h-7 flex items-center justify-center text-slate-300 hover:bg-slate-800"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <input
                              type="number"
                              min="0"
                              step="1"
                              aria-label={`${item.name} 數量輸入`}
                              value={isManualOverride ? item.manual_qty_override ?? 0 : preview.raw_qty}
                              onChange={(e) => {
                                const raw = e.target.value;
                                if (raw === '') {
                                  onUpdateBillingItem({ ...item, manual_qty_override: null });
                                } else {
                                  onUpdateBillingItem({
                                    ...item,
                                    manual_qty_override: Math.max(0, Number(raw) || 0),
                                  });
                                }
                              }}
                              className="w-14 h-7 text-center bg-transparent text-xs font-mono font-bold text-white focus:outline-none"
                            />
                            <button
                              type="button"
                              aria-label={`增加 ${item.name} 數量`}
                              onClick={() => {
                                const next = Math.round(preview.raw_qty) + 1;
                                onUpdateBillingItem({ ...item, manual_qty_override: next });
                              }}
                              className="w-7 h-7 flex items-center justify-center text-slate-300 hover:bg-slate-800"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                          {isManualOverride && (
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateBillingItem({ ...item, manual_qty_override: null })
                              }
                              title="還原自動連動計算"
                              aria-label={`還原 ${item.name} 自動數量`}
                              className="p-1.5 rounded-lg bg-amber-500/15 text-amber-300 hover:bg-amber-500/25"
                            >
                              <RotateCcw className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </td>

                      {/* Col 4: 單位 / 操作 */}
                      <td className="py-2.5 pl-2 pr-3 text-right align-middle whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <span className="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800 text-[11px] font-semibold text-slate-300">
                            {item.unit}
                          </span>
                          <button
                            type="button"
                            onClick={() => setExpandedItemId(isExpanded ? null : item.id)}
                            aria-label={`展開或收合 ${item.name} 細項`}
                            className={`p-1.5 rounded-lg border text-[11px] transition ${
                              isExpanded
                                ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                                : 'bg-slate-900 hover:bg-slate-800 border-slate-700 text-sky-300'
                            }`}
                            title={isExpanded ? '收合配料與單價' : '展開配料與單價'}
                          >
                            {isExpanded ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                          </button>
                          {item.kind === 'block' && (
                            <button
                              type="button"
                              onClick={() =>
                                setPendingDeleteItem({
                                  item,
                                  qty: preview.raw_qty,
                                  amount: preview.amount,
                                })
                              }
                              aria-label={`刪除 ${item.name}`}
                              className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/30 transition"
                              title="移除此設備品項"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>

                    {/* Expanded Configuration Row Inline */}
                    {isExpanded && (
                      <tr className="bg-slate-900/95">
                        <td colSpan={4} className="px-3.5 py-3.5">
                          <div className="space-y-3">
                  <div className="grid grid-cols-3 gap-2">
                    <div className="space-y-1">
                      <label className="text-[11px] text-slate-400">單價 ($)</label>
                      <input
                        type="number"
                        min="0"
                        value={item.unit_price}
                        onChange={(e) =>
                          onUpdateBillingItem({
                            ...item,
                            unit_price: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                        className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-xs font-mono font-bold text-white"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] text-slate-400">損耗係數</label>
                      <input
                        type="number"
                        min="0.1"
                        step="0.01"
                        value={item.loss_factor}
                        onChange={(e) =>
                          onUpdateBillingItem({
                            ...item,
                            loss_factor: Math.max(0.1, Number(e.target.value) || 1),
                          })
                        }
                        className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-xs font-mono font-bold text-white"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] text-slate-400">單位</label>
                      <input
                        type="text"
                        value={item.unit}
                        onChange={(e) =>
                          onUpdateBillingItem({ ...item, unit: e.target.value })
                        }
                        className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-xs font-bold text-white"
                      />
                    </div>
                  </div>

                  {/* Exhaust Hood Config */}
                  {item.kind === 'exhaust_hood' && item.exhaust_config && (
                    <div className="space-y-2.5 rounded-xl bg-slate-900/90 border border-slate-800 p-3">
                      <div className="text-[11px] font-bold text-sky-300">排煙罩勾選項目</div>
                      <div className="grid grid-cols-3 gap-1.5">
                        {(
                          [
                            { key: 'toilet_exhaust', label: '廁所排氣', sub: `${space_bases.total_baths} 處` },
                            { key: 'range_hood', label: '抽油煙機', sub: `${space_bases.total_kitchens} 處` },
                            { key: 'water_heater', label: '熱水器強排', sub: `${space_bases.total_units} 處` },
                          ] as const
                        ).map((opt) => {
                          const checked = item.exhaust_config![opt.key];
                          return (
                            <button
                              key={opt.key}
                              type="button"
                              onClick={() =>
                                onUpdateBillingItem({
                                  ...item,
                                  manual_qty_override: null,
                                  exhaust_config: {
                                    ...item.exhaust_config!,
                                    [opt.key]: !checked,
                                  },
                                })
                              }
                              className={`p-2 rounded-lg border text-left text-[11px] transition ${
                                checked
                                  ? 'bg-sky-500/15 border-sky-400 text-sky-200 font-bold'
                                  : 'bg-slate-950 border-slate-800 text-slate-500'
                              }`}
                            >
                              <div>{opt.label}</div>
                              <div className="text-[10px] opacity-80">{opt.sub}</div>
                            </button>
                          );
                        })}
                      </div>
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-400">1F 公設／店面補數</span>
                        <input
                          type="number"
                          value={item.exhaust_config.floor1_extra}
                          onChange={(e) =>
                            onUpdateBillingItem({
                              ...item,
                              manual_qty_override: null,
                              exhaust_config: {
                                ...item.exhaust_config!,
                                floor1_extra: parseInt(e.target.value, 10) || 0,
                              },
                            })
                          }
                          className="w-20 text-center rounded-lg bg-slate-950 border border-slate-700 py-1 font-mono font-bold text-white"
                        />
                      </div>
                    </div>
                  )}

                  {/* Sanitary (Toilet / Undermount Basin) Config */}
                  {(item.kind === 'toilet_base' || item.kind === 'undermount_basin') &&
                    item.sanitary_config && (
                      <div className="space-y-2.5 rounded-xl bg-slate-900/90 border border-slate-800 p-3">
                        <div className="text-[11px] font-bold text-cyan-300">衛浴配料模式</div>
                        <div className="grid grid-cols-2 gap-1.5">
                          {(
                            [
                              { id: 'all_dry', label: `全乾式 (=總浴廁 ${space_bases.total_baths})` },
                              { id: 'master_only', label: `僅主浴 (=總戶數 ${space_bases.total_units})` },
                              { id: 'per_unit', label: '各戶自訂' },
                              { id: 'manual', label: '手動總數' },
                            ] as { id: SanitaryMode; label: string }[]
                          ).map((m) => (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() =>
                                onUpdateBillingItem({
                                  ...item,
                                  manual_qty_override: null,
                                  sanitary_config: {
                                    ...item.sanitary_config!,
                                    mode: m.id,
                                  },
                                })
                              }
                              className={`py-1.5 px-2 rounded-lg border text-[11px] font-semibold transition ${
                                item.sanitary_config!.mode === m.id
                                  ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200 font-bold'
                                  : 'bg-slate-950 border-slate-800 text-slate-400'
                              }`}
                            >
                              {m.label}
                            </button>
                          ))}
                        </div>

                        {item.sanitary_config.mode === 'per_unit' && (
                          <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5 pt-1">
                            {residentialUnits.map((u) => {
                              const val = item.sanitary_config!.per_unit_counts?.[u] ?? 0;
                              return (
                                <div
                                  key={u}
                                  className="flex items-center justify-between rounded-lg bg-slate-950 border border-slate-800 px-2 py-1 text-[11px]"
                                >
                                  <span className="font-mono font-bold text-slate-300">{u}</span>
                                  <div className="flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onUpdateBillingItem({
                                          ...item,
                                          manual_qty_override: null,
                                          sanitary_config: {
                                            ...item.sanitary_config!,
                                            per_unit_counts: {
                                              ...item.sanitary_config!.per_unit_counts,
                                              [u]: Math.max(0, val - 1),
                                            },
                                          },
                                        })
                                      }
                                      className="w-5 h-5 rounded bg-slate-800 text-slate-300"
                                    >
                                      -
                                    </button>
                                    <span className="font-mono w-4 text-center text-white font-bold">
                                      {val}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onUpdateBillingItem({
                                          ...item,
                                          manual_qty_override: null,
                                          sanitary_config: {
                                            ...item.sanitary_config!,
                                            per_unit_counts: {
                                              ...item.sanitary_config!.per_unit_counts,
                                              [u]: val + 1,
                                            },
                                          },
                                        })
                                      }
                                      className="w-5 h-5 rounded bg-slate-800 text-slate-300"
                                    >
                                      +
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {item.sanitary_config.mode === 'manual' && (
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-slate-400">手動總數量</span>
                            <input
                              type="number"
                              min="0"
                              value={item.sanitary_config.manual_qty}
                              onChange={(e) =>
                                onUpdateBillingItem({
                                  ...item,
                                  manual_qty_override: null,
                                  sanitary_config: {
                                    ...item.sanitary_config!,
                                    manual_qty: Math.max(0, Number(e.target.value) || 0),
                                  },
                                })
                              }
                              className="w-24 text-center rounded-lg bg-slate-950 border border-slate-700 py-1 font-mono font-bold text-white"
                            />
                          </div>
                        )}

                        <div className="flex items-center justify-between text-xs">
                          <span className="text-slate-400">1F 公廁增減數</span>
                          <input
                            type="number"
                            value={item.sanitary_config.floor1_delta}
                            onChange={(e) =>
                              onUpdateBillingItem({
                                ...item,
                                manual_qty_override: null,
                                sanitary_config: {
                                  ...item.sanitary_config!,
                                  floor1_delta: parseInt(e.target.value, 10) || 0,
                                },
                              })
                            }
                            className="w-20 text-center rounded-lg bg-slate-950 border border-slate-700 py-1 font-mono font-bold text-white"
                          />
                        </div>
                      </div>
                    )}

                  {/* Modular Block Link Mode Config */}
                  {item.kind === 'block' && (
                    <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-900/90 border border-slate-800 p-3">
                      <select
                        value={item.link_mode || 'manual'}
                        onChange={(e) =>
                          onUpdateBillingItem({
                            ...item,
                            manual_qty_override: null,
                            link_mode: e.target.value as BlockLinkMode,
                          })
                        }
                        className="rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-slate-100"
                      >
                        <option value="per_bath">連動總浴廁 ({space_bases.total_baths})</option>
                        <option value="per_unit">連動總戶數 ({space_bases.total_units})</option>
                        <option value="per_kitchen">連動總廚房 ({space_bases.total_kitchens})</option>
                        <option value="per_floor">
                          連動總樓層 ({cad_metrics.active_floors_total_mult})
                        </option>
                        <option value="manual">手動固定數量</option>
                      </select>

                      {item.link_mode === 'manual' ? (
                        <input
                          type="number"
                          min="0"
                          step="1"
                          value={item.manual_qty ?? 0}
                          onChange={(e) =>
                            onUpdateBillingItem({
                              ...item,
                              manual_qty_override: null,
                              manual_qty: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          placeholder="固定數量"
                          className="rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs font-mono font-bold text-white"
                        />
                      ) : (
                        <input
                          type="number"
                          min="0"
                          step="0.1"
                          value={item.base_multiplier ?? 1}
                          onChange={(e) =>
                            onUpdateBillingItem({
                              ...item,
                              manual_qty_override: null,
                              base_multiplier: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          placeholder="倍率"
                          className="rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs font-mono font-bold text-white"
                        />
                      )}
                    </div>
                  )}

                  {/* Simple Note Input */}
                  <input
                    type="text"
                    value={item.note}
                    onChange={(e) => onUpdateBillingItem({ ...item, note: e.target.value })}
                    placeholder="輸入施工備註（選填）..."
                    className="w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-600 focus:border-sky-400 focus:outline-none"
                  />
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Equipment & Blocks Library Drawer */}
      {showLibraryDrawer && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setShowLibraryDrawer(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-xl rounded-t-3xl sm:rounded-2xl bg-slate-900 border border-slate-700 max-h-[90vh] flex flex-col overflow-hidden shadow-2xl"
          >
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <Blocks className="w-4 h-4 text-sky-400" />
                  新增設備與其他工項
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  從常用衛浴／設備積木庫一鍵加入，或建立自訂品項（同步雲端積木庫）
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowLibraryDrawer(false)}
                className="p-2 rounded-xl bg-slate-800 text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3 overflow-y-auto flex-1 safe-bottom">
              <button
                type="button"
                onClick={() => setShowNewForm((v) => !v)}
                className="w-full py-2.5 px-4 rounded-xl border border-dashed border-sky-500/50 bg-sky-500/10 hover:bg-sky-500/15 text-sky-300 text-xs font-bold flex items-center justify-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                {showNewForm ? '收合自訂品項表單' : '建立自訂設備品項（同步至雲端積木庫）'}
              </button>

              {showNewForm && (
                <form
                  onSubmit={handleCreateCustomEquipment}
                  className="rounded-2xl bg-slate-950 border border-sky-500/40 p-4 space-y-3"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <input
                      required
                      value={nbName}
                      onChange={(e) => setNbName(e.target.value)}
                      placeholder="品項名稱（如 浴缸防霉矽利康）"
                      className="sm:col-span-2 rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white"
                    />
                    <input
                      value={nbUnit}
                      onChange={(e) => setNbUnit(e.target.value)}
                      placeholder="單位 (座/間/式)"
                      className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white"
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <input
                      type="number"
                      min="0"
                      value={nbPrice}
                      onChange={(e) => setNbPrice(e.target.value)}
                      placeholder="單價 ($)"
                      className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white"
                    />
                    <select
                      value={nbLinkMode}
                      onChange={(e) => setNbLinkMode(e.target.value as BlockLinkMode)}
                      className="rounded-xl bg-slate-900 border border-slate-700 px-2 py-2 text-xs text-white"
                    >
                      <option value="per_bath">依總浴廁</option>
                      <option value="per_unit">依總戶數</option>
                      <option value="per_kitchen">依總廚房</option>
                      <option value="per_floor">依總樓層</option>
                      <option value="manual">手動固定數量</option>
                    </select>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      value={nbMult}
                      onChange={(e) => setNbMult(e.target.value)}
                      placeholder={nbLinkMode === 'manual' ? '數量' : '倍率'}
                      className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      value={nbNote}
                      onChange={(e) => setNbNote(e.target.value)}
                      placeholder="備註說明（選填）"
                      className="flex-1 rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white"
                    />
                    <button
                      type="submit"
                      className="shrink-0 px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-extrabold text-xs"
                    >
                      建立並加入
                    </button>
                  </div>
                </form>
              )}

              <div className="space-y-2">
                {allLibraryBlocks.map((blk) => {
                  const billId = blk.id.startsWith('bill_') ? blk.id : `bill_${blk.id}`;
                  const exists = existingIds.has(billId);
                  return (
                    <div
                      key={blk.id}
                      className="rounded-xl bg-slate-950 border border-slate-800 p-3 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-sm font-bold text-slate-100">{blk.name}</span>
                          {blk.is_custom && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-300">
                              自訂
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5">
                          預設 ${blk.default_price}/{blk.unit} · {blk.default_note}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const newItem = createBlockBillingItem({
                            ...blk,
                            default_responsibility: 'self',
                          });
                          if (exists) {
                            newItem.id = `${billId}_${Date.now().toString(36).slice(-4)}`;
                          }
                          onAddBillingItem(newItem);
                          setShowLibraryDrawer(false);
                        }}
                        className={`shrink-0 px-3 py-2 rounded-xl text-xs font-bold transition ${
                          exists
                            ? 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                            : 'bg-sky-500 hover:bg-sky-400 text-slate-950'
                        }`}
                      >
                        {exists ? '再加一項' : '＋ 加入'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}
      <ConfirmDeleteModal
        open={Boolean(pendingDeleteItem)}
        title={`刪除「${pendingDeleteItem?.item.name || ''}」？`}
        description={
          pendingDeleteItem ? (
            <>
              確定要刪除「<strong className="text-white">{pendingDeleteItem.item.name}</strong>」
              （<span className="font-mono font-bold text-amber-300">
                {pendingDeleteItem.qty.toLocaleString()} {pendingDeleteItem.item.unit}
              </span>{' '}
              /{' '}
              <span className="font-mono font-bold text-emerald-300">
                ${pendingDeleteItem.amount.toLocaleString()}
              </span>
              ）？
            </>
          ) : null
        }
        impactNote="刪除後將立即從「設備與其他」及「請款報價台」移除，並重新計算總計（可於頂部點「復原」還原）。"
        onCancel={() => setPendingDeleteItem(null)}
        onConfirm={() => {
          if (!pendingDeleteItem) return;
          const id = pendingDeleteItem.item.id;
          setPendingDeleteItem(null);
          onDeleteBillingItem(id);
        }}
      />
    </div>
  );
};
