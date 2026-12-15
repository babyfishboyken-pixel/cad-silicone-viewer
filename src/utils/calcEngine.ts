import { evaluate } from 'mathjs';
import type {
  BathroomMarker,
  BillingItemConfig,
  ComputedBillingRow,
  ComputedCadMetrics,
  ComputedProjectResult,
  ComputedSpaceBases,
  ComputedSummary,
  CustomCategoryMetric,
  DoorCategory,
  FloorMarker,
  FloorPlanData,
  MatrixRow,
  ScheduleEntry,
  WorkspaceState,
} from '../types/project';
import { getBillingSourceValue } from './billingSources';
import { isDefaultCategory } from './categories';
import { isPublicUnit, resolveUnitFromZones } from './geometry';

const SQM_TO_CAI = 10.89; // 1 m² = 10.89 才 (台灣工程標準換算)

export function roundTo(value: number, decimals = 2): number {
  const factor = Math.pow(10, decimals);
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

export function getEffectiveMarkerUnit(
  marker: FloorMarker,
  zones: FloorPlanData['zones']
): string {
  if (marker.override_unit && marker.override_unit.trim() !== '') {
    return marker.override_unit;
  }
  const zoneUnit = resolveUnitFromZones({ x: marker.x, y: marker.y }, zones);
  if (zoneUnit) return zoneUnit;
  return marker.unit || '公設';
}

export function getEffectiveBathroomUnit(
  bath: BathroomMarker,
  zones: FloorPlanData['zones']
): string {
  if (bath.override_unit && bath.override_unit.trim() !== '') {
    return bath.override_unit;
  }
  const zoneUnit = resolveUnitFromZones({ x: bath.x, y: bath.y }, zones);
  if (zoneUnit) return zoneUnit;
  return bath.unit || '公設';
}

export function getEffectiveMarkerSchedule(
  marker: FloorMarker,
  scheduleDict: Record<string, ScheduleEntry>
): {
  width: number;
  height: number;
  category: DoorCategory;
  need_interior_caulk: boolean;
} {
  const entry = scheduleDict[marker.code];
  return {
    width: entry?.width ?? marker.width_m ?? 1.0,
    height: entry?.height ?? marker.height_m ?? 2.1,
    category: marker.override_category ?? entry?.category ?? '其他',
    need_interior_caulk:
      marker.override_interior_caulk !== undefined
        ? marker.override_interior_caulk
        : entry?.need_interior_caulk ?? false,
  };
}

export function computeFloorBathStats(
  floor: FloorPlanData,
  scheduleDict: Record<string, ScheduleEntry>,
  unitsList: string[]
): {
  bathsPerFloor: number;
  autoBathsPerFloor: number;
  unitBathDistribution: Record<string, number>;
  residentialUnitsSet: Set<string>;
  toiletDoorsPerFloor: number;
  toiletDoorsByUnit: Record<string, number>;
} {
  const autoByUnit: Record<string, number> = {};
  const residentialUnitsSet = new Set<string>();
  const toiletDoorsByUnit: Record<string, number> = {};

  let autoBathsPerFloor = 0;
  for (const bath of floor.bathrooms) {
    if (bath.deleted) continue;
    autoBathsPerFloor += 1;
    const effUnit = getEffectiveBathroomUnit(bath, floor.zones);
    if (!isPublicUnit(effUnit)) {
      residentialUnitsSet.add(effUnit);
    }
    autoByUnit[effUnit] = (autoByUnit[effUnit] ?? 0) + 1;
  }

  let toiletDoorsPerFloor = 0;
  for (const marker of floor.markers) {
    if (marker.ignored) continue;
    const effUnit = getEffectiveMarkerUnit(marker, floor.zones);
    if (!isPublicUnit(effUnit)) {
      residentialUnitsSet.add(effUnit);
      if (autoByUnit[effUnit] === undefined) {
        autoByUnit[effUnit] = 0;
      }
    }
    const spec = getEffectiveMarkerSchedule(marker, scheduleDict);
    if (spec.category === '廁所木門') {
      toiletDoorsPerFloor += 1;
      toiletDoorsByUnit[effUnit] = (toiletDoorsByUnit[effUnit] ?? 0) + 1;
    }
  }

  if (residentialUnitsSet.size === 0) {
    for (const u of unitsList) {
      if (!isPublicUnit(u)) {
        residentialUnitsSet.add(u);
        autoByUnit[u] = 0;
      }
    }
  }

  const unitOverrides = floor.bath_unit_overrides ?? {};
  const unitBathDistribution: Record<string, number> = { ...autoByUnit };
  for (const [u, v] of Object.entries(unitOverrides)) {
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
      unitBathDistribution[u] = Math.round(v);
    }
  }

  const sumFromUnits = Object.values(unitBathDistribution).reduce(
    (acc, v) => acc + (Number(v) || 0),
    0
  );
  const hasUnitOverrides = Object.keys(unitOverrides).length > 0;
  const baseBaths = hasUnitOverrides ? sumFromUnits : autoBathsPerFloor;
  const bathsPerFloor =
    floor.bath_count_override != null && Number.isFinite(floor.bath_count_override)
      ? Math.max(0, Math.round(floor.bath_count_override))
      : baseBaths;

  return {
    bathsPerFloor,
    autoBathsPerFloor,
    unitBathDistribution,
    residentialUnitsSet,
    toiletDoorsPerFloor,
    toiletDoorsByUnit,
  };
}

/**
 * Pure frontend calculation engine mirroring the desktop CAD silicone estimator.
 */
export function calculateProject(state: WorkspaceState): ComputedProjectResult {
  const stdFloor = state.standard_floor;
  const activeFloors: FloorPlanData[] = [];
  if (stdFloor.enabled && stdFloor.multiplier > 0) {
    activeFloors.push(stdFloor);
  }
  for (const fl of state.non_standard_floors) {
    if (fl.enabled && fl.multiplier > 0) {
      activeFloors.push(fl);
    }
  }

  // 1. Standard floor unit & bathroom distribution (respecting ignored baths & manual bath overrides)
  const stdBathStats = computeFloorBathStats(
    stdFloor,
    state.schedule_dict,
    state.units_list
  );
  const {
    bathsPerFloor: bathsPerStdFloor,
    unitBathDistribution,
    residentialUnitsSet,
    toiletDoorsPerFloor: toiletDoorsPerStdFloor,
  } = stdBathStats;

  // Non-standard extra bathrooms (respecting deleted & manual overrides)
  let nonStdTotalBaths = 0;
  for (const fl of state.non_standard_floors) {
    if (!fl.enabled || fl.multiplier <= 0) continue;
    const flStats = computeFloorBathStats(fl, state.schedule_dict, state.units_list);
    nonStdTotalBaths += flStats.bathsPerFloor * fl.multiplier;
  }

  const autoStdFloors = stdFloor.enabled ? Math.max(0, stdFloor.multiplier) : 0;
  const autoUnitsPerFloor = Math.max(1, residentialUnitsSet.size);
  const autoTotalUnits = autoUnitsPerFloor * autoStdFloors;
  const autoTotalBaths = bathsPerStdFloor * autoStdFloors + nonStdTotalBaths;
  const autoTotalKitchens = autoTotalUnits; // 預設每戶 1 廚

  const ov = state.space_base_overrides ?? {};
  const standard_floors =
    ov.standard_floors != null ? ov.standard_floors : autoStdFloors;
  const units_per_floor =
    ov.units_per_floor != null ? ov.units_per_floor : autoUnitsPerFloor;
  const total_units =
    ov.total_units != null
      ? ov.total_units
      : ov.standard_floors != null || ov.units_per_floor != null
        ? standard_floors * units_per_floor
        : autoTotalUnits;
  const total_baths =
    ov.total_baths != null
      ? ov.total_baths
      : ov.standard_floors != null
        ? bathsPerStdFloor * standard_floors + nonStdTotalBaths
        : autoTotalBaths;
  const total_kitchens =
    ov.total_kitchens != null ? ov.total_kitchens : total_units;

  const space_bases: ComputedSpaceBases = {
    standard_floors,
    units_per_floor,
    baths_per_floor: bathsPerStdFloor,
    total_units,
    total_baths,
    total_kitchens,
    toilet_doors_per_std_floor: toiletDoorsPerStdFloor,
    unit_bath_distribution: unitBathDistribution,
    auto_values: {
      standard_floors: autoStdFloors,
      units_per_floor: autoUnitsPerFloor,
      total_units: autoTotalUnits,
      total_baths: autoTotalBaths,
      total_kitchens: autoTotalKitchens,
    },
  };

  // 2. Aggregate CAD markers into Matrix Rows & Metrics
  const matrixMap = new Map<string, MatrixRow>();
  let activeFloorsTotalMult = 0;

  const metrics: ComputedCadMetrics = {
    alum_exterior_m: 0,
    alum_interior_m: 0,
    alum_total_m: 0,
    alum_area_m2: 0,
    alum_cai: 0,
    bath_kitchen_m: 0,
    toilet_door_m: 0,
    balcony_door_int_m: 0,
    room_door_m: 0,
    entry_door_m: 0,
    entry_door_cnt: 0,
    fire_door_m: 0,
    fire_door_cnt: 0,
    metal_frame_m: 0,
    metal_frame_cnt: 0,
    kitchen_door_m: 0,
    kitchen_door_cnt: 0,
    wood_door_cnt: 0,
    wood_door_base_m: 0,
    toilet_door_cnt: 0,
    room_door_cnt: 0,
    balcony_door_cnt: 0,
    custom_categories_total_m: 0,
    custom_categories_total_cnt: 0,
    custom_category_metrics: {},
    active_floors_total_mult: 0,
  };

  for (const customCat of state.custom_categories || []) {
    if (!isDefaultCategory(customCat) && !metrics.custom_category_metrics[customCat]) {
      metrics.custom_category_metrics[customCat] = {
        qty: 0,
        exterior_m: 0,
        interior_m: 0,
        total_m: 0,
        width_m: 0,
        area_m2: 0,
        cai: 0,
      };
    }
  }

  for (const floor of activeFloors) {
    const floorMult = floor.is_standard ? standard_floors : floor.multiplier;
    if (floorMult <= 0) continue;
    activeFloorsTotalMult += floorMult;

    for (const marker of floor.markers) {
      if (marker.ignored) continue;
      const effUnit = getEffectiveMarkerUnit(marker, floor.zones);
      const spec = getEffectiveMarkerSchedule(marker, state.schedule_dict);

      const perim4 = 2 * (spec.width + spec.height);
      const perim3 = spec.width + 2 * spec.height;
      const areaM2 = spec.width * spec.height;
      const caiEach = roundTo(areaM2 * SQM_TO_CAI, 2);

      let extEach = 0;
      let intEach = 0;

      if (spec.category === '鋁門窗') {
        extEach = perim4;
        intEach = spec.need_interior_caulk ? perim4 : 0;
        metrics.alum_exterior_m += extEach * floorMult;
        metrics.alum_interior_m += intEach * floorMult;
        metrics.alum_area_m2 += areaM2 * floorMult;
        metrics.alum_cai += caiEach * floorMult;
      } else if (spec.category === '工作陽台三合一門') {
        extEach = perim3;
        intEach = spec.need_interior_caulk ? perim3 : 0;
        metrics.balcony_door_cnt += floorMult;
        metrics.alum_exterior_m += extEach * floorMult;
        metrics.balcony_door_int_m += intEach * floorMult;
        metrics.bath_kitchen_m += intEach * floorMult;
        metrics.alum_area_m2 += areaM2 * floorMult;
        metrics.alum_cai += caiEach * floorMult;
      } else if (spec.category === '廁所木門') {
        extEach = 0;
        intEach = spec.need_interior_caulk ? perim3 : 0;
        metrics.toilet_door_cnt += floorMult;
        metrics.wood_door_cnt += floorMult;
        metrics.toilet_door_m += intEach * floorMult;
        metrics.bath_kitchen_m += intEach * floorMult;
        metrics.wood_door_base_m += spec.width * floorMult;
      } else if (spec.category === '房間木門') {
        extEach = 0;
        intEach = spec.need_interior_caulk ? perim3 : 0;
        metrics.room_door_cnt += floorMult;
        metrics.wood_door_cnt += floorMult;
        metrics.room_door_m += intEach * floorMult;
        metrics.wood_door_base_m += spec.width * floorMult;
      } else if (spec.category === '玄關大門') {
        extEach = perim3;
        intEach = spec.need_interior_caulk ? perim3 : 0;
        metrics.entry_door_cnt += floorMult;
        metrics.entry_door_m += (extEach + intEach) * floorMult;
      } else if (spec.category === '防火門') {
        extEach = perim3;
        intEach = spec.need_interior_caulk ? perim3 : 0;
        metrics.fire_door_cnt += floorMult;
        metrics.fire_door_m += (extEach + intEach) * floorMult;
      } else if (spec.category === '金屬門框') {
        extEach = perim3;
        intEach = spec.need_interior_caulk ? perim3 : 0;
        metrics.metal_frame_cnt += floorMult;
        metrics.metal_frame_m += (extEach + intEach) * floorMult;
      } else if (spec.category === '廚房門') {
        extEach = perim3;
        intEach = spec.need_interior_caulk ? perim3 : 0;
        metrics.kitchen_door_cnt += floorMult;
        metrics.kitchen_door_m += (extEach + intEach) * floorMult;
        metrics.bath_kitchen_m += (extEach + intEach) * floorMult;
      } else {
        const isWindowLike = spec.category.includes('窗');
        const basePerim = isWindowLike ? perim4 : perim3;
        extEach = basePerim;
        intEach = spec.need_interior_caulk ? basePerim : 0;
        const catTotalM = (extEach + intEach) * floorMult;

        if (!isDefaultCategory(spec.category)) {
          const existingCat: CustomCategoryMetric =
            metrics.custom_category_metrics[spec.category] || {
              qty: 0,
              exterior_m: 0,
              interior_m: 0,
              total_m: 0,
              width_m: 0,
              area_m2: 0,
              cai: 0,
            };
          existingCat.qty += floorMult;
          existingCat.exterior_m += extEach * floorMult;
          existingCat.interior_m += intEach * floorMult;
          existingCat.total_m += catTotalM;
          existingCat.width_m += spec.width * floorMult;
          existingCat.area_m2 += areaM2 * floorMult;
          existingCat.cai += caiEach * floorMult;
          metrics.custom_category_metrics[spec.category] = existingCat;
          metrics.custom_categories_total_m += catTotalM;
          metrics.custom_categories_total_cnt += floorMult;
        }
      }

      const key = `${floor.id}__${effUnit}__${marker.code}__${spec.category}__${spec.need_interior_caulk ? '1' : '0'}`;
      const existing = matrixMap.get(key);
      if (existing) {
        existing.qty_per_floor += 1;
        existing.total_qty += floorMult;
        existing.exterior_m = roundTo(existing.exterior_m + extEach * floorMult, 2);
        existing.interior_m = roundTo(existing.interior_m + intEach * floorMult, 2);
        existing.total_m = roundTo(existing.exterior_m + existing.interior_m, 2);
        existing.area_m2 = roundTo(existing.area_m2 + areaM2 * floorMult, 2);
        existing.cai = roundTo(existing.cai + caiEach * floorMult, 2);
      } else {
        matrixMap.set(key, {
          floor_id: floor.id,
          floor_name: floor.name,
          floor_multiplier: floorMult,
          unit: effUnit,
          code: marker.code,
          category: spec.category,
          width: spec.width,
          height: spec.height,
          need_interior_caulk: spec.need_interior_caulk,
          qty_per_floor: 1,
          total_qty: floorMult,
          exterior_m: roundTo(extEach * floorMult, 2),
          interior_m: roundTo(intEach * floorMult, 2),
          total_m: roundTo((extEach + intEach) * floorMult, 2),
          area_m2: roundTo(areaM2 * floorMult, 2),
          cai: roundTo(caiEach * floorMult, 2),
        });
      }
    }
  }

  metrics.alum_exterior_m = roundTo(metrics.alum_exterior_m, 2);
  metrics.alum_interior_m = roundTo(metrics.alum_interior_m, 2);
  metrics.alum_total_m = roundTo(metrics.alum_exterior_m + metrics.alum_interior_m, 2);
  metrics.alum_area_m2 = roundTo(metrics.alum_area_m2, 2);
  metrics.alum_cai = roundTo(metrics.alum_cai, 1);
  metrics.toilet_door_m = roundTo(metrics.toilet_door_m, 2);
  metrics.balcony_door_int_m = roundTo(metrics.balcony_door_int_m, 2);
  metrics.room_door_m = roundTo(metrics.room_door_m, 2);
  metrics.bath_kitchen_m = roundTo(metrics.bath_kitchen_m, 2);
  metrics.entry_door_m = roundTo(metrics.entry_door_m, 2);
  metrics.fire_door_m = roundTo(metrics.fire_door_m, 2);
  metrics.metal_frame_m = roundTo(metrics.metal_frame_m, 2);
  metrics.kitchen_door_m = roundTo(metrics.kitchen_door_m, 2);
  metrics.wood_door_base_m = roundTo(metrics.wood_door_base_m, 2);
  metrics.custom_categories_total_m = roundTo(metrics.custom_categories_total_m, 2);
  for (const catKey of Object.keys(metrics.custom_category_metrics)) {
    const cm = metrics.custom_category_metrics[catKey];
    cm.exterior_m = roundTo(cm.exterior_m, 2);
    cm.interior_m = roundTo(cm.interior_m, 2);
    cm.total_m = roundTo(cm.exterior_m + cm.interior_m, 2);
    cm.width_m = roundTo(cm.width_m, 2);
    cm.area_m2 = roundTo(cm.area_m2, 2);
    cm.cai = roundTo(cm.cai, 1);
  }
  metrics.active_floors_total_mult = activeFloorsTotalMult;

  const matrix_rows = Array.from(matrixMap.values()).sort((a, b) => {
    if (a.floor_name !== b.floor_name) return a.floor_name.localeCompare(b.floor_name, 'zh-Hant');
    if (a.unit !== b.unit) return a.unit.localeCompare(b.unit, 'zh-Hant');
    return a.code.localeCompare(b.code, 'zh-Hant');
  });

  // 3. Build mathjs formula evaluation scope
  const formula_scope: Record<string, number> = {
    alum_exterior_m: metrics.alum_exterior_m,
    alum_interior_m: metrics.alum_interior_m,
    alum_total_m: metrics.alum_total_m,
    alum_area_m2: metrics.alum_area_m2,
    alum_cai: metrics.alum_cai,
    bath_kitchen_m: metrics.bath_kitchen_m,
    toilet_door_m: metrics.toilet_door_m,
    balcony_door_int_m: metrics.balcony_door_int_m,
    room_door_m: metrics.room_door_m,
    entry_door_m: metrics.entry_door_m,
    entry_door_cnt: metrics.entry_door_cnt,
    fire_door_m: metrics.fire_door_m,
    fire_door_cnt: metrics.fire_door_cnt,
    metal_frame_m: metrics.metal_frame_m,
    metal_frame_cnt: metrics.metal_frame_cnt,
    kitchen_door_m: metrics.kitchen_door_m,
    kitchen_door_cnt: metrics.kitchen_door_cnt,
    wood_door_cnt: metrics.wood_door_cnt,
    wood_door_base_m: metrics.wood_door_base_m,
    toilet_door_cnt: metrics.toilet_door_cnt,
    room_door_cnt: metrics.room_door_cnt,
    balcony_door_cnt: metrics.balcony_door_cnt,
    custom_categories_total_m: metrics.custom_categories_total_m,
    custom_categories_total_cnt: metrics.custom_categories_total_cnt,
    std_floors: space_bases.standard_floors,
    units_per_floor: space_bases.units_per_floor,
    baths_per_floor: space_bases.baths_per_floor,
    total_units: space_bases.total_units,
    total_baths: space_bases.total_baths,
    total_kitchens: space_bases.total_kitchens,
    total_floors: metrics.active_floors_total_mult,
  };

  // 4. Evaluate each enabled billing item
  const billing_items: ComputedBillingRow[] = state.billing_items
    .filter((item) => item.enabled)
    .map((item) => evaluateBillingItem(item, space_bases, formula_scope, metrics));

  // 5. Compute Summary totals (all enabled billing items are included cleanly; responsibility split removed)
  let self_total = 0;
  let self_count = 0;

  for (const row of billing_items) {
    self_total += row.amount;
    self_count += 1;
  }

  const self_tax_5pct = Math.round(self_total * 0.05);
  const summary: ComputedSummary = {
    self_total: Math.round(self_total),
    self_count,
    pending_total: 0,
    pending_count: 0,
    other_total: 0,
    other_count: 0,
    grand_total: Math.round(self_total),
    self_tax_5pct,
    self_total_with_tax: Math.round(self_total + self_tax_5pct),
  };

  return {
    space_bases,
    cad_metrics: metrics,
    billing_items,
    matrix_rows,
    summary,
    formula_scope,
  };
}

export function computeExhaustQty(
  item: BillingItemConfig,
  bases: ComputedSpaceBases
): number {
  const cfg = item.exhaust_config;
  if (!cfg) return 0;
  let qty = 0;
  if (cfg.toilet_exhaust) qty += bases.total_baths;
  if (cfg.range_hood) qty += bases.total_kitchens;
  if (cfg.water_heater) qty += bases.total_units;
  qty += cfg.floor1_extra || 0;
  const perFloorDelta = Object.values(cfg.per_unit_adjust || {}).reduce(
    (acc, v) => acc + (Number(v) || 0),
    0
  );
  qty += perFloorDelta * bases.standard_floors;
  return Math.max(0, roundTo(qty, 2));
}

export function computeSanitaryQty(
  item: BillingItemConfig,
  bases: ComputedSpaceBases
): number {
  const cfg = item.sanitary_config;
  if (!cfg) return 0;
  let qty = 0;
  if (cfg.mode === 'all_dry') {
    qty = bases.total_baths;
  } else if (cfg.mode === 'master_only') {
    qty = bases.total_units;
  } else if (cfg.mode === 'per_unit') {
    const sumPerFloor = Object.values(cfg.per_unit_counts || {}).reduce(
      (acc, v) => acc + (Number(v) || 0),
      0
    );
    qty = sumPerFloor * bases.standard_floors;
  } else {
    qty = cfg.manual_qty || 0;
  }
  qty += cfg.floor1_delta || 0;
  return Math.max(0, roundTo(qty, 2));
}

export function evaluateBillingItem(
  item: BillingItemConfig,
  bases: ComputedSpaceBases,
  scope: Record<string, number>,
  cadMetrics?: ComputedCadMetrics
): ComputedBillingRow {
  let rawQty = 0;
  let formulaError: string | undefined;

  if (item.manual_qty_override != null && Number.isFinite(item.manual_qty_override)) {
    rawQty = Math.max(0, item.manual_qty_override);
  } else if (Array.isArray(item.source_keys)) {
    let sum = 0;
    for (const k of item.source_keys) {
      sum += getBillingSourceValue(k, bases, cadMetrics);
    }
    rawQty = Math.max(0, sum);
  } else if (item.kind === 'exhaust_hood' && item.exhaust_config) {
    rawQty = computeExhaustQty(item, bases);
  } else if (
    (item.kind === 'toilet_base' || item.kind === 'undermount_basin') &&
    item.sanitary_config
  ) {
    rawQty = computeSanitaryQty(item, bases);
  } else if (item.kind === 'block' && item.link_mode && item.link_mode !== 'formula') {
    const mult = item.base_multiplier ?? 1;
    switch (item.link_mode) {
      case 'per_unit':
        rawQty = bases.total_units * mult;
        break;
      case 'per_bath':
        rawQty = bases.total_baths * mult;
        break;
      case 'per_kitchen':
        rawQty = bases.total_kitchens * mult;
        break;
      case 'per_floor':
        rawQty = scope.total_floors * mult;
        break;
      case 'manual':
      default:
        rawQty = item.manual_qty ?? 0;
        break;
    }
  } else {
    try {
      const expr = (item.formula || '0').trim();
      let evalScope = scope;
      if (item.kind === 'cad_custom_category' && item.custom_category_name) {
        const cm = cadMetrics?.custom_category_metrics?.[item.custom_category_name] || {
          qty: 0,
          exterior_m: 0,
          interior_m: 0,
          total_m: 0,
          width_m: 0,
          area_m2: 0,
          cai: 0,
        };
        evalScope = {
          ...scope,
          cat_m: cm.total_m,
          cat_ext_m: cm.exterior_m,
          cat_int_m: cm.interior_m,
          cat_cnt: cm.qty,
          cat_width_m: cm.width_m,
          cat_cai: cm.cai,
        };
      }
      const val = evaluate(expr, evalScope);
      const num = typeof val === 'number' ? val : Number(val);
      if (Number.isFinite(num)) {
        rawQty = Math.max(0, num);
      } else {
        formulaError = '公式結果非有效數值';
        rawQty = 0;
      }
    } catch (err) {
      formulaError = err instanceof Error ? err.message : '公式語法錯誤';
      rawQty = 0;
    }
  }

  rawQty = roundTo(rawQty, 2);
  const lossFactor = Number.isFinite(item.loss_factor) && item.loss_factor > 0 ? item.loss_factor : 1;
  const effectiveQty = roundTo(rawQty * lossFactor, 2);
  const amount = Math.round(effectiveQty * (item.unit_price || 0));

  return {
    id: item.id,
    name: item.name,
    category_group: item.category_group,
    kind: item.kind,
    unit: item.unit,
    formula: item.formula,
    raw_qty: rawQty,
    loss_factor: lossFactor,
    effective_qty: effectiveQty,
    unit_price: item.unit_price || 0,
    amount,
    responsibility: item.responsibility,
    note: item.note || '',
    formula_error: formulaError,
  };
}
