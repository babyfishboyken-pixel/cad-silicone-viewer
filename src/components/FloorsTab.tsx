import React, { useMemo, useState } from 'react';
import {
  closestCenter,
  defaultDropAnimationSideEffects,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
  type DropAnimation,
} from '@dnd-kit/core';
import {
  arrayMove,
  rectSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  AlertTriangle,
  Building2,
  Check,
  CheckCircle2,
  GripVertical,
  Layers,
  Map as MapIcon,
  Minus,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import type { FloorPlanData, ScheduleEntry } from '../types/project';
import { computeFloorBathStats, getEffectiveMarkerSchedule, roundTo } from '../utils/calcEngine';
import { isSubStandardOutdated } from '../utils/standardFloorAlignment';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';

interface FloorsTabProps {
  standardFloor?: FloorPlanData;
  floors: FloorPlanData[];
  scheduleDict: Record<string, ScheduleEntry>;
  onToggleFloor: (floorId: string, enabled: boolean) => void;
  onToggleCompleted?: (floorId: string, completed: boolean) => void;
  onReorderFloors?: (orderedIds: string[]) => void;
  onChangeMultiplier: (floorId: string, multiplier: number) => void;
  onInspectFloor: (floorId: string) => void;
  onDeleteFloor?: (floorId: string) => void;
  onRenameFloor?: (floorId: string, nextName: string) => void;
  onToggleSubStandard?: (floorId: string) => void;
  onResyncSubStandard?: (floorId: string) => void;
}

const dropAnimationConfig: DropAnimation = {
  sideEffects: defaultDropAnimationSideEffects({
    styles: {
      active: {
        opacity: '0.25',
      },
    },
  }),
  duration: 220,
  easing: 'cubic-bezier(0.25, 1, 0.5, 1)',
};

const stopDragProps = {
  onPointerDown: (e: React.PointerEvent) => e.stopPropagation(),
  onMouseDown: (e: React.MouseEvent) => e.stopPropagation(),
  onTouchStart: (e: React.TouchEvent) => e.stopPropagation(),
};

interface FloorCardContentProps {
  floor: FloorPlanData;
  standardFloor?: FloorPlanData;
  scheduleDict: Record<string, ScheduleEntry>;
  isEditing: boolean;
  renameDraft: string;
  canReorder: boolean;
  isOverlay?: boolean;
  onStartRename?: () => void;
  onRenameDraftChange: (v: string) => void;
  onSubmitRename: () => void;
  onCancelRename: () => void;
  onToggleCompleted?: (floorId: string, completed: boolean) => void;
  onToggleFloor: (floorId: string, enabled: boolean) => void;
  onChangeMultiplier: (floorId: string, multiplier: number) => void;
  onResyncSubStandard?: (floorId: string) => void;
  onToggleSubStandard?: (floorId: string) => void;
  onInspectFloor: (floorId: string) => void;
  onRequestDelete?: () => void;
}

function getFloorChecklistProgress(floor: FloorPlanData): {
  doneCount: number;
  isCompleted: boolean;
} {
  const cp = floor.checklist_progress || {};
  const doneCount =
    (cp.unit_assigned ? 1 : 0) +
    (cp.category_checked ? 1 : 0) +
    (cp.calc_checked ? 1 : 0);
  return { doneCount, isCompleted: doneCount === 3 };
}

const FloorCardContent: React.FC<FloorCardContentProps> = ({
  floor,
  standardFloor,
  scheduleDict,
  isEditing,
  renameDraft,
  canReorder,
  isOverlay = false,
  onStartRename,
  onRenameDraftChange,
  onSubmitRename,
  onCancelRename,
  onToggleFloor,
  onChangeMultiplier,
  onResyncSubStandard,
  onToggleSubStandard,
  onInspectFloor,
  onRequestDelete,
}) => {
  const { doneCount, isCompleted } = getFloorChecklistProgress(floor);
  const activeMarkers = floor.markers.filter((m) => !m.ignored);
  let alumM = 0;
  let fireCnt = 0;
  for (const m of activeMarkers) {
    const spec = getEffectiveMarkerSchedule(m, scheduleDict, floor.id);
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

  return (
    <div className="space-y-2">
      {/* Top Row: Grip + Title & Toggles */}
      <div className="flex items-start justify-between gap-2.5">
        <div className="min-w-0 flex items-start gap-2 flex-1">
          {canReorder && (
            <div
              className={`mt-0.5 shrink-0 text-slate-500 ${
                isOverlay ? 'text-cyan-300' : 'group-hover:text-slate-300'
              }`}
              aria-hidden="true"
              title="長按或拖曳排序"
            >
              <GripVertical className="w-4 h-4" />
            </div>
          )}
          <div className="min-w-0 space-y-0.5 flex-1">
            <div className="flex items-center gap-1.5 flex-wrap">
              {isEditing && !isOverlay ? (
                <form
                  {...stopDragProps}
                  onSubmit={(e) => {
                    e.preventDefault();
                    onSubmitRename();
                  }}
                  className="flex items-center gap-1"
                >
                  <input
                    type="text"
                    autoFocus
                    value={renameDraft}
                    onChange={(e) => onRenameDraftChange(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') onCancelRename();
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
                    onClick={onCancelRename}
                    className="p-1 rounded-lg bg-slate-800 text-slate-300 hover:text-white"
                    title="取消"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </form>
              ) : (
                <>
                  <h3 className="text-[13px] font-bold text-white leading-snug">{floor.name}</h3>
                  {!isOverlay && onStartRename && (
                    <button
                      type="button"
                      {...stopDragProps}
                      onClick={onStartRename}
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
        </div>

        <div {...stopDragProps} className="flex items-center gap-2 shrink-0">
          <div className="flex flex-col items-center gap-0.5">
            <span
              className={`text-[9px] font-bold leading-none ${
                isCompleted ? 'text-emerald-300' : 'text-slate-400'
              }`}
            >
              完成
            </span>
            <button
              type="button"
              onClick={() => onInspectFloor(floor.id)}
              aria-label={`${floor.name} 2D 確認進度 ${doneCount}/3`}
              title={
                isCompleted
                  ? '已完成 2D 圖 3 項確認（點擊檢視 2D 圖）'
                  : '尚未完成（需於 2D 圖內勾選歸戶／分類／計算 3 項後自動亮起，點擊前往 2D 圖）'
              }
              className={`shrink-0 h-6 px-2 rounded-full border text-[10.5px] font-mono font-extrabold inline-flex items-center gap-1 transition cursor-pointer ${
                isCompleted
                  ? 'bg-emerald-500/25 border-emerald-400/70 text-emerald-200 shadow-sm shadow-emerald-500/25'
                  : 'bg-slate-800/90 border-slate-700 text-slate-400 hover:border-sky-500/50 hover:text-sky-200'
              }`}
            >
              {isCompleted && <Check className="w-3 h-3 shrink-0" />}
              <span>{doneCount}/3</span>
            </button>
          </div>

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
      <div
        {...stopDragProps}
        className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/80"
      >
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] text-slate-400">層數</span>
          <div className="flex items-center rounded-lg bg-slate-950 border border-slate-800 overflow-hidden">
            <button
              type="button"
              onClick={() => onChangeMultiplier(floor.id, Math.max(1, floor.multiplier - 1))}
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

          {onRequestDelete && (
            <button
              type="button"
              onClick={onRequestDelete}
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
};

interface SortableFloorCardProps extends FloorCardContentProps {}

const SortableFloorCard: React.FC<SortableFloorCardProps> = (props) => {
  const { floor, isEditing, canReorder } = props;
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: floor.id,
    disabled: isEditing || !canReorder,
  });

  const style: React.CSSProperties = {
    transform: CSS.Translate.toString(transform),
    transition: transition || 'transform 220ms cubic-bezier(0.25, 1, 0.5, 1)',
    touchAction: isDragging ? 'none' : 'pan-y',
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...(canReorder && !isEditing ? listeners : {})}
      onContextMenu={(e) => {
        if (isDragging) e.preventDefault();
      }}
      className={`group rounded-xl border p-3 select-none transition-colors ${
        isDragging
          ? 'opacity-25 scale-[0.98] border-dashed border-cyan-500/60 bg-slate-900/30'
          : getFloorChecklistProgress(floor).isCompleted
            ? 'bg-slate-900 border-emerald-500/50 shadow-sm shadow-emerald-950/20'
            : floor.enabled
              ? 'bg-slate-900 border-sky-500/40 shadow-sm shadow-sky-950/20'
              : 'bg-slate-900/50 border-slate-800/80 opacity-75'
      } ${canReorder && !isEditing ? 'cursor-grab active:cursor-grabbing' : ''}`}
    >
      <FloorCardContent {...props} />
    </div>
  );
};

export const FloorsTab: React.FC<FloorsTabProps> = ({
  standardFloor,
  floors,
  scheduleDict,
  onToggleFloor,
  onToggleCompleted,
  onReorderFloors,
  onChangeMultiplier,
  onInspectFloor,
  onDeleteFloor,
  onRenameFloor,
  onToggleSubStandard,
  onResyncSubStandard,
}) => {
  const [confirmDeleteFloor, setConfirmDeleteFloor] = useState<FloorPlanData | null>(null);
  const [renamingFloorId, setRenamingFloorId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [activeDragId, setActiveDragId] = useState<string | null>(null);

  const sensors = useSensors(
    useSensor(MouseSensor, {
      activationConstraint: {
        distance: 6,
      },
    }),
    useSensor(TouchSensor, {
      activationConstraint: {
        delay: 280,
        tolerance: 8,
      },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  const canReorder = Boolean(onReorderFloors && floors.length > 1);
  const activeDragFloor = useMemo(
    () => (activeDragId ? floors.find((f) => f.id === activeDragId) ?? null : null),
    [activeDragId, floors]
  );

  const activeCount = floors.filter((f) => f.enabled).length;
  const completedCount = floors.filter((f) => getFloorChecklistProgress(f).isCompleted).length;
  const totalLayers = floors.reduce((sum, f) => sum + (f.enabled ? f.multiplier : 0), 0);

  const handleDragStart = (event: DragStartEvent) => {
    setActiveDragId(String(event.active.id));
    try {
      navigator.vibrate?.(15);
    } catch {
      // ignore unsupported vibrate
    }
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    setActiveDragId(null);
    if (!over || active.id === over.id || !onReorderFloors) return;
    const ids = floors.map((f) => f.id);
    const oldIndex = ids.indexOf(String(active.id));
    const newIndex = ids.indexOf(String(over.id));
    if (oldIndex < 0 || newIndex < 0 || oldIndex === newIndex) return;
    onReorderFloors(arrayMove(ids, oldIndex, newIndex));
  };

  const handleDragCancel = () => {
    setActiveDragId(null);
  };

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
            電腦可直接拖曳卡片、手機長按卡片約 0.3 秒浮起後可自由拖曳排序；「完成」由 2D 圖內 3 項確認全勾後自動亮起、藍鈕控制併入總表（樓層歸屬請至「1. 設定樓層」切換）
          </p>
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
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

      {/* Compact Non-Standard Floor Cards with Lift-Up & Auto-Parting */}
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
        onDragCancel={handleDragCancel}
      >
        <SortableContext items={floors.map((f) => f.id)} strategy={rectSortingStrategy}>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {floors.map((floor) => (
              <SortableFloorCard
                key={floor.id}
                floor={floor}
                standardFloor={standardFloor}
                scheduleDict={scheduleDict}
                isEditing={renamingFloorId === floor.id}
                renameDraft={renameDraft}
                canReorder={canReorder}
                onStartRename={
                  onRenameFloor
                    ? () => {
                        setRenamingFloorId(floor.id);
                        setRenameDraft(floor.name);
                      }
                    : undefined
                }
                onRenameDraftChange={setRenameDraft}
                onSubmitRename={() => {
                  const trimmed = renameDraft.trim();
                  if (trimmed && onRenameFloor) {
                    onRenameFloor(floor.id, trimmed);
                  }
                  setRenamingFloorId(null);
                }}
                onCancelRename={() => setRenamingFloorId(null)}
                onToggleCompleted={onToggleCompleted}
                onToggleFloor={onToggleFloor}
                onChangeMultiplier={onChangeMultiplier}
                onResyncSubStandard={onResyncSubStandard}
                onToggleSubStandard={onToggleSubStandard}
                onInspectFloor={onInspectFloor}
                onRequestDelete={onDeleteFloor ? () => setConfirmDeleteFloor(floor) : undefined}
              />
            ))}
          </div>
        </SortableContext>

        <DragOverlay dropAnimation={dropAnimationConfig}>
          {activeDragFloor ? (
            <div className="rounded-xl border p-3 bg-slate-900/95 border-cyan-400 ring-2 ring-cyan-400/55 shadow-2xl shadow-cyan-950/80 scale-[1.03] z-50 cursor-grabbing select-none">
              <FloorCardContent
                floor={activeDragFloor}
                standardFloor={standardFloor}
                scheduleDict={scheduleDict}
                isEditing={false}
                renameDraft=""
                canReorder={canReorder}
                isOverlay
                onRenameDraftChange={() => {}}
                onSubmitRename={() => {}}
                onCancelRename={() => {}}
                onToggleFloor={() => {}}
                onChangeMultiplier={() => {}}
                onInspectFloor={() => {}}
              />
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>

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
