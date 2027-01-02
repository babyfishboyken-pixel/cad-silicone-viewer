import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Eye, EyeOff, MapPin, X } from 'lucide-react';
import type {
  BillingItemConfig,
  ComputedSpaceBases,
  DoorCategory,
  FloorPlanData,
  ScheduleEntry,
} from '../types/project';
import { getEffectiveMarkerUnit } from '../utils/calcEngine';
import { getCategoryBadgeClass } from '../utils/categories';
import { findScheduleEntry, normalizeCode } from '../utils/codeUtils';
import { FloorPlanTab } from './FloorPlanTab';

export type DetailFilterMode = 'all' | 'ignored' | 'active';

interface MarkerOccurrence {
  floorId: string;
  floorName: string;
  isStandard: boolean;
  multiplier: number;
  markerId: string;
  unit: string;
  x: number;
  y: number;
  ignored: boolean;
}

export interface CodeDistributionModalProps {
  code: string;
  initialFilter?: DetailFilterMode;
  /** Optional floor IDs to scope the initial view (with toggle to show all floors). */
  floorIds?: string[];
  groupLabel?: string;
  standardFloor?: FloorPlanData;
  standardFloors?: FloorPlanData[];
  nonStandardFloors?: FloorPlanData[];
  scheduleDict: Record<string, ScheduleEntry>;
  billingItems?: BillingItemConfig[];
  unitsList?: string[];
  customCategories?: string[];
  allCategories?: DoorCategory[];
  spaceBases: ComputedSpaceBases;
  /** If omitted, renders in read-only mode (hides 忽略 / 還原 buttons). */
  onToggleMarkerIgnored?: (floorId: string, markerId: string, ignored: boolean) => void;
  onClose: () => void;
}

export const CodeDistributionModal: React.FC<CodeDistributionModalProps> = ({
  code,
  initialFilter = 'all',
  floorIds,
  groupLabel,
  standardFloor,
  standardFloors,
  nonStandardFloors = [],
  scheduleDict,
  billingItems = [],
  unitsList = [],
  customCategories = [],
  allCategories = [],
  spaceBases,
  onToggleMarkerIgnored,
  onClose,
}) => {
  const [filter, setFilter] = useState<DetailFilterMode>(initialFilter);
  const [scopeToGroup, setScopeToGroup] = useState<boolean>(
    Boolean(floorIds && floorIds.length > 0)
  );
  const [preview2DFloorId, setPreview2DFloorId] = useState<string | null>(null);

  useEffect(() => {
    setFilter(initialFilter);
    setScopeToGroup(Boolean(floorIds && floorIds.length > 0));
    setPreview2DFloorId(null);
  }, [code, initialFilter, floorIds]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (preview2DFloorId) {
        setPreview2DFloorId(null);
      } else {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [preview2DFloorId, onClose]);

  const normCode = normalizeCode(code) || code;
  const entry = findScheduleEntry(scheduleDict, code)?.entry;

  const { allFloors, occurrences } = useMemo(() => {
    const stdList =
      standardFloors && standardFloors.length > 0
        ? standardFloors
        : standardFloor
          ? [standardFloor]
          : [];
    const enabledStdFloors = stdList.filter((fl) => fl.enabled && fl.multiplier > 0);
    const activeFloors: FloorPlanData[] = [...enabledStdFloors];
    for (const fl of nonStandardFloors) {
      if (fl.enabled && fl.multiplier > 0) activeFloors.push(fl);
    }

    const occs: MarkerOccurrence[] = [];
    for (const fl of activeFloors) {
      const mult = fl.is_standard
        ? enabledStdFloors.length === 1
          ? spaceBases.standard_floors
          : fl.multiplier
        : fl.multiplier;
      if (mult <= 0) continue;
      for (const m of fl.markers) {
        const mNorm = normalizeCode(m.code) || m.code;
        if (mNorm !== normCode) continue;
        occs.push({
          floorId: fl.id,
          floorName: fl.name,
          isStandard: fl.is_standard,
          multiplier: mult,
          markerId: m.id,
          unit: getEffectiveMarkerUnit(m, fl.zones),
          x: m.x,
          y: m.y,
          ignored: Boolean(m.ignored),
        });
      }
    }

    return {
      allFloors: [...stdList, ...nonStandardFloors],
      occurrences: occs,
    };
  }, [standardFloor, standardFloors, nonStandardFloors, spaceBases.standard_floors, normCode]);

  const hasGroupScope = Boolean(floorIds && floorIds.length > 0);
  const scopedOccs = useMemo(() => {
    if (!hasGroupScope || !scopeToGroup || !floorIds) return occurrences;
    const set = new Set(floorIds);
    return occurrences.filter((o) => set.has(o.floorId));
  }, [occurrences, hasGroupScope, scopeToGroup, floorIds]);

  const usage = useMemo(
    () =>
      scopedOccs.reduce(
        (acc, o) => {
          acc.totalQty += o.multiplier;
          if (o.ignored) acc.ignoredQty += o.multiplier;
          else acc.activeQty += o.multiplier;
          return acc;
        },
        { totalQty: 0, ignoredQty: 0, activeQty: 0 }
      ),
    [scopedOccs]
  );

  const filteredOccs = useMemo(() => {
    if (filter === 'ignored') return scopedOccs.filter((o) => o.ignored);
    if (filter === 'active') return scopedOccs.filter((o) => !o.ignored);
    return scopedOccs;
  }, [scopedOccs, filter]);

  const targetFloor = preview2DFloorId
    ? allFloors.find((f) => f.id === preview2DFloorId) ?? null
    : null;

  if (typeof document === 'undefined') return null;

  return createPortal(
    <>
      <div
        className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
        onClick={onClose}
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="w-full sm:max-w-xl rounded-t-3xl sm:rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl max-h-[88vh] flex flex-col overflow-hidden"
        >
          {/* Modal Header */}
          <div className="px-5 py-4 border-b border-slate-800 flex items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-mono text-base font-extrabold text-white">
                  {code}
                </span>
                {groupLabel && scopeToGroup && (
                  <span className="px-2 py-0.5 rounded-full bg-cyan-500/20 border border-cyan-400/45 text-[10px] font-bold text-cyan-200 max-w-[260px] truncate">
                    {groupLabel}
                  </span>
                )}
                <span className="text-sm font-bold text-slate-300">分布位置明細</span>
                {entry && (
                  <span
                    className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${getCategoryBadgeClass(
                      entry.category,
                      customCategories
                    )}`}
                  >
                    {entry.category}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400">
                {entry?.label || '門窗項目'} · {hasGroupScope && scopeToGroup ? '此列涵蓋' : '全案'}{' '}
                {usage.totalQty} 樘（忽略 {usage.ignoredQty} / 實際計入 {usage.activeQty}）
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl bg-slate-800 text-slate-400 hover:text-white shrink-0 cursor-pointer"
              aria-label="關閉分布位置明細"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Filter Tabs + Optional Group/All Toggle */}
          <div className="px-5 py-2.5 border-b border-slate-800 bg-slate-950/60 flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 flex-wrap">
              {(
                [
                  { id: 'all', label: `全部 (${usage.totalQty})` },
                  { id: 'ignored', label: `僅看忽略 (${usage.ignoredQty})` },
                  { id: 'active', label: `實際計入 (${usage.activeQty})` },
                ] as const
              ).map((tab) => {
                const active = filter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setFilter(tab.id)}
                    className={`px-3 py-1.5 rounded-full text-xs font-bold border transition cursor-pointer ${
                      active
                        ? 'bg-sky-500 text-slate-950 border-sky-400'
                        : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {hasGroupScope && (
              <div className="inline-flex rounded-full bg-slate-900 border border-slate-800 p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setScopeToGroup(true)}
                  className={`px-2.5 py-1 rounded-full font-bold transition cursor-pointer ${
                    scopeToGroup
                      ? 'bg-cyan-500/25 text-cyan-200 border border-cyan-400/40'
                      : 'text-slate-400 hover:text-slate-200 border border-transparent'
                  }`}
                >
                  僅看此組樓層
                </button>
                <button
                  type="button"
                  onClick={() => setScopeToGroup(false)}
                  className={`px-2.5 py-1 rounded-full font-bold transition cursor-pointer ${
                    !scopeToGroup
                      ? 'bg-slate-700 text-white border border-slate-600'
                      : 'text-slate-400 hover:text-slate-200 border border-transparent'
                  }`}
                >
                  查看全案
                </button>
              </div>
            )}
          </div>

          {/* Occurrences List */}
          <div className="p-4 space-y-2 overflow-y-auto flex-1 safe-bottom">
            {filteredOccs.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-800 py-10 text-center text-xs text-slate-500">
                {filter === 'ignored'
                  ? '目前沒有被忽略的位置'
                  : '此篩選條件下無分布位置'}
              </div>
            ) : (
              filteredOccs.map((occ) => (
                <div
                  key={`${occ.floorId}_${occ.markerId}`}
                  className={`rounded-xl border p-3 flex flex-wrap items-center justify-between gap-2.5 transition ${
                    occ.ignored
                      ? 'bg-rose-950/15 border-rose-500/35'
                      : 'bg-slate-950/80 border-slate-800'
                  }`}
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-xs font-bold text-slate-100">
                        {occ.floorName}
                      </span>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-sky-300 font-bold">
                        ×{occ.multiplier} 層
                      </span>
                      <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded-md bg-slate-900 border border-slate-700 text-white">
                        {occ.unit}
                      </span>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                          occ.ignored
                            ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                            : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                        }`}
                      >
                        {occ.ignored ? '已忽略' : '實際計入'}
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-500 font-mono">
                      座標 ({Math.round(occ.x)}, {Math.round(occ.y)}) · 折合 {occ.multiplier} 樘
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {onToggleMarkerIgnored && (
                      <button
                        type="button"
                        onClick={() =>
                          onToggleMarkerIgnored(occ.floorId, occ.markerId, !occ.ignored)
                        }
                        className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border inline-flex items-center gap-1 transition cursor-pointer ${
                          occ.ignored
                            ? 'bg-emerald-500/20 hover:bg-emerald-500/30 border-emerald-500/45 text-emerald-200'
                            : 'bg-rose-500/15 hover:bg-rose-500/25 border-rose-500/40 text-rose-200'
                        }`}
                      >
                        {occ.ignored ? (
                          <>
                            <Eye className="w-3.5 h-3.5" />
                            還原
                          </>
                        ) : (
                          <>
                            <EyeOff className="w-3.5 h-3.5" />
                            忽略
                          </>
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setPreview2DFloorId(occ.floorId)}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sky-300 text-[11px] font-bold inline-flex items-center gap-1 transition cursor-pointer"
                    >
                      <MapPin className="w-3.5 h-3.5" />
                      2D 檢視
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Pure 2D Highlight Preview Modal */}
      {targetFloor && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 backdrop-blur-sm p-2 sm:p-4"
          onClick={() => setPreview2DFloorId(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-6xl rounded-2xl bg-slate-950 border border-slate-700/90 shadow-2xl overflow-hidden flex flex-col"
          >
            <div className="px-4 py-2.5 bg-slate-900 border-b border-slate-800 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0 flex-wrap">
                <span className="text-sm font-extrabold text-white truncate">
                  {targetFloor.name}
                </span>
                <span className="px-2 py-0.5 rounded-md bg-slate-950 border border-slate-700/80 font-mono text-[11px] font-bold text-sky-300 whitespace-nowrap">
                  ×{targetFloor.multiplier} 層
                </span>
                <span className="px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/50 font-mono text-[11px] font-extrabold text-amber-200 whitespace-nowrap">
                  高亮：{code}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPreview2DFloorId(null)}
                aria-label="關閉 2D 平面圖預覽"
                className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <FloorPlanTab
              key={`${targetFloor.id}_${code}`}
              floor={targetFloor}
              unitsList={unitsList}
              scheduleDict={scheduleDict}
              billingItems={billingItems}
              customCategories={customCategories}
              allCategories={allCategories}
              spaceBases={spaceBases}
              initialHighlightCode={code}
              onUpdateFloor={() => {}}
              onAddUnit={() => {}}
              previewOnly
            />
          </div>
        </div>
      )}
    </>,
    document.body
  );
};
