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
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  Ban,
  Building2,
  Check,
  Copy,
  FileText,
  GripVertical,
  Layers,
  Map as MapIcon,
  Minus,
  Pencil,
  Plus,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import type { FloorPlanData } from '../types/project';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';

export type FloorRole = 'standard' | 'non_standard' | 'excluded';

interface FloorSetupTabProps {
  floors: FloorPlanData[];
  onChangeFloorRole: (floorId: string, role: FloorRole) => void;
  onChangeMultiplier: (floorId: string, multiplier: number) => void;
  onRenameFloor: (floorId: string, nextName: string) => void;
  onCloneFloor: (floorId: string) => void;
  onInspectFloor: (floorId: string) => void;
  onDeleteFloor?: (floorId: string) => void;
  onReorderFloors?: (orderedIds: string[]) => void;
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

interface FloorSetupRowContentProps {
  floor: FloorPlanData;
  floorsCount: number;
  isEditing: boolean;
  renameDraft: string;
  canReorder: boolean;
  isOverlay?: boolean;
  onStartRename: () => void;
  onRenameDraftChange: (v: string) => void;
  onSubmitRename: () => void;
  onCancelRename: () => void;
  onChangeFloorRole: (floorId: string, role: FloorRole) => void;
  onChangeMultiplier: (floorId: string, multiplier: number) => void;
  onCloneFloor: (floorId: string) => void;
  onInspectFloor: (floorId: string) => void;
  onRequestDelete?: () => void;
}

const FloorSetupRowContent: React.FC<FloorSetupRowContentProps> = ({
  floor,
  floorsCount,
  isEditing,
  renameDraft,
  canReorder,
  isOverlay = false,
  onStartRename,
  onRenameDraftChange,
  onSubmitRename,
  onCancelRename,
  onChangeFloorRole,
  onChangeMultiplier,
  onCloneFloor,
  onInspectFloor,
  onRequestDelete,
}) => {
  const role: FloorRole = !floor.enabled
    ? 'excluded'
    : floor.is_standard
      ? 'standard'
      : 'non_standard';
  const activeMarkerCount = floor.markers.filter((m) => !m.ignored).length;
  const activeBathCount = floor.bathrooms.filter((b) => !b.deleted).length;
  const hasUnderlay = Boolean(floor.pdf_underlay?.driveFileId || floor.pdf_underlay?.fileName);

  return (
    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
      {/* Left: Drag Handle + Floor Name + Metadata */}
      <div className="min-w-0 flex-1 flex items-start gap-2.5">
        {canReorder && (
          <div
            className={`mt-1 shrink-0 text-slate-500 ${
              isOverlay ? 'text-sky-300' : 'group-hover:text-slate-300'
            }`}
            aria-hidden="true"
            title="長按或拖曳排序"
          >
            <GripVertical className="w-4 h-4" />
          </div>
        )}
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex items-center gap-2 flex-wrap">
            {isEditing && !isOverlay ? (
              <form
                {...stopDragProps}
                onSubmit={(e) => {
                  e.preventDefault();
                  onSubmitRename();
                }}
                className="flex items-center gap-1.5 flex-wrap"
              >
                <input
                  type="text"
                  autoFocus
                  value={renameDraft}
                  onChange={(e) => onRenameDraftChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') onCancelRename();
                  }}
                  placeholder="輸入樓層名稱"
                  className="px-2.5 py-1 rounded-xl bg-slate-950 border border-sky-400 text-xs sm:text-sm font-bold text-white focus:outline-none w-48 sm:w-64"
                />
                <button
                  type="submit"
                  className="p-1.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 cursor-pointer"
                  title="確認名稱（Enter）"
                >
                  <Check className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={onCancelRename}
                  className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white cursor-pointer"
                  title="取消（Esc）"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </form>
            ) : (
              <>
                <h3 className="text-sm sm:text-base font-extrabold text-white break-words">
                  {floor.name}
                </h3>
                {!isOverlay && (
                  <button
                    type="button"
                    {...stopDragProps}
                    onClick={onStartRename}
                    aria-label={`重新命名 ${floor.name}`}
                    title="重新命名此樓層"
                    className="p-1.5 rounded-lg text-slate-400 hover:text-sky-300 hover:bg-slate-800 transition cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                )}
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-slate-400">
            <span>
              門窗 <strong className="font-mono text-slate-200">{activeMarkerCount}</strong> 樘
            </span>
            <span className="text-slate-700">·</span>
            <span>
              浴廁 <strong className="font-mono text-cyan-300">{activeBathCount}</strong> 間
            </span>
            {hasUnderlay && (
              <>
                <span className="text-slate-700">·</span>
                <span className="inline-flex items-center gap-1 text-emerald-300 font-semibold">
                  <FileText className="w-3 h-3" />
                  已綁定底圖
                </span>
              </>
            )}
            {floor.is_duplicate_standard && role === 'excluded' && (
              <>
                <span className="text-slate-700">·</span>
                <span className="text-amber-300/90">重複標準層圖面</span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Right: 3-Segment Role Toggle + Multiplier Stepper + Clone + 2D + Delete */}
      <div
        {...stopDragProps}
        className="flex flex-wrap items-center gap-2 sm:gap-2.5 shrink-0"
      >
        {/* 3-Segment Single-Tap Toggle */}
        <div
          role="group"
          aria-label={`${floor.name} 樓層類型`}
          className="inline-flex rounded-xl bg-slate-950 border border-slate-800 p-1 gap-1"
        >
          <button
            type="button"
            onClick={() => onChangeFloorRole(floor.id, 'standard')}
            aria-pressed={role === 'standard'}
            className={`px-2.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-bold flex items-center gap-1 transition cursor-pointer whitespace-nowrap ${
              role === 'standard'
                ? 'bg-amber-500/20 border border-amber-400/80 text-amber-200 shadow-sm'
                : 'border border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-900'
            }`}
          >
            <Star className={`w-3 h-3 ${role === 'standard' ? 'fill-amber-400 text-amber-400' : ''}`} />
            標準層
          </button>

          <button
            type="button"
            onClick={() => onChangeFloorRole(floor.id, 'non_standard')}
            aria-pressed={role === 'non_standard'}
            className={`px-2.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-bold flex items-center gap-1 transition cursor-pointer whitespace-nowrap ${
              role === 'non_standard'
                ? 'bg-sky-500/20 border border-sky-400/80 text-sky-200 shadow-sm'
                : 'border border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-900'
            }`}
          >
            <Building2 className="w-3 h-3" />
            非標準層
          </button>

          <button
            type="button"
            onClick={() => onChangeFloorRole(floor.id, 'excluded')}
            aria-pressed={role === 'excluded'}
            className={`px-2.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-bold flex items-center gap-1 transition cursor-pointer whitespace-nowrap ${
              role === 'excluded'
                ? 'bg-slate-800 border border-slate-500 text-slate-200 shadow-sm'
                : 'border border-transparent text-slate-500 hover:text-slate-300 hover:bg-slate-900'
            }`}
          >
            <Ban className="w-3 h-3" />
            排除不計
          </button>
        </div>

        {/* Floor Count Stepper */}
        <div
          className={`flex items-center rounded-xl bg-slate-950 border border-slate-700 overflow-hidden ${
            role === 'excluded' ? 'opacity-45' : ''
          }`}
        >
          <button
            type="button"
            disabled={role === 'excluded' || floor.multiplier <= 1}
            onClick={() => onChangeMultiplier(floor.id, Math.max(1, floor.multiplier - 1))}
            aria-label={`減少 ${floor.name} 層數`}
            className="w-8 h-8 flex items-center justify-center text-slate-200 hover:bg-slate-800 active:bg-slate-700 disabled:opacity-40 cursor-pointer"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <span className="min-w-[3.5rem] text-center font-mono text-xs font-extrabold text-sky-300 px-1.5 whitespace-nowrap">
            {floor.multiplier} 層
          </span>
          <button
            type="button"
            disabled={role === 'excluded'}
            onClick={() => onChangeMultiplier(floor.id, floor.multiplier + 1)}
            aria-label={`增加 ${floor.name} 層數`}
            className="w-8 h-8 flex items-center justify-center text-slate-200 hover:bg-slate-800 active:bg-slate-700 disabled:opacity-40 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Clone Button */}
        <button
          type="button"
          onClick={() => onCloneFloor(floor.id)}
          title="深拷貝此樓層（含分戶、點位、公式覆寫與 PDF 底圖參照）"
          className="px-2.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-emerald-300 hover:text-emerald-200 text-xs font-bold flex items-center gap-1 transition cursor-pointer whitespace-nowrap"
        >
          <Copy className="w-3.5 h-3.5" />
          <span>複製</span>
        </button>

        {/* Inspect 2D Button */}
        <button
          type="button"
          onClick={() => onInspectFloor(floor.id)}
          title="檢視此層 2D 平面圖"
          className="px-2.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sky-300 hover:text-sky-200 text-xs font-bold flex items-center gap-1 transition cursor-pointer whitespace-nowrap"
        >
          <MapIcon className="w-3.5 h-3.5" />
          <span>看 2D</span>
        </button>

        {/* Delete Button */}
        {onRequestDelete && (
          <button
            type="button"
            disabled={floorsCount <= 1}
            onClick={onRequestDelete}
            aria-label={`刪除 ${floor.name}`}
            title={floorsCount <= 1 ? '至少須保留 1 張樓層' : '移除此張平面圖'}
            className="p-2 rounded-xl bg-slate-950 hover:bg-rose-950/60 disabled:opacity-35 text-slate-400 hover:text-rose-300 border border-slate-800 hover:border-rose-500/50 transition cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );
};

interface SortableFloorSetupRowProps extends FloorSetupRowContentProps {}

const SortableFloorSetupRow: React.FC<SortableFloorSetupRowProps> = (props) => {
  const { floor, isEditing, canReorder } = props;
  const role: FloorRole = !floor.enabled
    ? 'excluded'
    : floor.is_standard
      ? 'standard'
      : 'non_standard';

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
      className={`group rounded-2xl border p-3.5 select-none transition-colors ${
        isDragging
          ? 'opacity-25 scale-[0.98] border-dashed border-sky-500/60 bg-slate-900/30'
          : role === 'standard'
            ? 'bg-slate-900 border-amber-500/45 shadow-sm shadow-amber-950/20'
            : role === 'non_standard'
              ? 'bg-slate-900 border-sky-500/35 shadow-sm shadow-sky-950/20'
              : 'bg-slate-900/50 border-slate-800/80 opacity-75'
      } ${canReorder && !isEditing ? 'cursor-grab active:cursor-grabbing' : ''}`}
    >
      <FloorSetupRowContent {...props} />
    </div>
  );
};

export const FloorSetupTab: React.FC<FloorSetupTabProps> = ({
  floors,
  onChangeFloorRole,
  onChangeMultiplier,
  onRenameFloor,
  onCloneFloor,
  onInspectFloor,
  onDeleteFloor,
  onReorderFloors,
}) => {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDeleteFloor, setConfirmDeleteFloor] = useState<FloorPlanData | null>(null);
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

  const summary = useMemo(() => {
    let stdTotal = 0;
    let nonStdTotal = 0;
    let stdCards = 0;
    let nonStdCards = 0;
    let excludedCards = 0;

    for (const fl of floors) {
      if (!fl.enabled) {
        excludedCards += 1;
        continue;
      }
      const mult = Math.max(0, fl.multiplier || 0);
      if (fl.is_standard) {
        stdCards += 1;
        stdTotal += mult;
      } else {
        nonStdCards += 1;
        nonStdTotal += mult;
      }
    }

    return {
      stdTotal,
      nonStdTotal,
      grandTotal: stdTotal + nonStdTotal,
      stdCards,
      nonStdCards,
      excludedCards,
    };
  }, [floors]);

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
    <div className="space-y-3.5 pb-8">
      {/* Top Live Floor Summary Header */}
      <div className="rounded-2xl bg-slate-900/95 border border-slate-800 p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-sm sm:text-base font-extrabold text-white flex items-center gap-2">
            <Layers className="w-4 h-4 text-sky-400" />
            第一步：樓層設定總控台
          </h2>
          <p className="text-[11px] sm:text-xs text-slate-400 leading-relaxed">
            統一設定每張平面圖為「標準層／非標準層／排除不計」與各層層數，亦可一鍵「複製」樓層處理同格局不同工法。
            {canReorder && (
              <span className="text-sky-300/90 font-semibold ml-1">
                （電腦拖曳／手機長按卡片可自訂排序）
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="rounded-xl bg-slate-950 border border-sky-500/40 px-3 py-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs sm:text-sm">
            <span className="text-amber-300 font-bold whitespace-nowrap">
              標準層 <strong className="font-mono text-base">{summary.stdTotal}</strong> 層
            </span>
            <span className="text-slate-500 font-bold">＋</span>
            <span className="text-sky-300 font-bold whitespace-nowrap">
              非標準層 <strong className="font-mono text-base">{summary.nonStdTotal}</strong> 層
            </span>
            <span className="text-slate-500 font-bold">＝</span>
            <span className="text-emerald-300 font-extrabold whitespace-nowrap">
              總計 <strong className="font-mono text-base">{summary.grandTotal}</strong> 層
            </span>
          </div>

          {summary.excludedCards > 0 && (
            <span className="px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-[11px] font-bold text-slate-400 whitespace-nowrap">
              排除不計 <strong className="font-mono text-slate-200">{summary.excludedCards}</strong> 張
            </span>
          )}
        </div>
      </div>

      {/* Floor Control List with Drag-to-Reorder */}
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
        onDragCancel={handleDragCancel}
      >
        <SortableContext items={floors.map((f) => f.id)} strategy={verticalListSortingStrategy}>
          <div className="space-y-2.5">
            {floors.map((floor) => {
              const isEditing = renamingId === floor.id;
              return (
                <SortableFloorSetupRow
                  key={floor.id}
                  floor={floor}
                  floorsCount={floors.length}
                  isEditing={isEditing}
                  renameDraft={renameDraft}
                  canReorder={canReorder}
                  onStartRename={() => {
                    setRenamingId(floor.id);
                    setRenameDraft(floor.name);
                  }}
                  onRenameDraftChange={setRenameDraft}
                  onSubmitRename={() => {
                    const trimmed = renameDraft.trim();
                    if (trimmed) {
                      onRenameFloor(floor.id, trimmed);
                    }
                    setRenamingId(null);
                  }}
                  onCancelRename={() => setRenamingId(null)}
                  onChangeFloorRole={onChangeFloorRole}
                  onChangeMultiplier={onChangeMultiplier}
                  onCloneFloor={onCloneFloor}
                  onInspectFloor={onInspectFloor}
                  onRequestDelete={onDeleteFloor ? () => setConfirmDeleteFloor(floor) : undefined}
                />
              );
            })}
          </div>
        </SortableContext>

        <DragOverlay dropAnimation={dropAnimationConfig}>
          {activeDragFloor ? (
            <div className="rounded-2xl border p-3.5 bg-slate-900/95 border-sky-400 ring-2 ring-sky-400/55 shadow-2xl shadow-sky-950/80 scale-[1.02] z-50 cursor-grabbing select-none">
              <FloorSetupRowContent
                floor={activeDragFloor}
                floorsCount={floors.length}
                isEditing={false}
                renameDraft=""
                canReorder={canReorder}
                isOverlay
                onStartRename={() => {}}
                onRenameDraftChange={() => {}}
                onSubmitRename={() => {}}
                onCancelRename={() => {}}
                onChangeFloorRole={() => {}}
                onChangeMultiplier={() => {}}
                onCloneFloor={() => {}}
                onInspectFloor={() => {}}
              />
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>

      {/* Delete Floor Confirmation Modal */}
      <ConfirmDeleteModal
        open={Boolean(confirmDeleteFloor && onDeleteFloor)}
        title="確認移除此樓層平面圖？"
        description={
          confirmDeleteFloor ? (
            <>
              即將移除「<strong className="text-white">{confirmDeleteFloor.name}</strong>」（
              <span className="font-mono font-bold text-amber-300">
                {confirmDeleteFloor.multiplier} 層
              </span>
              ，含{' '}
              <span className="font-mono font-bold text-amber-300">
                {confirmDeleteFloor.markers.filter((m) => !m.ignored).length}
              </span>{' '}
              樘門窗標點）。若只是暫時不計入算量，建議改點「排除不計」即可保留資料。
            </>
          ) : null
        }
        impactNote="移除後將立即重算全案門窗數量、米數與未稅總計（可於頂部點「復原」還原）。"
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
