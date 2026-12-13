import type { Point2D, ZoneShape } from '../types/project';

/**
 * Ray-casting Point-in-Polygon test.
 * Works for both axis-aligned rectangles (represented as 4 vertices) and arbitrary concave polygons.
 */
export function isPointInPolygon(point: Point2D, polygon: Point2D[]): boolean {
  if (polygon.length < 3) return false;
  let inside = false;
  const { x, y } = point;

  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;

    const intersect =
      yi > y !== yj > y &&
      x < ((xj - xi) * (y - yi)) / (yj - yi === 0 ? 1e-12 : yj - yi) + xi;
    if (intersect) inside = !inside;
  }

  return inside;
}

/**
 * Create a 4-vertex polygon from two opposite rectangle corners.
 */
export function rectToPolygon(p1: Point2D, p2: Point2D): Point2D[] {
  const minX = Math.min(p1.x, p2.x);
  const maxX = Math.max(p1.x, p2.x);
  const minY = Math.min(p1.y, p2.y);
  const maxY = Math.max(p1.y, p2.y);
  return [
    { x: minX, y: minY },
    { x: maxX, y: minY },
    { x: maxX, y: maxY },
    { x: minX, y: maxY },
  ];
}

/**
 * Resolve unit assignment for a point given an ordered list of drawn zones.
 * Later zones take priority over earlier zones.
 */
export function resolveUnitFromZones(
  point: Point2D,
  zones: ZoneShape[]
): string | null {
  for (let i = zones.length - 1; i >= 0; i--) {
    if (isPointInPolygon(point, zones[i].points)) {
      return zones[i].unit;
    }
  }
  return null;
}

/**
 * Compute polygon centroid for placing unit labels cleanly.
 */
export function getPolygonCentroid(points: Point2D[]): Point2D {
  if (points.length === 0) return { x: 0, y: 0 };
  let sx = 0;
  let sy = 0;
  for (const p of points) {
    sx += p.x;
    sy += p.y;
  }
  return { x: sx / points.length, y: sy / points.length };
}

/**
 * Distinct, high-contrast color palette per unit for dark architectural canvas.
 */
const UNIT_COLORS = [
  '#38bdf8', // sky
  '#34d399', // emerald
  '#fbbf24', // amber
  '#f472b6', // pink
  '#a78bfa', // violet
  '#fb923c', // orange
  '#2dd4bf', // teal
  '#e879f9', // fuchsia
  '#60a5fa', // blue
  '#facc15', // yellow
];

export function isPublicUnit(unit?: string | null): boolean {
  if (!unit) return true;
  const u = unit.trim();
  return (
    u === '' ||
    u === '公設' ||
    u === '公設/梯廳' ||
    u === '未分戶' ||
    u === '梯廳' ||
    u.includes('公設')
  );
}

export function getUnitColor(unit: string): string {
  if (isPublicUnit(unit)) return '#94a3b8';
  let hash = 0;
  for (let i = 0; i < unit.length; i++) {
    hash = (hash * 31 + unit.charCodeAt(i)) >>> 0;
  }
  return UNIT_COLORS[hash % UNIT_COLORS.length];
}
