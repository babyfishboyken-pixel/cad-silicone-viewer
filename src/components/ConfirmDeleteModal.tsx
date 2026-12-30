import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Trash2, X } from 'lucide-react';

interface ConfirmDeleteModalProps {
  open: boolean;
  title: string;
  description: React.ReactNode;
  impactNote?: React.ReactNode;
  confirmText?: string;
  onCancel: () => void;
  onConfirm: () => void;
}

export const ConfirmDeleteModal: React.FC<ConfirmDeleteModalProps> = ({
  open,
  title,
  description,
  impactNote,
  confirmText = '確認刪除',
  onCancel,
  onConfirm,
}) => {
  const openedAtRef = useRef<number>(0);

  useEffect(() => {
    if (!open) return;
    openedAtRef.current = performance.now();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onCancel]);

  const isShielded = () => performance.now() - openedAtRef.current < 340;

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      onClick={() => {
        if (isShielded()) return;
        onCancel();
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        onClickCapture={(e) => {
          if (isShielded()) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        className="w-full max-w-sm rounded-2xl bg-slate-900 border border-rose-500/50 shadow-2xl p-5 space-y-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-rose-500/20 border border-rose-500/40 flex items-center justify-center text-rose-400 shrink-0">
              <Trash2 className="w-4 h-4" />
            </div>
            <h3 className="text-sm font-extrabold text-rose-200 leading-snug">
              {title}
            </h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="text-xs text-slate-200 leading-relaxed">{description}</div>

        {impactNote && (
          <div className="rounded-xl bg-rose-950/30 border border-rose-500/35 px-3 py-2 text-[11px] text-rose-200 leading-relaxed">
            {impactNote}
          </div>
        )}

        <div className="grid grid-cols-2 gap-2.5 pt-1">
          <button
            type="button"
            onClick={onCancel}
            className="py-2 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold transition"
          >
            取消
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="py-2 px-4 rounded-xl bg-rose-500 hover:bg-rose-400 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition"
          >
            <Trash2 className="w-3.5 h-3.5" />
            {confirmText}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
