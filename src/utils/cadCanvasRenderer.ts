import type { CadLayer, WallSegment } from '../types/project';

export interface CadCanvasRenderParams {
  canvas: HTMLCanvasElement;
  cssWidth: number;
  cssHeight: number;
  curMinX: number;
  curMinY: number;
  curW: number;
  curH: number;
  yUp: boolean;
  paddedMinY: number;
  paddedMaxY: number;
  hasCadLayers: boolean;
  orderedVisibleCadLayers: CadLayer[];
  showDetailWalls: boolean;
  detailWalls: WallSegment[];
  structuralWalls: WallSegment[];
  legacyWalls: WallSegment[];
}

const CHUNK_LIMIT = 1000;

function drawTupleBatch(
  ctx: CanvasRenderingContext2D,
  lines: [number, number, number, number][],
  sx0: number,
  sy0: number,
  scale: number,
  yUp: boolean,
  ySum: number,
  visMinX: number,
  visMaxX: number,
  visMinCadY: number,
  visMaxCadY: number
): void {
  if (lines.length === 0) return;
  const ySign = yUp ? -scale : scale;
  let inBatch = 0;
  ctx.beginPath();
  for (let i = 0; i < lines.length; i++) {
    const seg = lines[i];
    const x1 = seg[0];
    const y1 = seg[1];
    const x2 = seg[2];
    const y2 = seg[3];
    if ((x1 < visMinX && x2 < visMinX) || (x1 > visMaxX && x2 > visMaxX)) continue;
    if ((y1 < visMinCadY && y2 < visMinCadY) || (y1 > visMaxCadY && y2 > visMaxCadY)) continue;

    const px1 = sx0 + x1 * scale;
    const py1 = sy0 + (yUp ? ySum - y1 : y1) * scale;
    const px2 = sx0 + x2 * scale;
    const py2 = sy0 + (yUp ? ySum - y2 : y2) * scale;
    void ySign;

    ctx.moveTo(px1, py1);
    ctx.lineTo(px2, py2);
    inBatch++;
    if (inBatch >= CHUNK_LIMIT) {
      ctx.stroke();
      ctx.beginPath();
      inBatch = 0;
    }
  }
  if (inBatch > 0) {
    ctx.stroke();
  }
}

function drawWallBatch(
  ctx: CanvasRenderingContext2D,
  walls: WallSegment[],
  sx0: number,
  sy0: number,
  scale: number,
  yUp: boolean,
  ySum: number,
  visMinX: number,
  visMaxX: number,
  visMinCadY: number,
  visMaxCadY: number
): void {
  if (walls.length === 0) return;
  let inBatch = 0;
  ctx.beginPath();
  for (let i = 0; i < walls.length; i++) {
    const w = walls[i];
    if ((w.x1 < visMinX && w.x2 < visMinX) || (w.x1 > visMaxX && w.x2 > visMaxX)) continue;
    if ((w.y1 < visMinCadY && w.y2 < visMinCadY) || (w.y1 > visMaxCadY && w.y2 > visMaxCadY)) {
      continue;
    }
    ctx.moveTo(sx0 + w.x1 * scale, sy0 + (yUp ? ySum - w.y1 : w.y1) * scale);
    ctx.lineTo(sx0 + w.x2 * scale, sy0 + (yUp ? ySum - w.y2 : w.y2) * scale);
    inBatch++;
    if (inBatch >= CHUNK_LIMIT) {
      ctx.stroke();
      ctx.beginPath();
      inBatch = 0;
    }
  }
  if (inBatch > 0) {
    ctx.stroke();
  }
}

export function renderCadBasemapToCanvas(p: CadCanvasRenderParams): void {
  const { canvas, cssWidth, cssHeight, curMinX, curMinY, curW, curH, yUp, paddedMinY, paddedMaxY } =
    p;
  if (cssWidth <= 0 || cssHeight <= 0 || curW <= 0 || curH <= 0) return;

  const dpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 3);
  const targetW = Math.max(1, Math.round(cssWidth * dpr));
  const targetH = Math.max(1, Math.round(cssHeight * dpr));
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssWidth, cssHeight);

  const scale = Math.min(cssWidth / curW, cssHeight / curH);
  const offsetX = (cssWidth - curW * scale) / 2;
  const offsetY = (cssHeight - curH * scale) / 2;
  const sx0 = offsetX - curMinX * scale;
  const sy0 = offsetY - curMinY * scale;
  const ySum = paddedMaxY + paddedMinY;

  // Cull against the ACTUAL full <canvas> CSS bounds (not just curW/curH) + 35% buffer
  // so portrait/letterbox areas at the top/bottom are never clipped.
  const actualW = cssWidth / Math.max(scale, 1e-9);
  const actualH = cssHeight / Math.max(scale, 1e-9);
  const actualMinX = curMinX - offsetX / Math.max(scale, 1e-9);
  const actualMinY = curMinY - offsetY / Math.max(scale, 1e-9);
  const bufX = actualW * 0.35;
  const bufY = actualH * 0.35;
  const visMinX = actualMinX - bufX;
  const visMaxX = actualMinX + actualW + bufX;
  const visMinSvgY = actualMinY - bufY;
  const visMaxSvgY = actualMinY + actualH + bufY;
  const visMinCadY = yUp ? ySum - visMaxSvgY : visMinSvgY;
  const visMaxCadY = yUp ? ySum - visMinSvgY : visMaxSvgY;

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (p.hasCadLayers) {
    for (let i = 0; i < p.orderedVisibleCadLayers.length; i++) {
      const layer = p.orderedVisibleCadLayers[i];
      const isWall = layer.role === 'wall';
      const isDashedOrBeam = Boolean(layer.isDashed) || layer.role === 'beam';
      const isDetail = layer.role === 'detail';

      ctx.strokeStyle = layer.color ?? (isWall ? '#CBD5E1' : '#94A3B8');
      ctx.globalAlpha = layer.color
        ? isDashedOrBeam
          ? 0.7
          : 0.9
        : isWall
          ? 0.94
          : isDashedOrBeam
            ? 0.3
            : isDetail
              ? 0.42
              : 0.52;
      ctx.lineWidth = isWall ? 1.6 : isDetail ? 0.9 : 1;
      ctx.setLineDash(isDashedOrBeam ? [6, 4] : []);

      drawTupleBatch(
        ctx,
        layer.lines,
        sx0,
        sy0,
        scale,
        yUp,
        ySum,
        visMinX,
        visMaxX,
        visMinCadY,
        visMaxCadY
      );
    }
  } else {
    if (p.showDetailWalls && p.detailWalls.length > 0) {
      const balcony: WallSegment[] = [];
      const normal: WallSegment[] = [];
      for (const w of p.detailWalls) {
        if (w.layer === 'balcony') balcony.push(w);
        else normal.push(w);
      }
      ctx.strokeStyle = '#94a3b8';
      ctx.globalAlpha = 0.35;
      ctx.lineWidth = 0.9;
      if (normal.length > 0) {
        ctx.setLineDash([]);
        drawWallBatch(ctx, normal, sx0, sy0, scale, yUp, ySum, visMinX, visMaxX, visMinCadY, visMaxCadY);
      }
      if (balcony.length > 0) {
        ctx.setLineDash([4, 4]);
        drawWallBatch(ctx, balcony, sx0, sy0, scale, yUp, ySum, visMinX, visMaxX, visMinCadY, visMaxCadY);
      }
    }
    if (p.structuralWalls.length > 0) {
      ctx.strokeStyle = '#e2e8f0';
      ctx.globalAlpha = 0.94;
      ctx.lineWidth = 2;
      ctx.setLineDash([]);
      drawWallBatch(
        ctx,
        p.structuralWalls,
        sx0,
        sy0,
        scale,
        yUp,
        ySum,
        visMinX,
        visMaxX,
        visMinCadY,
        visMaxCadY
      );
    }
    if (p.legacyWalls.length > 0) {
      ctx.strokeStyle = '#94a3b8';
      ctx.globalAlpha = 0.85;
      ctx.lineWidth = 1.2;
      ctx.setLineDash([]);
      drawWallBatch(
        ctx,
        p.legacyWalls,
        sx0,
        sy0,
        scale,
        yUp,
        ySum,
        visMinX,
        visMaxX,
        visMinCadY,
        visMaxCadY
      );
    }
  }

  ctx.globalAlpha = 1;
  ctx.setLineDash([]);
}
