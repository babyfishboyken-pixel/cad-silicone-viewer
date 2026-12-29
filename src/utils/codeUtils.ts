import type { FloorMarker, FloorPlanData, ScheduleEntry } from '../types/project';

/**
 * Canonical door/window code normalizer used across every floor, table, and billing sheet.
 * Eliminates mismatches caused by trailing whitespace or case differences (e.g. "w8 " vs "W8").
 */
export function normalizeCode(code: string | null | undefined): string {
  return String(code ?? '').trim().toUpperCase();
}

/**
 * Resolves the schedule dictionary entry for any door/window code using normalized matching.
 * Returns both the actual dictionary key and the entry so updates never create orphan keys.
 */
export function findScheduleEntry(
  scheduleDict: Record<string, ScheduleEntry>,
  code: string | null | undefined
): { key: string; entry: ScheduleEntry } | null {
  if (!code) return null;
  if (Object.prototype.hasOwnProperty.call(scheduleDict, code)) {
    const direct = scheduleDict[code];
    if (direct) return { key: code, entry: direct };
  }
  const norm = normalizeCode(code);
  if (!norm) return null;
  if (Object.prototype.hasOwnProperty.call(scheduleDict, norm)) {
    const byNorm = scheduleDict[norm];
    if (byNorm) return { key: norm, entry: byNorm };
  }
  for (const [k, entry] of Object.entries(scheduleDict)) {
    if (entry && (normalizeCode(k) === norm || normalizeCode(entry.code) === norm)) {
      return { key: k, entry };
    }
  }
  return null;
}

/**
 * Returns true if a marker carries any per-location category, allocation, or interior-caulk override.
 * (Unit override `override_unit` is strictly per-marker by design and is NOT treated as a category/quote override.)
 */
export function hasMarkerLocalOverride(marker: FloorMarker): boolean {
  return (
    Boolean(marker.override_category) ||
    Array.isArray(marker.override_quote_allocations) ||
    marker.override_interior_caulk !== undefined
  );
}

/**
 * Returns a clean marker copy with specified local overrides stripped while preserving `unit` / `override_unit`.
 */
export function clearMarkerLocalOverrides(
  marker: FloorMarker,
  opts: { category?: boolean; allocations?: boolean; interiorCaulk?: boolean }
): FloorMarker {
  const rec = { ...marker } as FloorMarker & Record<string, unknown>;
  let changed = false;

  if (opts.category) {
    if (rec.override_category !== undefined) {
      delete rec.override_category;
      changed = true;
    }
    if (rec.raw_category !== undefined) {
      delete rec.raw_category;
      changed = true;
    }
    // Defensive cleanup for any legacy/foreign override keys
    for (const legacyKey of [
      'categoryOverride',
      'localOverride',
      'isCustomOverride',
    ]) {
      if (legacyKey in rec) {
        delete rec[legacyKey];
        changed = true;
      }
    }
  }

  if (opts.allocations) {
    if (rec.override_quote_allocations !== undefined) {
      delete rec.override_quote_allocations;
      changed = true;
    }
    for (const legacyKey of [
      'allocationsOverride',
      'localOverride',
      'isCustomOverride',
    ]) {
      if (legacyKey in rec) {
        delete rec[legacyKey];
        changed = true;
      }
    }
  }

  if (opts.interiorCaulk) {
    if (rec.override_interior_caulk !== undefined) {
      delete rec.override_interior_caulk;
      changed = true;
    }
  }

  return changed ? (rec as FloorMarker) : marker;
}

/**
 * Counts occurrences of a door/window code across all floors (standard + non-standard) using normalizeCode.
 * `totalQty` & `activeQty` mirror ScheduleTab's 全案 / 實際總數; `markerDotCount` counts raw marker dots across all floors.
 */
export function countCodeOccurrencesAcrossFloors(
  floors: FloorPlanData[],
  standardFloorsMult: number,
  code: string
): {
  markerDotCount: number;
  totalQty: number;
  activeQty: number;
  displayTotal: number;
} {
  const targetNorm = normalizeCode(code);
  if (!targetNorm) {
    return { markerDotCount: 0, totalQty: 0, activeQty: 0, displayTotal: 0 };
  }

  let markerDotCount = 0;
  let totalQty = 0;
  let activeQty = 0;

  for (const fl of floors) {
    const mult = fl.enabled
      ? Math.max(0, fl.is_standard ? standardFloorsMult : fl.multiplier)
      : 0;
    for (const m of fl.markers) {
      if (normalizeCode(m.code) !== targetNorm) continue;
      markerDotCount += 1;
      if (mult > 0) {
        totalQty += mult;
        if (!m.ignored) {
          activeQty += mult;
        }
      }
    }
  }

  return {
    markerDotCount,
    totalQty,
    activeQty,
    displayTotal: totalQty > 0 ? totalQty : markerDotCount,
  };
}

export interface SplitSuffixedCodeResult {
  baseCode: string;
  suffix: string;
  isLongOrNoisySuffix: boolean;
}

/**
 * Splits a door/window code into its core code prefix (e.g. "W13", "D15A", "D2-1")
 * and any appended filename/section suffix (e.g. "惠民段115-3F-26F平面圖五變2025-0").
 */
export function splitSuffixedCode(
  code: string | null | undefined
): SplitSuffixedCodeResult {
  const raw = String(code ?? '').trim();
  if (!raw) {
    return { baseCode: '', suffix: '', isLongOrNoisySuffix: false };
  }

  // Standard sub-code like D2-1 or W3-2 without any extra suffix
  if (/^[A-Za-z]{1,4}\d+[A-Za-z]?-\d{1,2}$/.test(raw)) {
    return { baseCode: raw, suffix: '', isLongOrNoisySuffix: false };
  }

  const m = raw.match(/^([A-Za-z]{1,4}\d+[A-Za-z]?(?:-\d{1,2})?)-(.+)$/);
  if (!m) {
    return { baseCode: raw, suffix: '', isLongOrNoisySuffix: false };
  }

  const baseCode = m[1];
  const suffix = m[2];
  const hasCjk = /[\u4e00-\u9fff]/.test(suffix);
  const isLongOrNoisySuffix = hasCjk || suffix.length > 6 || raw.length > 14;
  return { baseCode, suffix, isLongOrNoisySuffix };
}

/**
 * Returns a clean, compact code string for 2D plan markers and narrow labels:
 * strips noisy/long filename suffixes while preserving short split tags (e.g. "D15A-2").
 */
export function formatDisplayCode(code: string | null | undefined): string {
  const raw = String(code ?? '').trim();
  if (!raw) return '';
  const { baseCode, isLongOrNoisySuffix } = splitSuffixedCode(raw);
  return isLongOrNoisySuffix && baseCode ? baseCode : raw;
}

/**
 * Extracts a compact floor/section tag (max 8 chars, e.g. "3F-26F", "27F-RF", "B1-2F")
 * from a long DWG filename or label so split codes never embed 40-char filenames.
 */
export function extractShortSectionTag(
  rawLabel: string | null | undefined,
  fallbackIndex = 2
): string {
  const s = String(rawLabel ?? '')
    .trim()
    .replace(/\.(dwg|dxf)$/i, '')
    .trim();
  if (!s) {
    return String(Math.max(2, fallbackIndex));
  }

  if (s.length <= 8 && !/[\u4e00-\u9fff]/.test(s)) {
    const cleanShort = s.replace(/[^\p{L}\p{N}\-_]/gu, '').slice(0, 8);
    if (cleanShort) return cleanShort;
  }

  const rangeMatch = s.match(
    /((?:B?\d{1,2}F?|R\d?F?)\s*[-~～至]\s*(?:B?\d{1,2}F?|RF|R\dF?))/i
  );
  if (rangeMatch) {
    const normalized = rangeMatch[1]
      .replace(/[~～至]/g, '-')
      .replace(/\s+/g, '')
      .toUpperCase()
      .replace(/[^A-Z0-9\-]/g, '')
      .slice(0, 8);
    if (normalized) return normalized;
  }

  const singleMatch = s.match(/\b(B\d{1,2}F?|\d{1,2}F|R[1-9]?F?)\b/i);
  if (singleMatch) {
    const normalized = singleMatch[1].toUpperCase().slice(0, 6);
    if (normalized) return normalized;
  }

  return String(Math.max(2, fallbackIndex));
}
