import React, { useMemo } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Map as MapIcon,
  Minus,
  Plus,
  Star,
} from 'lucide-react';
import type { FloorPlanData, ScheduleEntry } from '../types/project';
import { computeFloorBathStats, getEffectiveMarkerSchedule, roundTo } from '../utils/calcEngine';

interface FloorsTabProps {
  standardFloorName: string;
  standardFloorMultiplier: number;
  floors: FloorPlanData[];
  scheduleDict: Record<string, ScheduleEntry>;
  onToggleFloor: (floorId: string, enabled: boolean) => void;
  onChangeMultiplier: (floorId: string, multiplier: number) => void;
  onInspectFloor: (floorId: string) => void;
  onSetAsStandardFloor: (floorId: string) => void;
}

export const FloorsTab: React.FC<FloorsTabProps> = ({
  standardFloorName,
  standardFloorMultiplier,
  floors,
  scheduleDict,
  onToggleFloor,
  onChangeMultiplier,
  onInspectFloor,
  onSetAsStandardFloor,
}) => {
  const activeCount = floors.filter((f) => f.enabled).length;
  const totalLayers = floors.reduce((sum, f) => sum + (f.enabled ? f.multiplier : 0), 0);

  // Always sort enabled floors to the top, disabled floors to the bottom, preserving original order within each group
  const sortedFloors = useMemo(() => {
    return floors
      .map((floor, idx) => ({ floor, idx }))
      .sort((a, b) => {
        if (a.floor.enabled !== b.floor.enabled) {
          return a.floor.enabled ? -1 : 1;
        }
        return a.idx - b.idx;
      })
      .map((item) => item.floor);
  }, [floors]);

  return (
    <div className="space-y-4 pb-6">
      {/* Header Summary */}
      <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-100 flex items-center gap-2">
            <Building2 className="w-4 h-4 text-sky-400" />
            非標準層管理
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            獨立控制 1F、夾層、地下室與屋突層是否併入總表，並可點入個別樓層微調 2D 圖與門窗標點
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <div className="px-3 py-1.5 rounded-xl bg-amber-500/10 border border-amber-500/35 text-xs flex items-center gap-1.5">
            <Star className="w-3.5 h-3.5 text-amber-400 fill-amber-400 shrink-0" />
            <span className="text-amber-200/80">目前標準層：</span>
            <strong className="text-amber-200 truncate max-w-[180px] sm:max-w-[260px]">
              {standardFloorName}
            </strong>
            <span className="font-mono text-amber-300 font-bold">×{standardFloorMultiplier}</span>
          </div>
          <div className="px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs">
            <span className="text-slate-400">已啟用 </span>
            <strong className="text-emerald-400">{activeCount}</strong>
            <span className="text-slate-500"> / {floors.length} 組</span>
          </div>
          <div className="px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs">
            <span className="text-slate-400">合計 </span>
            <strong className="text-sky-400">{totalLayers}</strong>
            <span className="text-slate-500"> 層</span>
          </div>
        </div>
      </div>

      {/* Non-Standard Floor Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        {sortedFloors.map((floor) => {
          const activeMarkers = floor.markers.filter((m) => !m.ignored);
          let alumM = 0;
          let fireCnt = 0;
          for (const m of activeMarkers) {
            const spec = getEffectiveMarkerSchedule(m, scheduleDict);
            if (spec.category === '鋁門窗' || spec.category === '工作陽台三合一門') {
              alumM += 2 * (spec.width + spec.height) * (spec.need_interior_caulk ? 2 : 1);
            } else if (spec.category === '防火門') {
              fireCnt += 1;
            }
          }
          const activeBaths = computeFloorBathStats(floor, scheduleDict, []).bathsPerFloor;

          return (
            <div
              key={floor.id}
              className={`rounded-2xl border p-4 space-y-3.5 transition ${
                floor.enabled
                  ? 'bg-slate-900 border-sky-500/40 shadow-md shadow-sky-950/20'
                  : 'bg-slate-900/50 border-slate-800/80 opacity-80'
              }`}
            >
              {/* Top Row: Title & Toggle */}
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-sm font-bold text-white">{floor.name}</h3>
                    {floor.is_duplicate_standard && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40">
                        <AlertTriangle className="w-3 h-3" />
                        重複標準層
                      </span>
                    )}
                    {floor.enabled && !floor.is_duplicate_standard && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                        <CheckCircle2 className="w-3 h-3" />
                        已併入總表
                      </span>
                    )}
                  </div>
                  {floor.hint && <p className="text-xs text-slate-400">{floor.hint}</p>}
                </div>

                <button
                  type="button"
                  onClick={() => onToggleFloor(floor.id, !floor.enabled)}
                  role="switch"
                  aria-checked={floor.enabled}
                  aria-label={`切換 ${floor.name} 併入總表`}
                  className={`shrink-0 w-12 h-7 rounded-full p-1 transition flex items-center ${
                    floor.enabled ? 'bg-sky-500 justify-end' : 'bg-slate-700 justify-start'
                  }`}
                >
                  <span className="w-5 h-5 rounded-full bg-white shadow block" />
                </button>
              </div>

              {/* Metrics Grid */}
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-xl bg-slate-950/80 border border-slate-800/90 py-2 px-1">
                  <div className="text-[10px] text-slate-500">單層門窗</div>
                  <div className="text-sm font-bold text-slate-100 mt-0.5">
                    {activeMarkers.length} 樘
                  </div>
                </div>
                <div className="rounded-xl bg-slate-950/80 border border-slate-800/90 py-2 px-1">
                  <div className="text-[10px] text-slate-500">單層鋁窗</div>
                  <div className="text-sm font-bold text-sky-300 mt-0.5">
                    {roundTo(alumM, 1)} M
                  </div>
                </div>
                <div className="rounded-xl bg-slate-950/80 border border-slate-800/90 py-2 px-1">
                  <div className="text-[10px] text-slate-500">防火門 / 浴廁</div>
                  <div className="text-sm font-bold text-slate-200 mt-0.5">
                    {fireCnt} / {activeBaths}
                  </div>
                </div>
              </div>

              {/* Multiplier Stepper & Action Buttons */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-slate-800/80">
                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-400">樓層乘數</span>
                  <div className="flex items-center rounded-xl bg-slate-950 border border-slate-800 overflow-hidden">
                    <button
                      type="button"
                      onClick={() =>
                        onChangeMultiplier(floor.id, Math.max(1, floor.multiplier - 1))
                      }
                      className="w-8 h-8 flex items-center justify-center text-slate-300 hover:bg-slate-800 active:bg-slate-700"
                      aria-label="減少乘數"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <span className="w-9 text-center font-mono text-sm font-bold text-white">
                      ×{floor.multiplier}
                    </span>
                    <button
                      type="button"
                      onClick={() => onChangeMultiplier(floor.id, floor.multiplier + 1)}
                      className="w-8 h-8 flex items-center justify-center text-slate-300 hover:bg-slate-800 active:bg-slate-700"
                      aria-label="增加乘數"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-2 w-full sm:w-auto">
                  <button
                    type="button"
                    onClick={() => onSetAsStandardFloor(floor.id)}
                    className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 active:scale-[0.99] text-amber-300 text-xs font-bold border border-amber-500/40 whitespace-nowrap transition"
                  >
                    <Star className="w-3.5 h-3.5 fill-amber-400/80" />
                    ⭐ 設為標準層
                  </button>

                  <button
                    type="button"
                    onClick={() => onInspectFloor(floor.id)}
                    className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-sky-300 text-xs font-semibold border border-slate-700 whitespace-nowrap transition"
                  >
                    <MapIcon className="w-3.5 h-3.5" />
                    2D 圖與微調
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
