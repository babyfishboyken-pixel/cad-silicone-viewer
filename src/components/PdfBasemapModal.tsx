import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { NumericInput } from './NumericInput';
import { FileUp, Loader2, RotateCcw, X } from 'lucide-react';
import type { CadLayer, FloorPlanData } from '../types/project';
import {
  maskUrlForDiagnostic,
  materializeUploadFile,
  parseVectorPdfViaEngine,
  wakeUpEngineProbe,
  type EngineConnectionInfo,
  type VectorPdfResult,
} from '../services/localEngineApi';
import {
  brightenHex,
  buildCadLayers,
  buildDisplayGroups,
  estimateLayersKb,
  makeTransform,
  solveAlignment,
  type GroupMode,
  type PdfAlignment,
  type Pt,
} from '../utils/pdfBasemap';
import { computeVisibleFloorBounds } from '../utils/cadLayerGeometry';

type Step = 'upload' | 'filter' | 'pickOld' | 'pickNew' | 'adjust';
type Rect = [number, number, number, number];

const STEP_LABELS: Array<[Step, string]> = [
  ['upload', '1 選檔'],
  ['filter', '2 篩選'],
  ['pickOld', '3 舊圖點位'],
  ['pickNew', '4 PDF 點位'],
  ['adjust', '5 微調套用'],
];

const MAX_SAVE_KB = 12000;
const WARN_SAVE_KB = 3000;

interface PanZoomCanvasProps {
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  flipY: boolean;
  fitKey: string;
  onTap?: (p: Pt) => void;
  rectMode?: boolean;
  onRect?: (r: Rect) => void;
  render: (unit: number) => React.ReactNode;
}

type ViewBox = { x: number; y: number; w: number; h: number };

function clientToSvgPure(cx: number, cy: number, v: ViewBox, rect: DOMRect): Pt {
  const rw = Math.max(1, rect.width);
  const rh = Math.max(1, rect.height);
  const u = Math.max(v.w / rw, v.h / rh);
  const ox = (rw - v.w / u) / 2;
  const oy = (rh - v.h / u) / 2;
  return {
    x: v.x + (cx - rect.left - ox) * u,
    y: v.y + (cy - rect.top - oy) * u,
  };
}

function computeAnchoredView(
  anchorSvg: Pt,
  targetClientX: number,
  targetClientY: number,
  nextW: number,
  nextH: number,
  rect: DOMRect
): ViewBox {
  const rw = Math.max(1, rect.width);
  const rh = Math.max(1, rect.height);
  const u = Math.max(nextW / rw, nextH / rh);
  const ox = (rw - nextW / u) / 2;
  const oy = (rh - nextH / u) / 2;
  return {
    x: anchorSvg.x - (targetClientX - rect.left - ox) * u,
    y: anchorSvg.y - (targetClientY - rect.top - oy) * u,
    w: nextW,
    h: nextH,
  };
}

const PanZoomCanvas: React.FC<PanZoomCanvasProps> = ({
  bounds,
  flipY,
  fitKey,
  onTap,
  rectMode,
  onRect,
  render,
}) => {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [size, setSize] = useState({ w: 600, h: 400 });
  const [view, setView] = useState<ViewBox>({ x: 0, y: 0, w: 100, h: 100 });
  const viewRef = useRef<ViewBox>({ x: 0, y: 0, w: 100, h: 100 });
  const baseViewRef = useRef<ViewBox>({ x: 0, y: 0, w: 100, h: 100 });
  viewRef.current = view;
  const [dragRect, setDragRect] = useState<Rect | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{
    mode: 'idle' | 'single' | 'pinch' | 'pinch_cooldown';
    moved: boolean;
    startX: number;
    startY: number;
    startView: ViewBox;
    startDist: number;
    startMidSvg: Pt;
  }>({
    mode: 'idle',
    moved: false,
    startX: 0,
    startY: 0,
    startView: { x: 0, y: 0, w: 100, h: 100 },
    startDist: 0,
    startMidSvg: { x: 0, y: 0 },
  });

  const commitView = useCallback((next: ViewBox) => {
    viewRef.current = next;
    setView(next);
  }, []);

  const clampZoomSize = useCallback((w: number, h: number): { w: number; h: number } => {
    const base = baseViewRef.current;
    const minW = Math.max(1e-4, base.w / 25);
    const maxW = base.w * 4;
    const clampedW = Math.min(maxW, Math.max(minW, w));
    const ratio = base.w > 1e-6 ? base.h / base.w : 1;
    return { w: clampedW, h: clampedW * ratio || h };
  }, []);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      setSize({ w: Math.max(50, el.clientWidth), h: Math.max(50, el.clientHeight) });
    });
    ro.observe(el);
    setSize({ w: Math.max(50, el.clientWidth), h: Math.max(50, el.clientHeight) });
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const w = Math.max(1e-6, bounds.maxX - bounds.minX);
    const h = Math.max(1e-6, bounds.maxY - bounds.minY);
    const padX = w * 0.06;
    const padY = h * 0.06;
    const y0 = flipY ? -bounds.maxY : bounds.minY;
    const fit: ViewBox = { x: bounds.minX - padX, y: y0 - padY, w: w + padX * 2, h: h + padY * 2 };
    baseViewRef.current = fit;
    commitView(fit);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey]);

  const unit = Math.max(view.w / size.w, view.h / size.h);
  const svgToWorld = (p: Pt): Pt => ({ x: p.x, y: flipY ? -p.y : p.y });

  const zoomAt = useCallback(
    (cx: number, cy: number, factor: number) => {
      const rect = wrapRef.current?.getBoundingClientRect();
      if (!rect) return;
      const cur = viewRef.current;
      const anchor = clientToSvgPure(cx, cy, cur, rect);
      const { w: nextW, h: nextH } = clampZoomSize(cur.w * factor, cur.h * factor);
      commitView(computeAnchoredView(anchor, cx, cy, nextW, nextH, rect));
    },
    [clampZoomSize, commitView]
  );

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
    const rect = wrapRef.current?.getBoundingClientRect();
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    if (pointers.current.size === 1) {
      g.mode = 'single';
      g.moved = false;
      g.startX = e.clientX;
      g.startY = e.clientY;
      g.startView = viewRef.current;
    } else if (pointers.current.size >= 2 && rect) {
      const [a, b] = Array.from(pointers.current.values());
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const midX = (a.x + b.x) / 2;
      const midY = (a.y + b.y) / 2;
      g.mode = 'pinch';
      g.moved = true;
      g.startView = viewRef.current;
      g.startDist = Math.max(10, dist);
      g.startMidSvg = clientToSvgPure(midX, midY, g.startView, rect);
      setDragRect(null);
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect) return;

    if (g.mode === 'pinch_cooldown') return;

    if (pointers.current.size >= 2 && g.mode === 'pinch') {
      const [a, b] = Array.from(pointers.current.values());
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (g.startDist > 0 && dist > 5) {
        const midX = (a.x + b.x) / 2;
        const midY = (a.y + b.y) / 2;
        const factor = g.startDist / dist;
        const { w: nextW, h: nextH } = clampZoomSize(
          g.startView.w * factor,
          g.startView.h * factor
        );
        commitView(computeAnchoredView(g.startMidSvg, midX, midY, nextW, nextH, rect));
      }
      return;
    }

    if (g.mode !== 'single') return;
    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;
    if (!g.moved && Math.hypot(dx, dy) >= 8) g.moved = true;
    if (!g.moved) return;

    if (rectMode) {
      const a = clientToSvgPure(g.startX, g.startY, viewRef.current, rect);
      const b = clientToSvgPure(e.clientX, e.clientY, viewRef.current, rect);
      const wa = svgToWorld(a);
      const wb = svgToWorld(b);
      setDragRect([
        Math.min(wa.x, wb.x),
        Math.min(wa.y, wb.y),
        Math.max(wa.x, wb.x),
        Math.max(wa.y, wb.y),
      ]);
    } else {
      const u = Math.max(g.startView.w / Math.max(1, rect.width), g.startView.h / Math.max(1, rect.height));
      commitView({
        ...g.startView,
        x: g.startView.x - dx * u,
        y: g.startView.y - dy * u,
      });
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const had = pointers.current.has(e.pointerId);
    pointers.current.delete(e.pointerId);
    if (!had) return;
    const g = gesture.current;
    if (pointers.current.size > 0) {
      // Transition cleanly to cooldown so lifting 1 of 2 fingers never jumps the canvas
      if (g.mode === 'pinch') {
        g.mode = 'pinch_cooldown';
        g.moved = true;
      }
      return;
    }
    const prevMode = g.mode;
    g.mode = 'idle';
    if (prevMode === 'single') {
      if (!g.moved) {
        const rect = wrapRef.current?.getBoundingClientRect();
        if (rect && onTap) {
          onTap(svgToWorld(clientToSvgPure(e.clientX, e.clientY, viewRef.current, rect)));
        }
      } else if (rectMode && dragRect && onRect) {
        onRect(dragRect);
      }
    }
    setDragRect(null);
  };

  const onPointerCancel = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    const g = gesture.current;
    g.moved = true;
    g.mode = pointers.current.size > 0 ? 'pinch_cooldown' : 'idle';
    setDragRect(null);
  };

  return (
    <div
      ref={wrapRef}
      className="relative w-full h-full min-h-[260px] rounded-xl bg-[#070d19] border border-slate-700 overflow-hidden select-none"
      style={{ touchAction: 'none' }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <svg
        ref={svgRef}
        viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
        preserveAspectRatio="xMidYMid meet"
        className="w-full h-full"
        style={{ touchAction: 'none', cursor: rectMode ? 'crosshair' : onTap ? 'crosshair' : 'grab' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
      >
        <g transform={flipY ? 'scale(1,-1)' : undefined}>
          {render(unit)}
          {dragRect && (
            <rect
              x={dragRect[0]}
              y={dragRect[1]}
              width={dragRect[2] - dragRect[0]}
              height={dragRect[3] - dragRect[1]}
              fill="rgba(251,146,60,0.12)"
              stroke="#fb923c"
              strokeWidth={1.5}
              vectorEffect="non-scaling-stroke"
              strokeDasharray="6 4"
            />
          )}
        </g>
      </svg>
      <div className="absolute right-2 bottom-2 flex gap-1.5">
        {[
          ['＋', 1 / 1.3],
          ['－', 1.3],
        ].map(([label, f]) => (
          <button
            key={String(label)}
            type="button"
            onClick={() => {
              const r = wrapRef.current?.getBoundingClientRect();
              if (r) zoomAt(r.left + r.width / 2, r.top + r.height / 2, f as number);
            }}
            className="w-8 h-8 rounded-lg bg-slate-800/90 border border-slate-600 text-slate-100 font-bold"
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
};

const Cross: React.FC<{ p: Pt; unit: number; color: string; label: string; flipY: boolean }> = ({
  p,
  unit,
  color,
  label,
  flipY,
}) => {
  const r = 9 * unit;
  return (
    <g>
      <path
        d={`M${p.x - r} ${p.y}L${p.x + r} ${p.y}M${p.x} ${p.y - r}L${p.x} ${p.y + r}`}
        stroke={color}
        strokeWidth={2.5}
        vectorEffect="non-scaling-stroke"
      />
      <circle cx={p.x} cy={p.y} r={3 * unit} fill={color} />
      <text
        transform={`translate(${p.x + 11 * unit} ${p.y}) scale(1 ${flipY ? -1 : 1})`}
        fontSize={14 * unit}
        fill={color}
        fontWeight="bold"
      >
        {label}
      </text>
    </g>
  );
};

interface PdfBasemapModalProps {
  open: boolean;
  floor: FloorPlanData;
  engineBaseUrl: string;
  isEngineOnline?: boolean;
  onReconnectEngine?: () => Promise<EngineConnectionInfo>;
  apiSecret: string;
  hasBackup: boolean;
  initialFile?: File | null;
  onClose: () => void;
  onApply: (
    layers: CadLayer[],
    meta?: { fileName: string; page: number; opacity: number; pdfFile?: File | null }
  ) => void;
  onRestore: () => void;
}

export const PdfBasemapModal: React.FC<PdfBasemapModalProps> = ({
  open,
  floor,
  engineBaseUrl,
  isEngineOnline = false,
  onReconnectEngine,
  apiSecret,
  hasBackup,
  initialFile,
  onClose,
  onApply,
  onRestore,
}) => {
  const [step, setStep] = useState<Step>('upload');
  const [file, setFile] = useState<File | null>(null);
  const [readingFile, setReadingFile] = useState(false);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [wakeupPrompt, setWakeupPrompt] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [result, setResult] = useState<VectorPdfResult | null>(null);

  useEffect(() => {
    if (open && initialFile) {
      setFile(initialFile);
      setStep('upload');
      setResult(null);
      setError('');
      setWakeupPrompt(null);
    }
  }, [open, initialFile]);

  const [groupMode, setGroupMode] = useState<GroupMode>('layer');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [brighten, setBrighten] = useState(true);

  const [oldPts, setOldPts] = useState<Pt[]>([]);
  const [newPts, setNewPts] = useState<Pt[]>([]);
  const [crop, setCrop] = useState<Rect | null>(null);
  const [newTool, setNewTool] = useState<'point' | 'crop'>('point');

  const flipYWorld = Boolean(floor.y_up);
  const [allowRot, setAllowRot] = useState(false);
  const [flipX, setFlipX] = useState(false);
  const [flipY, setFlipY] = useState(!flipYWorld);
  const [dx, setDx] = useState(0);
  const [dy, setDy] = useState(0);
  const [fineScale, setFineScale] = useState(1);
  const [opacity, setOpacity] = useState(0.6);
  const [vivid, setVivid] = useState(false);
  const [applying, setApplying] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setStep('upload');
      setError('');
      setOldPts([]);
      setNewPts([]);
      setCrop(null);
      setDx(0);
      setDy(0);
      setFineScale(1);
      setFlipY(!flipYWorld);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const hiddenSet = useMemo(() => new Set(floor.hiddenLayers || []), [floor.hiddenLayers]);
  const oldBounds = useMemo(() => computeVisibleFloorBounds(floor, hiddenSet), [floor, hiddenSet]);

  const oldPaths = useMemo(() => {
    const out: string[] = [];
    const layers = floor.cadLayers || [];
    if (layers.length > 0) {
      for (const l of layers) {
        if (hiddenSet.has(l.name)) continue;
        const parts: string[] = [];
        for (const s of l.lines) parts.push(`M${s[0]} ${s[1]}L${s[2]} ${s[3]}`);
        out.push(parts.join(''));
      }
    } else {
      const parts: string[] = [];
      for (const w of floor.walls || []) parts.push(`M${w.x1} ${w.y1}L${w.x2} ${w.y2}`);
      out.push(parts.join(''));
    }
    return out;
  }, [floor.cadLayers, floor.walls, hiddenSet]);

  const displayGroups = useMemo(
    () => (result ? buildDisplayGroups(result.groups, groupMode) : []),
    [result, groupMode]
  );

  const selectedAtoms = useMemo(
    () => displayGroups.filter((g) => selected.has(g.key)).flatMap((g) => g.members),
    [displayGroups, selected]
  );
  const selectedCount = selectedAtoms.reduce((s, g) => s + g.segmentCount, 0);

  const pdfPaths = useMemo(() => {
    return selectedAtoms.map((g) => {
      const parts: string[] = [];
      const f = g.lines;
      for (let i = 0; i + 3 < f.length; i += 4) {
        parts.push(`M${f[i]} ${f[i + 1]}L${f[i + 2]} ${f[i + 3]}`);
      }
      return { id: g.groupId, d: parts.join(''), color: g.colorHex, dashed: g.isDashed };
    });
  }, [selectedAtoms]);

  const cropFiltered = useMemo(() => {
    if (!crop) return pdfPaths;
    return selectedAtoms.map((g) => {
      const parts: string[] = [];
      const f = g.lines;
      for (let i = 0; i + 3 < f.length; i += 4) {
        const mx = (f[i] + f[i + 2]) / 2;
        const my = (f[i + 1] + f[i + 3]) / 2;
        if (mx < crop[0] || mx > crop[2] || my < crop[1] || my > crop[3]) continue;
        parts.push(`M${f[i]} ${f[i + 1]}L${f[i + 2]} ${f[i + 3]}`);
      }
      return { id: g.groupId, d: parts.join(''), color: g.colorHex, dashed: g.isDashed };
    });
  }, [crop, selectedAtoms, pdfPaths]);

  const baseAlign: PdfAlignment | null = useMemo(() => {
    if (oldPts.length < 2 || newPts.length < 2) return null;
    return solveAlignment(oldPts[0], oldPts[1], newPts[0], newPts[1], {
      allowRotation: allowRot,
      flipX,
      flipY,
    });
  }, [oldPts, newPts, allowRot, flipX, flipY]);

  const finalAlign: PdfAlignment | null = useMemo(
    () => (baseAlign ? { ...baseAlign, dx, dy, fineScale } : null),
    [baseAlign, dx, dy, fineScale]
  );

  const matrix = useMemo(() => {
    if (!finalAlign) return null;
    const t = makeTransform(finalAlign);
    const [e, f] = t(0, 0);
    const [x1, y1] = t(1, 0);
    const [x2, y2] = t(0, 1);
    return `matrix(${x1 - e} ${y1 - f} ${x2 - e} ${y2 - f} ${e} ${f})`;
  }, [finalAlign]);

  const oldSpan = Math.max(oldBounds.maxX - oldBounds.minX, oldBounds.maxY - oldBounds.minY, 1);

  const handleParse = async (forceSend = false) => {
    if (!file) return;
    if (!engineBaseUrl.trim()) {
      setError('尚未設定電腦轉檔引擎網址，請先點右上角「⚙️ 設定」填入 Tailscale 電腦網址。');
      return;
    }
    setError('');
    setWakeupPrompt(null);
    if (!forceSend && !isEngineOnline) {
      setLoading(true);
      const health = await wakeUpEngineProbe(engineBaseUrl, 4500);
      if (!health) {
        setLoading(false);
        setWakeupPrompt(
          `喚醒電腦轉檔引擎逾時或失敗（目標：${maskUrlForDiagnostic(engineBaseUrl)}），請選擇「重新連線」或「仍要嘗試傳送」。`
        );
        return;
      }
    }
    setLoading(true);
    try {
      const r = await parseVectorPdfViaEngine(engineBaseUrl, apiSecret, file, page);
      setResult(r);
      setPage(r.page);
      const groups = buildDisplayGroups(r.groups, r.hasLayers ? 'layer' : 'color');
      setGroupMode(r.hasLayers ? 'layer' : 'color');
      setSelected(
        new Set(
          groups
            .filter((g) => !g.warning && !/文字|TXT|TEXT|HATCH/i.test(g.label))
            .map((g) => g.key)
        )
      );
      setStep('filter');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  const switchMode = () => {
    const next: GroupMode = groupMode === 'layer' ? 'color' : 'layer';
    setGroupMode(next);
    if (result) {
      setSelected(
        new Set(buildDisplayGroups(result.groups, next).filter((g) => !g.warning).map((g) => g.key))
      );
    }
  };

  const handleApply = () => {
    if (!finalAlign) return;
    setApplying(true);
    setError('');
    // defer so the "processing" state can paint before heavy work
    window.setTimeout(() => {
      try {
        const layers = buildCadLayers({
          groups: selectedAtoms,
          transform: makeTransform(finalAlign),
          scale: finalAlign.scale,
          brighten,
          crop,
        });
        if (layers.length === 0) {
          setError('套用後沒有任何線段（可能被框選範圍排除），請檢查對齊或範圍。');
          return;
        }
        const kb = estimateLayersKb(layers);
        if (kb > MAX_SAVE_KB) {
          setError(
            `預估存檔體積約 ${(kb / 1024).toFixed(1)} MB，超過安全上限 ${(MAX_SAVE_KB / 1024).toFixed(0)} MB。請回到「篩選」取消文字／網點群組，或用「框選保留範圍」只留下本層平面。`
          );
          return;
        }
        onApply(layers, {
          fileName: file?.name || '底圖.pdf',
          page,
          opacity,
          pdfFile: file,
        });
        onClose();
      } finally {
        setApplying(false);
      }
    }, 30);
  };

  if (!open) return null;

  const stepIdx = STEP_LABELS.findIndex(([s]) => s === step);
  const goBack = () => {
    if (stepIdx > 0) setStep(STEP_LABELS[stepIdx - 1][0]);
  };
  const estKb = Math.round((selectedCount * 34) / 1024);

  const oldLayerEls = (unit: number, dim: boolean) => (
    <>
      {oldPaths.map((d, i) => (
        <path
          key={i}
          d={d}
          fill="none"
          stroke="#94A3B8"
          strokeOpacity={dim ? 0.55 : 0.8}
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
        />
      ))}
      {floor.markers.map((m) => (
        <circle key={m.id} cx={m.x} cy={m.y} r={3 * unit} fill="#f472b6" fillOpacity={0.85} />
      ))}
    </>
  );

  const pdfBounds = result
    ? { minX: result.bbox[0], minY: result.bbox[1], maxX: result.bbox[2], maxY: result.bbox[3] }
    : { minX: 0, minY: 0, maxX: 100, maxY: 100 };

  const pdfEls = (paths: typeof pdfPaths, color?: string, op = 0.9) => (
    <>
      {paths.map((p) => (
        <path
          key={p.id}
          d={p.d}
          fill="none"
          stroke={color ?? (brighten ? brightenHex(p.color) : p.color)}
          strokeOpacity={op}
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
          strokeDasharray={p.dashed ? '6 4' : undefined}
        />
      ))}
    </>
  );

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-3">
      <div className="w-full max-w-6xl h-full sm:h-[94vh] flex flex-col rounded-none sm:rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-sm font-extrabold text-white">套 PDF 底圖 — {floor.name}</div>
            <div className="flex flex-wrap gap-1 mt-1">
              {STEP_LABELS.map(([s, label]) => (
                <span
                  key={s}
                  className={`text-[10px] px-2 py-0.5 rounded-full border ${
                    s === step
                      ? 'bg-cyan-500 text-slate-950 border-cyan-300 font-bold'
                      : 'bg-slate-950 text-slate-500 border-slate-800'
                  }`}
                >
                  {label}
                </span>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {hasBackup && (
              <button
                type="button"
                onClick={() => {
                  onRestore();
                  onClose();
                }}
                className="px-2.5 py-1.5 rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-200 text-xs font-bold flex items-center gap-1"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                還原替換前底圖
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg bg-slate-800 text-slate-300 hover:text-white"
              aria-label="關閉"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-3 p-3 overflow-hidden">
          {/* LEFT: canvas */}
          <div className="flex-1 min-h-[260px] min-w-0">
            {step === 'upload' && (
              <div className="h-full rounded-xl border border-dashed border-slate-700 flex flex-col items-center justify-center gap-3 p-6 text-center">
                <FileUp className="w-10 h-10 text-cyan-400" />
                <p className="text-sm text-slate-300">
                  請選擇由 DWG TrueView 匯出的向量 PDF（白底彩色、含圖層資訊）
                </p>
                <p className="text-xs text-slate-500">
                  只會替換背景底圖；門窗標點、尺寸、公式、報價都不會被改動。
                </p>
              </div>
            )}
            {step === 'filter' && result && (
              <PanZoomCanvas
                bounds={pdfBounds}
                flipY
                fitKey="pdf"
                render={() => pdfEls(pdfPaths)}
              />
            )}
            {step === 'pickOld' && (
              <PanZoomCanvas
                bounds={oldBounds}
                flipY={flipYWorld}
                fitKey="old"
                onTap={(p) => setOldPts((prev) => (prev.length >= 2 ? prev : [...prev, p]))}
                render={(unit) => (
                  <>
                    {oldLayerEls(unit, false)}
                    {oldPts.map((p, i) => (
                      <Cross
                        key={i}
                        p={p}
                        unit={unit}
                        color="#fb923c"
                        label={`舊${i + 1}`}
                        flipY={flipYWorld}
                      />
                    ))}
                  </>
                )}
              />
            )}
            {step === 'pickNew' && result && (
              <PanZoomCanvas
                bounds={pdfBounds}
                flipY
                fitKey="pdf2"
                rectMode={newTool === 'crop'}
                onRect={(r) => setCrop(r)}
                onTap={
                  newTool === 'point'
                    ? (p) => setNewPts((prev) => (prev.length >= 2 ? prev : [...prev, p]))
                    : undefined
                }
                render={(unit) => (
                  <>
                    {pdfEls(cropFiltered)}
                    {crop && (
                      <rect
                        x={crop[0]}
                        y={crop[1]}
                        width={crop[2] - crop[0]}
                        height={crop[3] - crop[1]}
                        fill="none"
                        stroke="#fb923c"
                        strokeWidth={1.5}
                        strokeDasharray="6 4"
                        vectorEffect="non-scaling-stroke"
                      />
                    )}
                    {newPts.map((p, i) => (
                      <Cross
                        key={i}
                        p={p}
                        unit={unit}
                        color="#22d3ee"
                        label={`新${i + 1}`}
                        flipY
                      />
                    ))}
                  </>
                )}
              />
            )}
            {step === 'adjust' && result && (
              <PanZoomCanvas
                bounds={oldBounds}
                flipY={flipYWorld}
                fitKey="adjust"
                render={(unit) => (
                  <>
                    {oldLayerEls(unit, true)}
                    {matrix && (
                      <g transform={matrix} opacity={opacity}>
                        {pdfEls(cropFiltered, vivid ? '#22d3ee' : undefined, 1)}
                      </g>
                    )}
                    {oldPts.map((p, i) => (
                      <Cross
                        key={i}
                        p={p}
                        unit={unit}
                        color="#fb923c"
                        label={`${i + 1}`}
                        flipY={flipYWorld}
                      />
                    ))}
                  </>
                )}
              />
            )}
          </div>

          {/* RIGHT: panel */}
          <div className="lg:w-80 shrink-0 flex flex-col min-h-0 max-h-[45vh] lg:max-h-none gap-2 overflow-y-auto">
            {error && (
              <div className="rounded-lg bg-rose-950/40 border border-rose-500/40 text-rose-200 text-xs p-2.5">
                {error}
              </div>
            )}

            {step === 'upload' && (
              <div className="space-y-3">
                {(!isEngineOnline || !engineBaseUrl) && (
                  <div className="rounded-lg bg-amber-950/40 border border-amber-500/40 text-amber-200 text-xs p-2.5 flex items-center justify-between gap-2">
                    <span className="min-w-0">
                      {!engineBaseUrl
                        ? '尚未設定轉檔引擎網址，請先於右上角「⚙️ 設定」設定。'
                        : `引擎目前離線或待喚醒（${maskUrlForDiagnostic(engineBaseUrl)}）`}
                    </span>
                    {onReconnectEngine && (
                      <button
                        type="button"
                        disabled={reconnecting}
                        onClick={async () => {
                          setReconnecting(true);
                          try {
                            await onReconnectEngine();
                          } finally {
                            setReconnecting(false);
                          }
                        }}
                        className="shrink-0 px-2.5 py-1 rounded-lg bg-amber-500/25 hover:bg-amber-500/35 text-amber-100 font-bold"
                      >
                        {reconnecting ? '重連中...' : '重新連線'}
                      </button>
                    )}
                  </div>
                )}
                {wakeupPrompt && (
                  <div className="rounded-xl bg-amber-500/10 border border-amber-500/45 p-3 space-y-2 text-xs text-amber-200">
                    <div>{wakeupPrompt}</div>
                    <div className="flex flex-wrap gap-1.5">
                      {onReconnectEngine && (
                        <button
                          type="button"
                          onClick={async () => {
                            setWakeupPrompt(null);
                            setReconnecting(true);
                            try {
                              await onReconnectEngine();
                            } finally {
                              setReconnecting(false);
                            }
                          }}
                          className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-bold"
                        >
                          重新連線
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleParse(true)}
                        className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold"
                      >
                        仍要嘗試傳送 (Force Send)
                      </button>
                      <button
                        type="button"
                        onClick={() => setWakeupPrompt(null)}
                        className="px-2.5 py-1 rounded-lg bg-slate-900 text-slate-300"
                      >
                        取消
                      </button>
                    </div>
                  </div>
                )}
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/pdf,.pdf"
                  className="hidden"
                  onChange={(e) => {
                    const picked = e.target.files?.[0] ?? null;
                    e.target.value = '';
                    setPage(1);
                    setResult(null);
                    setWakeupPrompt(null);
                    setError('');
                    if (!picked) {
                      setFile(null);
                      return;
                    }
                    setReadingFile(true);
                    void materializeUploadFile(picked)
                      .then((safeFile) => {
                        setFile(safeFile);
                      })
                      .catch((err) => {
                        setFile(null);
                        setError(err instanceof Error ? err.message : '無法讀取所選檔案');
                      })
                      .finally(() => {
                        setReadingFile(false);
                      });
                  }}
                />
                <button
                  type="button"
                  disabled={readingFile}
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-60 border border-slate-600 text-slate-100 text-xs font-bold inline-flex items-center justify-center gap-1.5"
                >
                  {readingFile && <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-300" />}
                  {readingFile
                    ? '正在從雲端讀取檔案...'
                    : file
                      ? `已選：${file.name}`
                      : '選擇 PDF 檔案'}
                </button>
                <label className="flex items-center gap-2 text-xs text-slate-300">
                  頁碼
                  <NumericInput
                    min={1}
                    integer
                    value={page}
                    onValueChange={(v) => setPage(v)}
                    className="w-20 h-8 rounded-lg bg-slate-950 border border-slate-700 text-center text-white"
                  />
                  {result ? `（共 ${result.pageCount} 頁）` : '（預設第 1 頁）'}
                </label>
                <button
                  type="button"
                  disabled={!file || loading || readingFile}
                  onClick={() => void handleParse(false)}
                  className="w-full py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 disabled:opacity-40 text-slate-950 text-xs font-extrabold flex items-center justify-center gap-2"
                >
                  {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                  {loading ? '解析中（大圖約需數秒）…' : '上傳並解析向量線條'}
                </button>
              </div>
            )}

            {step === 'filter' && result && (
              <>
                <div className="text-[11px] text-slate-400">
                  {result.hasLayers ? '✅ 已讀到 PDF 圖層' : '⚠ 此 PDF 沒有圖層，改用顏色分組'} · 第{' '}
                  {result.page}/{result.pageCount} 頁 · 共 {result.totalSegments.toLocaleString()} 條線
                </div>
                {result.warnings.map((w) => (
                  <div key={w} className="text-[11px] text-amber-300">
                    ⚠ {w}
                  </div>
                ))}
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSelected(new Set(displayGroups.map((g) => g.key)))}
                    className="px-2 py-1 rounded-lg bg-slate-800 text-[11px] text-slate-200"
                  >
                    全選
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelected(new Set())}
                    className="px-2 py-1 rounded-lg bg-slate-800 text-[11px] text-slate-200"
                  >
                    全不選
                  </button>
                  <button
                    type="button"
                    onClick={switchMode}
                    className="px-2 py-1 rounded-lg bg-slate-800 text-[11px] text-slate-200"
                  >
                    改依{groupMode === 'layer' ? '顏色' : '圖層'}分組
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setSelected((prev) => {
                        const next = new Set(prev);
                        for (const g of displayGroups) {
                          if (g.warning || g.strokeWidth <= 0.01) next.delete(g.key);
                        }
                        return next;
                      })
                    }
                    className="px-2 py-1 rounded-lg bg-slate-800 text-[11px] text-slate-200"
                  >
                    隱藏極細／極密
                  </button>
                </div>
                <label className="flex items-center gap-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={brighten}
                    onChange={(e) => setBrighten(e.target.checked)}
                  />
                  深色底圖自動提亮（黑線變亮灰）
                </label>
                <div className="flex-1 min-h-[120px] overflow-y-auto space-y-1 pr-1">
                  {displayGroups.map((g) => (
                    <label
                      key={g.key}
                      className="flex items-center gap-2 rounded-lg bg-slate-950/70 border border-slate-800 px-2 py-1.5 text-[11px] text-slate-200"
                    >
                      <input
                        type="checkbox"
                        checked={selected.has(g.key)}
                        onChange={(e) =>
                          setSelected((prev) => {
                            const next = new Set(prev);
                            if (e.target.checked) next.add(g.key);
                            else next.delete(g.key);
                            return next;
                          })
                        }
                      />
                      <span
                        className="w-3 h-3 rounded-sm border border-slate-600 shrink-0"
                        style={{ background: brighten ? brightenHex(g.colorHex) : g.colorHex }}
                      />
                      <span className="flex-1 min-w-0 truncate" title={g.label}>
                        {g.label}
                        {g.isDashed ? ' ┄' : ''}
                      </span>
                      <span className="font-mono text-slate-400 tabular-nums">
                        {g.segmentCount.toLocaleString()}
                      </span>
                      {g.warning && (
                        <span title={g.warning} className="text-amber-400">
                          ⚠
                        </span>
                      )}
                    </label>
                  ))}
                </div>
                <div className="text-[11px] text-slate-400">
                  已選 {selectedCount.toLocaleString()} 條線，存檔約 ≤ {(estKb / 1024).toFixed(1)} MB
                  {estKb > WARN_SAVE_KB && (
                    <span className="text-amber-300">（偏大，建議取消文字／網點或框選範圍）</span>
                  )}
                </div>
              </>
            )}

            {step === 'pickOld' && (
              <div className="space-y-2 text-xs text-slate-300">
                <p>
                  請在左圖<strong className="text-orange-300">現有底圖</strong>上，依序點選 2 個明確的參考點
                  （例如左上柱角、右上或右下柱角，兩點盡量距離遠）。可滾輪／雙指縮放、拖曳平移。
                </p>
                <p className="font-mono">已點選：{oldPts.length} / 2</p>
                <button
                  type="button"
                  onClick={() => setOldPts([])}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 text-slate-200"
                >
                  重選
                </button>
              </div>
            )}

            {step === 'pickNew' && (
              <div className="space-y-2 text-xs text-slate-300">
                <p>
                  請在左圖<strong className="text-cyan-300">新 PDF</strong>上，點選與剛才
                  <strong>同樣兩個位置</strong>（同順序：舊1↔新1、舊2↔新2）。
                </p>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => setNewTool('point')}
                    className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-bold ${
                      newTool === 'point'
                        ? 'bg-cyan-500 text-slate-950 border-cyan-300'
                        : 'bg-slate-800 text-slate-300 border-slate-700'
                    }`}
                  >
                    點選對齊點
                  </button>
                  <button
                    type="button"
                    onClick={() => setNewTool('crop')}
                    className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-bold ${
                      newTool === 'crop'
                        ? 'bg-orange-500 text-slate-950 border-orange-300'
                        : 'bg-slate-800 text-slate-300 border-slate-700'
                    }`}
                  >
                    框選保留範圍
                  </button>
                </div>
                <p className="text-[11px] text-slate-500">
                  若 PDF 同頁有多層平面圖，用「框選保留範圍」拖出本層範圍，只保留框內線條（也能縮小存檔）。
                </p>
                <p className="font-mono">
                  已點選：{newPts.length} / 2 {crop ? '· 已設範圍' : ''}
                </p>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => setNewPts([])}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 text-slate-200"
                  >
                    重選點
                  </button>
                  {crop && (
                    <button
                      type="button"
                      onClick={() => setCrop(null)}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 text-slate-200"
                    >
                      清除範圍
                    </button>
                  )}
                </div>
              </div>
            )}

            {step === 'adjust' && (
              <div className="space-y-2.5 text-xs text-slate-300">
                <p>
                  新 PDF 已以半透明疊在現有圖上（標點為粉紅點）。若對不齊可回上一步重點，或在下方微調。
                </p>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={allowRot}
                    onChange={(e) => setAllowRot(e.target.checked)}
                  />
                  允許微幅旋轉（依兩點自動算角度）
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={flipX} onChange={(e) => setFlipX(e.target.checked)} />
                  水平翻轉
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={flipY} onChange={(e) => setFlipY(e.target.checked)} />
                  垂直翻轉（已依案場座標自動設定）
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={vivid} onChange={(e) => setVivid(e.target.checked)} />
                  醒目預覽色（青色）
                </label>
                {(
                  [
                    ['X 位置微調', dx, setDx, -oldSpan * 0.05, oldSpan * 0.05, oldSpan / 4000],
                    ['Y 位置微調', dy, setDy, -oldSpan * 0.05, oldSpan * 0.05, oldSpan / 4000],
                  ] as const
                ).map(([label, val, setter, min, max, step2]) => (
                  <label key={label} className="block">
                    {label}：<span className="font-mono">{val.toFixed(1)}</span>
                    <input
                      type="range"
                      min={min}
                      max={max}
                      step={step2}
                      value={val}
                      onChange={(e) => setter(parseFloat(e.target.value))}
                      className="w-full"
                    />
                  </label>
                ))}
                <label className="block">
                  縮放比例微調：<span className="font-mono">{(fineScale * 100).toFixed(2)}%</span>
                  <input
                    type="range"
                    min={0.95}
                    max={1.05}
                    step={0.0005}
                    value={fineScale}
                    onChange={(e) => setFineScale(parseFloat(e.target.value))}
                    className="w-full"
                  />
                </label>
                <label className="block">
                  透明度：<span className="font-mono">{Math.round(opacity * 100)}%</span>
                  <input
                    type="range"
                    min={0.1}
                    max={1}
                    step={0.05}
                    value={opacity}
                    onChange={(e) => setOpacity(parseFloat(e.target.value))}
                    className="w-full"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setDx(0);
                    setDy(0);
                    setFineScale(1);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 text-slate-200"
                >
                  微調歸零
                </button>
                <button
                  type="button"
                  disabled={!finalAlign || applying}
                  onClick={handleApply}
                  className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 text-xs font-extrabold flex items-center justify-center gap-2"
                >
                  {applying && <Loader2 className="w-4 h-4 animate-spin" />}
                  確認套用底圖（保留標點與報價）
                </button>
                <p className="text-[11px] text-slate-500">
                  套用後僅存於本機 IndexedDB（只作用於本層，不寫入雲端試算表）；門窗標點、尺寸與報價不受影響。
                </p>
              </div>
            )}

            <div className="mt-auto flex items-center justify-between gap-2 pt-2">
              <button
                type="button"
                disabled={stepIdx <= 0}
                onClick={goBack}
                className="px-3 py-1.5 rounded-lg bg-slate-800 disabled:opacity-30 text-slate-200 text-xs font-bold"
              >
                上一步
              </button>
              {step === 'filter' && (
                <button
                  type="button"
                  disabled={selectedCount === 0}
                  onClick={() => setStep('pickOld')}
                  className="px-3 py-1.5 rounded-lg bg-cyan-500 disabled:opacity-40 text-slate-950 text-xs font-extrabold"
                >
                  下一步：點舊圖參考點
                </button>
              )}
              {step === 'pickOld' && (
                <button
                  type="button"
                  disabled={oldPts.length < 2}
                  onClick={() => setStep('pickNew')}
                  className="px-3 py-1.5 rounded-lg bg-cyan-500 disabled:opacity-40 text-slate-950 text-xs font-extrabold"
                >
                  下一步：點 PDF 對應點
                </button>
              )}
              {step === 'pickNew' && (
                <button
                  type="button"
                  disabled={newPts.length < 2}
                  onClick={() => setStep('adjust')}
                  className="px-3 py-1.5 rounded-lg bg-cyan-500 disabled:opacity-40 text-slate-950 text-xs font-extrabold"
                >
                  完成對齊，預覽疊圖
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
