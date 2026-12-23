import type { FloorMarker, FloorPlanData } from '../types/project';
import { getEffectiveMarkerUnit } from './calcEngine';
import { normalizeCode } from './codeUtils';
import { isPublicUnit } from './geometry';

export function getStandardFloorVersion(floor?: FloorPlanData | null): number {
  if (!floor) return 0;
  return typeof floor.standard_updated_at === 'number' && Number.isFinite(floor.standard_updated_at)
    ? floor.standard_updated_at
    : 0;
}

export function isMarkerInherited(m: FloorMarker): boolean {
  if (typeof m.isInheritedFromStandard === 'boolean') {
    return m.isInheritedFromStandard;
  }
  return Boolean(m.aligned_to_standard);
}

export function isSubStandardOutdated(
  subFloor?: FloorPlanData | null,
  standardFloor?: FloorPlanData | null
): boolean {
  if (!subFloor || !standardFloor || !subFloor.is_sub_standard) return false;
  const stdVer = getStandardFloorVersion(standardFloor);
  if (stdVer <= 0) return false;
  const syncedVer =
    typeof subFloor.last_synced_standard_version === 'number'
      ? subFloor.last_synced_standard_version
      : 0;
  if (syncedVer <= 0) {
    // Only warn if this sub-standard floor actually has inherited markers from a previous alignment
    return (subFloor.markers || []).some((m) => !m.ignored && isMarkerInherited(m));
  }
  return stdVer > syncedVer;
}

function extractBuildingPrefix(unitName: string): string | null {
  const m = unitName.trim().toUpperCase().match(/^([A-Z]+)\s*(?:\d|棟|$)/);
  return m ? m[1] : null;
}

interface ActiveMarkerEntry {
  marker: FloorMarker;
  effUnit: string;
  isPublic: boolean;
  buildingPrefix: string | null;
  groupKey: string;
}

function buildAlignmentGroups(floor: FloorPlanData): Map<string, ActiveMarkerEntry[]> {
  const activeMarkers = (floor.markers || []).filter((m) => !m.ignored);
  const nonPublicEntries: Array<{ marker: FloorMarker; prefix: string }> = [];
  const entries: ActiveMarkerEntry[] = activeMarkers.map((m) => {
    const effUnit = getEffectiveMarkerUnit(m, floor.zones).trim() || '未分戶';
    const pub = isPublicUnit(effUnit);
    const prefix = extractBuildingPrefix(effUnit);
    if (!pub && prefix) {
      nonPublicEntries.push({ marker: m, prefix });
    }
    return {
      marker: m,
      effUnit,
      isPublic: pub,
      buildingPrefix: prefix,
      groupKey: effUnit.toUpperCase(),
    };
  });

  // Resolve public markers into per-building public groups (e.g. D棟公設) when multiple buildings exist
  for (const ent of entries) {
    if (!ent.isPublic) continue;
    const explicitBld = ent.effUnit.toUpperCase().match(/^([A-Z]+)\s*棟/);
    if (explicitBld) {
      ent.groupKey = `${explicitBld[1]}棟公設`;
      continue;
    }
    if (nonPublicEntries.length > 0) {
      let nearestPrefix: string | null = null;
      let nearestDist = Infinity;
      for (const np of nonPublicEntries) {
        const d = Math.hypot(np.marker.x - ent.marker.x, np.marker.y - ent.marker.y);
        if (d < nearestDist) {
          nearestDist = d;
          nearestPrefix = np.prefix;
        }
      }
      if (nearestPrefix) {
        ent.groupKey = `${nearestPrefix}棟公設`;
        continue;
      }
    }
    ent.groupKey = '公設';
  }

  const groups = new Map<string, ActiveMarkerEntry[]>();
  for (const ent of entries) {
    const arr = groups.get(ent.groupKey) || [];
    arr.push(ent);
    groups.set(ent.groupKey, arr);
  }
  return groups;
}

function computeGroupCentroidAndSpan(items: ActiveMarkerEntry[]): {
  avgX: number;
  avgY: number;
  span: number;
} {
  if (items.length === 0) return { avgX: 0, avgY: 0, span: 0 };
  let sumX = 0;
  let sumY = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const it of items) {
    sumX += it.marker.x;
    sumY += it.marker.y;
    if (it.marker.x < minX) minX = it.marker.x;
    if (it.marker.x > maxX) maxX = it.marker.x;
    if (it.marker.y < minY) minY = it.marker.y;
    if (it.marker.y > maxY) maxY = it.marker.y;
  }
  return {
    avgX: sumX / items.length,
    avgY: sumY / items.length,
    span: Math.max(maxX - minX, maxY - minY),
  };
}

function inheritMarkerSettings(target: FloorMarker, stdMarker: FloorMarker): FloorMarker {
  return {
    ...target,
    override_category: stdMarker.override_category,
    override_interior_caulk: stdMarker.override_interior_caulk,
    override_quote_allocations: stdMarker.override_quote_allocations
      ? stdMarker.override_quote_allocations.map((a) => ({ ...a }))
      : undefined,
    note: stdMarker.note ?? target.note,
    aligned_to_standard: true,
    isInheritedFromStandard: true,
    inheritedFromStandardMarkerId: stdMarker.id,
  };
}

function detachMarkerInheritance(target: FloorMarker): FloorMarker {
  return {
    ...target,
    aligned_to_standard: false,
    isInheritedFromStandard: false,
    inheritedFromStandardMarkerId: undefined,
  };
}

export interface AlignSubStandardResult {
  updatedFloor: FloorPlanData;
  alignedCount: number;
  unalignedCount: number;
  totalActiveCount: number;
}

/**
 * Aligns a sub-standard floor against the standard floor per unit (and per-building public area)
 * using each group's marker centroid (avgX, avgY) relative coordinates.
 * Guarantees alignedCount + unalignedCount === totalActiveCount.
 */
export function alignSubStandardFloorWithStandard(
  subFloor: FloorPlanData,
  standardFloor: FloorPlanData
): AlignSubStandardResult {
  const stdGroups = buildAlignmentGroups(standardFloor);
  const subGroups = buildAlignmentGroups(subFloor);

  const floorSpan = Math.max(
    (subFloor.bounds?.maxX ?? 0) - (subFloor.bounds?.minX ?? 0),
    (subFloor.bounds?.maxY ?? 0) - (subFloor.bounds?.minY ?? 0),
    (standardFloor.bounds?.maxX ?? 0) - (standardFloor.bounds?.minX ?? 0),
    (standardFloor.bounds?.maxY ?? 0) - (standardFloor.bounds?.minY ?? 0),
    1
  );
  const minTol = floorSpan > 500 ? 180 : floorSpan * 0.04;

  const matchedMap = new Map<string, FloorMarker>(); // subMarkerId -> matched stdMarker

  for (const [groupKey, subItems] of subGroups.entries()) {
    const stdItems = stdGroups.get(groupKey);
    if (!stdItems || stdItems.length === 0) continue;

    const subStats = computeGroupCentroidAndSpan(subItems);
    const stdStats = computeGroupCentroidAndSpan(stdItems);
    const groupSpan = Math.max(subStats.span, stdStats.span);
    const tol = Math.max(groupSpan * 0.15, minTol);

    // 1-to-1 greedy matching sorted by relative distance
    const candidates: Array<{
      subId: string;
      stdMarker: FloorMarker;
      dist: number;
    }> = [];

    for (const subItem of subItems) {
      const subCode = normalizeCode(subItem.marker.code);
      const subRelX = subItem.marker.x - subStats.avgX;
      const subRelY = subItem.marker.y - subStats.avgY;
      for (const stdItem of stdItems) {
        if (normalizeCode(stdItem.marker.code) !== subCode) continue;
        const stdRelX = stdItem.marker.x - stdStats.avgX;
        const stdRelY = stdItem.marker.y - stdStats.avgY;
        const dist = Math.hypot(subRelX - stdRelX, subRelY - stdRelY);
        if (dist <= tol) {
          candidates.push({
            subId: subItem.marker.id,
            stdMarker: stdItem.marker,
            dist,
          });
        }
      }
    }

    candidates.sort((a, b) => a.dist - b.dist);
    const usedSub = new Set<string>();
    const usedStd = new Set<string>();
    for (const c of candidates) {
      if (usedSub.has(c.subId) || usedStd.has(c.stdMarker.id)) continue;
      usedSub.add(c.subId);
      usedStd.add(c.stdMarker.id);
      matchedMap.set(c.subId, c.stdMarker);
    }
  }

  let alignedCount = 0;
  let unalignedCount = 0;
  let totalActiveCount = 0;

  const nextMarkers = (subFloor.markers || []).map((m) => {
    if (m.ignored) return m;
    totalActiveCount += 1;
    const matchedStd = matchedMap.get(m.id);
    if (matchedStd) {
      alignedCount += 1;
      return inheritMarkerSettings(m, matchedStd);
    }
    unalignedCount += 1;
    return detachMarkerInheritance(m);
  });

  const stdVersion = getStandardFloorVersion(standardFloor) || Date.now();

  return {
    updatedFloor: {
      ...subFloor,
      markers: nextMarkers,
      last_synced_standard_version: stdVersion,
    },
    alignedCount,
    unalignedCount,
    totalActiveCount,
  };
}

export interface ResyncSubStandardResult {
  updatedFloor: FloorPlanData;
  syncedCount: number;
  protectedCount: number;
  detachedCount: number;
}

/**
 * Safely resyncs an already-aligned sub-standard floor when the standard floor changes:
 * - Updates ONLY inherited (dimmed) markers using their linked standard marker ID.
 * - Protects ALL exception / manually-edited (bright) markers.
 * - If a linked standard marker was deleted or ignored, detaches inheritance (turns bright) instead of deleting.
 */
export function resyncSubStandardFloorWithStandard(
  subFloor: FloorPlanData,
  standardFloor: FloorPlanData
): ResyncSubStandardResult {
  const stdById = new Map<string, FloorMarker>();
  for (const sm of standardFloor.markers || []) {
    if (!sm.ignored) {
      stdById.set(sm.id, sm);
    }
  }

  let syncedCount = 0;
  let protectedCount = 0;
  let detachedCount = 0;

  const nextMarkers = (subFloor.markers || []).map((m) => {
    if (m.ignored) return m;
    if (!isMarkerInherited(m)) {
      protectedCount += 1;
      return m;
    }
    const stdMarker = m.inheritedFromStandardMarkerId
      ? stdById.get(m.inheritedFromStandardMarkerId)
      : undefined;
    if (stdMarker && normalizeCode(stdMarker.code) === normalizeCode(m.code)) {
      syncedCount += 1;
      return inheritMarkerSettings(m, stdMarker);
    }
    // Standard marker was deleted or code changed -> detach to bright exception for manual review
    detachedCount += 1;
    return detachMarkerInheritance(m);
  });

  const stdVersion = getStandardFloorVersion(standardFloor) || Date.now();

  return {
    updatedFloor: {
      ...subFloor,
      markers: nextMarkers,
      last_synced_standard_version: stdVersion,
    },
    syncedCount,
    protectedCount,
    detachedCount,
  };
}
