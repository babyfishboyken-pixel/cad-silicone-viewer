import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  Maximize2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { fetchPreReviewPdfPageBlobUrl } from '../services/localEngineApi';

interface PreReviewPdfLightboxProps {
  open: boolean;
  onClose: () => void;
  engineBaseUrl: string;
  apiSecret: string;
  projectId: string;
  totalPages: number;
  title?: string;
  initialPage?: number;
}

export const PreReviewPdfLightbox: React.FC<PreReviewPdfLightboxProps> = ({
  open,
  onClose,
  engineBaseUrl,
  apiSecret,
  projectId,
  totalPages,
  title = '門窗詳圖 PDF 預覽',
  initialPage = 1,
}) => {
  const safeTotal = Math.max(1, totalPages || 1);
  const [page, setPage] = useState(Math.min(Math.max(1, initialPage), safeTotal));
  const [zoomMode, setZoomMode] = useState<'fit' | 'custom'>('fit');
  const [zoom, setZoom] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [currentUrl, setCurrentUrl] = useState<string | null>(null);
  const blobCacheRef = useRef<Map<number, string>>(new Map());

  const revokeAll = () => {
    for (const url of blobCacheRef.current.values()) {
      URL.revokeObjectURL(url);
    }
    blobCacheRef.current.clear();
    setCurrentUrl(null);
  };

  useEffect(() => {
    if (!open) {
      revokeAll();
      setError(null);
      setLoading(false);
      return;
    }
    setPage(Math.min(Math.max(1, initialPage), safeTotal));
    setZoomMode('fit');
    setZoom(1);
  }, [open, initialPage, safeTotal]);

  useEffect(() => {
    return () => {
      revokeAll();
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (safeTotal > 1 && e.key === 'ArrowLeft') setPage((p) => Math.max(1, p - 1));
      if (safeTotal > 1 && e.key === 'ArrowRight') setPage((p) => Math.min(safeTotal, p + 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose, safeTotal]);

  useEffect(() => {
    if (!open) return;
    const cached = blobCacheRef.current.get(page);
    if (cached) {
      setCurrentUrl(cached);
      setError(null);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchPreReviewPdfPageBlobUrl(engineBaseUrl, apiSecret, projectId, page)
      .then((blobUrl) => {
        if (cancelled) {
          URL.revokeObjectURL(blobUrl);
          return;
        }
        blobCacheRef.current.set(page, blobUrl);
        setCurrentUrl(blobUrl);
      })
      .catch((err) => {
        if (cancelled) return;
        setCurrentUrl(null);
        setError(err instanceof Error ? err.message : '無法載入門窗詳圖頁面');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, page, engineBaseUrl, apiSecret, projectId]);

  if (!open || typeof document === 'undefined') return null;

  const adjustZoom = (delta: number) => {
    setZoomMode('custom');
    setZoom((prev) => Math.min(3.0, Math.max(0.5, Math.round((prev + delta) * 100) / 100)));
  };

  return createPortal(
    <div
      className="fixed inset-0 z-50 bg-slate-950/92 backdrop-blur-sm flex flex-col"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      {/* Top Toolbar */}
      <div
        className="shrink-0 bg-slate-900/95 border-b border-slate-700/80 px-3 sm:px-4 py-2.5 flex flex-wrap items-center justify-between gap-2"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-sm font-extrabold text-white truncate">{title}</span>
          {safeTotal > 1 && (
            <div className="flex items-center gap-1 ml-1">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                aria-label="上一頁"
                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-35 text-slate-200 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="text-xs font-mono font-bold text-cyan-200 px-1.5 whitespace-nowrap">
                第 {page} / {safeTotal} 頁
              </span>
              <button
                type="button"
                disabled={page >= safeTotal}
                onClick={() => setPage((p) => Math.min(safeTotal, p + 1))}
                aria-label="下一頁"
                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-35 text-slate-200 cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => adjustZoom(-0.25)}
            aria-label="縮小"
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <span className="text-[11px] font-mono font-bold text-slate-300 w-12 text-center">
            {zoomMode === 'fit' ? '適寬' : `${Math.round(zoom * 100)}%`}
          </span>
          <button
            type="button"
            onClick={() => adjustZoom(0.25)}
            aria-label="放大"
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              setZoomMode('custom');
              setZoom(1);
            }}
            className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-bold text-slate-200 cursor-pointer"
          >
            100%
          </button>
          <button
            type="button"
            onClick={() => {
              setZoomMode('fit');
              setZoom(1);
            }}
            className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-bold text-cyan-200 inline-flex items-center gap-1 cursor-pointer"
          >
            <Maximize2 className="w-3 h-3" />
            符合寬度
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="關閉預覽"
            className="ml-1 p-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/35 border border-rose-500/40 text-rose-200 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Scrollable Image Viewport */}
      <div
        className="flex-1 overflow-auto p-3 sm:p-6 flex items-start justify-center"
        onClick={(e) => e.stopPropagation()}
      >
        {loading && (
          <div className="my-auto flex flex-col items-center gap-2 text-slate-300">
            <Loader2 className="w-7 h-7 animate-spin text-cyan-400" />
            <span className="text-xs font-bold">載入門窗詳圖第 {page} 頁中…</span>
          </div>
        )}
        {!loading && error && (
          <div className="my-auto max-w-md rounded-2xl bg-rose-950/50 border border-rose-500/40 p-5 text-center space-y-2">
            <p className="text-sm font-bold text-rose-200">無法顯示門窗詳圖</p>
            <p className="text-xs text-rose-300/90">{error}</p>
            <p className="text-[11px] text-slate-400">
              請確認家裡電腦轉檔引擎已連線且版本支援 `/pdf-page/` 端點（v1.2.5+）。
            </p>
          </div>
        )}
        {!loading && !error && currentUrl && (
          <div className="bg-white rounded-lg shadow-2xl overflow-hidden shrink-0">
            <img
              src={currentUrl}
              alt={`${title} 第 ${page} 頁`}
              style={
                zoomMode === 'fit'
                  ? { width: 'min(92vw, 1400px)', height: 'auto', display: 'block' }
                  : { width: `${Math.round(zoom * 1400)}px`, maxWidth: 'none', height: 'auto', display: 'block' }
              }
            />
          </div>
        )}
      </div>
    </div>,
    document.body
  );
};
