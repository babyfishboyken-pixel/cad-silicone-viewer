import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
} from 'lucide-react';
import {
  DEFAULT_DOOR_CATEGORIES,
  type DoorCategory,
  type FloorMarker,
  type FloorPlanData,
  type ScheduleEntry,
} from '../types/project';
import {
  getEffectiveMarkerSchedule,
  getEffectiveMarkerUnit,
  roundTo,
} from '../utils/calcEngine';
import { getCategoryBadgeClass } from '../utils/categories';
import { findScheduleEntry, normalizeCode } from '../utils/codeUtils';
import { getUnitColor, isPublicUnit } from '../utils/geometry';
import { useLongPressManager } from '../utils/useLongPress';

const SQM_TO_CAI = 10.89;

const BASE_CATEGORY_ORDER: DoorCategory[] = [...DEFAULT_DOOR_CATEGORIES];

function isWindowCategory(cat: DoorCategory): boolean {
  return (
    cat === '落地窗、房間窗' ||
    cat === '工作陽台二次窗' ||
    cat === '廁所窗' ||
    cat === '梯廳排煙窗'
  );
}

interface MatrixGroupRow {
  key: string;
  code: string;
  label: string;
  category: DoorCategory;
  width: number;
  height: number;
  needInterior: boolean;
  formulaLabel: string;
  singleM: number;
  singleCai: number;
  unitCounts: Record<string, number>;
  publicCount: number;
  perFloorCount: number;
  ignoredCount: number;
  floors: number;
  totalCount: number;
  totalM: number;
  totalCai: number;
  markers: FloorMarker[];
}

interface FloorMatrixTableProps {
  floor: FloorPlanData;
  residentialUnits: string[];
  allUnitsList: string[];
  scheduleDict: Record<string, ScheduleEntry>;
  customCategories: string[];
  allCategories: DoorCategory[];
  searchQuery: string;
  highlightedCode: string | null;
  hiddenRowKeys: Set<string>;
  onToggleRowVisibility: (rowKey: string) => void;
  onToggleCategoryVisibility: (rowKeys: string[], showAll: boolean) => void;
  onHighlightCode: (code: string | null) => void;
  onLongPressEditMarker: (markerId: string, scope: 'code' | 'single') => void;
}

export const FloorMatrixTable: React.FC<FloorMatrixTableProps> = React.memo(({
  floor,
  residentialUnits,
  scheduleDict,
  customCategories,
  searchQuery,
  highlightedCode,
  hiddenRowKeys,
  onToggleRowVisibility,
  onToggleCategoryVisibility,
  onHighlightCode,
  onLongPressEditMarker,
}) => {
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const containerRef = useRef<HTMLDivElement | null>(null);
  const validResidentialSet = useMemo(() => new Set(residentialUnits), [residentialUnits]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const block = (e: Event) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      e.preventDefault();
    };
    el.addEventListener('selectstart', block);
    el.addEventListener('contextmenu', block);
    return () => {
      el.removeEventListener('selectstart', block);
      el.removeEventListener('contextmenu', block);
    };
  }, []);

  const { pressingKey, bindLongPress } = useLongPressManager<MatrixGroupRow>((row) => {
    const firstActive = row.markers.find((m) => !m.ignored) || row.markers[0];
    if (firstActive) {
      onLongPressEditMarker(firstActive.id, 'code');
    }
  });

  const floorsMult = Math.max(1, floor.multiplier || 1);

  const groupedData = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const rowMap = new Map<string, MatrixGroupRow>();

    for (const m of floor.markers) {
      const entry = findScheduleEntry(scheduleDict, m.code)?.entry;
      const spec = getEffectiveMarkerSchedule(m, scheduleDict, floor.id);
      const effUnit = getEffectiveMarkerUnit(m, floor.zones);
      const normCode = normalizeCode(m.code) || m.code;

      if (
        q &&
        !normCode.toLowerCase().includes(q) &&
        !spec.category.toLowerCase().includes(q) &&
        !(entry?.label || '').toLowerCase().includes(q) &&
        !effUnit.toLowerCase().includes(q)
      ) {
        continue;
      }

      const key = `${spec.category}__${normCode}`;
      const isWin = isWindowCategory(spec.category);
      const is3In1 = spec.category === '工作陽台三合一門';
      const perim4 = 2 * (spec.width + spec.height);
      const perim3 = spec.width + 2 * spec.height;

      let singleM = 0;
      let formulaLabel = '';
      if (isWin) {
        const sides = spec.category === '廁所窗' || spec.need_interior_caulk ? 2 : 1;
        singleM = roundTo(perim4 * sides, 2);
        formulaLabel = sides === 2 ? '(H+W)×2×雙面' : '(H+W)×2';
      } else if (is3In1) {
        const sides = spec.need_interior_caulk ? 2 : 1;
        singleM = roundTo(perim3 * sides, 2);
        formulaLabel = sides === 2 ? '(H×2+W)×雙面' : 'H×2+W';
      } else if (
        spec.category === '廁所木門' ||
        spec.category === '房間木門' ||
        spec.category === '廚房木門'
      ) {
        singleM = roundTo(perim3 * 2, 2);
        formulaLabel = '(H×2+W)×雙面';
      } else {
        singleM = roundTo(perim3, 2);
        formulaLabel = 'H×2+W';
      }

      const singleCai =
        isWin || is3In1 ? roundTo(spec.width * spec.height * SQM_TO_CAI, 1) : 0;

      let row = rowMap.get(key);
      if (!row) {
        row = {
          key,
          code: normCode,
          label: entry?.label || '',
          category: spec.category,
          width: spec.width,
          height: spec.height,
          needInterior: spec.need_interior_caulk,
          formulaLabel,
          singleM,
          singleCai,
          unitCounts: {},
          publicCount: 0,
          perFloorCount: 0,
          ignoredCount: 0,
          floors: floorsMult,
          totalCount: 0,
          totalM: 0,
          totalCai: 0,
          markers: [],
        };
        rowMap.set(key, row);
      }

      row.markers.push(m);
      if (m.ignored) {
        row.ignoredCount += 1;
      } else {
        row.perFloorCount += 1;
        if (isPublicUnit(effUnit) || !validResidentialSet.has(effUnit)) {
          row.publicCount += 1;
        } else {
          row.unitCounts[effUnit] = (row.unitCounts[effUnit] || 0) + 1;
        }
      }
    }

    // Finalize row totals & organize by category
    const byCat = new Map<DoorCategory, MatrixGroupRow[]>();
    for (const row of rowMap.values()) {
      row.totalCount = row.perFloorCount * floorsMult;
      row.totalM = roundTo(row.singleM * row.totalCount, 2);
      row.totalCai = roundTo(row.singleCai * row.totalCount, 1);
      const list = byCat.get(row.category) || [];
      list.push(row);
      byCat.set(row.category, list);
    }

    const orderedCategories: DoorCategory[] = [
      ...BASE_CATEGORY_ORDER,
      ...customCategories,
      ...Array.from(byCat.keys()).filter(
        (c) => !BASE_CATEGORY_ORDER.includes(c) && !customCategories.includes(c)
      ),
    ];

    return orderedCategories.filter((cat) => (byCat.get(cat)?.length ?? 0) > 0).map((cat) => {
      const rows = (byCat.get(cat) || []).sort((a, b) =>
        a.code.localeCompare(b.code, 'zh-Hant', { numeric: true })
      );
      const sumPerFloor = rows.reduce((s, r) => s + r.perFloorCount, 0);
      const sumTotal = rows.reduce((s, r) => s + r.totalCount, 0);
      const sumM = roundTo(rows.reduce((s, r) => s + r.totalM, 0), 2);
      const sumCai = roundTo(rows.reduce((s, r) => s + r.totalCai, 0), 1);
      return {
        category: cat,
        rows,
        sumPerFloor,
        sumTotal,
        sumM,
        sumCai,
        showCai: isWindowCategory(cat) || cat === '工作陽台三合一門',
      };
    });
  }, [
    floor.id,
    floor.markers,
    floor.zones,
    scheduleDict,
    customCategories,
    searchQuery,
    floorsMult,
    validResidentialSet,
  ]);

  const toggleGroup = (cat: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [cat]: !prev[cat] }));
  };

  if (groupedData.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-slate-800 py-8 text-center text-xs text-slate-500">
        本層無符合搜尋條件的門窗資料
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      onContextMenu={(e) => e.preventDefault()}
      className="no-select-touch space-y-3"
    >
      <div className="text-[11px] text-slate-400 px-1 flex items-center justify-between gap-2 flex-wrap">
        <span>
          💡 單擊列跳轉上方 2D 圖高亮；<strong className="text-sky-300">長按 0.45 秒（或電腦雙擊）</strong>跳轉圖面展開訊息泡泡編輯
        </span>
      </div>
      {groupedData.map((group) => {
        const collapsed = Boolean(collapsedGroups[group.category]);
        const groupRowKeys = group.rows.map((r) => r.key);
        const hiddenCount = groupRowKeys.filter((k) => hiddenRowKeys.has(k)).length;
        const visibleCount = groupRowKeys.length - hiddenCount;
        const visState: 'all' | 'partial' | 'none' =
          hiddenCount === 0
            ? 'all'
            : visibleCount === 0
              ? 'none'
              : 'partial';

        return (
          <div
            key={group.category}
            className="rounded-2xl border border-slate-800 bg-slate-950/75 overflow-hidden"
          >
            {/* Category Group Header Bar with Independent Eye Master Toggle */}
            <div className="px-3.5 py-2 bg-slate-900/95 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => toggleGroup(group.category)}
                className="flex-1 min-w-0 flex flex-wrap items-center justify-between gap-2 text-left hover:opacity-90 transition py-0.5"
              >
                <div className="flex items-center gap-2">
                  {collapsed ? (
                    <ChevronRight className="w-4 h-4 text-slate-400" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-sky-400" />
                  )}
                  <span
                    className={`text-xs font-extrabold px-2.5 py-0.5 rounded-full border ${getCategoryBadgeClass(
                      group.category,
                      customCategories
                    )}`}
                  >
                    {group.category}
                  </span>
                  <span className="text-[11px] text-slate-400">{group.rows.length} 種編號</span>
                </div>

                <div className="text-xs font-semibold text-slate-300 flex items-center gap-1.5 flex-wrap">
                  <span>
                    每層 <strong className="text-white font-mono">{group.sumPerFloor}</strong> 處
                  </span>
                  <span className="text-slate-600">・</span>
                  <span>
                    共 <strong className="text-sky-300 font-mono">{group.sumTotal}</strong> 處
                  </span>
                  <span className="text-slate-600">・</span>
                  <span>
                    小計{' '}
                    <strong className="text-emerald-300 font-mono">
                      {group.sumM.toLocaleString()}
                    </strong>{' '}
                    米
                  </span>
                  {group.showCai && (
                    <>
                      <span className="text-slate-600">/</span>
                      <span>
                        拆紙{' '}
                        <strong className="text-amber-300 font-mono">
                          {group.sumCai.toLocaleString()}
                        </strong>{' '}
                        才
                      </span>
                    </>
                  )}
                </div>
              </button>

              {/* Category-level 2D Visibility Master Switch (stops propagation) */}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  // If all visible -> hide all; if partially hidden or all hidden -> show all
                  onToggleCategoryVisibility(groupRowKeys, visState !== 'all');
                }}
                aria-label={`${group.category} 2D 圖面顯示總開關`}
                title={
                  visState === 'all'
                    ? `點擊隱藏全部「${group.category}」圖面標點`
                    : `點擊顯示全部「${group.category}」圖面標點`
                }
                className={`shrink-0 px-2.5 py-1.5 rounded-xl border text-[11px] font-bold flex items-center gap-1.5 transition ${
                  visState === 'all'
                    ? 'bg-sky-500/15 hover:bg-sky-500/25 border-sky-500/40 text-sky-300'
                    : visState === 'partial'
                      ? 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-500/45 text-amber-300'
                      : 'bg-slate-950 hover:bg-slate-800 border-slate-700 text-slate-400'
                }`}
              >
                {visState === 'all' ? (
                  <EyeOff className="w-3.5 h-3.5" />
                ) : (
                  <Eye className="w-3.5 h-3.5" />
                )}
                <span>
                  {visState === 'all'
                    ? '隱藏'
                    : visState === 'partial'
                      ? `顯示 (${visibleCount}/${groupRowKeys.length})`
                      : '顯示'}
                </span>
              </button>
            </div>

            {/* Scrollable Matrix Table */}
            {!collapsed && (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-xs whitespace-nowrap">
                  <thead>
                    <tr className="bg-slate-900/70 text-[11px] text-slate-400 border-b border-slate-800">
                      <th className="sticky left-0 z-10 bg-slate-900 text-left py-2 pl-3 pr-2.5 font-bold text-slate-200 border-r border-slate-800/90 min-w-[118px]">
                        編號 / 尺寸
                      </th>
                      <th className="py-2 px-2 text-center font-semibold">計算公式</th>
                      <th className="py-2 px-2 text-right font-semibold">施作尺寸</th>
                      {residentialUnits.map((u) => (
                        <th key={u} className="py-2 px-2 text-center font-mono font-bold">
                          <span className="inline-flex items-center gap-1">
                            <span
                              className="w-1.5 h-1.5 rounded-full"
                              style={{ backgroundColor: getUnitColor(u) }}
                            />
                            <span className="text-slate-200">{u}</span>
                          </span>
                        </th>
                      ))}
                      <th className="py-2 px-2 text-center font-semibold text-slate-400">
                        公設/梯廳
                      </th>
                      <th className="py-2 px-2 text-right font-semibold text-slate-300">每層數</th>
                      <th className="py-2 px-2 text-right font-semibold text-slate-400">層數</th>
                      <th className="py-2 px-2 text-right font-semibold text-sky-300">總數</th>
                      <th className="py-2 pl-2 pr-3 text-right font-bold text-emerald-300">
                        總米數{group.showCai ? ' / 才數' : ''}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {group.rows.map((row) => {
                      const isHl =
                        Boolean(highlightedCode) &&
                        normalizeCode(highlightedCode) === normalizeCode(row.code);
                      const isRowHidden = hiddenRowKeys.has(row.key);
                      const isPressing = pressingKey === row.key;
                      const lpHandlers = bindLongPress(row.key, row, () => {
                        onHighlightCode(row.code);
                      });

                      return (
                        <React.Fragment key={row.key}>
                          <tr
                            {...lpHandlers}
                            className={`no-select-touch cursor-pointer transition ${
                              isPressing
                                ? 'long-press-ring bg-sky-500/20'
                                : isRowHidden
                                  ? 'opacity-50 hover:opacity-80'
                                  : isHl
                                    ? 'bg-sky-500/15 hover:bg-sky-500/20'
                                    : 'hover:bg-slate-900/70'
                            }`}
                          >
                            {/* Frozen Left Column: Per-Code Eye Toggle + Code & Dimensions */}
                            <td
                              className={`sticky left-0 z-10 py-2.5 pl-2.5 pr-2.5 border-r border-slate-800/90 ${
                                isHl || isPressing ? 'bg-[#0e2238]' : 'bg-slate-950'
                              }`}
                            >
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onPointerDown={(e) => e.stopPropagation()}
                                  onDoubleClick={(e) => e.stopPropagation()}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onToggleRowVisibility(row.key);
                                  }}
                                  aria-label={
                                    isRowHidden
                                      ? `顯示 ${row.code} 圖面標點`
                                      : `隱藏 ${row.code} 圖面標點`
                                  }
                                  title={
                                    isRowHidden
                                      ? `在 2D 圖上顯示 ${row.code}`
                                      : `在 2D 圖上隱藏 ${row.code}`
                                  }
                                  className={`p-1 rounded-lg transition shrink-0 ${
                                    isRowHidden
                                      ? 'text-slate-600 hover:text-slate-300 bg-slate-900'
                                      : 'text-sky-400 hover:bg-sky-500/15'
                                  }`}
                                >
                                  {isRowHidden ? (
                                    <EyeOff className="w-3.5 h-3.5" />
                                  ) : (
                                    <Eye className="w-3.5 h-3.5" />
                                  )}
                                </button>
                                <div className="min-w-0">
                                  <div className="font-mono font-extrabold text-white text-xs flex items-center gap-1">
                                    <span className={isRowHidden ? 'line-through text-slate-400' : ''}>
                                      {row.code}
                                    </span>
                                    {row.ignoredCount > 0 && (
                                      <span className="text-[10px] text-rose-400 font-normal">
                                        (略{row.ignoredCount})
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[10px] text-slate-400 font-mono">
                                    {row.width.toFixed(2)}×{row.height.toFixed(2)}m
                                  </div>
                                </div>
                              </div>
                            </td>

                            <td className="py-2.5 px-2 text-center font-mono text-[11px] text-slate-400">
                              {row.formulaLabel}
                            </td>

                            <td className="py-2.5 px-2 text-right font-mono text-slate-200">
                              <div>{row.singleM.toFixed(2)} M</div>
                              {group.showCai && (
                                <div className="text-[10px] text-amber-300/80">
                                  {row.singleCai} 才
                                </div>
                              )}
                            </td>

                            {/* Per-Unit Counts */}
                            {residentialUnits.map((u) => {
                              const cnt = row.unitCounts[u] || 0;
                              return (
                                <td key={u} className="py-2.5 px-2 text-center font-mono">
                                  {cnt > 0 ? (
                                    <span className="inline-flex items-center justify-center min-w-[22px] h-5 px-1 rounded-md bg-slate-800/90 text-white font-bold">
                                      {cnt}
                                    </span>
                                  ) : (
                                    <span className="text-slate-700">-</span>
                                  )}
                                </td>
                              );
                            })}

                            {/* Public Count */}
                            <td className="py-2.5 px-2 text-center font-mono">
                              {row.publicCount > 0 ? (
                                <span className="inline-flex items-center justify-center min-w-[22px] h-5 px-1 rounded-md bg-slate-800/70 text-slate-300 font-bold">
                                  {row.publicCount}
                                </span>
                              ) : (
                                <span className="text-slate-700">-</span>
                              )}
                            </td>

                            <td className="py-2.5 px-2 text-right font-mono font-bold text-slate-100">
                              {row.perFloorCount}
                            </td>
                            <td className="py-2.5 px-2 text-right font-mono text-slate-400">
                              ×{row.floors}
                            </td>
                            <td className="py-2.5 px-2 text-right font-mono font-bold text-sky-300">
                              {row.totalCount}
                            </td>
                            <td className="py-2.5 pl-2 pr-3 text-right font-mono">
                              <div className="font-extrabold text-emerald-300">
                                {row.totalM.toLocaleString()} M
                              </div>
                              {group.showCai && (
                                <div className="text-[10px] text-amber-300 font-semibold">
                                  {row.totalCai.toLocaleString()} 才
                                </div>
                              )}
                            </td>
                          </tr>
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
});
