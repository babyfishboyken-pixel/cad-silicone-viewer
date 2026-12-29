import type { FloorPlanData, ScheduleEntry, WorkspaceState } from '../types/project';
import { extractShortSectionTag, findScheduleEntry, normalizeCode } from './codeUtils';
import { getAllWorkspaceFloors } from './floorHelpers';

/** Width/height tolerance (meters) under which same-name codes are considered identical */
export const DWG_MERGE_SIZE_TOLERANCE_M = 0.005;

export interface MergeParsedDwgOptions {
  /** Optional user-entered section label/suffix, e.g. "17-26F", "1F公設" */
  sectionLabel?: string;
  /** 1-based append order index (追加 #N); auto suffix uses `-${appendIndex + 1}` when no label */
  appendIndex: number;
  /** Force split same-name codes even if dimensions match */
  forceSplit: boolean;
  /** How to handle incoming floor names that already exist on target */
  floorConflictPolicy?: 'rename' | 'skip';
  /** How to handle incoming codes whose dimensions differ from existing target codes */
  codeConflictPolicy?: 'split' | 'skip' | 'keep_existing';
}

export interface DwgMergeConflictReport {
  duplicateFloorNames: string[];
  conflictingCodes: Array<{
    code: string;
    existingSize: string;
    incomingSize: string;
  }>;
}

export function detectDwgMergeConflicts(
  target: WorkspaceState,
  incoming: WorkspaceState
): DwgMergeConflictReport {
  const existingFloorNames = new Set<string>(
    getAllWorkspaceFloors(target)
      .map((f) => String(f?.name || '').trim())
      .filter(Boolean)
  );
  const incomingFloors: FloorPlanData[] = getAllWorkspaceFloors(incoming).filter(
    (f): f is FloorPlanData =>
      Boolean(f) &&
      (f.markers?.length || 0) + (f.walls?.length || 0) + (f.cadLayers?.length || 0) > 0
  );

  const duplicateFloorNames: string[] = [];
  for (const f of incomingFloors) {
    const nm = String(f.name || '').trim();
    if (nm && existingFloorNames.has(nm) && !duplicateFloorNames.includes(nm)) {
      duplicateFloorNames.push(nm);
    }
  }

  const conflictingCodes: DwgMergeConflictReport['conflictingCodes'] = [];
  const seenNorm = new Set<string>();
  for (const [inKey, inEntry] of Object.entries(incoming.schedule_dict || {})) {
    if (!inEntry) continue;
    const rawCode = String(inEntry.code || inKey).trim();
    const norm = normalizeCode(rawCode);
    if (!norm || seenNorm.has(norm)) continue;
    seenNorm.add(norm);

    const existing = findScheduleEntry(target.schedule_dict, rawCode);
    if (existing && !sameSize(existing.entry, inEntry)) {
      conflictingCodes.push({
        code: rawCode,
        existingSize: `${Number(existing.entry.width).toFixed(2)}×${Number(existing.entry.height).toFixed(2)}m`,
        incomingSize: `${Number(inEntry.width).toFixed(2)}×${Number(inEntry.height).toFixed(2)}m`,
      });
    }
  }

  return { duplicateFloorNames, conflictingCodes };
}

export interface MergeParsedDwgResult {
  workspace: WorkspaceState;
  addedFloorCount: number;
  addedCodes: string[];
  mergedCodes: string[];
  splitCodes: Array<{ from: string; to: string }>;
}

/** Sanitize a section label into a short code-safe suffix (max 8 chars, avoids embedding full filenames). */
export function sanitizeSectionSuffix(raw: string | undefined | null): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '';
  return extractShortSectionTag(trimmed, 2).slice(0, 8);
}

function isLikelyDefaultFallbackEntry(entry: ScheduleEntry): boolean {
  const w = Number(entry.width) || 0;
  const h = Number(entry.height) || 0;
  const isDefaultHeight = Math.abs(h - 2.2) < 0.005;
  const isDefaultFallbackRect = Math.abs(w - 1.0) < 0.005 && Math.abs(h - 2.1) < 0.005;
  const note = String(entry.note || '');
  const hasRealScheduleNote = Boolean(note) && !note.includes('預設');
  return (isDefaultHeight || isDefaultFallbackRect) && !hasRealScheduleNote;
}

function sameSize(a: ScheduleEntry, b: ScheduleEntry): boolean {
  return (
    Math.abs((Number(a.width) || 0) - (Number(b.width) || 0)) <= DWG_MERGE_SIZE_TOLERANCE_M &&
    Math.abs((Number(a.height) || 0) - (Number(b.height) || 0)) <= DWG_MERGE_SIZE_TOLERANCE_M
  );
}

function uniqueFloorName(
  base: string,
  taken: Set<string>,
  suffix: string,
  appendIndex: number
): string {
  const cleanedBase = base
    .trim()
    .replace(/\.(dwg|dxf)$/i, '')
    .trim();
  if (cleanedBase && !taken.has(cleanedBase)) return cleanedBase;
  const cleanedSuffix = suffix
    .trim()
    .replace(/\.(dwg|dxf)$/i, '')
    .trim();
  if (cleanedSuffix && !taken.has(cleanedSuffix)) {
    return cleanedSuffix;
  }
  const baseLabel = cleanedBase || `未命名樓層 #${appendIndex}`;
  if (!taken.has(baseLabel)) return baseLabel;
  const tag = cleanedSuffix ? `（${cleanedSuffix}）` : `（#${appendIndex}）`;
  let candidate = `${baseLabel}${tag}`;
  let n = 2;
  while (taken.has(candidate)) {
    candidate = `${baseLabel}${tag}-${n}`;
    n += 1;
  }
  return candidate;
}

/**
 * Shared merge routine used by BOTH "建立新案場（多份）" and "➕ 追加至目前案場":
 * - All incoming floor plans (standard + non-standard) are appended as NON-STANDARD floors with unique IDs,
 *   preserving multiplier, cadLayers/hiddenLayers, markers, spaces, unit markers & zones.
 * - Door/window codes: new → added; same name + same size (≤0.005m) + !forceSplit → merged;
 *   otherwise → renamed with unique suffix and all incoming marker references rewritten.
 */
export function mergeParsedDwgIntoProject(
  target: WorkspaceState,
  incoming: WorkspaceState,
  opts: MergeParsedDwgOptions
): MergeParsedDwgResult {
  const appendIndex = Math.max(1, Math.floor(opts.appendIndex || 1));
  const labelSuffix = sanitizeSectionSuffix(opts.sectionLabel);
  const codeSuffix = labelSuffix || String(appendIndex + 1);
  const stamp = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const idPrefix = `ap${appendIndex}_${stamp}`;

  // ---------- 1. Door / window schedule merge ----------
  const nextDict: Record<string, ScheduleEntry> = { ...target.schedule_dict };
  const takenNorms = new Set<string>();
  for (const [k, e] of Object.entries(nextDict)) {
    takenNorms.add(normalizeCode(k));
    if (e?.code) takenNorms.add(normalizeCode(e.code));
  }

  const renameMap = new Map<string, string>(); // incoming norm code -> final code
  const addedCodes: string[] = [];
  const mergedCodes: string[] = [];
  const splitCodes: Array<{ from: string; to: string }> = [];

  for (const [inKey, inEntry] of Object.entries(incoming.schedule_dict || {})) {
    if (!inEntry) continue;
    const rawCode = String(inEntry.code || inKey).trim();
    const norm = normalizeCode(rawCode);
    if (!norm || renameMap.has(norm)) continue;

    const existing = findScheduleEntry(target.schedule_dict, rawCode);
    if (!existing) {
      nextDict[rawCode] = { ...inEntry, code: rawCode };
      takenNorms.add(norm);
      renameMap.set(norm, rawCode);
      addedCodes.push(rawCode);
      continue;
    }

    if (!opts.forceSplit && sameSize(existing.entry, inEntry)) {
      renameMap.set(norm, existing.entry.code || existing.key);
      mergedCodes.push(existing.entry.code || existing.key);
      continue;
    }

    if (opts.codeConflictPolicy === 'skip' || opts.codeConflictPolicy === 'keep_existing') {
      renameMap.set(norm, existing.entry.code || existing.key);
      mergedCodes.push(existing.entry.code || existing.key);
      continue;
    }

    // Avoid splitting when incoming entry only fell back to parser defaults (e.g. missing schedule DWG)
    if (
      !opts.forceSplit &&
      !opts.codeConflictPolicy &&
      isLikelyDefaultFallbackEntry(inEntry) &&
      !isLikelyDefaultFallbackEntry(existing.entry)
    ) {
      renameMap.set(norm, existing.entry.code || existing.key);
      mergedCodes.push(existing.entry.code || existing.key);
      continue;
    }

    // Split: allocate unique suffixed code
    let candidate = `${rawCode}-${codeSuffix}`;
    let n = 2;
    while (takenNorms.has(normalizeCode(candidate))) {
      candidate = `${rawCode}-${codeSuffix}-${n}`;
      n += 1;
    }
    nextDict[candidate] = {
      ...inEntry,
      code: candidate,
      label: inEntry.label
        ? `${inEntry.label}（${labelSuffix || `追加${appendIndex}`}）`
        : inEntry.label,
      // allocations rebuilt from target billing items later
      quoteAllocations: undefined,
    };
    takenNorms.add(normalizeCode(candidate));
    renameMap.set(norm, candidate);
    splitCodes.push({ from: rawCode, to: candidate });
  }

  // ---------- 2. Floors: all incoming become non-standard with unique IDs ----------
  const takenFloorNames = new Set<string>(
    getAllWorkspaceFloors(target).map((f) => f.name)
  );
  const incomingFloors: FloorPlanData[] = getAllWorkspaceFloors(incoming).filter(
    (f): f is FloorPlanData => Boolean(f)
  );

  const appendedFloors: FloorPlanData[] = incomingFloors
    .filter((f) => (f.markers?.length || 0) + (f.walls?.length || 0) + (f.cadLayers?.length || 0) > 0)
    .filter((f) => {
      if (opts.floorConflictPolicy !== 'skip') return true;
      const nm = String(f.name || '').trim();
      return !nm || !takenFloorNames.has(nm);
    })
    .map((f, idx) => {
      const name = uniqueFloorName(f.name, takenFloorNames, labelSuffix, appendIndex);
      takenFloorNames.add(name);
      const floorId = `${idPrefix}_f${idx}`;
      return {
        ...f,
        id: floorId,
        name,
        is_standard: false,
        multiplier: Math.max(1, Math.round(Number(f.multiplier) || 1)),
        enabled: f.is_duplicate_standard ? false : f.enabled !== false,
        hint: f.hint || (labelSuffix ? `追加圖檔：${labelSuffix}` : `追加圖檔 #${appendIndex}`),
        markers: (f.markers || []).map((m, mi) => {
          const mapped = renameMap.get(normalizeCode(m.code));
          return {
            ...m,
            id: `${floorId}_m${mi}`,
            code: mapped ?? m.code,
          };
        }),
        bathrooms: (f.bathrooms || []).map((b, bi) => ({ ...b, id: `${floorId}_b${bi}` })),
        zones: (f.zones || []).map((z, zi) => ({ ...z, id: `${floorId}_z${zi}` })),
      };
    });

  // ---------- 3. Units & custom categories union ----------
  const unitSet = new Set<string>(target.units_list || []);
  const deleted = new Set<string>(target.deletedUnits || []);
  for (const fl of appendedFloors) {
    for (const m of fl.markers) {
      if (m.unit && !deleted.has(m.unit)) unitSet.add(m.unit);
    }
    for (const z of fl.zones) {
      if (z.unit && !deleted.has(z.unit)) unitSet.add(z.unit);
    }
  }
  const customCats = Array.from(
    new Set([...(target.custom_categories || []), ...(incoming.custom_categories || [])])
  );

  return {
    workspace: {
      ...target,
      units_list: Array.from(unitSet),
      custom_categories: customCats,
      schedule_dict: nextDict,
      non_standard_floors: [...target.non_standard_floors, ...appendedFloors],
    },
    addedFloorCount: appendedFloors.length,
    addedCodes,
    mergedCodes,
    splitCodes,
  };
}
