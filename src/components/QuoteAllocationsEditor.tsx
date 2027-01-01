import React, { useMemo, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import type {
  BillingItemConfig,
  DoorCategory,
  PerimeterMode,
  QuoteAllocation,
} from '../types/project';
import { formatBillingDisplayName } from '../utils/billingSources';
import { NumericInput } from './NumericInput';
import { roundTo } from '../utils/calcEngine';
import {
  computeSingleAllocationMeasure,
  getAllocationMeasureUnit,
  inferDefaultPerimeterModeForBillingItem,
  PERIMETER_MODE_LABELS,
} from '../utils/quoteAllocations';

interface QuoteAllocationsEditorProps {
  allocations: QuoteAllocation[];
  width: number;
  height: number;
  category: DoorCategory;
  billingItems: BillingItemConfig[];
  onChange: (next: QuoteAllocation[]) => void;
  title?: string;
  /** 'items_only' hides multiplier & perimeterMode (used in 2D & floor list long-press modals) */
  mode?: 'full' | 'items_only';
}

const PERIMETER_MODES: PerimeterMode[] = [
  'four_sides',
  'three_sides',
  'area_cai',
  'count',
];

export const QuoteAllocationsEditor: React.FC<QuoteAllocationsEditorProps> = ({
  allocations,
  width,
  height,
  category,
  billingItems,
  onChange,
  title = '已掛載請款品項',
  mode = 'full',
}) => {
  const [showAddPicker, setShowAddPicker] = useState(false);

  const billingById = useMemo(() => {
    const map = new Map<string, BillingItemConfig>();
    for (const b of billingItems) map.set(b.id, b);
    return map;
  }, [billingItems]);

  // Strictly prefer items from the active builder quote template (never unrelated Step 5 equipment blocks)
  const availableToAdd = useMemo(() => {
    const attachedIds = new Set(allocations.map((a) => a.quoteItemId));
    const attachedNames = new Set(allocations.map((a) => a.quoteItemName.trim()));
    const enabled = billingItems.filter(
      (b) => b.enabled && !attachedIds.has(b.id) && !attachedNames.has(b.name.trim())
    );
    const quoteTemplateItems = enabled.filter(
      (b) => Boolean(b.quote_template_item_id) || b.id.startsWith('bill_qt_')
    );
    const pool =
      quoteTemplateItems.length > 0
        ? quoteTemplateItems
        : enabled.filter((b) => b.kind.startsWith('cad_'));
    return [
      ...pool.filter((b) => b.kind.startsWith('cad_')),
      ...pool.filter((b) => !b.kind.startsWith('cad_')),
    ];
  }, [billingItems, allocations]);

  const handleUpdateRow = (id: string, patch: Partial<QuoteAllocation>) => {
    onChange(allocations.map((a) => (a.id === id ? { ...a, ...patch } : a)));
  };

  const handleRemoveRow = (id: string) => {
    onChange(allocations.filter((a) => a.id !== id));
  };

  const handleAddBillingItem = (itemId: string) => {
    const target = billingById.get(itemId);
    if (!target) return;
    const defaultMode = inferDefaultPerimeterModeForBillingItem(target, category);
    const nextAlloc: QuoteAllocation = {
      id: `alloc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      quoteItemId: target.id,
      quoteItemName: target.name,
      perimeterMode: defaultMode,
      multiplier: 1,
    };
    onChange([...allocations, nextAlloc]);
    setShowAddPicker(false);
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-bold text-sky-300">{title}</span>
        <span className="text-[10px] font-mono text-slate-400">
          已掛載 {allocations.length} 項
        </span>
      </div>

      {allocations.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-800 bg-slate-950/60 px-3 py-2.5 text-[11px] text-slate-500 text-center">
          目前未掛載任何請款品項（此門窗不計入請款總表）
        </div>
      ) : (
        <div className="space-y-2">
          {allocations.map((alloc) => {
            const matchedItem =
              billingById.get(alloc.quoteItemId) ||
              billingItems.find((b) => b.name.trim() === alloc.quoteItemName.trim());
            const rawDisplayName = matchedItem?.name || alloc.quoteItemName;
            const displayName = formatBillingDisplayName(rawDisplayName);
            const unitPrice = matchedItem?.unit_price;
            const unitLabel = getAllocationMeasureUnit(
              alloc.perimeterMode,
              matchedItem?.unit || 'M'
            );
            const singlePass = computeSingleAllocationMeasure(
              width,
              height,
              alloc.perimeterMode
            );
            const totalSingleOpening = roundTo(singlePass * (alloc.multiplier || 0), 2);

            return (
              <div
                key={alloc.id}
                className="rounded-xl bg-slate-950/90 border border-slate-800 px-2.5 py-2 space-y-2"
              >
                {/* Row 1: Item Name, Price & Remove */}
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0 flex items-center gap-1.5 flex-wrap">
                    <span
                      className="text-xs font-bold text-white truncate max-w-[200px] sm:max-w-[260px]"
                      title={rawDisplayName}
                    >
                      {displayName}
                    </span>
                    {unitPrice != null && (
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 shrink-0">
                        ${unitPrice}/{matchedItem?.unit || unitLabel}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {mode === 'full' && (
                      <span className="text-[11px] font-mono font-bold text-sky-300 whitespace-nowrap">
                        {totalSingleOpening} {unitLabel}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => handleRemoveRow(alloc.id)}
                      className="p-1 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/15 transition"
                      title={`移除 ${displayName}`}
                      aria-label={`移除 ${displayName}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Row 2: Perimeter Mode + Multiplier (ONLY shown in 'full' mode) */}
                {mode === 'full' && (
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5 flex-1 min-w-[165px]">
                      <select
                        aria-label={`${displayName} 計算基準`}
                        value={alloc.perimeterMode}
                        onChange={(e) =>
                          handleUpdateRow(alloc.id, {
                            perimeterMode: e.target.value as PerimeterMode,
                          })
                        }
                        className="flex-1 min-w-0 h-8 rounded-lg bg-slate-900 border border-slate-700 px-2 text-[11px] text-slate-100 focus:border-sky-400 focus:outline-none"
                      >
                        {PERIMETER_MODES.map((m) => (
                          <option key={m} value={m}>
                            {PERIMETER_MODE_LABELS[m]}
                          </option>
                        ))}
                      </select>
                      <span className="text-[10px] font-mono text-slate-400 whitespace-nowrap shrink-0">
                        單次 {singlePass}
                      </span>
                    </div>

                    <div className="inline-flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleUpdateRow(alloc.id, { multiplier: 1 })}
                        className={`h-8 px-2.5 rounded-lg text-[11px] font-extrabold border transition ${
                          alloc.multiplier === 1
                            ? 'bg-sky-500 text-slate-950 border-sky-400'
                            : 'bg-slate-900 text-slate-300 border-slate-700 hover:border-slate-500'
                        }`}
                      >
                        1次
                      </button>
                      <button
                        type="button"
                        onClick={() => handleUpdateRow(alloc.id, { multiplier: 2 })}
                        className={`h-8 px-2.5 rounded-lg text-[11px] font-extrabold border transition ${
                          alloc.multiplier === 2
                            ? 'bg-amber-400 text-slate-950 border-amber-300'
                            : 'bg-slate-900 text-slate-300 border-slate-700 hover:border-slate-500'
                        }`}
                      >
                        2次
                      </button>
                      <NumericInput
                        min={0}
                        aria-label={`${displayName} 施作次數`}
                        value={alloc.multiplier}
                        onValueChange={(v) => handleUpdateRow(alloc.id, { multiplier: v })}
                        className="w-12 h-8 text-center rounded-lg bg-slate-900 border border-slate-700 text-[11px] font-mono font-bold text-white focus:border-sky-400 focus:outline-none"
                      />
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Compact Add Other Billing Item Trigger */}
      {!showAddPicker ? (
        <button
          type="button"
          disabled={availableToAdd.length === 0}
          onClick={() => setShowAddPicker(true)}
          className="w-full py-2 px-3 rounded-xl border border-dashed border-slate-700 hover:border-sky-500/60 bg-slate-950/40 hover:bg-sky-500/10 disabled:opacity-40 text-xs font-bold text-sky-300 flex items-center justify-center gap-1.5 transition"
        >
          <Plus className="w-3.5 h-3.5" />
          掛載其他請款品項
        </button>
      ) : (
        <div className="rounded-xl bg-slate-950 border border-sky-500/45 p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-sky-300">
              選擇要加掛的請款品項
            </span>
            <button
              type="button"
              onClick={() => setShowAddPicker(false)}
              className="p-1 rounded-lg text-slate-400 hover:text-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <select
            aria-label="選擇加掛請款品項"
            defaultValue=""
            onChange={(e) => {
              if (e.target.value) handleAddBillingItem(e.target.value);
            }}
            className="w-full h-9 rounded-lg bg-slate-900 border border-slate-700 px-2.5 text-xs text-white focus:border-sky-400 focus:outline-none"
          >
            <option value="">-- 請選擇報價單品項 --</option>
            {availableToAdd.map((b) => (
              <option key={b.id} value={b.id} title={b.name}>
                {formatBillingDisplayName(b.name)}（${b.unit_price}/{b.unit}）
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
};
