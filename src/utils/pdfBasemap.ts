import type { CadLayer, CadLayerRole, CadLineTuple } from '../types/project';
import type { VectorPdfGroup } from '../services/localEngineApi';

export interface Pt {
  x: number;
  y: number;
}

/** Similarity transform from PDF coordinates (Y-up points) into existing CAD coordinates. */
export interface PdfAlignment {
  flipX: boolean;
  flipY: boolean;
  scale: number;
  rot: number; // radians
  tx: number;
  ty: number;
  /** Fine-tune: extra scale about anchor + offset in CAD units */
  anchor: Pt;
  fineScale: number;
  dx: number;
  dy: number;
}

export function solveAlignment(
  oldP1: Pt,
  oldP2: Pt,
  pdfQ1: Pt,
  pdfQ2: Pt,
  opts: { allowRotation: boolean; flipX: boolean; flipY: boolean }
): PdfAlignment | null {
  const fx = opts.flipX ? -1 : 1;
  const fy = opts.flipY ? -1 : 1;
  const q1 = { x: pdfQ1.x * fx, y: pdfQ1.y * fy };
  const q2 = { x: pdfQ2.x * fx, y: pdfQ2.y * fy };
  const vq = { x: q2.x - q1.x, y: q2.y - q1.y };
  const vp = { x: oldP2.x - oldP1.x, y: oldP2.y - oldP1.y };
  const lq = Math.hypot(vq.x, vq.y);
  const lp = Math.hypot(vp.x, vp.y);
  if (lq < 1e-9 || lp < 1e-9) return null;
  const scale = lp / lq;
  const rot = opts.allowRotation ? Math.atan2(vp.y, vp.x) - Math.atan2(vq.y, vq.x) : 0;
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  const tx = oldP1.x - scale * (c * q1.x - s * q1.y);
  const ty = oldP1.y - scale * (s * q1.x + c * q1.y);
  return {
    flipX: opts.flipX,
    flipY: opts.flipY,
    scale,
    rot,
    tx,
    ty,
    anchor: oldP1,
    fineScale: 1,
    dx: 0,
    dy: 0,
  };
}

export function makeTransform(a: PdfAlignment): (x: number, y: number) => [number, number] {
  const fx = a.flipX ? -1 : 1;
  const fy = a.flipY ? -1 : 1;
  const c = Math.cos(a.rot);
  const s = Math.sin(a.rot);
  return (x, y) => {
    const qx = x * fx;
    const qy = y * fy;
    const bx = a.scale * (c * qx - s * qy) + a.tx;
    const by = a.scale * (s * qx + c * qy) + a.ty;
    return [
      a.anchor.x + a.fineScale * (bx - a.anchor.x) + a.dx,
      a.anchor.y + a.fineScale * (by - a.anchor.y) + a.dy,
    ];
  };
}

/** Lighten dark (black-on-white) strokes so they stay visible on the dark canvas; keep vivid colours. */
export function brightenHex(hex: string): string {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(hex);
  if (!m) return '#CBD5E1';
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  if (lum >= 0.4) return `#${m[1].toUpperCase()}`;
  const sat = Math.max(r, g, b) - Math.min(r, g, b);
  if (sat < 40) return '#CBD5E1';
  const mix = (v: number) => Math.round(v + (255 - v) * 0.6);
  return `#${[mix(r), mix(g), mix(b)].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

export type GroupMode = 'layer' | 'color';

export interface DisplayGroup {
  key: string;
  label: string;
  colorHex: string;
  isDashed: boolean;
  strokeWidth: number;
  segmentCount: number;
  warning: string | null;
  members: VectorPdfGroup[];
}

export function buildDisplayGroups(groups: VectorPdfGroup[], mode: GroupMode): DisplayGroup[] {
  const map = new Map<string, DisplayGroup>();
  for (const g of groups) {
    const key =
      mode === 'layer' && g.layerName
        ? `L:${g.layerName}`
        : `C:${g.colorHex}|${g.isDashed ? 'd' : 's'}|${g.strokeWidth}|${g.isFilled ? 'f' : 'k'}`;
    let d = map.get(key);
    if (!d) {
      d = {
        key,
        label:
          mode === 'layer' && g.layerName
            ? g.layerName
            : g.label.replace(/^.*? · /, ''),
        colorHex: g.colorHex,
        isDashed: g.isDashed,
        strokeWidth: g.strokeWidth,
        segmentCount: 0,
        warning: null,
        members: [],
      };
      map.set(key, d);
    }
    d.members.push(g);
    d.segmentCount += g.segmentCount;
    if (g.warning && !d.warning) d.warning = g.warning;
  }
  return Array.from(map.values()).sort((a, b) => b.segmentCount - a.segmentCount);
}

export function guessRole(name: string, isDashed: boolean): CadLayerRole {
  if (isDashed) return 'beam';
  if (/牆|wall|WALL|柱/.test(name)) return 'wall';
  if (/DIM|文字|TXT|TEXT|標註|尺寸|HATCH/i.test(name)) return 'detail';
  return 'other';
}

export interface BuildLayersOptions {
  groups: VectorPdfGroup[];
  transform: (x: number, y: number) => [number, number];
  scale: number;
  brighten: boolean;
  /** crop rectangle in PDF coordinates (segments whose midpoint falls outside are dropped) */
  crop: [number, number, number, number] | null;
}

export function buildCadLayers(opts: BuildLayersOptions): CadLayer[] {
  const digits = 1; // cloud save rounds to 1 decimal anyway
  const f = 10 ** digits;
  const rnd = (v: number) => Math.round(v * f) / f;
  const layers: CadLayer[] = [];
  const usedNames = new Set<string>();

  for (const g of opts.groups) {
    const src = g.lines;
    const out: CadLineTuple[] = [];
    const seen = new Set<string>();
    for (let i = 0; i + 3 < src.length; i += 4) {
      if (opts.crop) {
        const mx = (src[i] + src[i + 2]) / 2;
        const my = (src[i + 1] + src[i + 3]) / 2;
        if (mx < opts.crop[0] || mx > opts.crop[2] || my < opts.crop[1] || my > opts.crop[3]) continue;
      }
      const [x1, y1] = opts.transform(src[i], src[i + 1]);
      const [x2, y2] = opts.transform(src[i + 2], src[i + 3]);
      const a = rnd(x1);
      const b = rnd(y1);
      const c = rnd(x2);
      const d = rnd(y2);
      if (a === c && b === d) continue;
      const key = a < c || (a === c && b <= d) ? `${a},${b},${c},${d}` : `${c},${d},${a},${b}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push([a, b, c, d]);
    }
    if (out.length === 0) continue;

    const baseName = `PDF·${g.label}`;
    let name = baseName;
    let n = 2;
    while (usedNames.has(name)) name = `${baseName} #${n++}`;
    usedNames.add(name);

    layers.push({
      name,
      role: guessRole(g.layerName || g.label, g.isDashed),
      ...(g.isDashed ? { isDashed: true } : {}),
      color: opts.brighten ? brightenHex(g.colorHex) : g.colorHex,
      defaultVisible: true,
      lines: out,
    });
  }
  return layers;
}

export function estimateLayersKb(layers: CadLayer[]): number {
  let chars = 0;
  for (const l of layers) {
    // ~ "[123456.7,123456.7,123456.7,123456.7]," per line when saved
    chars += l.lines.length * 34 + l.name.length + 80;
  }
  return Math.round(chars / 1024);
}

/** Build one SVG path "d" string for a flat PDF line list (optionally transformed / cropped). */
export function linesToPath(
  flat: number[],
  tf?: (x: number, y: number) => [number, number],
  crop?: [number, number, number, number] | null
): string {
  const parts: string[] = [];
  for (let i = 0; i + 3 < flat.length; i += 4) {
    if (crop) {
      const mx = (flat[i] + flat[i + 2]) / 2;
      const my = (flat[i + 1] + flat[i + 3]) / 2;
      if (mx < crop[0] || mx > crop[2] || my < crop[1] || my > crop[3]) continue;
    }
    if (tf) {
      const [a, b] = tf(flat[i], flat[i + 1]);
      const [c, d] = tf(flat[i + 2], flat[i + 3]);
      parts.push(`M${a.toFixed(1)} ${b.toFixed(1)}L${c.toFixed(1)} ${d.toFixed(1)}`);
    } else {
      parts.push(`M${flat[i]} ${flat[i + 1]}L${flat[i + 2]} ${flat[i + 3]}`);
    }
  }
  return parts.join('');
}
