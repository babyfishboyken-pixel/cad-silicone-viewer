import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ImageOff, ZoomIn, X } from 'lucide-react';
import { normalizeBaseUrl } from '../services/localEngineApi';

export interface CropSourceFields {
  crop_image_url?: string | null;
  crop_url?: string | null;
  crop_base64?: string | null;
  crop_image?: string | null;
  tile_image_url?: string | null;
}

export function resolveCropImageSrc(
  engineBaseUrl: string,
  item?: CropSourceFields | null
): string | null {
  if (!item) return null;
  const raw =
    item.crop_image_url ||
    item.crop_url ||
    item.crop_base64 ||
    item.crop_image ||
    item.tile_image_url ||
    '';
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('data:image/')) return trimmed;
  if (/^[A-Za-z0-9+/=]{64,}$/.test(trimmed)) {
    return `data:image/png;base64,${trimmed}`;
  }
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  const base = normalizeBaseUrl(engineBaseUrl);
  if (trimmed.startsWith('/')) {
    return base ? `${base}${trimmed}` : null;
  }
  return base ? `${base}/${trimmed}` : null;
}

interface AuditCropPreviewProps {
  code: string;
  imageUrl: string | null;
  page?: number;
  tile?: string;
  compact?: boolean;
}

export const AuditCropPreview: React.FC<AuditCropPreviewProps> = ({
  code,
  imageUrl,
  page,
  tile,
  compact = false,
}) => {
  const [imgFailed, setImgFailed] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [imageUrl]);

  useEffect(() => {
    if (!lightboxOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxOpen]);

  const locationText =
    page || tile
      ? `${page ? `第 ${page} 頁` : ''}${tile ? ` ${tile}` : ''}`.trim()
      : '';

  if (!imageUrl || imgFailed) {
    return (
      <div
        className={`rounded-xl bg-slate-950/90 border border-slate-800/90 flex items-center gap-2 text-slate-400 ${
          compact ? 'px-2.5 py-2 text-[10.5px]' : 'px-3 py-2.5 text-[11px]'
        }`}
      >
        <ImageOff className="w-4 h-4 text-slate-500 shrink-0" />
        <div className="min-w-0">
          <div className="font-semibold text-slate-300">無詳圖裁切預覽</div>
          <div className="text-[10px] text-slate-500 truncate">
            {locationText ? `來源位置：${locationText}` : '尚未提供詳圖裁切來源'}
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setLightboxOpen(true);
        }}
        className="w-full rounded-xl bg-slate-950 border border-slate-800 hover:border-cyan-500/50 overflow-hidden text-left group transition"
        title="點擊放大檢視門窗詳圖裁切"
      >
        <div className="relative flex items-center justify-center bg-slate-950 p-1.5">
          <img
            src={imageUrl}
            alt={`${code} 門窗詳圖裁切`}
            onError={() => setImgFailed(true)}
            className={`w-full object-contain rounded-lg ${
              compact ? 'max-h-28' : 'max-h-36'
            }`}
          />
          <span className="absolute right-2 bottom-2 px-1.5 py-0.5 rounded-md bg-black/70 text-slate-200 text-[10px] font-semibold inline-flex items-center gap-1 opacity-85 group-hover:opacity-100">
            <ZoomIn className="w-3 h-3" />
            放大
          </span>
        </div>
        <div className="px-2.5 py-1 border-t border-slate-800/80 text-[10px] text-slate-400 flex items-center justify-between gap-2">
          <span>{locationText ? `${locationText} 詳圖裁切` : '門窗詳圖裁切'}</span>
          <span className="text-cyan-400/90">點擊放大檢視</span>
        </div>
      </button>

      {lightboxOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[110] flex items-center justify-center bg-black/85 backdrop-blur-sm p-3 sm:p-6"
            onClick={(e) => {
              e.stopPropagation();
              setLightboxOpen(false);
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="relative max-w-4xl max-h-[90vh] w-full rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl overflow-hidden flex flex-col"
            >
              <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between gap-2">
                <span className="text-xs sm:text-sm font-extrabold text-white font-mono">
                  {code} 門窗詳圖裁切{locationText ? ` · ${locationText}` : ''}
                </span>
                <button
                  type="button"
                  onClick={() => setLightboxOpen(false)}
                  className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-3 overflow-auto flex-1 flex items-center justify-center bg-slate-950">
                <img
                  src={imageUrl}
                  alt={`${code} 門窗詳圖裁切放大`}
                  className="max-w-full max-h-[78vh] object-contain rounded-lg"
                />
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
