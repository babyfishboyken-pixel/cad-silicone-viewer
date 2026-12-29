import React, { useEffect, useRef, useState } from 'react';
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
  Check,
  ChevronRight,
  Clock,
  Cloud,
  CloudOff,
  FlaskConical,
  FolderOpen,
  GripVertical,
  LayoutGrid,
  Pencil,
  RefreshCw,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import type { EngineConnectionInfo } from '../services/localEngineApi';

export interface LobbyProjectCard {
  id: string;
  name: string;
  isDemo: boolean;
  isUnsavedLocal?: boolean;
  isCurrentlyOpen?: boolean;
  isLastActive?: boolean;
  hasUnsavedChanges?: boolean;
  confirmedTotal?: number;
  updatedAt?: string;
  source?: string;
  standardFloors?: number;
  unitCount?: number;
  bathCount?: number;
  workflowCompletedCount?: number;
}

interface ProjectLobbyProps {
  cards: LobbyProjectCard[];
  hasGasConfig: boolean;
  isLegacyGas?: boolean;
  detectedGasVersion?: string | null;
  syncStatus: 'idle' | 'syncing_list' | 'fetching_project' | 'synced' | 'offline';
  refreshingList: boolean;
  openingProjectId: string | null;
  deletingProjectId?: string | null;
  engineInfo: EngineConnectionInfo;
  isEngineOnline: boolean;
  editingProjectId?: string | null;
  onEditingProjectIdChange?: (projectId: string | null) => void;
  onOpenProjectAssets: () => void;
  onOpenProject: (cardId: string) => void;
  onReorderProjects: (orderedIds: string[]) => void;
  onRenameProject: (oldId: string, newName: string) => Promise<boolean>;
  onRequestDeleteProject: (card: LobbyProjectCard) => void;
  onRefreshList: () => void;
  onOpenSettings: () => void;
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

function formatUpdatedAt(raw?: string): string {
  const s = String(raw || '').trim();
  if (!s) return '尚未同步時間';
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Taipei',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(d);
    const get = (t: string) => parts.find((p) => p.type === t)?.value || '00';
    return `${get('year')}/${get('month')}/${get('day')} ${get('hour')}:${get('minute')}`;
  } catch {
    return s;
  }
}

interface CardContentProps {
  card: LobbyProjectCard;
  isEditing: boolean;
  isSavingRename: boolean;
  isDeleting: boolean;
  renameDraft: string;
  isOpening: boolean;
  isOverlay?: boolean;
  onStartEdit: () => void;
  onRequestDelete: () => void;
  onRenameDraftChange: (v: string) => void;
  onSubmitRename: () => void;
  onCancelRename: () => void;
}

const ProjectCardContent: React.FC<CardContentProps> = ({
  card,
  isEditing,
  isSavingRename,
  isDeleting,
  renameDraft,
  isOpening,
  isOverlay = false,
  onStartEdit,
  onRequestDelete,
  onRenameDraftChange,
  onSubmitRename,
  onCancelRename,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isEditing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [isEditing]);

  const stopAll = (e: React.SyntheticEvent) => {
    e.stopPropagation();
  };

  const hasSpecs =
    (card.standardFloors ?? 0) > 0 ||
    (card.unitCount ?? 0) > 0 ||
    (card.bathCount ?? 0) > 0;

  return (
    <div className="flex flex-col h-full gap-3">
      {/* Top Row: Source Icon + Badges + Edit Name Button + Grip */}
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[11px] font-bold shrink-0 ${
              card.isDemo
                ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                : card.isUnsavedLocal
                  ? 'bg-violet-500/15 border-violet-500/40 text-violet-300'
                  : 'bg-sky-500/15 border-sky-500/35 text-sky-300'
            }`}
          >
            {card.isDemo ? (
              <FlaskConical className="w-3 h-3" />
            ) : (
              <Cloud className="w-3 h-3" />
            )}
            {card.isDemo ? '範例 Demo' : card.isUnsavedLocal ? '尚未存雲端' : '雲端案場'}
          </span>

          {card.isCurrentlyOpen && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/35 text-[10px] font-bold text-emerald-300 shrink-0">
              目前開啟
            </span>
          )}

          {card.hasUnsavedChanges && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-amber-500/20 border border-amber-500/45 text-[10px] font-bold text-amber-200 shrink-0">
              未儲存
            </span>
          )}

          {!card.isCurrentlyOpen && card.isLastActive && !card.isDemo && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-slate-800 border border-slate-700 text-[10px] font-semibold text-slate-300 shrink-0">
              上次開啟
            </span>
          )}

          {typeof card.workflowCompletedCount === 'number' && (
            <span
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] font-mono font-bold shrink-0 ${
                card.workflowCompletedCount >= 6
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                  : card.workflowCompletedCount > 0
                    ? 'bg-sky-500/15 border-sky-500/35 text-sky-300'
                    : 'bg-slate-900 border-slate-800 text-slate-400'
              }`}
              title="6 步驟作業進度"
            >
              進度 {card.workflowCompletedCount}/6
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {!card.isDemo && !isEditing && !isOverlay && (
            <>
              <button
                type="button"
                disabled={isDeleting}
                onPointerDown={stopAll}
                onMouseDown={stopAll}
                onTouchStart={stopAll}
                onClick={(e) => {
                  e.stopPropagation();
                  onStartEdit();
                }}
                aria-label={`編輯案場名稱：${card.name}`}
                title="編輯案場名稱"
                className="p-1.5 rounded-lg text-slate-400 hover:text-sky-300 hover:bg-slate-800/90 border border-transparent hover:border-slate-700 disabled:opacity-40 transition cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onPointerDown={stopAll}
                onMouseDown={stopAll}
                onTouchStart={stopAll}
                onClick={(e) => {
                  e.stopPropagation();
                  onRequestDelete();
                }}
                aria-label={`刪除案場：${card.name}`}
                title="刪除案場"
                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-300 hover:bg-rose-500/15 border border-transparent hover:border-rose-500/40 disabled:opacity-40 transition cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </>
          )}
          <span
            aria-hidden="true"
            title="拖曳排序"
            className={`p-1 rounded-lg ${isOverlay ? 'text-sky-400' : 'text-slate-600'}`}
          >
            <GripVertical className="w-4 h-4" />
          </span>
        </div>
      </div>

      {/* Title / Inline Rename Area */}
      <div className="min-h-[2.75rem] flex items-center">
        {isEditing ? (
          <form
            onClick={stopAll}
            onPointerDown={stopAll}
            onMouseDown={stopAll}
            onTouchStart={stopAll}
            onKeyDown={stopAll}
            onSubmit={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onSubmitRename();
            }}
            className="w-full flex items-center gap-1.5"
          >
            <input
              ref={inputRef}
              type="text"
              value={renameDraft}
              disabled={isSavingRename}
              onChange={(e) => onRenameDraftChange(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Escape') {
                  e.preventDefault();
                  onCancelRename();
                }
              }}
              placeholder="輸入新的案場名稱"
              className="min-w-0 flex-1 rounded-xl bg-slate-950 border border-sky-400 px-3 py-1.5 text-sm font-bold text-white focus:outline-none focus:ring-2 focus:ring-sky-500/40 disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={isSavingRename}
              aria-label="確認重新命名"
              title="確認（Enter）"
              className="shrink-0 p-2 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-slate-950 font-bold transition cursor-pointer"
            >
              {isSavingRename ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <Check className="w-4 h-4" />
              )}
            </button>
            <button
              type="button"
              disabled={isSavingRename}
              onClick={(e) => {
                e.stopPropagation();
                onCancelRename();
              }}
              aria-label="取消重新命名"
              title="取消（Esc）"
              className="shrink-0 p-2 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-60 text-slate-300 hover:text-white transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </form>
        ) : (
          <h2 className="text-base font-extrabold text-slate-100 leading-snug line-clamp-2 break-words">
            {card.name}
          </h2>
        )}
      </div>

      {/* Pre-tax Total & Compact Spec Pills */}
      <div className="rounded-xl bg-slate-950/75 border border-slate-800/80 px-3 py-2.5 space-y-2">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[11px] font-medium text-slate-400">未稅總價</span>
          {card.confirmedTotal != null ? (
            <span className="font-mono text-lg font-extrabold text-emerald-300 tracking-tight">
              ${Number(card.confirmedTotal).toLocaleString()}
            </span>
          ) : (
            <span className="text-xs font-semibold text-slate-500">尚未結算</span>
          )}
        </div>

        {hasSpecs && (
          <div className="flex items-center gap-1.5 flex-wrap pt-1.5 border-t border-slate-800/70">
            {(card.standardFloors ?? 0) > 0 && (
              <span className="px-1.5 py-0.5 rounded-md bg-slate-900 border border-slate-800 text-[10.5px] font-mono text-slate-300">
                標準層 {card.standardFloors} F
              </span>
            )}
            {(card.unitCount ?? 0) > 0 && (
              <span className="px-1.5 py-0.5 rounded-md bg-slate-900 border border-slate-800 text-[10.5px] font-mono text-slate-300">
                {card.unitCount} 戶/層
              </span>
            )}
            {(card.bathCount ?? 0) > 0 && (
              <span className="px-1.5 py-0.5 rounded-md bg-slate-900 border border-slate-800 text-[10.5px] font-mono text-slate-300">
                {card.bathCount} 浴/層
              </span>
            )}
          </div>
        )}
      </div>

      {/* Footer: Updated Timestamp + Enter Workspace Cue */}
      <div className="mt-auto pt-1 flex items-center justify-between gap-2 text-[11px]">
        <span className="inline-flex items-center gap-1 text-slate-400 min-w-0 truncate">
          <Clock className="w-3 h-3 shrink-0 text-slate-500" />
          <span className="truncate font-mono">
            {card.isDemo ? '內建範例資料' : formatUpdatedAt(card.updatedAt)}
          </span>
        </span>

        <span
          className={`inline-flex items-center gap-1 font-bold shrink-0 ${
            isOpening ? 'text-sky-300' : 'text-sky-400 group-hover:text-sky-300'
          }`}
        >
          {isOpening ? (
            <>
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              載入中...
            </>
          ) : (
            <>
              進入工作台
              <ChevronRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
            </>
          )}
        </span>
      </div>
    </div>
  );
};

interface SortableProjectCardProps {
  card: LobbyProjectCard;
  isEditing: boolean;
  isSavingRename: boolean;
  isDeleting: boolean;
  renameDraft: string;
  isOpening: boolean;
  disableInteractions: boolean;
  justDraggedRef: React.MutableRefObject<boolean>;
  onOpen: () => void;
  onStartEdit: () => void;
  onRequestDelete: () => void;
  onRenameDraftChange: (v: string) => void;
  onSubmitRename: () => void;
  onCancelRename: () => void;
}

const SortableProjectCard: React.FC<SortableProjectCardProps> = ({
  card,
  isEditing,
  isSavingRename,
  isDeleting,
  renameDraft,
  isOpening,
  disableInteractions,
  justDraggedRef,
  onOpen,
  onStartEdit,
  onRequestDelete,
  onRenameDraftChange,
  onSubmitRename,
  onCancelRename,
}) => {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: card.id,
    disabled: isEditing || isDeleting || disableInteractions,
  });

  const style: React.CSSProperties = {
    transform: CSS.Translate.toString(transform),
    transition: transition || 'transform 220ms cubic-bezier(0.25, 1, 0.5, 1)',
    touchAction: isDragging ? 'none' : 'pan-y',
  };

  const handleCardClick = () => {
    if (isEditing || justDraggedRef.current || disableInteractions) return;
    onOpen();
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      onClick={handleCardClick}
      onContextMenu={(e) => {
        if (!isEditing) e.preventDefault();
      }}
      className={`group rounded-2xl border p-4 flex flex-col outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 transition-colors ${
        !isEditing ? 'no-select-touch' : ''
      } ${
        isDragging
          ? 'opacity-25 scale-[0.98] border-dashed border-sky-500/50 bg-slate-900/40'
          : isEditing
            ? 'bg-slate-900 border-sky-400/80 shadow-lg shadow-sky-950/40 cursor-default'
            : card.isCurrentlyOpen
              ? 'bg-slate-900 border-emerald-500/45 hover:border-emerald-400/70 hover:bg-slate-900/95 shadow-md shadow-emerald-950/20 cursor-pointer'
              : card.isDemo
                ? 'bg-slate-900/85 border-amber-500/30 hover:border-amber-400/60 hover:bg-slate-900 cursor-pointer'
                : 'bg-slate-900/90 border-slate-800 hover:border-sky-500/50 hover:bg-slate-900 cursor-pointer'
      }`}
    >
      <ProjectCardContent
        card={card}
        isEditing={isEditing}
        isSavingRename={isSavingRename}
        isDeleting={isDeleting}
        renameDraft={renameDraft}
        isOpening={isOpening}
        onStartEdit={onStartEdit}
        onRequestDelete={onRequestDelete}
        onRenameDraftChange={onRenameDraftChange}
        onSubmitRename={onSubmitRename}
        onCancelRename={onCancelRename}
      />
    </div>
  );
};

export const ProjectLobby: React.FC<ProjectLobbyProps> = ({
  cards,
  hasGasConfig,
  isLegacyGas = false,
  detectedGasVersion = null,
  syncStatus,
  refreshingList,
  openingProjectId,
  deletingProjectId = null,
  engineInfo,
  isEngineOnline,
  editingProjectId: controlledEditingId,
  onEditingProjectIdChange,
  onOpenProjectAssets,
  onOpenProject,
  onReorderProjects,
  onRenameProject,
  onRequestDeleteProject,
  onRefreshList,
  onOpenSettings,
}) => {
  const [activeDragId, setActiveDragId] = useState<string | null>(null);
  const [uncontrolledEditingId, setUncontrolledEditingId] = useState<string | null>(null);
  const isControlledEditing = controlledEditingId !== undefined;
  const editingId = isControlledEditing ? controlledEditingId : uncontrolledEditingId;
  const setEditingId = (nextId: string | null) => {
    if (!isControlledEditing) {
      setUncontrolledEditingId(nextId);
    }
    onEditingProjectIdChange?.(nextId);
  };
  const [renameDraft, setRenameDraft] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const justDraggedRef = useRef(false);
  const dragResetTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (editingId === null) {
      setRenameDraft('');
    }
  }, [editingId]);

  useEffect(() => {
    return () => {
      if (dragResetTimerRef.current !== null) {
        window.clearTimeout(dragResetTimerRef.current);
      }
    };
  }, []);

  const sensors = useSensors(
    useSensor(MouseSensor, {
      activationConstraint: { distance: 6 },
    }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 280, tolerance: 8 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  const scheduleClearJustDragged = () => {
    if (dragResetTimerRef.current !== null) {
      window.clearTimeout(dragResetTimerRef.current);
    }
    dragResetTimerRef.current = window.setTimeout(() => {
      dragResetTimerRef.current = null;
      justDraggedRef.current = false;
    }, 150);
  };

  const handleDragStart = (event: DragStartEvent) => {
    setActiveDragId(String(event.active.id));
    justDraggedRef.current = true;
    try {
      navigator.vibrate?.(15);
    } catch {
      // ignore unsupported vibration
    }
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    setActiveDragId(null);
    if (over && active.id !== over.id) {
      const cardIds = cards.map((c) => c.id);
      const oldIndex = cardIds.indexOf(String(active.id));
      const newIndex = cardIds.indexOf(String(over.id));
      if (oldIndex !== -1 && newIndex !== -1) {
        const nextOrder = arrayMove(cardIds, oldIndex, newIndex);
        onReorderProjects(nextOrder);
      }
    }
    scheduleClearJustDragged();
  };

  const handleDragCancel = () => {
    setActiveDragId(null);
    scheduleClearJustDragged();
  };

  const handleSubmitRename = async (oldId: string) => {
    if (renamingId) return;
    setRenamingId(oldId);
    try {
      const ok = await onRenameProject(oldId, renameDraft);
      if (ok) {
        setEditingId(null);
        setRenameDraft('');
      }
    } finally {
      setRenamingId(null);
    }
  };

  const activeCard = activeDragId ? cards.find((c) => c.id === activeDragId) ?? null : null;
  const cloudCount = cards.filter((c) => !c.isDemo && !c.isUnsavedLocal).length;
  const unsavedLocalCount = cards.filter((c) => c.isUnsavedLocal).length;
  const isBusyList = refreshingList || syncStatus === 'syncing_list';

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col overflow-x-clip">
      {/* Sticky Top Lobby Header */}
      <header className="sticky top-0 z-30 bg-slate-950/90 backdrop-blur-md border-b border-slate-800/90 safe-top">
        <div className="max-w-7xl mx-auto px-3 sm:px-5 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-sky-500/15 border border-sky-500/35 text-sky-400 shrink-0">
              <LayoutGrid className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <h1 className="text-base sm:text-lg font-extrabold text-white truncate">
                  案場主選單
                </h1>
                <span
                  title={`版本型號：${__APP_FULL_VERSION__}`}
                  className="shrink-0 px-1.5 py-0.5 rounded-md bg-slate-900/90 border border-slate-800 text-[10px] font-mono text-slate-400 select-none"
                >
                  {__APP_VERSION__}
                </span>
                {hasGasConfig && syncStatus === 'syncing_list' && (
                  <span className="hidden md:inline-flex shrink-0 items-center gap-1 px-2 py-0.5 rounded-full bg-sky-500/15 border border-sky-500/40 text-[10px] font-bold text-sky-300">
                    <RefreshCw className="w-2.5 h-2.5 animate-spin" />
                    同步清單中...
                  </span>
                )}
                {hasGasConfig && syncStatus === 'offline' && (
                  <span className="hidden md:inline-flex shrink-0 items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/40 text-[10px] font-bold text-amber-300">
                    <CloudOff className="w-2.5 h-2.5" />
                    離線快取
                  </span>
                )}
              </div>
              <p className="hidden sm:block text-[11px] text-slate-400 truncate">
                專案大廳 · 工程矽利康算量工作台
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {(() => {
              const bv = engineInfo.backendVersion
                ? engineInfo.backendVersion.startsWith('v')
                  ? engineInfo.backendVersion
                  : `v${engineInfo.backendVersion}`
                : '';
              const onlineTitle =
                bv || engineInfo.startedAt || engineInfo.geminiModel
                  ? `後端版本：${bv || '未知'}｜啟動時間：${engineInfo.startedAt || '未知'}｜AI 模型：${engineInfo.geminiModel || '未知'}（${engineInfo.channel === 'remote' ? '遠端 HTTPS' : '本機'}）— 點擊管理專案圖資`
                  : `🟢 電腦在線（${engineInfo.channel === 'remote' ? '遠端 HTTPS' : '本機'}）— 點擊管理專案圖資`;
              return (
                <button
                  type="button"
                  onClick={onOpenProjectAssets}
                  aria-label="專案圖資"
                  title={
                    isEngineOnline
                      ? onlineTitle
                      : '🟠 電腦離線・暫停上傳與本機解析（仍可檢視說明）'
                  }
                  className={`px-2.5 sm:px-3.5 py-2 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap ${
                    isEngineOnline
                      ? 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/45 text-emerald-200'
                      : 'bg-slate-900/90 hover:bg-slate-800 border-amber-500/45 text-slate-300'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      engineInfo.state === 'checking'
                        ? 'bg-sky-400 animate-ping'
                        : isEngineOnline
                          ? 'bg-emerald-400'
                          : 'bg-amber-400'
                    }`}
                  />
                  <FolderOpen className="w-4 h-4 shrink-0" />
                  <span className="hidden sm:inline">專案圖資</span>
                </button>
              );
            })()}
            <button
              type="button"
              onClick={onRefreshList}
              disabled={isBusyList}
              aria-label="重新整理雲端案場清單"
              title="拉取最新雲端案場清單"
              className="px-2.5 sm:px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 border border-slate-700/90 text-slate-200 hover:text-white text-xs font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap"
            >
              <RefreshCw
                className={`w-4 h-4 ${isBusyList ? 'animate-spin text-sky-400' : 'text-sky-400'}`}
              />
              <span className="hidden sm:inline">重新整理</span>
            </button>
            <button
              type="button"
              onClick={onOpenSettings}
              aria-label="設定"
              title="GAS 雲端設定"
              className="p-2 sm:px-3 sm:py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700/90 text-slate-300 hover:text-white text-xs font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap"
            >
              <Settings className="w-4 h-4" />
              <span className="hidden sm:inline">設定</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-5 pt-4 pb-10 space-y-4">
        {/* Proactive Legacy GAS Warning Banner */}
        {hasGasConfig && isLegacyGas && (
          <div className="rounded-2xl bg-amber-950/45 border border-amber-500/45 p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <div className="p-2 rounded-xl bg-amber-500/20 text-amber-300 shrink-0">
                <AlertTriangle className="w-4 h-4" />
              </div>
              <div className="space-y-0.5 text-xs">
                <div className="font-bold text-amber-200">
                  偵測到雲端 GAS 仍為舊版（{detectedGasVersion ? `v${detectedGasVersion}` : 'v3.0'}），存檔與刪除容易逾時
                </div>
                <p className="text-slate-300 leading-relaxed">
                  請將專案最新版 <code className="text-amber-200">Code.gs</code>（v4.1）貼至 Google Apps Script 並部署為「新版本」（網址不變），即可啟用 Gzip 壓縮、Drive 快照與批次極速讀寫。
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenSettings}
              className="shrink-0 px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold flex items-center gap-1.5 transition cursor-pointer"
            >
              <Settings className="w-3.5 h-3.5" />
              前往設定測試版本
            </button>
          </div>
        )}

        {/* Unconfigured Cloud Notice */}
        {!hasGasConfig && (
          <div className="rounded-2xl bg-sky-950/40 border border-sky-500/35 p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <div className="p-2 rounded-xl bg-sky-500/15 text-sky-400 shrink-0">
                <CloudOff className="w-4 h-4" />
              </div>
              <div className="space-y-0.5 text-xs">
                <div className="font-bold text-sky-200">
                  尚未綁定 Google 試算表雲端連線
                </div>
                <p className="text-slate-300 leading-relaxed">
                  目前可先點擊下方「範例 Demo」卡片體驗完整算量工作台，或點擊設定綁定 GAS 網址與金鑰同步雲端案場。
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenSettings}
              className="shrink-0 px-3.5 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-extrabold flex items-center gap-1.5 transition cursor-pointer"
            >
              <Settings className="w-3.5 h-3.5" />
              前往連線設定
            </button>
          </div>
        )}

        {/* Summary & Drag Hint Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
          <div className="flex items-center gap-2 flex-wrap text-xs">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-slate-900 border border-slate-800 text-slate-300">
              <Cloud className="w-3.5 h-3.5 text-sky-400" />
              雲端案場 <strong className="font-mono text-white">{cloudCount}</strong> 個
            </span>
            {unsavedLocalCount > 0 && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-violet-500/15 border border-violet-500/35 text-violet-200">
                本機新案 <strong className="font-mono text-white">{unsavedLocalCount}</strong> 個
              </span>
            )}
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-slate-900 border border-slate-800 text-slate-300">
              <FlaskConical className="w-3.5 h-3.5 text-amber-400" />
              範例 <strong className="font-mono text-white">1</strong> 個
            </span>
          </div>

          <p className="text-[11px] text-slate-400 flex items-center gap-1">
            <GripVertical className="w-3.5 h-3.5 text-slate-500" />
            電腦拖曳／手機長按卡片可自訂排序
          </p>
        </div>

        {/* Sortable Project Cards Grid */}
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
          onDragCancel={handleDragCancel}
        >
          <SortableContext items={cards.map((c) => c.id)} strategy={rectSortingStrategy}>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {cards.map((card) => (
                <SortableProjectCard
                  key={card.id}
                  card={card}
                  isEditing={editingId === card.id}
                  isSavingRename={renamingId === card.id}
                  isDeleting={deletingProjectId === card.id}
                  renameDraft={editingId === card.id ? renameDraft : ''}
                  isOpening={openingProjectId === card.id}
                  disableInteractions={Boolean(openingProjectId) || Boolean(deletingProjectId)}
                  justDraggedRef={justDraggedRef}
                  onOpen={() => onOpenProject(card.id)}
                  onStartEdit={() => {
                    setEditingId(card.id);
                    setRenameDraft(card.name);
                  }}
                  onRequestDelete={() => onRequestDeleteProject(card)}
                  onRenameDraftChange={setRenameDraft}
                  onSubmitRename={() => void handleSubmitRename(card.id)}
                  onCancelRename={() => {
                    setEditingId(null);
                    setRenameDraft('');
                  }}
                />
              ))}
            </div>
          </SortableContext>

          <DragOverlay dropAnimation={dropAnimationConfig}>
            {activeCard ? (
              <div className="rounded-2xl border border-sky-400 ring-2 ring-sky-400/55 bg-slate-900 p-4 scale-[1.03] shadow-2xl shadow-sky-950/80 z-50 cursor-grabbing">
                <ProjectCardContent
                  card={activeCard}
                  isEditing={false}
                  isSavingRename={false}
                  isDeleting={false}
                  renameDraft=""
                  isOpening={false}
                  isOverlay
                  onStartEdit={() => {}}
                  onRequestDelete={() => {}}
                  onRenameDraftChange={() => {}}
                  onSubmitRename={() => {}}
                  onCancelRename={() => {}}
                />
              </div>
            ) : null}
          </DragOverlay>
        </DndContext>
      </main>
    </div>
  );
};
