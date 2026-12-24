import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  Layers,
  Map as MapIcon,
  Minus,
  Pencil,
  Plus,
  RefreshCw,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import type { FloorPlanData, ScheduleEntry } from '../types/project';
import { computeFloorBathStats, getEffectiveMarkerSchedule, roundTo } from '../utils/calcEngine';
import { isSubStandardOutdated } from '../utils/standardFloorAlignment';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';

interface FloorsTabProps {
  standardFloorName: string;
  standardFloorMultiplier: number;
  standardFloor?: FloorPlanData;
  floors: FloorPlanData[];
  scheduleDict: Record<string, ScheduleEntry>;
  onToggleFloor: (floorId: string, enabled: boolean) => void;
  onToggleCompleted?: (floorId: string, completed: boolean) => void;
  onReorderFloors?: (orderedIds: string[]) => void;
  onChangeMultiplier: (floorId: string, multiplier: number) => void;
  onInspectFloor: (floorId: string) => void;
  onSetAsStandardFloor: (floorId: string) => void;
  onDeleteFloor?: (floorId: string) => void;
  onRenameFloor?: (floorId: string, nextName: string) => void;
  onToggleSubStandard?: (floorId: string) => void;
  onResyncSubStandard?: (floorId: string) => void;
}

export const FloorsTab: React.FC<FloorsTabProps> = ({
  standardFloorName,
  standardFloorMultiplier,
  standardFloor,
  floors,
  scheduleDict,
  onToggleFloor,
  onToggleCompleted,
  onReorderFloors,
  onChangeMultiplier,
  onInspectFloor,
  onSetAsStandardFloor,
  onDeleteFloor,
  onRenameFloor,
  onToggleSubStandard,
  onResyncSubStandard,
}) => {
  const [confirmDeleteFloor, setConfirmDeleteFloor] = useState<FloorPlanData | null>(null);
  const [renamingFloorId, setRenamingFloorId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [standardPickerOpen, setStandardPickerOpen] = useState(false);
  const standardPickerRef = useRef<HTMLDivElement | null>(null);

  // Long-press drag-to-reorder state (touch & mouse friendly without breaking scroll)
  const [draggingFloorId, setDraggingFloorId] = useState<string | null>(null);
  const [draftOrderIds, setDraftOrderIds] = useState<string[] | null>(null);
  const pressTimerRef = useRef<number | null>(null);
  const dragStateRef = useRef<{
    active: boolean;
    floorId: string | null;
    startX: number;
    startY: number;
    latestOrder: string[];
    origOrder: string[];
  }>({
    active: false,
    floorId: null,
    startX: 0,
    startY: 0,
    latestOrder: [],
    origOrder: [],
  });

  const clearPressTimer = () => {
    if (pressTimerRef.current !== null) {
      window.clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
  };

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const ds = dragStateRef.current;
      if (!ds.floorId) return;
      if (!ds.active) {
        if (Math.hypot(e.clientX - ds.startX, e.clientY - ds.startY) >= 8) {
          clearPressTimer();
          ds.floorId = null;
        }
        return;
      }
      const hitEl = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
      const cardEl = hitEl?.closest?.('[data-floor-card-id]') as HTMLElement | null;
      const targetId = cardEl?.getAttribute('data-floor-card-id');
      if (!targetId || targetId === ds.floorId) return;

      const cur = ds.latestOrder;
      const fromIdx = cur.indexOf(ds.floorId);
      const toIdx = cur.indexOf(targetId);
      if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;

      const next = [...cur];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      ds.latestOrder = next;
      setDraftOrderIds(next);
    };

    const finishDrag = () => {
      clearPressTimer();
      const ds = dragStateRef.current;
      if (ds.active && onReorderFloors) {
        const changed = ds.latestOrder.some((id, idx) => id !== ds.origOrder[idx]);
        if (changed) {
          onReorderFloors(ds.latestOrder);
        }
      }
      ds.active = false;
      ds.floorId = null;
      setDraggingFloorId(null);
      setDraftOrderIds(null);
    };

    const onTouchMove = (e: TouchEvent) => {
      if (dragStateRef.current.active) {
        e.preventDefault();
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', finishDrag);
    window.addEventListener('pointercancel', finishDrag);
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    return () => {
      clearPressTimer();
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', finishDrag);
      window.removeEventListener('pointercancel', finishDrag);
      window.removeEventListener('touchmove', onTouchMove);
    };
  }, [onReorderFloors]);

  const startCardLongPress = (e: React.PointerEvent, floorId: string) => {
    if (!onReorderFloors) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, input, select, textarea, a, form, [role="switch"]')) return;

    clearPressTimer();
    const curIds = floors.map((f) => f.id);
    dragStateRef.current = {
      active: false,
      floorId,
      startX: e.clientX,
      startY: e.clientY,
      latestOrder: curIds,
      origOrder: curIds,
    };
    pressTimerRef.current = window.setTimeout(() => {
      pressTimerRef.current = null;
      dragStateRef.current.active = true;
      setDraggingFloorId(floorId);
      setDraftOrderIds(dragStateRef.current.latestOrder);
      try {
        navigator.vibrate?.(15);
      } catch {
        // ignore unsupported vibrate
      }
    }, 350);
  };

  useEffect(() => {
    if (!standardPickerOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (
        standardPickerRef.current &&
        !standardPickerRef.current.contains(e.target as Node)
      ) {
        setStandardPickerOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [standardPickerOpen]);
  const activeCount = floors.filter((f) => f.enabled).length;
  const completedCount = floors.filter((f) => Boolean(f.is_completed)).length;
  const totalLayers = floors.reduce((sum, f) => sum + (f.enabled ? f.multiplier : 0), 0);

  // Preserve user-defined drag order (using draftOrderIds during active drag)
  const orderedFloors = useMemo(() => {
    if (!draftOrderIds) return floors;
    const byId = new Map(floors.map((f) => [f.id, f]));
    const out: FloorPlanData[] = [];
    for (const id of draftOrderIds) {
      const f = byId.get(id);
      if (f) {
        out.push(f);
        byId.delete(id);
      }
    }
    for (const rest of byId.values()) out.push(rest);
    return out;
  }, [floors, draftOrderIds]);

  return (
    <div className="space-y-3 pb-6">
      {/* Compact Header Summary */}
      <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-3 sm:p-3.5 flex flex-wrap items-center justify-between gap-2.5">
        <div>
          <h2 className="text-sm sm:text-base font-bold text-slate-100 flex items-center gap-2">
            <Building2 className="w-4 h-4 text-sky-400" />
            非標準層管理
          </h2>
          <p className="text-[11px] text-slate-400 mt-0.5">
            長按卡片可拖曳排序；綠鈕標記已完成、藍鈕控制併入總表，可由右上角切換標準層
          </p>
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          <div ref={standardPickerRef} className="relative">
            <button
              type="button"
              onClick={() => setStandardPickerOpen((v) => !v)}
              aria-expanded={standardPickerOpen}
              className="px-2.5 py-1 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/45 text-[11px] flex items-center gap-1 transition cursor-pointer"
              title="點擊切換標準層圖面"
            >
              <Star className="w-3 h-3 text-amber-400 fill-amber-400 shrink-0" />
              <span className="text-amber-200/80">標準層：</span>
              <strong className="text-amber-200 truncate max-w-[140px] sm:max-w-[220px]">
                {standardFloorName}
              </strong>
              <span className="font-mono text-amber-300 font-bold">×{standardFloorMultiplier}</span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-amber-300 shrink-0 transition-transform ${
                  standardPickerOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {standardPickerOpen && (
              <div className="absolute right-0 mt-1.5 w-72 sm:w-80 max-h-80 overflow-y-auto rounded-2xl bg-slate-950 border border-amber-500/45 shadow-2xl p-1.5 z-40 space-y-1">
                <div className="px-2.5 py-1 text-[10.5px] font-bold text-amber-300/90 border-b border-slate-800">
                  選擇要設為標準層的平面圖
                </div>
                <div className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-amber-500/15 border border-amber-500/40 text-xs">
                  <div className="min-w-0 flex items-center gap-1.5">
                    <Star className="w-3.5 h-3.5 text-amber-400 fill-amber-400 shrink-0" />
                    <span className="font-bold text-amber-200 truncate">{standardFloorName}</span>
                  </div>
                  <span className="text-[10px] font-extrabold text-amber-300 shrink-0">
                    目前標準層
                  </span>
                </div>
                {floors.map((fl) => (
                  <button
                    key={fl.id}
                    type="button"
                    onClick={() => {
                      setStandardPickerOpen(false);
                      onSetAsStandardFloor(fl.id);
                    }}
                    className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl hover:bg-slate-800/90 text-left text-xs text-slate-200 transition"
                  >
                    <span className="truncate font-semibold">{fl.name}</span>
                    <span className="text-[10.5px] font-mono text-slate-400 shrink-0">
                      ×{fl.multiplier} · {fl.markers.filter((m) => !m.ignored).length} 樘
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="px-2.5 py-1 rounded-xl bg-slate-950 border border-slate-800 text-[11px]">
            <span className="text-slate-400">完成 </span>
            <strong className="text-emerald-400 font-mono">{completedCount}</strong>
            <span className="text-slate-500 font-mono">/{floors.length}</span>
          </div>
          <div className="px-2.5 py-1 rounded-xl bg-slate-950 border border-slate-800 text-[11px]">
            <span className="text-slate-400">啟用 </span>
            <strong className="text-sky-400 font-mono">{activeCount}</strong>
            <span className="text-slate-500 font-mono">/{floors.length}</span>
          </div>
          <div className="px-2.5 py-1 rounded-xl bg-slate-950 border border-slate-800 text-[11px]">
            <span className="text-slate-400">合計 </span>
            <strong className="text-sky-400 font-mono">{totalLayers}</strong>
            <span className="text-slate-500"> 層</span>
          </div>
        </div>
      </div>

      {/* Compact Non-Standard Floor Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
        {orderedFloors.map((floor) => {
          const activeMarkers = floor.markers.filter((m) => !m.ignored);
          let alumM = 0;
          let fireCnt = 0;
          for (const m of activeMarkers) {
            const spec = getEffectiveMarkerSchedule(m, scheduleDict);
            if (
              spec.category === '落地窗、房間窗' ||
              spec.category === '工作陽台二次窗' ||
              spec.category === '廁所窗' ||
              spec.category === '梯廳排煙窗' ||
              spec.category === '工作陽台三合一門'
            ) {
              alumM += 2 * (spec.width + spec.height) * (spec.need_interior_caulk ? 2 : 1);
            } else if (spec.category === '梯廳防火門') {
              fireCnt += 1;
            }
          }
          const activeBaths = computeFloorBathStats(floor, scheduleDict, []).bathsPerFloor;
          const isOutdatedSubStandard = isSubStandardOutdated(floor, standardFloor);

          const isDragging = draggingFloorId === floor.id;

          return (
            <div
              key={floor.id}
              data-floor-card-id={floor.id}
              onPointerDown={(e) => startCardLongPress(e, floor.id)}
              onContextMenu={(e) => {
                if (draggingFloorId) e.preventDefault();
              }}
              className={`rounded-xl border p-3 space-y-2 transition select-none ${
                isDragging
                  ? 'bg-slate-800 border-cyan-400 ring-2 ring-cyan-400/60 scale-[1.015] shadow-2xl shadow-cyan-950/60 z-20 relative cursor-grabbing'
                  : floor.is_completed
                    ? 'bg-slate-900 border-emerald-500/50 shadow-sm shadow-emerald-950/20'
                    : floor.enabled
                      ? 'bg-slate-900 border-sky-500/40 shadow-sm shadow-sky-950/20'
                      : 'bg-slate-900/50 border-slate-800/80 opacity-75'
              }`}
            >
              {/* Top Row: Title & Toggle */}
              <div className="flex items-start justify-between gap-2.5">
                <div className="min-w-0 space-y-0.5 flex-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {renamingFloorId === floor.id ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const trimmed = renameDraft.trim();
                          if (trimmed && onRenameFloor) {
                            onRenameFloor(floor.id, trimmed);
                          }
                          setRenamingFloorId(null);
                        }}
                        className="flex items-center gap-1"
                      >
                        <input
                          type="text"
                          autoFocus
                          value={renameDraft}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') setRenamingFloorId(null);
                          }}
                          className="px-2 py-0.5 rounded-lg bg-slate-950 border border-sky-400 text-xs font-bold text-white focus:outline-none w-36 sm:w-44"
                        />
                        <button
                          type="submit"
                          className="p-1 rounded-lg bg-sky-500 text-slate-950 hover:bg-sky-400"
                          title="儲存名稱"
                        >
                          <Check className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setRenamingFloorId(null)}
                          className="p-1 rounded-lg bg-slate-800 text-slate-300 hover:text-white"
                          title="取消"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </form>
                    ) : (
                      <>
                        <h3 className="text-[13px] font-bold text-white leading-snug">{floor.name}</h3>
                        {onRenameFloor && (
                          <button
                            type="button"
                            onClick={() => {
                              setRenamingFloorId(floor.id);
                              setRenameDraft(floor.name);
                            }}
                            title="重新命名此樓層"
                            className="p-1 rounded-md text-slate-400 hover:text-sky-300 hover:bg-slate-800 transition"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                        )}
                      </>
                    )}
                    {floor.is_sub_standard && (
                      <span className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300 border border-cyan-500/40">
                        <Layers className="w-2.5 h-2.5" />
                        次標準層
                      </span>
                    )}
                    {isOutdatedSubStandard && (
                      <span className="inline-flex items-center gap-0.5 text-[10px] font-extrabold px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/45">
                        標準層已更新
                      </span>
                    )}
                    {floor.is_duplicate_standard && (
                      <span className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40">
                        <AlertTriangle className="w-2.5 h-2.5" />
                        重複標準層
                      </span>
                    )}
                    {floor.enabled && !floor.is_duplicate_standard && (
                      <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                        <CheckCircle2 className="w-2.5 h-2.5" />
                        已併入
                      </span>
                    )}
                  </div>
                  {floor.hint && (
                    <p className="text-[11px] text-slate-400 truncate">{floor.hint}</p>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {onToggleCompleted && (
                    <div className="flex flex-col items-center gap-0.5">
                      <span className="text-[9px] font-bold text-emerald-300/80 leading-none">
                        完成
                      </span>
                      <button
                        type="button"
                        onClick={() => onToggleCompleted(floor.id, !floor.is_completed)}
                        role="switch"
                        aria-checked={Boolean(floor.is_completed)}
                        aria-label={`標記 ${floor.name} 是否已完成`}
                        title={floor.is_completed ? '已標記完成（點擊取消）' : '標記此層已設置完成'}
                        className={`shrink-0 w-10 h-6 rounded-full p-0.5 transition flex items-center ${
                          floor.is_completed
                            ? 'bg-emerald-500 justify-end'
                            : 'bg-slate-700 justify-start'
                        }`}
                      >
                        <span className="w-5 h-5 rounded-full bg-white shadow block" />
                      </button>
                    </div>
                  )}

                  <div className="flex flex-col items-center gap-0.5">
                    <span className="text-[9px] font-bold text-sky-300/80 leading-none">
                      併入
                    </span>
                    <button
                      type="button"
                      onClick={() => onToggleFloor(floor.id, !floor.enabled)}
                      role="switch"
                      aria-checked={floor.enabled}
                      aria-label={`切換 ${floor.name} 併入總表`}
                      title={floor.enabled ? '已併入總表（點擊關閉）' : '點擊併入總表'}
                      className={`shrink-0 w-10 h-6 rounded-full p-0.5 transition flex items-center ${
                        floor.enabled ? 'bg-sky-500 justify-end' : 'bg-slate-700 justify-start'
                      }`}
                    >
                      <span className="w-5 h-5 rounded-full bg-white shadow block" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Compact Single-Line Info Strip */}
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-2.5 py-1 rounded-lg bg-slate-950/75 border border-slate-800/80 text-[11px] text-slate-400">
                <span className="whitespace-nowrap">
                  門窗 <strong className="font-mono text-slate-100">{activeMarkers.length}</strong> 樘
                </span>
                <span className="text-slate-700">·</span>
                <span className="whitespace-nowrap">
                  鋁窗 <strong className="font-mono text-sky-300">{roundTo(alumM, 1)}</strong> M
                </span>
                <span className="text-slate-700">·</span>
                <span className="whitespace-nowrap">
                  防火門 <strong className="font-mono text-slate-200">{fireCnt}</strong> / 浴廁{' '}
                  <strong className="font-mono text-cyan-300">{activeBaths}</strong>
                </span>
              </div>

              {/* Compact Bottom Action Strip */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/80">
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] text-slate-400">層數</span>
                  <div className="flex items-center rounded-lg bg-slate-950 border border-slate-800 overflow-hidden">
                    <button
                      type="button"
                      onClick={() =>
                        onChangeMultiplier(floor.id, Math.max(1, floor.multiplier - 1))
                      }
                      className="w-7 h-7 flex items-center justify-center text-slate-300 hover:bg-slate-800 active:bg-slate-700"
                      aria-label="減少乘數"
                    >
                      <Minus className="w-3 h-3" />
                    </button>
                    <span className="w-8 text-center font-mono text-xs font-bold text-white">
                      ×{floor.multiplier}
                    </span>
                    <button
                      type="button"
                      onClick={() => onChangeMultiplier(floor.id, floor.multiplier + 1)}
                      className="w-7 h-7 flex items-center justify-center text-slate-300 hover:bg-slate-800 active:bg-slate-700"
                      aria-label="增加乘數"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 flex-1 sm:flex-initial justify-end flex-wrap">
                  {isOutdatedSubStandard && onResyncSubStandard && (
                    <button
                      type="button"
                      onClick={() => onResyncSubStandard(floor.id)}
                      className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-[11px] font-extrabold whitespace-nowrap transition"
                      title="僅更新反灰繼承標點，保護保留本層手動修改的亮色標點"
                    >
                      <RefreshCw className="w-3 h-3 shrink-0" />
                      同步標準層變更
                    </button>
                  )}

                  {onToggleSubStandard && (
                    <button
                      type="button"
                      onClick={() => onToggleSubStandard(floor.id)}
                      aria-pressed={Boolean(floor.is_sub_standard)}
                      className={`inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold border whitespace-nowrap transition ${
                        floor.is_sub_standard
                          ? 'bg-cyan-500/25 border-cyan-400 text-cyan-200 shadow'
                          : 'bg-slate-800/90 hover:bg-slate-700 border-slate-700 text-slate-300'
                      }`}
                    >
                      <Layers className="w-3 h-3 shrink-0" />
                      次標準層
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => onInspectFloor(floor.id)}
                    className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-sky-300 text-[11px] font-semibold border border-slate-700 whitespace-nowrap transition"
                  >
                    <MapIcon className="w-3 h-3 shrink-0" />
                    2D 圖與微調
                  </button>

                  {onDeleteFloor && (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteFloor(floor)}
                      aria-label={`移除 ${floor.name}`}
                      title="移除此張非標準層平面圖"
                      className="inline-flex items-center justify-center p-1.5 rounded-lg bg-slate-900 hover:bg-rose-950/60 text-slate-400 hover:text-rose-300 border border-slate-700/80 hover:border-rose-500/50 transition"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Secondary Confirmation Modal for Deleting a Non-Standard Floor */}
      <ConfirmDeleteModal
        open={Boolean(confirmDeleteFloor && onDeleteFloor)}
        title="確認移除非標準層平面圖？"
        description={
          confirmDeleteFloor ? (
            <>
              即將移除「<strong className="text-white">{confirmDeleteFloor.name}</strong>」（乘數{' '}
              <span className="font-mono font-bold text-amber-300">
                ×{confirmDeleteFloor.multiplier}
              </span>
              ，含{' '}
              <span className="font-mono font-bold text-amber-300">
                {confirmDeleteFloor.markers.filter((m) => !m.ignored).length}
              </span>{' '}
              樘門窗標點）。
            </>
          ) : null
        }
        impactNote="移除後將立即重算全案門窗數量、米數與未稅總計（可於頂部點「復原」還原；需重匯請重新追加 DWG）。"
        confirmText="確認移除此層"
        onCancel={() => setConfirmDeleteFloor(null)}
        onConfirm={() => {
          if (!confirmDeleteFloor || !onDeleteFloor) return;
          const targetId = confirmDeleteFloor.id;
          setConfirmDeleteFloor(null);
          onDeleteFloor(targetId);
        }}
      />
    </div>
  );
};
