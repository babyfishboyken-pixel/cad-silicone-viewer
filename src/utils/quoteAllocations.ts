import type {
  BillingItemConfig,
  DoorCategory,
  FloorMarker,
  FloorPlanData,
  PerimeterMode,
  QuoteAllocation,
  ScheduleEntry,
  ScheduleFloorGroup,
  WorkspaceState,
} from '../types/project';
import { findScheduleEntry } from './codeUtils';
import { getStandardFloors, withSyncedFloors } from './floorHelpers';

export const SQM_TO_CAI = 10.89;

export const PERIMETER_MODE_LABELS: Record<PerimeterMode, string> = {
  four_sides: '四邊 (高+寬)×2',
  three_sides: '三邊 (高×2+寬)',
  area_cai: '面積才數 (高×寬×10.89)',
  count: '按樘/個計數 (1)',
};

export const PERIMETER_MODE_SHORT_LABELS: Record<PerimeterMode, string> = {
  four_sides: '四邊',
  three_sides: '三邊',
  area_cai: '才數',
  count: '樘數',
};

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * Computes single-pass measurement for one door/window opening under the selected perimeter mode.
 */
export function computeSingleAllocationMeasure(
  width: number,
  height: number,
  mode: PerimeterMode
): number {
  const w = Math.max(0, Number(width) || 0);
  const h = Math.max(0, Number(height) || 0);
  switch (mode) {
    case 'four_sides':
      return round2(2 * (w + h));
    case 'three_sides':
      return round2(2 * h + w);
    case 'area_cai':
      return round2(w * h * SQM_TO_CAI);
    case 'count':
      return 1;
    default:
      return round2(2 * (w + h));
  }
}

export function getAllocationMeasureUnit(mode: PerimeterMode, fallbackUnit = 'M'): string {
  if (mode === 'area_cai') return '才';
  if (mode === 'count') return '樘';
  return fallbackUnit || 'M';
}

/**
 * [R7] Checks whether a CAD allocation `perimeterMode` is unit-compatible with the target billing item unit.
 */
export function isPerimeterModeCompatibleWithUnit(
  mode: PerimeterMode,
  unit?: string
): boolean {
  const clean = String(unit || '').trim().toLowerCase();
  if (!clean) {
    return mode === 'four_sides' || mode === 'three_sides';
  }
  if (clean === 'm' || clean === '米' || clean === '公尺') {
    return mode === 'four_sides' || mode === 'three_sides';
  }
  if (clean === '才') {
    return mode === 'area_cai';
  }
  if (
    clean === '座' ||
    clean === '個' ||
    clean === '只' ||
    clean === '樘' ||
    clean === '處' ||
    clean === '組' ||
    clean === '套' ||
    clean === '扇' ||
    clean === '間' ||
    clean === '戶' ||
    clean === '式'
  ) {
    return mode === 'count';
  }
  if (clean === '工' || clean === '天' || clean === '日') {
    return false;
  }
  return true;
}

/**
 * Infers the most natural default PerimeterMode for a given billing item when user manually attaches it.
 */
export function inferDefaultPerimeterModeForBillingItem(
  item: BillingItemConfig,
  category?: DoorCategory
): PerimeterMode {
  const name = (item.name || '').replace(/\s+/g, '');
  const unit = (item.unit || '').trim();
  if (name.includes('拆紙') || unit === '才' || item.kind === 'cad_alum_peel') {
    return 'area_cai';
  }
  if (
    name.includes('底座') ||
    isPerimeterModeCompatibleWithUnit('count', unit) ||
    item.kind === 'cad_wood_door_base'
  ) {
    if (isPerimeterModeCompatibleWithUnit('count', unit) && !isPerimeterModeCompatibleWithUnit('three_sides', unit)) {
      return 'count';
    }
    if (name.includes('底座') || item.kind === 'cad_wood_door_base') {
      return isPerimeterModeCompatibleWithUnit('count', unit) ? 'count' : 'three_sides';
    }
  }
  const preferred: PerimeterMode =
    category === '落地窗、房間窗' ||
    category === '工作陽台二次窗' ||
    category === '廁所窗' ||
    category === '梯廳排煙窗'
      ? 'four_sides'
      : category === '廁所木門' ||
          category === '房間木門' ||
          category === '廚房木門' ||
          category === '玄關門' ||
          category === '梯廳防火門' ||
          category === '電梯門' ||
          category === '鐵製門窗' ||
          category === '工作陽台三合一門'
        ? 'three_sides'
        : name.includes('鋁門窗') || name.includes('窗框')
          ? 'four_sides'
          : 'three_sides';
  if (isPerimeterModeCompatibleWithUnit(preferred, unit)) return preferred;
  const fallback = (['four_sides', 'three_sides', 'area_cai', 'count'] as PerimeterMode[]).find(
    (m) => isPerimeterModeCompatibleWithUnit(m, unit)
  );
  return fallback ?? preferred;
}

type QuoteItemRole =
  | 'alum_silicone'
  | 'bath_kitchen'
  | 'alum_peel'
  | 'wood_door_base'
  | 'entry_door'
  | 'fire_door'
  | 'elevator_door'
  | 'metal_frame';

/**
 * Matches the closest billing item in the active quote template for a logical construction role.
 * Supports 寶佳原單價版, 寶佳議價後版（台中）, 興富發版（中工區）, custom templates, and legacy items.
 */
export function findBestBillingItemForRole(
  billingItems: BillingItemConfig[],
  role: QuoteItemRole
): BillingItemConfig | null {
  const enabledCad = billingItems.filter((b) => b.enabled && b.kind.startsWith('cad_'));
  const pool = enabledCad.length > 0 ? enabledCad : billingItems.filter((b) => b.enabled);
  if (pool.length === 0) return null;

  const byPredicate = (pred: (b: BillingItemConfig, normName: string) => boolean) =>
    pool.find((b) => pred(b, (b.name || '').replace(/\s+/g, ''))) || null;

  switch (role) {
    case 'alum_peel':
      return byPredicate(
        (b, n) =>
          b.kind === 'cad_alum_peel' ||
          n.includes('拆紙') ||
          b.unit.trim() === '才' ||
          Boolean(b.source_keys?.includes('alum_cai'))
      );

    case 'alum_silicone':
      return (
        byPredicate(
          (b, n) =>
            !n.includes('拆紙') &&
            !n.includes('浴廚') &&
            (b.kind === 'cad_alum_silicone' ||
              n.includes('鋁門窗塞水路') ||
              n.includes('鋁門窗矽膠') ||
              n.includes('鋁門窗矽利康'))
        ) ||
        byPredicate(
          (b, n) =>
            !n.includes('拆紙') &&
            (n.includes('防霉型') || Boolean(b.source_keys?.includes('alum_exterior_m')))
        )
      );

    case 'bath_kitchen':
      return (
        byPredicate(
          (b, n) =>
            b.kind === 'cad_bath_kitchen' ||
            n.includes('浴廚') ||
            (n.includes('室內') && n.includes('門窗'))
        ) ||
        byPredicate(
          (b, n) =>
            n.includes('防霉型') ||
            Boolean(b.source_keys?.includes('toilet_door_m'))
        )
      );

    case 'wood_door_base':
      return byPredicate(
        (b, n) =>
          b.kind === 'cad_wood_door_base' ||
          n.includes('木門框底座') ||
          (n.includes('木門') && n.includes('底座')) ||
          Boolean(b.source_keys?.includes('room_door_cnt'))
      );

    case 'entry_door':
      return (
        byPredicate(
          (b, n) =>
            b.kind === 'cad_entry_door' ||
            n.includes('玄關門外框') ||
            n.includes('玄關大門')
        ) ||
        byPredicate(
          (b, n) =>
            n.includes('一般型') ||
            Boolean(b.source_keys?.includes('entry_door_m'))
        )
      );

    case 'fire_door':
      return (
        byPredicate(
          (b, n) =>
            b.kind === 'cad_fire_door' ||
            n.includes('防火門') ||
            Boolean(b.source_keys?.includes('fire_door_m'))
        ) ||
        byPredicate((_, n) => n.includes('一般型'))
      );

    case 'elevator_door':
      return (
        billingItems.find((b) => b.enabled && (b.name || '').replace(/\s+/g, '').includes('電梯門')) ||
        byPredicate(
          (b, n) =>
            n.includes('金屬門') ||
            n.includes('一般型') ||
            Boolean(b.source_keys?.includes('metal_frame_m'))
        )
      );

    case 'metal_frame':
      return (
        byPredicate(
          (b, n) =>
            n.includes('金屬門') ||
            Boolean(b.source_keys?.includes('metal_frame_m'))
        ) ||
        byPredicate((_, n) => n.includes('一般型'))
      );

    default:
      return null;
  }
}

/**
 * Checks whether a schedule entry's code/label/note indicates a wet zone (bath/toilet/kitchen).
 */
export function isScheduleEntryWetZone(entry: ScheduleEntry): boolean {
  const combined = `${entry.code || ''} ${entry.label || ''} ${entry.note || ''}`;
  return /浴|廁|衛|廚|WC|BATH|TOILET|KITCHEN/i.test(combined);
}

/**
 * Checks whether a specific floor marker is spatially close to a bathroom/kitchen label or bathroom marker.
 */
export function isMarkerInWetSpace(marker: FloorMarker, floor: FloorPlanData): boolean {
  const bounds = floor.bounds;
  const span = Math.max(
    1,
    Math.hypot(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY)
  );
  // Proximity threshold ~8% of floor diagonal (well-suited for both CAD mm/cm and demo px coords)
  const threshold = span * 0.085;

  for (const b of floor.bathrooms || []) {
    if (b.deleted) continue;
    const dist = Math.hypot(marker.x - b.x, marker.y - b.y);
    if (dist <= threshold) return true;
  }

  for (const s of floor.spaces || []) {
    if (!/浴|廁|衛|廚|WC|BATH|TOILET|KITCHEN/i.test(s.name || '')) continue;
    const dist = Math.hypot(marker.x - s.x, marker.y - s.y);
    if (dist <= threshold) return true;
  }

  return false;
}

interface SourceKeyAllocationRule {
  categories: DoorCategory[];
  perimeterMode: PerimeterMode;
  multiplier: number;
  wetOnly?: boolean;
}

const SOURCE_KEY_ALLOCATION_RULES: Record<string, SourceKeyAllocationRule[]> = {
  // Granular aluminum windows & balcony doors (dry vs wet separated)
  room_win_ext_m: [{ categories: ['落地窗、房間窗'], perimeterMode: 'four_sides', multiplier: 1 }],
  room_win_int_m: [{ categories: ['落地窗、房間窗'], perimeterMode: 'four_sides', multiplier: 1 }],
  balcony_win_ext_m: [{ categories: ['工作陽台二次窗'], perimeterMode: 'four_sides', multiplier: 1 }],
  balcony_win_int_m: [{ categories: ['工作陽台二次窗'], perimeterMode: 'four_sides', multiplier: 1 }],
  smoke_win_ext_m: [{ categories: ['梯廳排煙窗'], perimeterMode: 'four_sides', multiplier: 1 }],
  smoke_win_int_m: [{ categories: ['梯廳排煙窗'], perimeterMode: 'four_sides', multiplier: 1 }],
  toilet_win_ext_m: [{ categories: ['廁所窗'], perimeterMode: 'four_sides', multiplier: 1 }],
  toilet_win_int_m: [{ categories: ['廁所窗'], perimeterMode: 'four_sides', multiplier: 1 }],
  balcony_door_ext_m: [{ categories: ['工作陽台三合一門'], perimeterMode: 'three_sides', multiplier: 1 }],
  balcony_door_int_m: [{ categories: ['工作陽台三合一門'], perimeterMode: 'three_sides', multiplier: 1 }],

  // Wood / entrance / fire / metal / elevator doors
  room_door_m: [{ categories: ['房間木門'], perimeterMode: 'three_sides', multiplier: 2 }],
  toilet_door_m: [{ categories: ['廁所木門'], perimeterMode: 'three_sides', multiplier: 2 }],
  kitchen_door_m: [{ categories: ['廚房木門'], perimeterMode: 'three_sides', multiplier: 2 }],
  entry_door_m: [{ categories: ['玄關門'], perimeterMode: 'three_sides', multiplier: 1 }],
  fire_door_m: [{ categories: ['梯廳防火門'], perimeterMode: 'three_sides', multiplier: 1 }],
  metal_frame_m: [{ categories: ['鐵製門窗'], perimeterMode: 'three_sides', multiplier: 1 }],
  elevator_door_m: [{ categories: ['電梯門'], perimeterMode: 'three_sides', multiplier: 1 }],

  // Counts
  room_door_cnt: [{ categories: ['房間木門'], perimeterMode: 'count', multiplier: 1 }],
  toilet_door_cnt: [{ categories: ['廁所木門'], perimeterMode: 'count', multiplier: 1 }],
  kitchen_door_cnt: [{ categories: ['廚房木門'], perimeterMode: 'count', multiplier: 1 }],
  wood_door_cnt: [{ categories: ['廁所木門', '房間木門', '廚房木門'], perimeterMode: 'count', multiplier: 1 }],
  entry_door_cnt: [{ categories: ['玄關門'], perimeterMode: 'count', multiplier: 1 }],
  fire_door_cnt: [{ categories: ['梯廳防火門'], perimeterMode: 'count', multiplier: 1 }],
  metal_frame_cnt: [{ categories: ['鐵製門窗'], perimeterMode: 'count', multiplier: 1 }],
  elevator_door_cnt: [{ categories: ['電梯門'], perimeterMode: 'count', multiplier: 1 }],
  balcony_door_cnt: [{ categories: ['工作陽台三合一門'], perimeterMode: 'count', multiplier: 1 }],

  // Legacy Baojia combined keys (100% backward compatible)
  alum_exterior_m: [
    {
      categories: ['落地窗、房間窗', '工作陽台二次窗', '廁所窗', '梯廳排煙窗'],
      perimeterMode: 'four_sides',
      multiplier: 1,
    },
    { categories: ['工作陽台三合一門'], perimeterMode: 'three_sides', multiplier: 1 },
  ],
  alum_interior_m: [
    { categories: ['廁所窗'], perimeterMode: 'four_sides', multiplier: 1 },
    {
      categories: ['落地窗、房間窗', '工作陽台二次窗', '梯廳排煙窗'],
      perimeterMode: 'four_sides',
      multiplier: 1,
      wetOnly: true,
    },
    { categories: ['工作陽台三合一門'], perimeterMode: 'three_sides', multiplier: 1 },
  ],
  alum_cai: [
    {
      categories: ['落地窗、房間窗', '工作陽台二次窗', '廁所窗', '梯廳排煙窗', '工作陽台三合一門'],
      perimeterMode: 'area_cai',
      multiplier: 1,
    },
  ],
  bath_kitchen_m: [
    { categories: ['廁所木門', '房間木門', '廚房木門'], perimeterMode: 'three_sides', multiplier: 2 },
    { categories: ['廁所窗'], perimeterMode: 'four_sides', multiplier: 1 },
    { categories: ['工作陽台三合一門'], perimeterMode: 'three_sides', multiplier: 1 },
    {
      categories: ['落地窗、房間窗', '工作陽台二次窗'],
      perimeterMode: 'four_sides',
      multiplier: 1,
      wetOnly: true,
    },
  ],
};

export function isAutoWetSpaceOverride(allocs?: QuoteAllocation[]): boolean {
  return (
    Array.isArray(allocs) &&
    allocs.length > 0 &&
    allocs.every((a) => typeof a?.id === 'string' && a.id.startsWith('wet_'))
  );
}

/**
 * Strips any previously auto-generated wet-space `override_quote_allocations` (IDs prefixed `wet_`)
 * AND [Y2] any dead legacy allocation references whose `quoteItemId` does not exist in `billing_items`
 * (including disabled items, which are PRESERVED per [R2]) and does not match any existing item name.
 * Intentional empty overrides `[]` and user-manual overrides pointing to enabled/disabled items are preserved!
 */
export function stripAutoWetSpaceOverrides(
  state: WorkspaceState
): { workspace: WorkspaceState; removedCount: number } {
  let removedCount = 0;
  const existingIds = new Set(state.billing_items.map((b) => b.id));
  const existingNames = new Set(
    state.billing_items.map((b) => (b.name || '').trim()).filter(Boolean)
  );
  const hasBillingItems = state.billing_items.length > 0;

  const isDeadLegacyAlloc = (a: QuoteAllocation): boolean => {
    if (!a) return true;
    if (typeof a.id === 'string' && a.id.startsWith('wet_')) return true;
    if (!hasBillingItems) return false;
    const idExists = Boolean(a.quoteItemId && existingIds.has(a.quoteItemId));
    if (idExists) return false;
    const nameExists = Boolean(a.quoteItemName && existingNames.has(a.quoteItemName.trim()));
    return !nameExists;
  };

  const cleanFloor = (fl: FloorPlanData): FloorPlanData => {
    let changed = false;
    const nextMarkers = fl.markers.map((m) => {
      if (!Array.isArray(m.override_quote_allocations) || m.override_quote_allocations.length === 0) {
        return m;
      }
      if (isAutoWetSpaceOverride(m.override_quote_allocations)) {
        changed = true;
        removedCount += 1;
        const copy = { ...m };
        delete copy.override_quote_allocations;
        return copy;
      }
      const filtered = m.override_quote_allocations.filter((a) => !isDeadLegacyAlloc(a));
      if (filtered.length !== m.override_quote_allocations.length) {
        changed = true;
        removedCount += m.override_quote_allocations.length - filtered.length;
        const copy = { ...m };
        if (filtered.length === 0) {
          delete copy.override_quote_allocations;
        } else {
          copy.override_quote_allocations = filtered;
        }
        return copy;
      }
      return m;
    });
    return changed ? { ...fl, markers: nextMarkers } : fl;
  };

  const nextStdFloors = getStandardFloors(state).map(cleanFloor);
  const nextNonStdFloors = state.non_standard_floors.map(cleanFloor);

  if (removedCount === 0) {
    return { workspace: state, removedCount: 0 };
  }
  return {
    workspace: withSyncedFloors(state, nextStdFloors, nextNonStdFloors),
    removedCount,
  };
}

/**
 * Builds `quoteAllocations[]` driven directly by each enabled CAD billing item's `source_keys`
 * (Single Source of Truth across Baojia, Hsingfufa dry/wet split, and custom PDF templates).
 * Falls back to legacy Baojia role matching ONLY when no billing item defines `source_keys`.
 */
export function buildDefaultAllocationsForCategory(
  category: DoorCategory,
  billingItems: BillingItemConfig[],
  options?: {
    isWetZone?: boolean;
    codePrefix?: string;
  }
): QuoteAllocation[] {
  const result: QuoteAllocation[] = [];
  const prefix = options?.codePrefix || 'alloc';

  const pushOrMerge = (
    item: BillingItemConfig | null,
    perimeterMode: PerimeterMode,
    multiplier: number
  ) => {
    if (!item) return;
    const existing = result.find(
      (a) => a.quoteItemId === item.id && a.perimeterMode === perimeterMode
    );
    if (existing) {
      existing.multiplier = round2(existing.multiplier + multiplier);
      return;
    }
    result.push({
      id: `${prefix}_${result.length + 1}_${item.id}`,
      quoteItemId: item.id,
      quoteItemName: item.name,
      perimeterMode,
      multiplier,
    });
  };

  const enabledCadWithKeys = billingItems.filter(
    (b) => b.enabled && b.kind.startsWith('cad_') && Array.isArray(b.source_keys)
  );

  if (enabledCadWithKeys.length > 0) {
    // Respect explicit door/window category (落地窗、房間窗 vs 廁所窗) for dry/wet separated templates.
    // Legacy Baojia templates still get wetOnly interior caulk via `alum_interior_m`.
    const effectiveRuleCategory: DoorCategory = category;

    for (const bi of enabledCadWithKeys) {
      const keys = bi.source_keys || [];
      for (const sk of keys) {
        if (sk === `custom_m::${effectiveRuleCategory}`) {
          const mode: PerimeterMode = effectiveRuleCategory.includes('窗')
            ? 'four_sides'
            : 'three_sides';
          pushOrMerge(bi, mode, 1);
          continue;
        }
        if (sk === `custom_ext_m::${effectiveRuleCategory}`) {
          const mode: PerimeterMode = effectiveRuleCategory.includes('窗')
            ? 'four_sides'
            : 'three_sides';
          pushOrMerge(bi, mode, 1);
          continue;
        }
        if (sk === `custom_cnt::${effectiveRuleCategory}`) {
          pushOrMerge(bi, 'count', 1);
          continue;
        }

        const rules = SOURCE_KEY_ALLOCATION_RULES[sk];
        if (!rules) continue;
        for (const r of rules) {
          if (!r.categories.includes(effectiveRuleCategory)) continue;
          if (r.wetOnly && !options?.isWetZone) continue;
          pushOrMerge(bi, r.perimeterMode, r.multiplier);
        }
      }
    }

    return result;
  }

  // Legacy fallback (ONLY when no enabled CAD billing item has source_keys)
  const alumSilicone = findBestBillingItemForRole(billingItems, 'alum_silicone');
  const bathKitchen = findBestBillingItemForRole(billingItems, 'bath_kitchen');
  const alumPeel = findBestBillingItemForRole(billingItems, 'alum_peel');
  const woodBase = findBestBillingItemForRole(billingItems, 'wood_door_base');
  const entryDoor = findBestBillingItemForRole(billingItems, 'entry_door');
  const fireDoor = findBestBillingItemForRole(billingItems, 'fire_door');
  const elevatorDoor = findBestBillingItemForRole(billingItems, 'elevator_door');
  const metalFrame = findBestBillingItemForRole(billingItems, 'metal_frame');

  if (category === '廁所窗') {
    pushOrMerge(alumSilicone, 'four_sides', 1);
    pushOrMerge(bathKitchen, 'four_sides', 1);
    pushOrMerge(alumPeel, 'area_cai', 1);
    return result;
  }
  if (
    category === '落地窗、房間窗' ||
    category === '工作陽台二次窗' ||
    category === '梯廳排煙窗'
  ) {
    pushOrMerge(alumSilicone, 'four_sides', 1);
    if (options?.isWetZone) pushOrMerge(bathKitchen, 'four_sides', 1);
    pushOrMerge(alumPeel, 'area_cai', 1);
    return result;
  }
  if (category === '工作陽台三合一門') {
    pushOrMerge(alumSilicone, 'three_sides', 1);
    pushOrMerge(bathKitchen, 'three_sides', 1);
    pushOrMerge(alumPeel, 'area_cai', 1);
    return result;
  }
  if (category === '廁所木門' || category === '房間木門' || category === '廚房木門') {
    pushOrMerge(bathKitchen, 'three_sides', 2);
    pushOrMerge(woodBase, 'count', 1);
    return result;
  }
  if (category === '玄關門') {
    pushOrMerge(entryDoor, 'three_sides', 1);
    return result;
  }
  if (category === '梯廳防火門') {
    pushOrMerge(fireDoor, 'three_sides', 1);
    return result;
  }
  if (category === '電梯門') {
    pushOrMerge(elevatorDoor, 'three_sides', 1);
    return result;
  }
  if (category === '鐵製門窗') {
    pushOrMerge(metalFrame, 'three_sides', 1);
    return result;
  }
  const customMatch = billingItems.find(
    (b) =>
      b.enabled &&
      ((b.kind === 'cad_custom_category' && b.custom_category_name === category) ||
        b.name.includes(category))
  );
  if (customMatch) {
    const mode: PerimeterMode = category.includes('窗') ? 'four_sides' : 'three_sides';
    pushOrMerge(customMatch, mode, 1);
  }
  return result;
}

/**
 * Generates and populates automatic default `quoteAllocations` across all `schedule_dict` entries
 * (and wet-space / category-overridden per-marker overrides).
 * STRICTLY ONLY modifies `quoteAllocations` / `override_quote_allocations` — NEVER touches
 * `zones`, `unit`, `override_unit`, `category`, `override_category`, dimensions, bathrooms, or ignored!
 */
export function applyDefaultAllocationsToWorkspace(
  state: WorkspaceState,
  options?: { overwriteExisting?: boolean }
): WorkspaceState {
  const overwrite = options?.overwriteExisting ?? true;
  const nextSchedule: Record<string, ScheduleEntry> = {};

  for (const [code, entry] of Object.entries(state.schedule_dict)) {
    const keepEntryAllocs =
      !overwrite && Array.isArray(entry.quoteAllocations) && entry.quoteAllocations.length > 0;
    const nextQuoteAllocations = keepEntryAllocs
      ? entry.quoteAllocations
      : buildDefaultAllocationsForCategory(entry.category, state.billing_items, {
          isWetZone: isScheduleEntryWetZone(entry),
          codePrefix: `alloc_${code}`,
        });

    let floorGroupsChanged = false;
    const nextFloorGroups =
      Array.isArray(entry.floorGroups) && entry.floorGroups.length > 0
        ? entry.floorGroups.map((g) => {
            if (
              !overwrite &&
              Array.isArray(g.quoteAllocations) &&
              g.quoteAllocations.length > 0
            ) {
              return g;
            }
            floorGroupsChanged = true;
            return {
              ...g,
              quoteAllocations: buildDefaultAllocationsForCategory(
                g.category,
                state.billing_items,
                {
                  isWetZone: isScheduleEntryWetZone({ ...entry, category: g.category }),
                  codePrefix: `alloc_${code}_${g.id}`,
                }
              ),
            };
          })
        : undefined;

    if (keepEntryAllocs && !floorGroupsChanged) {
      nextSchedule[code] = entry;
      continue;
    }

    nextSchedule[code] = {
      ...entry,
      quoteAllocations: nextQuoteAllocations,
      ...(nextFloorGroups ? { floorGroups: nextFloorGroups } : {}),
    };
  }

  const updateFloorMarkers = (fl: FloorPlanData): FloorPlanData => ({
    ...fl,
    markers: fl.markers.map((m) => {
      let cleaned = m;
      if (isAutoWetSpaceOverride(m.override_quote_allocations)) {
        const copy = { ...m };
        delete copy.override_quote_allocations;
        cleaned = copy;
      }
      if (!overwrite && Array.isArray(cleaned.override_quote_allocations)) {
        return cleaned;
      }
      const entry = findScheduleEntry(nextSchedule, cleaned.code)?.entry;
      const fg = findScheduleFloorGroup(entry, fl.id);
      const baseCat = fg?.category ?? entry?.category ?? '落地窗、房間窗';
      const effCat = cleaned.override_category ?? baseCat;
      if (cleaned.override_category && entry && cleaned.override_category !== baseCat) {
        return {
          ...cleaned,
          override_quote_allocations: buildDefaultAllocationsForCategory(
            effCat,
            state.billing_items,
            {
              isWetZone: isScheduleEntryWetZone({ ...entry, category: effCat }),
              codePrefix: `m_${cleaned.id}`,
            }
          ),
        };
      }
      if (overwrite && cleaned.override_quote_allocations) {
        const copy = { ...cleaned };
        delete copy.override_quote_allocations;
        return copy;
      }
      return cleaned;
    }),
  });

  const nextStdFloors = getStandardFloors(state).map(updateFloorMarkers);
  const nextNonStdFloors = state.non_standard_floors.map(updateFloorMarkers);

  return withSyncedFloors(
    {
      ...state,
      schedule_dict: nextSchedule,
    },
    nextStdFloors,
    nextNonStdFloors
  );
}

/**
 * [R2] Re-syncs ONLY quote allocations after a CAD billing item is enabled or its `source_keys` change.
 * - When an item is disabled (`enabled === false`), NEVER strip its references from `schedule_dict`,
 *   `floorGroups`, or marker overrides! `calcEngine` skips disabled items while preserving every
 *   split, multiplier, and binding so re-enabling restores 100% identically ($0 diff).
 * - When enabled or `source_keys` are edited, NEVER overwrites existing multipliers or floor groups;
 *   only fills entries/groups that currently have no allocations.
 */
export function syncAllocationsAfterBillingItemsUpdate(
  state: WorkspaceState,
  changedItem?: { id: string; enabled: boolean }
): WorkspaceState {
  if (changedItem && changedItem.enabled === false) {
    return state;
  }

  return applyDefaultAllocationsToWorkspace(state, { overwriteExisting: false });
}

/**
 * Finds the matching `ScheduleFloorGroup` on a `ScheduleEntry` for a specific floor card ID.
 */
export function findScheduleFloorGroup(
  entry: ScheduleEntry | undefined,
  floorId?: string
): ScheduleFloorGroup | undefined {
  if (!floorId || !entry || !Array.isArray(entry.floorGroups) || entry.floorGroups.length === 0) {
    return undefined;
  }
  return entry.floorGroups.find(
    (g) => Array.isArray(g.floorIds) && g.floorIds.includes(floorId)
  );
}

/**
 * Resolves effective `QuoteAllocation[]` for a given marker, preferring:
 * 1. explicit per-marker `override_quote_allocations`
 * 2. matching per-floor-card `floorGroup` on the schedule entry
 * 3. base `schedule_dict` entry `quoteAllocations`
 */
export function getEffectiveMarkerAllocations(
  marker: FloorMarker,
  scheduleDict: Record<string, ScheduleEntry>,
  floorId?: string
): { allocations: QuoteAllocation[]; isOverride: boolean; floorGroup?: ScheduleFloorGroup } {
  const entry = findScheduleEntry(scheduleDict, marker.code)?.entry;
  const fg = findScheduleFloorGroup(entry, floorId);
  if (Array.isArray(marker.override_quote_allocations)) {
    return { allocations: marker.override_quote_allocations, isOverride: true, floorGroup: fg };
  }
  if (fg && Array.isArray(fg.quoteAllocations)) {
    return { allocations: fg.quoteAllocations, isOverride: false, floorGroup: fg };
  }
  if (entry && Array.isArray(entry.quoteAllocations)) {
    return { allocations: entry.quoteAllocations, isOverride: false };
  }
  return { allocations: [], isOverride: false };
}

/**
 * [Y6] Resolves whether an allocation belongs to a specific BillingItemConfig.
 * Matches by exact `quoteItemId` first. Fallback by exact normalized name ONLY when
 * `alloc.quoteItemId` is empty or does NOT point to another known existing billing item
 * (preventing double-counting when duplicate names exist).
 */
export function allocationMatchesBillingItem(
  alloc: QuoteAllocation,
  item: BillingItemConfig,
  knownBillingItemIds?: Set<string>
): boolean {
  if (alloc.quoteItemId === item.id) return true;
  if (alloc.quoteItemId && knownBillingItemIds && knownBillingItemIds.has(alloc.quoteItemId)) {
    return false;
  }
  if (
    alloc.quoteItemName &&
    item.name &&
    alloc.quoteItemName.trim() === item.name.trim()
  ) {
    return true;
  }
  return false;
}
