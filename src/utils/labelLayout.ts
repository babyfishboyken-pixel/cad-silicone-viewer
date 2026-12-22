/**
 * Zoom-adaptive scaling & marker-only overlap separation for 2D floor plans.
 *
 * Strict architectural pinning rules:
 * 1. Space labels (浴廁, 廚房, 臥室, 陽台, 公設) & Triangle Unit Badges (▲ A1..B7) are NEVER pushed or displaced —
 *    they stay 100% locked to their exact CAD world coordinates `(x, y)` across all zoom & pan operations (zero drift!).
 * 2. Collision avoidance applies EXCLUSIVELY to door/window markers that genuinely overlap each other on screen.
 * 3. Uses coarse quantized zoom buckets (`step 0.5` for `zoom >= 1.25`) and deterministic ID ordering so
 *    overlapping markers gently separate without flickering or jumping during pan/zoom.
 * 4. Any separated marker gets `shifted: true` so the SVG renders a crisp thin leader line + small anchor dot
 *    pointing straight back to its true CAD door/window opening.
 */

export interface PrimaryMarkerNode {
  id: string;
  x: number;
  y: number;
  radius: number;
}

export interface PlacedNode {
  x: number;
  y: number;
  origX: number;
  origY: number;
  shifted: boolean;
}

export interface MarkerLayoutResult {
  markers: Map<string, PlacedNode>;
  active: boolean;
}

/**
 * Adaptive SVG-space scale factor for labels:
 * - At zoom <= 1: constant world scale (`unitScale`), so zooming out shrinks labels naturally with the floor plan.
 * - At zoom > 1: scales down gently in world space (`unitScale / min(zoom^0.78, 3.8)`) so labels stay
 *   crisp and moderate on screen without ballooning.
 */
export function computeAdaptiveLabelScale(unitScale: number, zoom: number): number {
  if (zoom <= 1) return unitScale;
  const gentle = Math.pow(zoom, 0.78);
  const minDampenedForCap = zoom / 1.45;
  const dampened = Math.max(gentle, minDampenedForCap);
  return unitScale / dampened;
}

/**
 * Coarse quantized zoom bucket for marker-only overlap avoidance (step 0.5) so micro zoom changes
 * never cause markers to twitch. Returns `0` below `1.25` (whole-floor overview).
 */
export function getCollisionZoomBucket(zoom: number): number {
  if (zoom < 1.25) return 0;
  return Math.max(1.5, Math.round(zoom * 2) / 2);
}

const GOLDEN_ANGLE = 2.399963229728653; // ~137.508 deg in radians

/**
 * Resolves ONLY direct door/window marker-vs-marker overlaps with a small, bounded deterministic nudge.
 * Non-overlapping markers stay at their exact CAD `(origX, origY)` coordinates with `shifted: false`.
 */
export function computeMarkerOnlyLayout(
  zoomBucket: number,
  primaryMarkers: PrimaryMarkerNode[]
): MarkerLayoutResult {
  const markerMap = new Map<string, PlacedNode>();

  if (zoomBucket < 1.25 || primaryMarkers.length <= 1) {
    for (const m of primaryMarkers) {
      markerMap.set(m.id, { x: m.x, y: m.y, origX: m.x, origY: m.y, shifted: false });
    }
    return { markers: markerMap, active: false };
  }

  // Deterministic ordering by id guarantees identical placement across renders
  const mNodes = [...primaryMarkers]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((m, idx) => ({
      ...m,
      origX: m.x,
      origY: m.y,
      idx,
      hadOverlap: false,
    }));

  const mCount = mNodes.length;
  for (let iter = 0; iter < 10; iter++) {
    let anyMoved = false;
    for (let i = 0; i < mCount; i++) {
      const a = mNodes[i];
      for (let j = i + 1; j < mCount; j++) {
        const b = mNodes[j];
        const minDist = (a.radius + b.radius) * 1.1;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const distSq = dx * dx + dy * dy;
        if (distSq >= minDist * minDist) continue;

        a.hadOverlap = true;
        b.hadOverlap = true;
        const dist = Math.sqrt(distSq);
        let nx: number;
        let ny: number;
        if (dist < 1e-4) {
          const ang = (a.idx + b.idx + 1) * GOLDEN_ANGLE;
          nx = Math.cos(ang);
          ny = Math.sin(ang);
        } else {
          nx = dx / dist;
          ny = dy / dist;
        }
        const push = (minDist - dist) * 0.52;
        a.x -= nx * push;
        a.y -= ny * push;
        b.x += nx * push;
        b.y += ny * push;
        anyMoved = true;
      }
    }

    // Gentle anchor spring + tight max offset radius (only applied to markers that actually overlapped)
    for (let i = 0; i < mCount; i++) {
      const m = mNodes[i];
      if (!m.hadOverlap) continue;
      m.x += (m.origX - m.x) * 0.08;
      m.y += (m.origY - m.y) * 0.08;
      const ox = m.x - m.origX;
      const oy = m.y - m.origY;
      const maxOff = m.radius * 2.2;
      const offDist = Math.hypot(ox, oy);
      if (offDist > maxOff) {
        const k = maxOff / offDist;
        m.x = m.origX + ox * k;
        m.y = m.origY + oy * k;
      }
    }
    if (!anyMoved) break;
  }

  let anyShifted = false;
  for (const m of mNodes) {
    const shiftDist = Math.hypot(m.x - m.origX, m.y - m.origY);
    const shifted = m.hadOverlap && shiftDist > m.radius * 0.35;
    if (shifted) anyShifted = true;
    markerMap.set(m.id, {
      x: shifted ? m.x : m.origX,
      y: shifted ? m.y : m.origY,
      origX: m.origX,
      origY: m.origY,
      shifted,
    });
  }

  return { markers: markerMap, active: anyShifted };
}
