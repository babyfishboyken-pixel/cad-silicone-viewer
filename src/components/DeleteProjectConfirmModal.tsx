import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, HardDrive, RefreshCw, Trash2, X } from 'lucide-react';
import type { LobbyProjectCard } from './ProjectLobby';

interface DeleteProjectConfirmModalProps {
  card: LobbyProjectCard | null;
  isDeleting: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}

export const DeleteProjectConfirmModal: React.FC<DeleteProjectConfirmModalProps> = ({
  card,
  isDeleting,
  error,
  onCancel,
  onConfirm,
}) => {
  const [confirmedCheck, setConfirmedCheck] = useState(false);

  useEffect(() => {
    setConfirmedCheck(false);
  }, [card?.id]);

  useEffect(() => {
    if (!card) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isDeleting) {
        onCancel();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [card, isDeleting, onCancel]);

  if (!card || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[115] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
      onClick={() => {
        if (!isDeleting) onCancel();
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-project-modal-title"
        className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-slate-900 border border-rose-500/55 shadow-2xl p-5 space-y-4 safe-bottom"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-rose-500/20 border border-rose-500/45 flex items-center justify-center text-rose-400 shrink-0">
              <Trash2 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3
                id="delete-project-modal-title"
                className="text-base font-extrabold text-rose-200 leading-snug"
              >
                刪除案場確認
              </h3>
              <p className="text-[11px] text-slate-400">
                {card.isUnsavedLocal
                  ? '本機尚未存雲端案場（僅清除本機暫存）'
                  : '將同步自 Google 試算表永久移除'}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isDeleting}
            onClick={onCancel}
            aria-label="關閉刪除視窗"
            className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white disabled:opacity-50 shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Project Summary */}
        <div className="rounded-xl bg-slate-950 border border-slate-800 p-3.5 space-y-2 text-xs">
          <div className="flex items-start justify-between gap-3">
            <span className="text-slate-400 shrink-0">案場名稱</span>
            <span className="font-extrabold text-white text-right break-words">
              {card.name}
            </span>
          </div>
          <div className="flex items-center justify-between gap-3 pt-1.5 border-t border-slate-800/80">
            <span className="text-slate-400 shrink-0">未稅總價</span>
            {card.confirmedTotal != null ? (
              <span className="font-mono text-sm font-extrabold text-emerald-300">
                ${Number(card.confirmedTotal).toLocaleString()}
              </span>
            ) : (
              <span className="text-slate-500 font-semibold">尚未結算</span>
            )}
          </div>
          <div className="flex items-center justify-between gap-3 pt-1.5 border-t border-slate-800/80">
            <span className="text-slate-400 shrink-0">資料來源</span>
            <span className="font-semibold text-slate-200">
              {card.isUnsavedLocal ? '本機尚未存雲端案場' : '雲端案場（Google 試算表）'}
            </span>
          </div>
        </div>

        {/* Scope & Drive Backup Notice */}
        <div className="rounded-xl bg-rose-950/30 border border-rose-500/35 px-3.5 py-2.5 space-y-1.5 text-[11px] leading-relaxed">
          <div className="flex items-start gap-2 text-rose-200">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <span>
              {card.isUnsavedLocal ? (
                <>確認後將移除本機中的未儲存案場與排序紀錄，此動作無法復原。</>
              ) : (
                <>
                  確認後將移除 Google 試算表中屬於此案場的所有資料列（
                  <code className="text-rose-100">1_案場總覽</code>、
                  <code className="text-rose-100">2_請款總表彙整</code>、
                  <code className="text-rose-100">3_標準層戶別明細</code>、
                  <code className="text-rose-100">SYS_DATA</code>
                  ）以及本機快取與排序，不影響其他案場。
                </>
              )}
            </span>
          </div>
          {!card.isUnsavedLocal && (
            <div className="flex items-start gap-2 text-sky-200/95 pt-1 border-t border-rose-500/20">
              <HardDrive className="w-3.5 h-3.5 text-sky-400 shrink-0 mt-0.5" />
              <span>
                <strong>Google Drive 原始圖資備份將預設保留：</strong>
                僅移除案場索引，不會刪除 <code className="text-sky-100">project_assets</code> 內的原始圖資／PDF 底圖。
              </span>
            </div>
          )}
        </div>

        {/* Explicit Anti-Misclick Checkbox */}
        <label className="flex items-center gap-2.5 rounded-xl bg-slate-950/70 border border-slate-800 hover:border-rose-500/45 px-3.5 py-2.5 cursor-pointer select-none transition">
          <input
            type="checkbox"
            checked={confirmedCheck}
            disabled={isDeleting}
            onChange={(e) => setConfirmedCheck(e.target.checked)}
            className="w-4 h-4 rounded border-slate-600 accent-rose-500 cursor-pointer shrink-0"
          />
          <span className="text-xs font-bold text-slate-200">
            我確定要永久刪除此案場（無法復原）
          </span>
        </label>

        {error && (
          <div className="rounded-xl bg-rose-500/15 border border-rose-500/50 px-3.5 py-2.5 text-xs text-rose-200 font-semibold leading-relaxed break-words">
            刪除失敗：{error}
          </div>
        )}

        <div className="grid grid-cols-2 gap-2.5 pt-1">
          <button
            type="button"
            disabled={isDeleting}
            onClick={onCancel}
            className="py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 text-xs font-bold transition cursor-pointer"
          >
            取消
          </button>
          <button
            type="button"
            disabled={!confirmedCheck || isDeleting}
            onClick={onConfirm}
            className="py-2.5 px-4 rounded-xl bg-rose-500 hover:bg-rose-400 disabled:opacity-45 disabled:hover:bg-rose-500 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition cursor-pointer disabled:cursor-not-allowed"
          >
            {isDeleting ? (
              <>
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                刪除中...
              </>
            ) : (
              <>
                <Trash2 className="w-3.5 h-3.5" />
                確認刪除
              </>
            )}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
