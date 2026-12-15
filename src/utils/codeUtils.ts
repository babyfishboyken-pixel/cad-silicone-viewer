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
