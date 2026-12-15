/**
 * Zoom-adaptive scaling & deterministic 2-tier collision avoidance for 2D floor plan labels.
 *
 * Design guarantees:
 * 1. Zoom-out (`zoom <= 1.0`): labels shrink naturally with the drawing so whole-floor view stays uncluttered.
 * 2. Zoom-in (`zoom > 1.0`): labels maintain crisp moderate screen size without ballooning infinitely.
 * 3. Collision avoidance (`zoom >= 1.4`): runs in pure CAD/SVG world coordinates using quantized zoom buckets
 *    (step 0.25) so panning NEVER triggers recalculation and zooming NEVER jitters.
 * 4. Strict 2-tier priority:
 *    - Tier 1: Door/window markers stay anchored close to exact CAD coordinates; only gentle separation on marker-marker overlap.
 *    - Tier 2: Space pills (浴廁/廚房/臥室...) and triangle unit badges (▲ A2) yield 100% to Tier 1 markers
 *      and gently separate from each other within a bounded radius so they never drift out of their room.
 * 5. Any shifted label gets `shifted: true` so the SVG renders a thin translucent leader line back to `(origX, origY)`.
 */

export interface PrimaryMarkerNode {
  id: string;
  x: number;
  y: number;
  radius: number;
}

export interface SecondaryBoxNode {
  id: string;
  x: number;
  y: number;
  halfW: number;
  halfH: number;
}

export interface PlacedNode {
  x: number;
  y: number;
  origX: number;
  origY: number;
  shifted: boolean;
}

export interface LayeredLayoutResult {
  markers: Map<string, PlacedNode>;
  secondary: Map<string, PlacedNode>;
  active: boolean;
}

/**
 * Adaptive SVG-space scale factor for labels:
 * - At zoom <= 1: constant world scale (`unitScale`), so zooming out shrinks labels with the floor plan.
 * - At zoom > 1: scales down gently in world space (`unitScale / min(zoom^0.78, 3.8)`) so labels stay
 *   crisp and moderate on screen without growing huge.
 */
export function computeAdaptiveLabelScale(unitScale: number, zoom: number): number {
  if (zoom <= 1) return unitScale;
  const dampened = Math.min(Math.pow(zoom, 0.78), 3.8);
  return unitScale / dampened;
}

/**
 * Quantizes zoom for collision avoidance so continuous pinch-zoom gestures remain rock-steady
 * and never flicker frame-to-frame. Returns `0` when below threshold (1.4).
 */
export function getCollisionZoomBucket(zoom: number): number {
  if (zoom < 1.4) return 0;
  return Math.round(zoom * 4) / 4;
}

const GOLDEN_ANGLE = 2.399963229728653; // ~137.508 deg in radians

export function computeLayeredLabelLayout(
  zoomBucket: number,
  primaryMarkers: PrimaryMarkerNode[],
  secondaryBoxes: SecondaryBoxNode[]
): LayeredLayoutResult {
  const markerMap = new Map<string, PlacedNode>();
  const secondaryMap = new Map<string, PlacedNode>();

  // Below zoom threshold (1.4): keep exact CAD coordinates, allow natural overlap, zero leader lines
  if (zoomBucket < 1.4) {
    for (const m of primaryMarkers) {
      markerMap.set(m.id, { x: m.x, y: m.y, origX: m.x, origY: m.y, shifted: false });
    }
    for (const s of secondaryBoxes) {
      secondaryMap.set(s.id, { x: s.x, y: s.y, origX: s.x, origY: s.y, shifted: false });
    }
    return { markers: markerMap, secondary: secondaryMap, active: false };
  }

  // Deterministic ordering by id guarantees identical placement across renders
  const mNodes = [...primaryMarkers]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((m, idx) => ({
      ...m,
      origX: m.x,
      origY: m.y,
      idx,
    }));

  const sNodes = [...secondaryBoxes]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((s, idx) => ({
      ...s,
      origX: s.x,
      origY: s.y,
      idx,
    }));

  // -----------------------------------------------------------------------
  // TIER 1: Door/Window markers (highest priority — minimal nudge only on direct overlap)
  // -----------------------------------------------------------------------
  const mCount = mNodes.length;
  for (let iter = 0; iter < 8; iter++) {
    let anyMoved = false;
    for (let i = 0; i < mCount; i++) {
      const a = mNodes[i];
      for (let j = i + 1; j < mCount; j++) {
        const b = mNodes[j];
        const minDist = (a.radius + b.radius) * 1.12;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const distSq = dx * dx + dy * dy;
        if (distSq >= minDist * minDist) continue;

        const dist = Math.sqrt(distSq);
        let nx: number;
        let ny: number;
        if (dist < 1e-4) {
          const ang = (a.idx + b.idx) * GOLDEN_ANGLE;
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

    // Gentle anchor spring + tight max displacement radius (keeps markers faithful to CAD openings)
    for (let i = 0; i < mCount; i++) {
      const m = mNodes[i];
      m.x += (m.origX - m.x) * 0.08;
      m.y += (m.origY - m.y) * 0.08;
      const ox = m.x - m.origX;
      const oy = m.y - m.origY;
      const maxOff = m.radius * 2.35;
      const offDist = Math.hypot(ox, oy);
      if (offDist > maxOff) {
        const k = maxOff / offDist;
        m.x = m.origX + ox * k;
        m.y = m.origY + oy * k;
      }
    }
    if (!anyMoved) break;
  }

  // -----------------------------------------------------------------------
  // TIER 2: Space pills & Triangle unit badges (yield 100% to Tier 1 markers)
  // -----------------------------------------------------------------------
  const sCount = sNodes.length;
  for (let iter = 0; iter < 14; iter++) {
    let anyMoved = false;

    // 2A. Push Tier 2 away from immovable Tier 1 markers (markers NEVER move here)
    for (let i = 0; i < sCount; i++) {
      const s = sNodes[i];
      for (let j = 0; j < mCount; j++) {
        const m = mNodes[j];
        const pad = m.radius * 0.32;
        const reqX = s.halfW + m.radius + pad;
        const reqY = s.halfH + m.radius + pad;
        const dx = s.x - m.x;
        const dy = s.y - m.y;
        const overlapX = reqX - Math.abs(dx);
        const overlapY = reqY - Math.abs(dy);
        if (overlapX <= 0 || overlapY <= 0) continue;

        anyMoved = true;
        if (Math.abs(dx) < 1e-4 && Math.abs(dy) < 1e-4) {
          const ang = (s.idx + 1) * GOLDEN_ANGLE;
          s.x += Math.cos(ang) * reqX * 0.7;
          s.y += Math.sin(ang) * reqY * 0.7;
        } else if (overlapX < overlapY) {
          s.x += (dx >= 0 ? 1 : -1) * overlapX * 0.85;
        } else {
          s.y += (dy >= 0 ? 1 : -1) * overlapY * 0.85;
        }
      }
    }

    // 2B. Separate Tier 2 vs Tier 2 boxes gently
    for (let i = 0; i < sCount; i++) {
      const a = sNodes[i];
      for (let j = i + 1; j < sCount; j++) {
        const b = sNodes[j];
        const pad = Math.min(a.halfH, b.halfH) * 0.22;
        const reqX = a.halfW + b.halfW + pad;
        const reqY = a.halfH + b.halfH + pad;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const overlapX = reqX - Math.abs(dx);
        const overlapY = reqY - Math.abs(dy);
        if (overlapX <= 0 || overlapY <= 0) continue;

        anyMoved = true;
        if (Math.abs(dx) < 1e-4 && Math.abs(dy) < 1e-4) {
          const ang = (a.idx + b.idx + 1) * GOLDEN_ANGLE;
          const px = Math.cos(ang) * reqX * 0.35;
          const py = Math.sin(ang) * reqY * 0.35;
          a.x -= px;
          a.y -= py;
          b.x += px;
          b.y += py;
        } else if (overlapX < overlapY) {
          const push = overlapX * 0.48;
          const sign = dx >= 0 ? 1 : -1;
          a.x -= sign * push;
          b.x += sign * push;
        } else {
          const push = overlapY * 0.48;
          const sign = dy >= 0 ? 1 : -1;
          a.y -= sign * push;
          b.y += sign * push;
        }
      }
    }

    // Gentle anchor pull + room-bounded clamp so labels never drift far from their room
    for (let i = 0; i < sCount; i++) {
      const s = sNodes[i];
      s.x += (s.origX - s.x) * 0.05;
      s.y += (s.origY - s.y) * 0.05;
      const ox = s.x - s.origX;
      const oy = s.y - s.origY;
      const maxOff = Math.max(s.halfW, s.halfH) * 3.6;
      const offDist = Math.hypot(ox, oy);
      if (offDist > maxOff) {
        const k = maxOff / offDist;
        s.x = s.origX + ox * k;
        s.y = s.origY + oy * k;
      }
    }

    if (!anyMoved) break;
  }

  // Finalize maps with clean shift thresholds for leader lines
  for (const m of mNodes) {
    const shiftDist = Math.hypot(m.x - m.origX, m.y - m.origY);
    markerMap.set(m.id, {
      x: m.x,
      y: m.y,
      origX: m.origX,
      origY: m.origY,
      shifted: shiftDist > m.radius * 0.45,
    });
  }

  for (const s of sNodes) {
    const shiftDist = Math.hypot(s.x - s.origX, s.y - s.origY);
    secondaryMap.set(s.id, {
      x: s.x,
      y: s.y,
      origX: s.origX,
      origY: s.origY,
      shifted: shiftDist > Math.min(s.halfW, s.halfH) * 0.65,
    });
  }

  return { markers: markerMap, secondary: secondaryMap, active: true };
}
