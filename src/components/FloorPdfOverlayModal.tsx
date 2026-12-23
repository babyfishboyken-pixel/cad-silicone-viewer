import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Loader2,
  RotateCcw,
  X,
} from 'lucide-react';
import type { FloorPlanData } from '../types/project';
import { computeVisibleFloorBounds } from '../utils/cadLayerGeometry';
import {
  makeBasemapKey,
  renderPdfPageToImageBlob,
  saveFloorPdfBasemap,
  solveTwoPointOverlayMatrix,
  type FloorPdfBasemapRecord,
  type Point2,
} from '../utils/floorPdfBasemapCache';

type AlignStep = 'pickPdf' | 'pickCad' | 'preview';

interface InteractiveSvgViewportProps {
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  fitKey: string;
  onTap?: (pt: Point2) => void;
  children: (unit: number) => React.ReactNode;
}

const InteractiveSvgViewport: React.FC<InteractiveSvgViewportProps> = ({
  bounds,
  fitKey,
  onTap,
  children,
}) => {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [size, setSize] = useState({ w: 600, h: 400 });
  const [view, setView] = useState({ x: 0, y: 0, w: 100, h: 100 });
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef({
    moved: false,
    startX: 0,
    startY: 0,
    startView: { x: 0, y: 0, w: 100, h: 100 },
    pinchDist: 0,
  });

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      setSize({ w: Math.max(60, el.clientWidth), h: Math.max(60, el.clientHeight) });
    });
    ro.observe(el);
    setSize({ w: Math.max(60, el.clientWidth), h: Math.max(60, el.clientHeight) });
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const w = Math.max(1e-6, bounds.maxX - bounds.minX);
    const h = Math.max(1e-6, bounds.maxY - bounds.minY);
    const padX = w * 0.05;
    const padY = h * 0.05;
    setView({
      x: bounds.minX - padX,
      y: bounds.minY - padY,
      w: w + padX * 2,
      h: h + padY * 2,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey]);

  const unit = Math.max(view.w / size.w, view.h / size.h);

  const clientToSvg = (cx: number, cy: number): Point2 | null => {
    const svg = svgRef.current;
    const ctm = svg?.getScreenCTM();
    if (!svg || !ctm) return null;
    const pt = svg.createSVGPoint();
    pt.x = cx;
    pt.y = cy;
    const r = pt.matrixTransform(ctm.inverse());
    return { x: r.x, y: r.y };
  };

  const zoomAt = useCallback((cx: number, cy: number, factor: number) => {
    const p = clientToSvg(cx, cy);
    if (!p) return;
    setView((v) => ({
      x: p.x - (p.x - v.x) * factor,
      y: p.y - (p.y - v.y) * factor,
      w: v.w * factor,
      h: v.h * factor,
    }));
  }, []);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      zoomAt(e.clientX, e.clientY, e.deltaY > 0 ? 1.15 : 1 / 1.15);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  const onPointerDown = (e: React.PointerEvent) => {
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    if (pointers.current.size === 1) {
      g.moved = false;
      g.startX = e.clientX;
      g.startY = e.clientY;
      g.startView = view;
    } else if (pointers.current.size === 2) {
      g.moved = true;
      const [a, b] = Array.from(pointers.current.values());
      g.pinchDist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      g.startView = view;
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    if (pointers.current.size === 1) {
      const dx = e.clientX - g.startX;
      const dy = e.clientY - g.startY;
      if (Math.hypot(dx, dy) > 6) g.moved = true;
      if (!g.moved) return;
      const scale = Math.max(g.startView.w / size.w, g.startView.h / size.h);
      setView({
        ...g.startView,
        x: g.startView.x - dx * scale,
        y: g.startView.y - dy * scale,
      });
    } else if (pointers.current.size === 2) {
      const [a, b] = Array.from(pointers.current.values());
      const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const mid = clientToSvg((a.x + b.x) / 2, (a.y + b.y) / 2);
      if (!mid) return;
      const factor = g.pinchDist / dist;
      setView({
        x: mid.x - (mid.x - g.startView.x) * factor,
        y: mid.y - (mid.y - g.startView.y) * factor,
        w: g.startView.w * factor,
        h: g.startView.h * factor,
      });
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const wasSingle = pointers.current.size === 1;
    pointers.current.delete(e.pointerId);
    if (wasSingle && !gesture.current.moved && onTap) {
      const p = clientToSvg(e.clientX, e.clientY);
      if (p) onTap(p);
    }
  };

  return (
    <div
      ref={wrapRef}
      className="relative w-full h-full bg-slate-950 overflow-hidden select-none"
      style={{ touchAction: 'none' }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={(e) => pointers.current.delete(e.pointerId)}
    >
      <svg
        ref={svgRef}
        viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
        className="w-full h-full block cursor-crosshair"
        preserveAspectRatio="xMidYMid meet"
      >
        {children(unit)}
      </svg>
    </div>
  );
};

interface FloorPdfOverlayModalProps {
  open: boolean;
  projectId: string;
  floor: FloorPlanData;
  initialFile?: File | null;
  existingRecord?: FloorPdfBasemapRecord | null;
  onClose: () => void;
  onSaved: (record: FloorPdfBasemapRecord) => void;
}

export const FloorPdfOverlayModal: React.FC<FloorPdfOverlayModalProps> = ({
  open,
  projectId,
  floor,
  initialFile,
  existingRecord,
  onClose,
  onSaved,
}) => {
  const [step, setStep] = useState<AlignStep>('pickPdf');
  const [loadingPdf, setLoadingPdf] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null);
  const [fileName, setFileName] = useState('');
  const [pageNumber, setPageNumber] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [imageBlob, setImageBlob] = useState<Blob | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [imageSize, setImageSize] = useState({ width: 1000, height: 1000 });

  const [pdfPts, setPdfPts] = useState<[Point2 | null, Point2 | null]>([null, null]);
  const [cadPts, setCadPts] = useState<[Point2 | null, Point2 | null]>([null, null]);
  const [opacity, setOpacity] = useState(0.55);

  const toSvgY = useCallback((y: number) => (floor.y_up ? -y : y), [floor.y_up]);

  const cadSvgBounds = useMemo(() => {
    const b = computeVisibleFloorBounds(floor, new Set(floor.hiddenLayers || []));
    const minY = floor.y_up ? -b.maxY : b.minY;
    const maxY = floor.y_up ? -b.minY : b.maxY;
    return {
      minX: b.minX,
      minY,
      maxX: b.maxX,
      maxY,
    };
  }, [floor]);

  const loadPage = useCallback(async (blob: Blob, page: number) => {
    setLoadingPdf(true);
    setError(null);
    try {
      const rendered = await renderPdfPageToImageBlob(blob, page);
      setTotalPages(rendered.totalPages);
      setPageNumber(rendered.pageNumber);
      setImageBlob(rendered.imageBlob);
      setImageSize({ width: rendered.width, height: rendered.height });
      setImageUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return URL.createObjectURL(rendered.imageBlob);
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PDF 渲染失敗');
    } finally {
      setLoadingPdf(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setStep('pickPdf');
    setPdfPts([null, null]);
    setCadPts([null, null]);
    setError(null);

    if (initialFile) {
      setPdfBlob(initialFile);
      setFileName(initialFile.name);
      setOpacity(0.55);
      void loadPage(initialFile, 1);
    } else if (existingRecord?.pdfBlob) {
      setPdfBlob(existingRecord.pdfBlob);
      setFileName(existingRecord.fileName);
      setOpacity(existingRecord.opacity || 0.55);
      void loadPage(existingRecord.pdfBlob, existingRecord.pageNumber || 1);
    }
  }, [open, initialFile, existingRecord, loadPage]);

  useEffect(() => {
    return () => {
      if (imageUrl) URL.revokeObjectURL(imageUrl);
    };
  }, [imageUrl]);

  const solved = useMemo(() => {
    if (!pdfPts[0] || !pdfPts[1] || !cadPts[0] || !cadPts[1]) return null;
    return solveTwoPointOverlayMatrix(pdfPts[0], pdfPts[1], cadPts[0], cadPts[1]);
  }, [pdfPts, cadPts]);

  if (!open) return null;

  const handleTapPdf = (pt: Point2) => {
    setPdfPts(([p1, p2]) => {
      if (!p1) return [pt, null];
      if (!p2) return [p1, pt];
      return [pt, null];
    });
  };

  const handleTapCad = (pt: Point2) => {
    setCadPts(([p1, p2]) => {
      if (!p1) return [pt, null];
      if (!p2) return [p1, pt];
      return [pt, null];
    });
  };

  const handleConfirmSave = async () => {
    if (!pdfBlob || !imageBlob || !solved) return;
    setSaving(true);
    setError(null);
    try {
      const rec: FloorPdfBasemapRecord = {
        key: makeBasemapKey(projectId, floor.id),
        projectId,
        floorId: floor.id,
        fileName: fileName || '底圖.pdf',
        pageNumber,
        totalPages,
        pdfBlob,
        imageBlob,
        imageWidth: imageSize.width,
        imageHeight: imageSize.height,
        transform: solved.matrix,
        visible: true,
        opacity,
        updatedAt: Date.now(),
      };
      await saveFloorPdfBasemap(rec);
      onSaved(rec);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '儲存本機底圖失敗');
    } finally {
      setSaving(false);
    }
  };

  const renderCadVectorLines = (unit: number) => {
    const hidden = new Set(floor.hiddenLayers || []);
    const layers = floor.cadLayers && floor.cadLayers.length > 0 ? floor.cadLayers : null;
    return (
      <>
        {layers
          ? layers.map((layer, li) => {
              if (hidden.has(layer.name)) return null;
              const stroke = layer.color || (layer.role === 'wall' ? '#e2e8f0' : '#64748b');
              return (
                <g key={li} stroke={stroke} strokeWidth={1.1 * unit} strokeOpacity={0.85}>
                  {layer.lines.slice(0, 6000).map((ln, i) => (
                    <line
                      key={i}
                      x1={ln[0]}
                      y1={toSvgY(ln[1])}
                      x2={ln[2]}
                      y2={toSvgY(ln[3])}
                    />
                  ))}
                </g>
              );
            })
          : floor.walls.slice(0, 8000).map((w, i) => (
              <line
                key={i}
                x1={w.x1}
                y1={toSvgY(w.y1)}
                x2={w.x2}
                y2={toSvgY(w.y2)}
                stroke="#94a3b8"
                strokeWidth={1.1 * unit}
                strokeOpacity={0.85}
              />
            ))}
        {floor.markers.map((m) => (
          <circle
            key={m.id}
            cx={m.x}
            cy={toSvgY(m.y)}
            r={4.2 * unit}
            fill="#0ea5e9"
            fillOpacity={0.75}
          />
        ))}
      </>
    );
  };

  const renderMarkerPin = (pt: Point2 | null, label: string, color: string, unit: number) => {
    if (!pt) return null;
    const r = 10 * unit;
    return (
      <g transform={`translate(${pt.x}, ${pt.y})`} className="pointer-events-none">
        <circle r={r} fill={color} fillOpacity={0.28} stroke={color} strokeWidth={2 * unit} />
        <circle r={2.5 * unit} fill="#ffffff" />
        <text
          y={-r * 1.25}
          textAnchor="middle"
          fill={color}
          fontSize={13 * unit}
          fontWeight="900"
          stroke="#020617"
          strokeWidth={3 * unit}
          paintOrder="stroke"
        >
          {label}
        </text>
      </g>
    );
  };

  return (
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center bg-black/80 backdrop-blur-sm p-2 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-5xl h-[92vh] rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-slate-800 bg-slate-950/70 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2 min-w-0">
            <Crosshair className="w-4 h-4 text-emerald-400 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-sm font-extrabold text-white truncate">
                套 PDF 底圖（兩點對齊）— {floor.name}
              </h3>
              <p className="text-[11px] text-slate-400 truncate">
                {fileName} · 僅存本機 IndexedDB，不寫入 Google 試算表
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {(
              [
                ['pickPdf', '1. 點選 PDF 兩點'],
                ['pickCad', '2. 點選 CAD 兩點'],
                ['preview', '3. 疊合確認'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                disabled={k === 'preview' && !solved}
                onClick={() => setStep(k)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition ${
                  step === k
                    ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                    : 'bg-slate-900 border-slate-700 text-slate-400 disabled:opacity-40'
                }`}
              >
                {lbl}
              </button>
            ))}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Sub-toolbar */}
        <div className="px-4 py-2 bg-slate-900 border-b border-slate-800 flex items-center justify-between gap-2 flex-wrap text-xs">
          {step === 'pickPdf' && (
            <>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-emerald-300 font-bold">
                  請在 PDF 圖面上依序點擊第 1 點與第 2 點參考柱角／牆角（已選：
                  {Number(Boolean(pdfPts[0])) + Number(Boolean(pdfPts[1]))}/2）
                </span>
                {totalPages > 1 && pdfBlob && (
                  <div className="flex items-center gap-1 bg-slate-950 border border-slate-700 rounded-lg px-2 py-0.5">
                    <button
                      type="button"
                      disabled={loadingPdf || pageNumber <= 1}
                      onClick={() => {
                        setPdfPts([null, null]);
                        void loadPage(pdfBlob, pageNumber - 1);
                      }}
                      className="p-0.5 text-slate-300 disabled:opacity-30"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <select
                      value={pageNumber}
                      disabled={loadingPdf}
                      onChange={(e) => {
                        setPdfPts([null, null]);
                        void loadPage(pdfBlob, Number(e.target.value));
                      }}
                      className="bg-transparent text-white font-mono text-[11px] focus:outline-none"
                    >
                      {Array.from({ length: totalPages }, (_, i) => i + 1).map((p) => (
                        <option key={p} value={p} className="bg-slate-900">
                          第 {p} / {totalPages} 頁
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={loadingPdf || pageNumber >= totalPages}
                      onClick={() => {
                        setPdfPts([null, null]);
                        void loadPage(pdfBlob, pageNumber + 1);
                      }}
                      className="p-0.5 text-slate-300 disabled:opacity-30"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPdfPts([null, null])}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold inline-flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" />
                  重選 PDF 點位
                </button>
                <button
                  type="button"
                  disabled={!pdfPts[0] || !pdfPts[1]}
                  onClick={() => setStep('pickCad')}
                  className="px-3 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-extrabold"
                >
                  下一步：點選 CAD 兩點 →
                </button>
              </div>
            </>
          )}

          {step === 'pickCad' && (
            <>
              <span className="text-sky-300 font-bold">
                請在 CAD 平面圖上依序點擊對應的第 1 點與第 2 點（已選：
                {Number(Boolean(cadPts[0])) + Number(Boolean(cadPts[1]))}/2）
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCadPts([null, null])}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold inline-flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" />
                  重選 CAD 點位
                </button>
                <button
                  type="button"
                  disabled={!solved}
                  onClick={() => setStep('preview')}
                  className="px-3 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-extrabold"
                >
                  預覽疊合結果 →
                </button>
              </div>
            </>
          )}

          {step === 'preview' && solved && (
            <>
              <div className="flex items-center gap-3 flex-wrap">
                <span className="text-emerald-300 font-bold">
                  縮放：{solved.scale.toFixed(3)}x · 旋轉：{solved.rotationDeg.toFixed(2)}°
                </span>
                <label className="inline-flex items-center gap-2 text-slate-300">
                  <span>底圖透明度 {Math.round(opacity * 100)}%</span>
                  <input
                    type="range"
                    min={15}
                    max={100}
                    value={Math.round(opacity * 100)}
                    onChange={(e) => setOpacity(Number(e.target.value) / 100)}
                    className="w-28 accent-emerald-400"
                  />
                </label>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setStep('pickPdf')}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold"
                >
                  重新對點
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleConfirmSave()}
                  className="px-3.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-extrabold inline-flex items-center gap-1.5"
                >
                  {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                  確認套用至本層底圖
                </button>
              </div>
            </>
          )}
        </div>

        {error && (
          <div className="px-4 py-2 bg-rose-500/15 border-b border-rose-500/40 text-xs text-rose-200">
            {error}
          </div>
        )}

        {/* Interactive Canvas Area */}
        <div className="flex-1 min-h-0 relative">
          {loadingPdf ? (
            <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-slate-300 text-xs">
              <Loader2 className="w-6 h-6 animate-spin text-emerald-400" />
              正在渲染 PDF 第 {pageNumber} 頁...
            </div>
          ) : step === 'pickPdf' && imageUrl ? (
            <InteractiveSvgViewport
              bounds={{ minX: 0, minY: 0, maxX: imageSize.width, maxY: imageSize.height }}
              fitKey={`pdf_${fileName}_${pageNumber}_${imageSize.width}`}
              onTap={handleTapPdf}
            >
              {(unit) => (
                <>
                  <image
                    href={imageUrl}
                    x={0}
                    y={0}
                    width={imageSize.width}
                    height={imageSize.height}
                  />
                  {renderMarkerPin(pdfPts[0], 'P1', '#10b981', unit)}
                  {renderMarkerPin(pdfPts[1], 'P2', '#f59e0b', unit)}
                </>
              )}
            </InteractiveSvgViewport>
          ) : step === 'pickCad' ? (
            <InteractiveSvgViewport
              bounds={cadSvgBounds}
              fitKey={`cad_${floor.id}`}
              onTap={handleTapCad}
            >
              {(unit) => (
                <>
                  {renderCadVectorLines(unit)}
                  {renderMarkerPin(cadPts[0], 'C1', '#10b981', unit)}
                  {renderMarkerPin(cadPts[1], 'C2', '#f59e0b', unit)}
                </>
              )}
            </InteractiveSvgViewport>
          ) : step === 'preview' && solved && imageUrl ? (
            <InteractiveSvgViewport
              bounds={cadSvgBounds}
              fitKey={`preview_${floor.id}_${pageNumber}`}
            >
              {(unit) => (
                <>
                  <image
                    href={imageUrl}
                    x={0}
                    y={0}
                    width={imageSize.width}
                    height={imageSize.height}
                    opacity={opacity}
                    transform={`matrix(${solved.matrix.a} ${solved.matrix.b} ${-solved.matrix.b} ${solved.matrix.a} ${solved.matrix.e} ${solved.matrix.f})`}
                  />
                  {renderCadVectorLines(unit)}
                </>
              )}
            </InteractiveSvgViewport>
          ) : null}
        </div>
      </div>
    </div>
  );
};
