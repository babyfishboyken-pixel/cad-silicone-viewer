import type {
  CadLayer,
  CadLineTuple,
  FloorPlanData,
  SpaceLabel,
} from '../types/project';

export interface LayerBBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface LayoffHitResult {
  layerName: string;
  lineCount: number;
  dist: number;
  segment: CadLineTuple;
}

export interface PruneSavingsEstimate {
  layerCount: number;
  lineCount: number;
  estimatedKb: number;
  layerNames: string[];
}

/**
 * Compute default hidden layer names for a set of CAD layers.
 * Any layer with `defaultVisible === false` starts hidden.
 */
export function getDefaultHiddenLayerNames(cadLayers: CadLayer[]): string[] {
  return cadLayers
    .filter((layer) => layer.defaultVisible === false)
    .map((layer) => layer.name);
}

/**
 * Resolve initial hidden layer names for a floor:
 * - If `floor.hiddenLayers` is explicitly persisted (even `[]`), respect it.
 * - Otherwise derive defaults from `cadLayers` (`defaultVisible === false`).
 */
export function getInitialHiddenLayerNames(floor: FloorPlanData): string[] {
  if (Array.isArray(floor.hiddenLayers)) {
    return floor.hiddenLayers;
  }
  if (Array.isArray(floor.cadLayers) && floor.cadLayers.length > 0) {
    return getDefaultHiddenLayerNames(floor.cadLayers);
  }
  return [];
}

/**
 * Compute layer names to hide when selecting "僅結構牆" (Wall-only view).
 * Keeps layers with `role === 'wall'` visible; if no wall layer exists, keeps all visible.
 */
export function getWallOnlyHiddenLayerNames(cadLayers: CadLayer[]): string[] {
  const hasWall = cadLayers.some((l) => l.role === 'wall');
  if (!hasWall) return [];
  return cadLayers
    .filter((l) => l.role !== 'wall')
    .map((l) => l.name);
}

/**
 * Precompute axis-aligned world bounding box for each CAD layer.
 * Used as a fast coarse spatial filter for pure-math LAYOFF hit-testing.
 */
export function computeLayerBBoxes(layers: CadLayer[]): Map<string, LayerBBox> {
  const map = new Map<string, LayerBBox>();
  for (const layer of layers) {
    if (!layer.lines || layer.lines.length === 0) continue;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < layer.lines.length; i++) {
      const [x1, y1, x2, y2] = layer.lines[i];
      if (x1 < minX) minX = x1;
      if (x2 < minX) minX = x2;
      if (x1 > maxX) maxX = x1;
      if (x2 > maxX) maxX = x2;
      if (y1 < minY) minY = y1;
      if (y2 < minY) minY = y2;
      if (y1 > maxY) maxY = y1;
      if (y2 > maxY) maxY = y2;
    }
    if (Number.isFinite(minX) && Number.isFinite(minY)) {
      map.set(layer.name, { minX, minY, maxX, maxY });
    }
  }
  return map;
}

/**
 * Squared Euclidean distance from point (px, py) to segment (x1, y1)-(x2, y2).
 */
export function pointToSegmentDistSq(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-12) {
    const ex = px - x1;
    const ey = py - y1;
    return ex * ex + ey * ey;
  }
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const projX = x1 + t * dx;
  const projY = y1 + t * dy;
  const ex = px - projX;
  const ey = py - projY;
  return ex * ex + ey * ey;
}

/**
 * Pure-math LAYOFF hit-test:
 * Given a world coordinate (wx, wy), pre-filters visible CAD layers by their cached BBox
 * expanded by `maxWorldDist`, then computes exact point-to-segment distance across
 * segments in candidate layers to find the closest visible segment within `maxWorldDist`.
 *
 * Zero DOM listeners on SVG <line> elements -> 60fps zoom/pan on mobile.
 */
export function findClosestVisibleLayerAtWorldPoint(
  wx: number,
  wy: number,
  visibleLayers: CadLayer[],
  layerBBoxes: Map<string, LayerBBox>,
  maxWorldDist: number
): LayoffHitResult | null {
  if (!Number.isFinite(wx) || !Number.isFinite(wy) || maxWorldDist <= 0) {
    return null;
  }
  const maxDistSq = maxWorldDist * maxWorldDist;
  let bestDistSq = maxDistSq;
  let bestLayer: CadLayer | null = null;
  let bestSegment: CadLineTuple | null = null;

  for (let li = 0; li < visibleLayers.length; li++) {
    const layer = visibleLayers[li];
    const lines = layer.lines;
    if (!lines || lines.length === 0) continue;

    // Coarse BBox rejection
    const bbox = layerBBoxes.get(layer.name);
    if (bbox) {
      if (
        wx < bbox.minX - maxWorldDist ||
        wx > bbox.maxX + maxWorldDist ||
        wy < bbox.minY - maxWorldDist ||
        wy > bbox.maxY + maxWorldDist
      ) {
        continue;
      }
    }

    // Exact segment distance check with quick segment-AABB reject
    for (let si = 0; si < lines.length; si++) {
      const seg = lines[si];
      const [x1, y1, x2, y2] = seg;
      const sMinX = x1 < x2 ? x1 : x2;
      const sMaxX = x1 > x2 ? x1 : x2;
      if (wx < sMinX - maxWorldDist || wx > sMaxX + maxWorldDist) continue;
      const sMinY = y1 < y2 ? y1 : y2;
      const sMaxY = y1 > y2 ? y1 : y2;
      if (wy < sMinY - maxWorldDist || wy > sMaxY + maxWorldDist) continue;

      const dSq = pointToSegmentDistSq(wx, wy, x1, y1, x2, y2);
      if (dSq <= bestDistSq) {
        bestDistSq = dSq;
        bestLayer = layer;
        bestSegment = seg;
      }
    }
  }

  if (!bestLayer || !bestSegment) return null;
  return {
    layerName: bestLayer.name,
    lineCount: bestLayer.lines.length,
    dist: Math.sqrt(bestDistSq),
    segment: bestSegment,
  };
}

/**
 * Compute dynamic Fit-to-View bounds strictly from CURRENTLY VISIBLE CAD layers
 * plus active door/window markers, space labels, and bathroom markers.
 * Completely excludes hidden CAD layers so distant construction/grid lines
 * never shrink or skew the centered floor plan.
 */
export function computeVisibleFloorBounds(
  floor: FloorPlanData,
  hiddenLayersSet: Set<string>
): LayerBBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const includePoint = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };

  const hasCadLayers = Array.isArray(floor.cadLayers) && floor.cadLayers.length > 0;
  if (hasCadLayers) {
    for (const layer of floor.cadLayers!) {
      if (hiddenLayersSet.has(layer.name)) continue;
      for (let i = 0; i < layer.lines.length; i++) {
        const [x1, y1, x2, y2] = layer.lines[i];
        includePoint(x1, y1);
        includePoint(x2, y2);
      }
    }
  } else if (Array.isArray(floor.walls) && floor.walls.length > 0) {
    for (let i = 0; i < floor.walls.length; i++) {
      const w = floor.walls[i];
      includePoint(w.x1, w.y1);
      includePoint(w.x2, w.y2);
    }
  }

  // Always include active markers, space labels & bathrooms
  for (const m of floor.markers || []) {
    if (m.ignored) continue;
    includePoint(m.x, m.y);
  }
  for (const s of floor.spaces || []) {
    includePoint(s.x, s.y);
  }
  for (const b of floor.bathrooms || []) {
    if (b.deleted) continue;
    includePoint(b.x, b.y);
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    return floor.bounds;
  }

  // Guard degenerate zero-size bounds
  if (maxX - minX < 1e-3) {
    minX -= 50;
    maxX += 50;
  }
  if (maxY - minY < 1e-3) {
    minY -= 50;
    maxY += 50;
  }

  return { minX, minY, maxX, maxY };
}

/**
 * Estimate how many layers, line segments, and KB of JSON payload will be
 * permanently freed by pruning currently hidden CAD layers.
 */
export function estimatePruneSavings(
  cadLayers: CadLayer[],
  hiddenLayersSet: Set<string>
): PruneSavingsEstimate {
  const targets = cadLayers.filter((l) => hiddenLayersSet.has(l.name));
  const lineCount = targets.reduce((sum, l) => sum + l.lines.length, 0);
  const rawBytes = targets.length > 0 ? JSON.stringify(targets).length : 0;
  const estimatedKb = Math.max(1, Math.round((rawBytes / 1024) * 10) / 10);
  return {
    layerCount: targets.length,
    lineCount,
    estimatedKb: targets.length > 0 ? estimatedKb : 0,
    layerNames: targets.map((l) => l.name),
  };
}

/**
 * Removes orphan space labels that lie outside the main plan bounding box or
 * public/corridor labels floating in empty regions with no nearby enclosing walls.
 */
export function pruneOrphanSpaceLabels(floor: FloorPlanData): {
  kept: SpaceLabel[];
  removedCount: number;
} {
  const spaces = floor.spaces || [];
  if (spaces.length === 0) return { kept: [], removedCount: 0 };

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const hiddenSet = new Set(floor.hiddenLayers ?? []);
  const wallPoints: Array<{ x: number; y: number }> = [];

  for (const layer of floor.cadLayers || []) {
    if (hiddenSet.has(layer.name)) continue;
    const isWallLike = layer.role === 'wall' || layer.role === 'beam' || /牆|柱|WALL|COL/i.test(layer.name);
    for (let i = 0; i < layer.lines.length; i++) {
      const [x1, y1, x2, y2] = layer.lines[i];
      if (x1 < minX) minX = x1;
      if (x2 < minX) minX = x2;
      if (x1 > maxX) maxX = x1;
      if (x2 > maxX) maxX = x2;
      if (y1 < minY) minY = y1;
      if (y2 < minY) minY = y2;
      if (y1 > maxY) maxY = y1;
      if (y2 > maxY) maxY = y2;
      if (isWallLike) {
        wallPoints.push({ x: (x1 + x2) / 2, y: (y1 + y2) / 2 });
      }
    }
  }

  for (const w of floor.walls || []) {
    if (w.x1 < minX) minX = w.x1;
    if (w.x2 < minX) minX = w.x2;
    if (w.x1 > maxX) maxX = w.x1;
    if (w.x2 > maxX) maxX = w.x2;
    if (w.y1 < minY) minY = w.y1;
    if (w.y2 < minY) minY = w.y2;
    if (w.y1 > maxY) maxY = w.y1;
    if (w.y2 > maxY) maxY = w.y2;
    if (w.layerType !== 'detail') {
      wallPoints.push({ x: (w.x1 + w.x2) / 2, y: (w.y1 + w.y2) / 2 });
    }
  }

  if (!Number.isFinite(minX)) {
    minX = floor.bounds.minX;
    minY = floor.bounds.minY;
    maxX = floor.bounds.maxX;
    maxY = floor.bounds.maxY;
  }

  const span = Math.max(maxX - minX, maxY - minY, 100);
  const margin = span * 0.08;
  const nearDist = Math.max(span * 0.06, 350);
  const nearDistSq = nearDist * nearDist;

  const kept: SpaceLabel[] = [];
  for (const sp of spaces) {
    const outOfBounds =
      sp.x < minX - margin ||
      sp.x > maxX + margin ||
      sp.y < minY - margin ||
      sp.y > maxY + margin;
    if (outOfBounds) continue;

    const isPublicOrHall = /公設|走廊|梯廳|門廳|大廳|PUBLIC/i.test(sp.name);
    if (isPublicOrHall && wallPoints.length > 0) {
      let hasNearWall = false;
      for (let i = 0; i < wallPoints.length; i++) {
        const dx = wallPoints[i].x - sp.x;
        const dy = wallPoints[i].y - sp.y;
        if (dx * dx + dy * dy <= nearDistSq) {
          hasNearWall = true;
          break;
        }
      }
      if (!hasNearWall) continue;
    }

    kept.push(sp);
  }

  return { kept, removedCount: spaces.length - kept.length };
}
