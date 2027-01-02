import { evaluate } from 'mathjs';
import type {
  AllocationMatrixRow,
  BathroomMarker,
  BillingItemConfig,
  BillingItemSheetData,
  CadNonCadTargetWarning,
  CadUnitMismatchWarning,
  ComputedBillingRow,
  ComputedCadMetrics,
  ComputedProjectResult,
  ComputedSpaceBases,
  ComputedSummary,
  CustomCategoryMetric,
  DoorCategory,
  EquipmentMatrixRow,
  FloorMarker,
  FloorPlanData,
  MatrixRow,
  MergedEquipmentRow,
  MultiTargetMergeWarning,
  ScheduleEntry,
  UnmountedCadCodeWarning,
  UnmountedEquipmentWarning,
  WorkspaceState,
} from '../types/project';
import { getBillingSourceValue } from './billingSources';
import { isDefaultCategory } from './categories';
import { findScheduleEntry, normalizeCode } from './codeUtils';
import { getStandardFloors } from './floorHelpers';
import { isPublicUnit, resolveUnitFromZones } from './geometry';
import {
  allocationMatchesBillingItem,
  computeSingleAllocationMeasure,
  findScheduleFloorGroup,
  getEffectiveMarkerAllocations,
  isPerimeterModeCompatibleWithUnit,
} from './quoteAllocations';
import { isMergedEquipmentItem } from './quoteTemplates';

const SQM_TO_CAI = 10.89; // 1 m² = 10.89 才 (台灣工程標準換算)

export type UnitDimension = 'length' | 'area_cai' | 'count' | 'labor' | 'other';

export function normalizeUnitDimension(unit?: string): UnitDimension {
  const clean = String(unit || '').trim().toLowerCase();
  if (!clean) return 'other';
  if (clean === 'm' || clean === '米' || clean === '公尺') return 'length';
  if (clean === '才') return 'area_cai';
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
    return 'count';
  }
  if (clean === '工' || clean === '天' || clean === '日') return 'labor';
  return 'other';
}

export function areBillingUnitsCompatible(eqUnit?: string, targetUnit?: string): boolean {
  const dimA = normalizeUnitDimension(eqUnit);
  const dimB = normalizeUnitDimension(targetUnit);
  if (dimA !== 'other' && dimB !== 'other') {
    return dimA === dimB;
  }
  const cleanA = String(eqUnit || '').trim().toLowerCase();
  const cleanB = String(targetUnit || '').trim().toLowerCase();
  return cleanA !== '' && cleanA === cleanB;
}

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
  scheduleDict: Record<string, ScheduleEntry>,
  floorId?: string
): {
  width: number;
  height: number;
  category: DoorCategory;
  need_interior_caulk: boolean;
} {
  const entry = findScheduleEntry(scheduleDict, marker.code)?.entry;
  const fg = findScheduleFloorGroup(entry, floorId);
  return {
    width: entry?.width ?? marker.width_m ?? 1.0,
    height: entry?.height ?? marker.height_m ?? 2.1,
    category: marker.override_category ?? fg?.category ?? entry?.category ?? '鐵製門窗',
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
    const spec = getEffectiveMarkerSchedule(marker, scheduleDict, floor.id);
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
  const stdFloors = getStandardFloors(state);
  const enabledStdFloors = stdFloors.filter((fl) => fl.enabled && fl.multiplier > 0);
  const enabledNonStdFloors = state.non_standard_floors.filter(
    (fl) => fl.enabled && fl.multiplier > 0
  );
  const activeFloors: FloorPlanData[] = [...enabledStdFloors, ...enabledNonStdFloors];

  // 1. Standard floor unit & bathroom distribution (respecting single & multi-standard floors)
  const stdStatsMap = new Map<string, ReturnType<typeof computeFloorBathStats>>();
  for (const fl of enabledStdFloors) {
    stdStatsMap.set(fl.id, computeFloorBathStats(fl, state.schedule_dict, state.units_list));
  }

  // Non-standard extra bathrooms (respecting deleted & manual overrides)
  let nonStdTotalBaths = 0;
  for (const fl of enabledNonStdFloors) {
    const flStats = computeFloorBathStats(fl, state.schedule_dict, state.units_list);
    nonStdTotalBaths += flStats.bathsPerFloor * fl.multiplier;
  }

  const autoStdFloors = enabledStdFloors.reduce(
    (sum, fl) => sum + Math.max(0, fl.multiplier),
    0
  );

  let autoUnitsPerFloor = 1;
  let bathsPerStdFloor = 0;
  let autoTotalUnits = 0;
  let autoTotalBaths = nonStdTotalBaths;
  let unitBathDistribution: Record<string, number> = {};
  const unitBathTotals: Record<string, number> = {};
  const unitPresenceTotals: Record<string, number> = {};
  let toiletDoorsPerStdFloor = 0;

  if (enabledStdFloors.length === 1) {
    const primaryStats = stdStatsMap.get(enabledStdFloors[0].id)!;
    bathsPerStdFloor = primaryStats.bathsPerFloor;
    unitBathDistribution = primaryStats.unitBathDistribution;
    for (const [u, cnt] of Object.entries(primaryStats.unitBathDistribution)) {
      unitBathTotals[u] = cnt * autoStdFloors;
    }
    for (const u of primaryStats.residentialUnitsSet) {
      unitPresenceTotals[u] = autoStdFloors;
    }
    toiletDoorsPerStdFloor = primaryStats.toiletDoorsPerFloor;
    autoUnitsPerFloor = Math.max(1, primaryStats.residentialUnitsSet.size);
    autoTotalUnits = autoUnitsPerFloor * autoStdFloors;
    autoTotalBaths = bathsPerStdFloor * autoStdFloors + nonStdTotalBaths;
  } else if (enabledStdFloors.length > 1) {
    // [Y7] Aggregate bath & unit distributions across ALL enabled standard floors weighted by multiplier
    let stdTotalBaths = 0;
    let stdToiletDoors = 0;
    for (const fl of enabledStdFloors) {
      const st = stdStatsMap.get(fl.id)!;
      const mult = Math.max(0, fl.multiplier);
      autoTotalUnits += Math.max(1, st.residentialUnitsSet.size) * mult;
      stdTotalBaths += st.bathsPerFloor * mult;
      stdToiletDoors += st.toiletDoorsPerFloor * mult;
      for (const [u, cnt] of Object.entries(st.unitBathDistribution)) {
        unitBathTotals[u] = (unitBathTotals[u] || 0) + (Number(cnt) || 0) * mult;
      }
      for (const u of st.residentialUnitsSet) {
        unitPresenceTotals[u] = (unitPresenceTotals[u] || 0) + mult;
      }
    }
    for (const [u, total] of Object.entries(unitBathTotals)) {
      unitBathDistribution[u] = autoStdFloors > 0 ? roundTo(total / autoStdFloors, 2) : 0;
    }
    toiletDoorsPerStdFloor = autoStdFloors > 0 ? roundTo(stdToiletDoors / autoStdFloors, 2) : 0;
    autoUnitsPerFloor = autoStdFloors > 0 ? roundTo(autoTotalUnits / autoStdFloors, 2) : 1;
    bathsPerStdFloor = autoStdFloors > 0 ? roundTo(stdTotalBaths / autoStdFloors, 2) : 0;
    autoTotalBaths = stdTotalBaths + nonStdTotalBaths;
  } else {
    const resUnitsCount = state.units_list.filter((u) => !isPublicUnit(u)).length;
    autoUnitsPerFloor = Math.max(1, resUnitsCount);
  }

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

  const getEffectiveFloorMult = (floor: FloorPlanData): number => {
    if (floor.is_standard) {
      return enabledStdFloors.length === 1 ? standard_floors : Math.max(0, floor.multiplier);
    }
    return Math.max(0, floor.multiplier);
  };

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
    room_win_ext_m: 0,
    room_win_int_m: 0,
    balcony_win_ext_m: 0,
    balcony_win_int_m: 0,
    smoke_win_ext_m: 0,
    smoke_win_int_m: 0,
    toilet_win_ext_m: 0,
    toilet_win_int_m: 0,
    balcony_door_ext_m: 0,
    elevator_door_m: 0,
    elevator_door_cnt: 0,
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
    const floorMult = getEffectiveFloorMult(floor);
    if (floorMult <= 0) continue;
    activeFloorsTotalMult += floorMult;

    for (const marker of floor.markers) {
      if (marker.ignored) continue;
      const effUnit = getEffectiveMarkerUnit(marker, floor.zones);
      const spec = getEffectiveMarkerSchedule(marker, state.schedule_dict, floor.id);

      const perim4 = 2 * (spec.width + spec.height);
      const perim3 = spec.width + 2 * spec.height;
      const areaM2 = spec.width * spec.height;
      const caiEach = roundTo(areaM2 * SQM_TO_CAI, 2);

      let extEach = 0;
      let intEach = 0;

      if (
        spec.category === '落地窗、房間窗' ||
        spec.category === '工作陽台二次窗' ||
        spec.category === '廁所窗' ||
        spec.category === '梯廳排煙窗'
      ) {
        extEach = perim4;
        intEach = spec.category === '廁所窗' || spec.need_interior_caulk ? perim4 : 0;
        metrics.alum_exterior_m += extEach * floorMult;
        metrics.alum_interior_m += intEach * floorMult;
        metrics.alum_area_m2 += areaM2 * floorMult;
        metrics.alum_cai += caiEach * floorMult;
        if (spec.category === '落地窗、房間窗') {
          metrics.room_win_ext_m += perim4 * floorMult;
          metrics.room_win_int_m += perim4 * floorMult;
        } else if (spec.category === '工作陽台二次窗') {
          metrics.balcony_win_ext_m += perim4 * floorMult;
          metrics.balcony_win_int_m += perim4 * floorMult;
        } else if (spec.category === '梯廳排煙窗') {
          metrics.smoke_win_ext_m += perim4 * floorMult;
          metrics.smoke_win_int_m += perim4 * floorMult;
        } else if (spec.category === '廁所窗') {
          metrics.toilet_win_ext_m += perim4 * floorMult;
          metrics.toilet_win_int_m += perim4 * floorMult;
        }
      } else if (spec.category === '工作陽台三合一門') {
        extEach = perim3;
        intEach = perim3;
        metrics.balcony_door_cnt += floorMult;
        metrics.alum_exterior_m += extEach * floorMult;
        metrics.alum_interior_m += intEach * floorMult;
        metrics.balcony_door_ext_m += perim3 * floorMult;
        metrics.balcony_door_int_m += perim3 * floorMult;
        metrics.bath_kitchen_m += perim3 * floorMult;
        metrics.alum_area_m2 += areaM2 * floorMult;
        metrics.alum_cai += caiEach * floorMult;
      } else if (spec.category === '廁所木門') {
        extEach = 0;
        intEach = 2 * perim3;
        metrics.toilet_door_cnt += floorMult;
        metrics.wood_door_cnt += floorMult;
        metrics.toilet_door_m += intEach * floorMult;
        metrics.bath_kitchen_m += intEach * floorMult;
        metrics.wood_door_base_m += spec.width * floorMult;
      } else if (spec.category === '房間木門') {
        extEach = 0;
        intEach = 2 * perim3;
        metrics.room_door_cnt += floorMult;
        metrics.wood_door_cnt += floorMult;
        metrics.room_door_m += intEach * floorMult;
        metrics.wood_door_base_m += spec.width * floorMult;
      } else if (spec.category === '玄關門') {
        extEach = perim3;
        intEach = spec.need_interior_caulk ? perim3 : 0;
        metrics.entry_door_cnt += floorMult;
        metrics.entry_door_m += (extEach + intEach) * floorMult;
      } else if (spec.category === '梯廳防火門') {
        extEach = perim3;
        intEach = spec.need_interior_caulk ? perim3 : 0;
        metrics.fire_door_cnt += floorMult;
        metrics.fire_door_m += (extEach + intEach) * floorMult;
      } else if (spec.category === '鐵製門窗') {
        extEach = perim3;
        intEach = spec.need_interior_caulk ? perim3 : 0;
        metrics.metal_frame_cnt += floorMult;
        metrics.metal_frame_m += (extEach + intEach) * floorMult;
      } else if (spec.category === '電梯門') {
        extEach = perim3;
        intEach = spec.need_interior_caulk ? perim3 : 0;
        metrics.elevator_door_cnt += floorMult;
        metrics.elevator_door_m += (extEach + intEach) * floorMult;
      } else if (spec.category === '廚房木門') {
        extEach = 0;
        intEach = 2 * perim3;
        metrics.kitchen_door_cnt += floorMult;
        metrics.wood_door_cnt += floorMult;
        metrics.kitchen_door_m += intEach * floorMult;
        metrics.bath_kitchen_m += intEach * floorMult;
        metrics.wood_door_base_m += spec.width * floorMult;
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

      const normCode = normalizeCode(marker.code) || marker.code;
      const key = `${floor.id}__${effUnit}__${normCode}__${spec.category}__${spec.need_interior_caulk ? '1' : '0'}`;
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
          code: normCode,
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
  metrics.room_win_ext_m = roundTo(metrics.room_win_ext_m, 2);
  metrics.room_win_int_m = roundTo(metrics.room_win_int_m, 2);
  metrics.balcony_win_ext_m = roundTo(metrics.balcony_win_ext_m, 2);
  metrics.balcony_win_int_m = roundTo(metrics.balcony_win_int_m, 2);
  metrics.smoke_win_ext_m = roundTo(metrics.smoke_win_ext_m, 2);
  metrics.smoke_win_int_m = roundTo(metrics.smoke_win_int_m, 2);
  metrics.toilet_win_ext_m = roundTo(metrics.toilet_win_ext_m, 2);
  metrics.toilet_win_int_m = roundTo(metrics.toilet_win_int_m, 2);
  metrics.balcony_door_ext_m = roundTo(metrics.balcony_door_ext_m, 2);
  metrics.elevator_door_m = roundTo(metrics.elevator_door_m, 2);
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
    room_win_ext_m: metrics.room_win_ext_m,
    room_win_int_m: metrics.room_win_int_m,
    balcony_win_ext_m: metrics.balcony_win_ext_m,
    balcony_win_int_m: metrics.balcony_win_int_m,
    smoke_win_ext_m: metrics.smoke_win_ext_m,
    smoke_win_int_m: metrics.smoke_win_int_m,
    toilet_win_ext_m: metrics.toilet_win_ext_m,
    toilet_win_int_m: metrics.toilet_win_int_m,
    balcony_door_ext_m: metrics.balcony_door_ext_m,
    elevator_door_m: metrics.elevator_door_m,
    elevator_door_cnt: metrics.elevator_door_cnt,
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

  // 4. Build per-item matrix sheets (for both allocation-driven CAD items & Equipment items)
  //    Strictly respect state.units_list minus state.deletedUnits so removed units NEVER reappear!
  const deletedUnitsSet = new Set(state.deletedUnits || []);
  const residentialUnits = Array.from(
    new Set(
      state.units_list.filter((u) => !isPublicUnit(u) && !deletedUnitsSet.has(u))
    )
  ).sort((a, b) => a.localeCompare(b, 'zh-Hant', { numeric: true }));
  const validResidentialSet = new Set(residentialUnits);

  const hasAnyAllocations =
    Object.values(state.schedule_dict).some(
      (e) => Array.isArray(e.quoteAllocations) && e.quoteAllocations.length > 0
    ) ||
    activeFloors.some((fl) =>
      fl.markers.some(
        (m) =>
          Array.isArray(m.override_quote_allocations) &&
          m.override_quote_allocations.length > 0
      )
    );

  const item_sheets: Record<string, BillingItemSheetData> = {};
  const billing_items: ComputedBillingRow[] = [];

  // Pre-collect enabled equipment items in merge mode (custom Step 5 equipment defaults to merge)
  const knownBillingItemIds = new Set(state.billing_items.map((b) => b.id));
  const billingByIdMap = new Map(state.billing_items.map((b) => [b.id, b]));
  const mergedEquipmentByTarget = new Map<string, MergedEquipmentRow[]>();
  const cad_unit_mismatches: CadUnitMismatchWarning[] = [];
  const cadMismatchSeen = new Set<string>();
  const cad_non_cad_target_warnings: CadNonCadTargetWarning[] = [];
  const cadNonCadSeen = new Set<string>();
  const multi_target_merge_warnings: MultiTargetMergeWarning[] = [];
  const unmounted_equipment_warnings: UnmountedEquipmentWarning[] = [];

  for (const item of state.billing_items) {
    if (!item.enabled || !isMergedEquipmentItem(item)) {
      continue;
    }
    const evalRow = evaluateBillingItem(item, space_bases, formula_scope, metrics, matrix_rows);
    const customNote = getCustomEquipmentNote(item.note);
    const baseFormulaLabel =
      customNote || describeEquipmentFormula(item, space_bases, formula_scope, matrix_rows);
    const uniqueTargetIds = Array.from(
      new Set(
        (item.target_billing_item_ids || []).map((id) => String(id || '').trim()).filter(Boolean)
      )
    );
    const validEnabledTargets = uniqueTargetIds
      .map((id) => billingByIdMap.get(id))
      .filter((t): t is BillingItemConfig => Boolean(t && t.enabled));

    if (validEnabledTargets.length === 0) {
      if (evalRow.raw_qty > 0) {
        unmounted_equipment_warnings.push({
          equipmentId: item.id,
          equipmentName: item.name,
          qty: evalRow.raw_qty,
          unit: item.unit,
        });
      }
      continue;
    }

    // [Y7] Single-target merge enforcement: prevent double-billing even on legacy multi-select snapshots
    if (validEnabledTargets.length > 1) {
      multi_target_merge_warnings.push({
        equipmentId: item.id,
        equipmentName: item.name,
        targetIds: validEnabledTargets.map((t) => t.id),
        targetNames: validEnabledTargets.map((t) => t.name),
      });
    }
    const targetItem = validEnabledTargets[0];
    const mismatch = !areBillingUnitsCompatible(item.unit, targetItem.unit);
    const mergedRow: MergedEquipmentRow = {
      id: item.id,
      name: item.name,
      formulaLabel: baseFormulaLabel,
      totalQty: evalRow.raw_qty,
      unit: item.unit,
      ...(mismatch ? { unitMismatch: true, targetUnit: targetItem.unit } : {}),
    };
    const list = mergedEquipmentByTarget.get(targetItem.id) || [];
    list.push(mergedRow);
    mergedEquipmentByTarget.set(targetItem.id, list);
  }

  // [R1] Detect any CAD allocations pointing to non-CAD enabled block items
  for (const floor of activeFloors) {
    const floorMult = getEffectiveFloorMult(floor);
    if (floorMult <= 0) continue;
    for (const marker of floor.markers) {
      if (marker.ignored) continue;
      const { allocations } = getEffectiveMarkerAllocations(marker, state.schedule_dict, floor.id);
      if (allocations.length === 0) continue;
      const normCode = normalizeCode(marker.code) || marker.code;
      for (const alloc of allocations) {
        const matchedNonCad = state.billing_items.find(
          (b) =>
            b.enabled &&
            !b.kind.startsWith('cad_') &&
            !isMergedEquipmentItem(b) &&
            allocationMatchesBillingItem(alloc, b, knownBillingItemIds)
        );
        if (matchedNonCad) {
          const wKey = `${normCode}__${matchedNonCad.id}`;
          if (!cadNonCadSeen.has(wKey)) {
            cadNonCadSeen.add(wKey);
            cad_non_cad_target_warnings.push({
              code: normCode,
              itemId: matchedNonCad.id,
              itemName: matchedNonCad.name,
            });
          }
        }
      }
    }
  }

  for (const item of state.billing_items) {
    if (!item.enabled) continue;
    if (isMergedEquipmentItem(item)) continue;

    if (item.kind.startsWith('cad_')) {
      const isMultiStd = enabledStdFloors.length > 1;
      type InternalAllocationRow = AllocationMatrixRow & {
        _baseKey: string;
        _baseLabel: string;
        _isStdRow: boolean;
        _overrideMarkerIds: Set<string>;
        _floorIds: Set<string>;
        _floorNames: string[];
      };
      const rowMap = new Map<string, InternalAllocationRow>();
      const firstRowByBaseKey = new Map<string, InternalAllocationRow>();

      const recordFloor = (row: InternalAllocationRow, floor: FloorPlanData) => {
        if (!row._floorIds.has(floor.id)) {
          row._floorIds.add(floor.id);
          row._floorNames.push(floor.name);
        }
      };

      for (const floor of activeFloors) {
        const floorMult = getEffectiveFloorMult(floor);
        if (floorMult <= 0) continue;

        for (const marker of floor.markers) {
          if (marker.ignored) continue;
          const { allocations, isOverride, floorGroup } = getEffectiveMarkerAllocations(
            marker,
            state.schedule_dict,
            floor.id
          );
          const matchedAllocs = allocations.filter((a) =>
            allocationMatchesBillingItem(a, item, knownBillingItemIds)
          );
          if (matchedAllocs.length === 0) continue;

          const effUnit = getEffectiveMarkerUnit(marker, floor.zones);
          const spec = getEffectiveMarkerSchedule(marker, state.schedule_dict, floor.id);
          const entry = findScheduleEntry(state.schedule_dict, marker.code)?.entry;
          const normCode = normalizeCode(marker.code) || marker.code;
          const isPub = isPublicUnit(effUnit) || !validResidentialSet.has(effUnit);

          for (const alloc of matchedAllocs) {
            // [R7] Record cross-unit mismatch warnings without silently zeroing legacy saved quotes
            if (!isPerimeterModeCompatibleWithUnit(alloc.perimeterMode, item.unit)) {
              const mk = `${normCode}__${item.id}__${alloc.perimeterMode}`;
              if (!cadMismatchSeen.has(mk)) {
                cadMismatchSeen.add(mk);
                cad_unit_mismatches.push({
                  code: normCode,
                  itemId: item.id,
                  itemName: item.name,
                  perimeterMode: alloc.perimeterMode,
                  targetUnit: item.unit,
                });
              }
            }
            const singleSize = computeSingleAllocationMeasure(
              spec.width,
              spec.height,
              alloc.perimeterMode
            );
            // Separate per-floor-group and per-marker override rows cleanly so split groups never collide!
            const fgId = floorGroup?.id || '';
            const baseKey = `${normCode}__${fgId}__${spec.category}__${spec.width}__${spec.height}__${alloc.perimeterMode}__${alloc.multiplier}__${isOverride ? 'ov' : 'base'}`;

            if (floor.is_standard) {
              const rowKey = isMultiStd ? `${floor.id}__${baseKey}` : baseKey;
              let row = rowMap.get(rowKey);
              if (!row) {
                const initUnits: Record<string, number> = {};
                for (const u of residentialUnits) initUnits[u] = 0;
                const baseLabel = entry?.label || spec.category;
                row = {
                  key: rowKey,
                  code: normCode,
                  label: isMultiStd ? `${baseLabel} [${floor.name}]` : baseLabel,
                  category: spec.category,
                  height: spec.height,
                  width: spec.width,
                  perimeterMode: alloc.perimeterMode,
                  singleSize,
                  multiplier: alloc.multiplier,
                  unitCounts: initUnits,
                  publicCount: 0,
                  nonStandardCount: 0,
                  perFloorCount: 0,
                  floors: floorMult,
                  totalQty: 0,
                  totalMeasure: 0,
                  isPerMarkerOverride: isOverride,
                  floorGroupId: floorGroup?.id,
                  floorGroupLabel: floorGroup?.label,
                  _baseKey: baseKey,
                  _baseLabel: baseLabel,
                  _isStdRow: true,
                  _overrideMarkerIds: new Set<string>(),
                  _floorIds: new Set<string>(),
                  _floorNames: [],
                };
                rowMap.set(rowKey, row);
                if (!firstRowByBaseKey.has(baseKey)) {
                  firstRowByBaseKey.set(baseKey, row);
                }
              }
              recordFloor(row, floor);
              if (isOverride) {
                row._overrideMarkerIds.add(marker.id);
              }
              if (isPub) {
                row.publicCount += 1;
              } else {
                row.unitCounts[effUnit] = (row.unitCounts[effUnit] || 0) + 1;
              }
              row.perFloorCount += 1;
            } else {
              let row = firstRowByBaseKey.get(baseKey);
              if (!row) {
                const rowKey = isMultiStd ? `nonstd__${baseKey}` : baseKey;
                row = rowMap.get(rowKey);
                if (!row) {
                  const initUnits: Record<string, number> = {};
                  for (const u of residentialUnits) initUnits[u] = 0;
                  const baseLabel = entry?.label || spec.category;
                  row = {
                    key: rowKey,
                    code: normCode,
                    label: baseLabel,
                    category: spec.category,
                    height: spec.height,
                    width: spec.width,
                    perimeterMode: alloc.perimeterMode,
                    singleSize,
                    multiplier: alloc.multiplier,
                    unitCounts: initUnits,
                    publicCount: 0,
                    nonStandardCount: 0,
                    perFloorCount: 0,
                    floors: 0,
                    totalQty: 0,
                    totalMeasure: 0,
                    isPerMarkerOverride: isOverride,
                    floorGroupId: floorGroup?.id,
                    floorGroupLabel: floorGroup?.label,
                    _baseKey: baseKey,
                    _baseLabel: baseLabel,
                    _isStdRow: false,
                    _overrideMarkerIds: new Set<string>(),
                    _floorIds: new Set<string>(),
                    _floorNames: [],
                  };
                  rowMap.set(rowKey, row);
                }
              }
              recordFloor(row, floor);
              if (isOverride) {
                row._overrideMarkerIds.add(marker.id);
              }
              row.nonStandardCount += floorMult;
            }
          }
        }
      }

      // Smart merge: when multiple standard floors share the exact same per-floor unit/public distribution
      // for the same (code, floorGroup, category, size, formula, multiplier, override), collapse them into 1 row.
      const finalInternalRows: InternalAllocationRow[] = [];
      if (isMultiStd) {
        const mergedStdBySig = new Map<string, InternalAllocationRow>();
        for (const r of rowMap.values()) {
          if (!r._isStdRow) {
            finalInternalRows.push(r);
            continue;
          }
          const distSig = `${r.publicCount}|${residentialUnits.map((u) => r.unitCounts[u] || 0).join(',')}`;
          const mergeKey = `${r._baseKey}__${distSig}`;
          const existing = mergedStdBySig.get(mergeKey);
          if (!existing) {
            mergedStdBySig.set(mergeKey, {
              ...r,
              _overrideMarkerIds: new Set(r._overrideMarkerIds),
              _floorIds: new Set(r._floorIds),
              _floorNames: [...r._floorNames],
            });
            finalInternalRows.push(mergedStdBySig.get(mergeKey)!);
          } else {
            existing.floors += r.floors;
            existing.nonStandardCount += r.nonStandardCount;
            for (const mid of r._overrideMarkerIds) existing._overrideMarkerIds.add(mid);
            for (const fid of r._floorIds) existing._floorIds.add(fid);
            for (const fname of r._floorNames) {
              if (!existing._floorNames.includes(fname)) existing._floorNames.push(fname);
            }
            existing.label = existing._baseLabel;
          }
        }
      } else {
        for (const r of rowMap.values()) finalInternalRows.push(r);
      }

      // Count resulting rows per (code, floorGroupId) to flag genuine multi-floor splits clearly
      const splitCountByCodeGroup = new Map<string, number>();
      for (const r of finalInternalRows) {
        const gk = `${r.code}__${r.floorGroupId || ''}`;
        splitCountByCodeGroup.set(gk, (splitCountByCodeGroup.get(gk) || 0) + 1);
      }

      const cadRows: AllocationMatrixRow[] = finalInternalRows
        .map((r) => {
          const totalQty = r.perFloorCount * r.floors + r.nonStandardCount;
          const totalMeasure = roundTo(r.singleSize * r.multiplier * totalQty, 2);
          const gk = `${r.code}__${r.floorGroupId || ''}`;
          const isMultiFloorSplit =
            (splitCountByCodeGroup.get(gk) || 0) > 1 && r._floorNames.length > 0;
          return {
            key: r.key,
            code: r.code,
            label: r.label,
            category: r.category,
            height: r.height,
            width: r.width,
            perimeterMode: r.perimeterMode,
            singleSize: r.singleSize,
            multiplier: r.multiplier,
            unitCounts: r.unitCounts,
            publicCount: r.publicCount,
            nonStandardCount: r.nonStandardCount,
            perFloorCount: r.perFloorCount,
            floors: r.floors,
            totalQty,
            totalMeasure,
            isPerMarkerOverride: r.isPerMarkerOverride,
            floorGroupId: r.floorGroupId,
            floorGroupLabel: r.floorGroupLabel,
            floorIds: r._floorIds.size > 0 ? Array.from(r._floorIds) : undefined,
            floorNames: r._floorNames.length > 0 ? r._floorNames : undefined,
            isMultiFloorSplit,
            overrideMarkerIds:
              r._overrideMarkerIds.size > 0 ? Array.from(r._overrideMarkerIds) : undefined,
          };
        })
        .sort((a, b) => {
          const c = a.code.localeCompare(b.code, 'zh-Hant', { numeric: true });
          if (c !== 0) return c;
          const gCmp = (a.floorGroupLabel || '').localeCompare(b.floorGroupLabel || '', 'zh-Hant');
          if (gCmp !== 0) return gCmp;
          if (Boolean(a.isPerMarkerOverride) !== Boolean(b.isPerMarkerOverride)) {
            return a.isPerMarkerOverride ? 1 : -1;
          }
          const fnCmp = (a.floorNames?.[0] || '').localeCompare(b.floorNames?.[0] || '', 'zh-Hant', {
            numeric: true,
          });
          if (fnCmp !== 0) return fnCmp;
          return a.multiplier - b.multiplier;
        });

      const sheetTotalQty = cadRows.reduce((s, r) => s + r.totalQty, 0);
      const sheetTotalMeasure = roundTo(
        cadRows.reduce((s, r) => s + r.totalMeasure, 0),
        2
      );
      const mergedEq = mergedEquipmentByTarget.get(item.id) || [];
      const mergedEqSum = roundTo(mergedEq.reduce((s, r) => s + r.totalQty, 0), 2);

      let evaluated: ComputedBillingRow;
      if (item.manual_qty_override != null && Number.isFinite(item.manual_qty_override)) {
        evaluated = evaluateBillingItem(item, space_bases, formula_scope, metrics, matrix_rows);
      } else if (hasAnyAllocations || mergedEq.length > 0) {
        const lossFactor =
          Number.isFinite(item.loss_factor) && item.loss_factor > 0 ? item.loss_factor : 1;
        const combinedRaw = roundTo(sheetTotalMeasure + mergedEqSum, 2);
        const effectiveQty = roundTo(combinedRaw * lossFactor, 2);
        const amount = Math.round(effectiveQty * (item.unit_price || 0));
        evaluated = {
          id: item.id,
          name: item.name,
          category_group: item.category_group,
          kind: item.kind,
          unit: item.unit,
          formula: item.formula,
          raw_qty: combinedRaw,
          loss_factor: lossFactor,
          effective_qty: effectiveQty,
          unit_price: item.unit_price || 0,
          amount,
          responsibility: item.responsibility,
          note: item.note || '',
        };
      } else {
        evaluated = evaluateBillingItem(item, space_bases, formula_scope, metrics, matrix_rows);
      }

      billing_items.push(evaluated);
      item_sheets[item.id] = {
        itemId: item.id,
        itemName: item.name,
        unit: item.unit,
        isEquipment: false,
        residentialUnits,
        cadRows,
        ...(mergedEq.length > 0 ? { mergedEquipmentRows: mergedEq } : {}),
        totalQty: sheetTotalQty,
        totalMeasure: evaluated.raw_qty,
        lossFactor: evaluated.loss_factor,
        effectiveQty: evaluated.effective_qty,
        unitPrice: evaluated.unit_price,
        amount: evaluated.amount,
      };
    } else {
      let evaluated = evaluateBillingItem(item, space_bases, formula_scope, metrics, matrix_rows);
      const mergedEq = mergedEquipmentByTarget.get(item.id) || [];
      const mergedEqSum = roundTo(mergedEq.reduce((s, r) => s + r.totalQty, 0), 2);
      if (mergedEq.length > 0 && item.manual_qty_override == null) {
        const combinedRaw = roundTo(evaluated.raw_qty + mergedEqSum, 2);
        const effectiveQty = roundTo(combinedRaw * evaluated.loss_factor, 2);
        const amount = Math.round(effectiveQty * evaluated.unit_price);
        evaluated = {
          ...evaluated,
          raw_qty: combinedRaw,
          effective_qty: effectiveQty,
          amount,
        };
      }
      billing_items.push(evaluated);

      const unitCounts: Record<string, number> = {};
      for (const u of residentialUnits) unitCounts[u] = 0;

      let description = '手動指定數量';
      let perFloorCount = 0;
      let sheetFloors = standard_floors;
      const isMultiStdEquip = enabledStdFloors.length > 1;

      if (item.manual_qty_override != null) {
        description = '手動覆寫固定數量';
      } else if (item.kind === 'exhaust_hood' && item.exhaust_config) {
        const cfg = item.exhaust_config;
        const parts: string[] = [];
        if (cfg.toilet_exhaust) parts.push('廁所排氣');
        if (cfg.range_hood) parts.push('抽油煙機');
        if (cfg.water_heater) parts.push('熱水器強排');
        description = parts.length > 0 ? `排煙罩（${parts.join('＋')}）` : '排煙罩';
        for (const u of residentialUnits) {
          let cnt = 0;
          if (cfg.toilet_exhaust) cnt += space_bases.unit_bath_distribution[u] || 0;
          if (cfg.range_hood) cnt += 1;
          if (cfg.water_heater) cnt += 1;
          cnt += Number(cfg.per_unit_adjust?.[u] || 0);
          unitCounts[u] = Math.max(0, cnt);
          perFloorCount += unitCounts[u];
        }
      } else if (
        (item.kind === 'toilet_base' || item.kind === 'undermount_basin') &&
        item.sanitary_config
      ) {
        const cfg = item.sanitary_config;
        if (cfg.mode === 'all_dry') {
          if (isMultiStdEquip) {
            description = `全乾式（全部 ${standard_floors} 標準層浴廁加總）`;
            sheetFloors = 1;
            for (const u of residentialUnits) {
              unitCounts[u] = roundTo(unitBathTotals[u] || 0, 2);
              perFloorCount = roundTo(perFloorCount + unitCounts[u], 2);
            }
          } else {
            description = '全乾式（依各戶浴廁數）';
            for (const u of residentialUnits) {
              unitCounts[u] = space_bases.unit_bath_distribution[u] || 0;
              perFloorCount += unitCounts[u];
            }
          }
        } else if (cfg.mode === 'master_only') {
          if (isMultiStdEquip) {
            description = `僅主浴（全部 ${standard_floors} 標準層戶數加總）`;
            sheetFloors = 1;
            for (const u of residentialUnits) {
              unitCounts[u] = roundTo(unitPresenceTotals[u] || 0, 2);
              perFloorCount = roundTo(perFloorCount + unitCounts[u], 2);
            }
          } else {
            description = '僅主浴（每戶 1 座）';
            for (const u of residentialUnits) {
              unitCounts[u] = 1;
              perFloorCount += 1;
            }
          }
        } else if (cfg.mode === 'per_unit') {
          description = '各戶自訂數量';
          for (const u of residentialUnits) {
            unitCounts[u] = Number(cfg.per_unit_counts?.[u] || 0);
            perFloorCount += unitCounts[u];
          }
        } else {
          description = '手動輸入總數';
        }
      } else if (item.link_mode === 'per_bath') {
        const mult = item.base_multiplier ?? 1;
        if (isMultiStdEquip) {
          description =
            mult === 1
              ? `依總浴廁數自動連動（全部 ${standard_floors} 標準層加總）`
              : `依總浴廁數 × ${mult}（全部 ${standard_floors} 標準層加總）`;
          sheetFloors = 1;
          for (const u of residentialUnits) {
            unitCounts[u] = roundTo((unitBathTotals[u] || 0) * mult, 2);
            perFloorCount = roundTo(perFloorCount + unitCounts[u], 2);
          }
        } else {
          description = mult === 1 ? '依總浴廁數自動連動' : `依總浴廁數 × ${mult}`;
          for (const u of residentialUnits) {
            unitCounts[u] = roundTo((space_bases.unit_bath_distribution[u] || 0) * mult, 2);
            perFloorCount = roundTo(perFloorCount + unitCounts[u], 2);
          }
        }
      } else if (item.link_mode === 'per_kitchen') {
        const mult = item.base_multiplier ?? 1;
        if (isMultiStdEquip) {
          description =
            mult === 1
              ? `依總廚房數自動連動（全部 ${standard_floors} 標準層加總）`
              : `依總廚房數 × ${mult}（全部 ${standard_floors} 標準層加總）`;
          sheetFloors = 1;
          for (const u of residentialUnits) {
            unitCounts[u] = roundTo((unitPresenceTotals[u] || 0) * mult, 2);
            perFloorCount = roundTo(perFloorCount + unitCounts[u], 2);
          }
        } else {
          description = mult === 1 ? '依總廚房數自動連動（每戶 1 廚）' : `依總廚房數 × ${mult}`;
          for (const u of residentialUnits) {
            unitCounts[u] = mult;
            perFloorCount = roundTo(perFloorCount + mult, 2);
          }
        }
      } else if (item.link_mode === 'per_unit') {
        const mult = item.base_multiplier ?? 1;
        if (isMultiStdEquip) {
          description =
            mult === 1
              ? `依總戶數自動連動（全部 ${standard_floors} 標準層加總）`
              : `依總戶數 × ${mult}（全部 ${standard_floors} 標準層加總）`;
          sheetFloors = 1;
          for (const u of residentialUnits) {
            unitCounts[u] = roundTo((unitPresenceTotals[u] || 0) * mult, 2);
            perFloorCount = roundTo(perFloorCount + unitCounts[u], 2);
          }
        } else {
          description = mult === 1 ? '依總戶數自動連動' : `依總戶數 × ${mult}`;
          for (const u of residentialUnits) {
            unitCounts[u] = mult;
            perFloorCount = roundTo(perFloorCount + mult, 2);
          }
        }
      } else if (item.link_mode === 'per_floor' || item.link_mode === 'per_all_floors') {
        const delta = item.base_delta || 0;
        const mult = item.base_multiplier ?? 1;
        description =
          delta !== 0
            ? `依全案樓層數 (${formula_scope.total_floors} ${delta > 0 ? `+ ${delta}` : `- ${Math.abs(delta)}`}) × ${mult}`
            : `依全案樓層數 × ${mult}`;
      } else if (item.link_mode === 'per_std_floors') {
        const delta = item.base_delta || 0;
        const mult = item.base_multiplier ?? 1;
        description =
          delta !== 0
            ? `依標準層數 (${standard_floors} ${delta > 0 ? `+ ${delta}` : `- ${Math.abs(delta)}`}) × ${mult}`
            : `依標準層數 × ${mult}`;
      }

      const stdTotal = roundTo(perFloorCount * sheetFloors, 2);
      const nonStandardCount =
        perFloorCount > 0 ? roundTo(evaluated.raw_qty - stdTotal, 2) : evaluated.raw_qty;

      const equipmentRow: EquipmentMatrixRow = {
        name: item.name,
        description,
        unitCounts,
        publicCount: 0,
        nonStandardCount,
        perFloorCount,
        floors: sheetFloors,
        totalQty: evaluated.raw_qty,
        unit: item.unit,
      };

      item_sheets[item.id] = {
        itemId: item.id,
        itemName: item.name,
        unit: item.unit,
        isEquipment: true,
        residentialUnits,
        cadRows: [],
        equipmentRow,
        ...(mergedEq.length > 0 ? { mergedEquipmentRows: mergedEq } : {}),
        totalQty: evaluated.raw_qty,
        totalMeasure: evaluated.raw_qty,
        lossFactor: evaluated.loss_factor,
        effectiveQty: evaluated.effective_qty,
        unitPrice: evaluated.unit_price,
        amount: evaluated.amount,
      };
    }
  }

  // [Y5] Collect unmounted active CAD codes (codes with activeQty > 0 but 0 billed qty in enabled item_sheets)
  const billedMeasureByCode = new Map<string, number>();
  for (const sheet of Object.values(item_sheets)) {
    if (sheet.isEquipment) continue;
    for (const r of sheet.cadRows) {
      billedMeasureByCode.set(r.code, roundTo((billedMeasureByCode.get(r.code) || 0) + r.totalMeasure, 2));
    }
  }
  const hiddenCodesSet = new Set(
    (state.hidden_schedule_codes || []).map((c) => normalizeCode(c) || c)
  );
  const activeQtyByCode = new Map<
    string,
    { qty: number; category: DoorCategory; hasAnyAllocs: boolean; hasEmptyOv: boolean }
  >();
  for (const floor of activeFloors) {
    const floorMult = getEffectiveFloorMult(floor);
    if (floorMult <= 0) continue;
    for (const marker of floor.markers) {
      if (marker.ignored) continue;
      const normCode = normalizeCode(marker.code) || marker.code;
      if (hiddenCodesSet.has(normCode)) continue;
      const { allocations, isOverride } = getEffectiveMarkerAllocations(
        marker,
        state.schedule_dict,
        floor.id
      );
      const spec = getEffectiveMarkerSchedule(marker, state.schedule_dict, floor.id);
      const prev = activeQtyByCode.get(normCode) || {
        qty: 0,
        category: spec.category,
        hasAnyAllocs: false,
        hasEmptyOv: false,
      };
      prev.qty += floorMult;
      if (allocations.length > 0) prev.hasAnyAllocs = true;
      if (isOverride && allocations.length === 0) prev.hasEmptyOv = true;
      activeQtyByCode.set(normCode, prev);
    }
  }
  const unmounted_cad_codes: UnmountedCadCodeWarning[] = [];
  for (const [code, info] of activeQtyByCode.entries()) {
    if ((billedMeasureByCode.get(code) || 0) > 0) continue;
    const reason: UnmountedCadCodeWarning['reason'] = info.hasEmptyOv
      ? 'overridden_empty'
      : info.hasAnyAllocs
        ? 'disabled_only'
        : 'no_allocations';
    unmounted_cad_codes.push({
      code,
      category: info.category,
      activeQty: info.qty,
      reason,
    });
  }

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
    item_sheets,
    summary,
    formula_scope,
    ...(cad_unit_mismatches.length > 0 ? { cad_unit_mismatches } : {}),
    ...(cad_non_cad_target_warnings.length > 0 ? { cad_non_cad_target_warnings } : {}),
    ...(multi_target_merge_warnings.length > 0 ? { multi_target_merge_warnings } : {}),
    ...(unmounted_equipment_warnings.length > 0 ? { unmounted_equipment_warnings } : {}),
    ...(unmounted_cad_codes.length > 0 ? { unmounted_cad_codes } : {}),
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

export function computeDoorLinkStats(
  item: Pick<BillingItemConfig, 'link_mode' | 'link_door_code' | 'link_door_category'>,
  matrixRows?: MatrixRow[]
): {
  totalQty: number;
  sumWidth: number;
  uniqueWidths: number[];
  label: string;
} {
  const rows = matrixRows || [];
  let matched: MatrixRow[] = [];
  let label = '';

  if (item.link_mode === 'by_door_code') {
    const target = normalizeCode(item.link_door_code);
    label = (item.link_door_code || '').trim() || '未選編號';
    if (target) {
      matched = rows.filter((r) => normalizeCode(r.code) === target);
    }
  } else if (item.link_mode === 'by_door_category') {
    label = item.link_door_category || '未選分類';
    if (item.link_door_category) {
      matched = rows.filter((r) => r.category === item.link_door_category);
    }
  }

  let totalQty = 0;
  let sumWidth = 0;
  const widthSet = new Set<number>();
  for (const r of matched) {
    totalQty += r.total_qty;
    sumWidth += r.width * r.total_qty;
    widthSet.add(roundTo(r.width, 2));
  }
  return {
    totalQty: roundTo(totalQty, 2),
    sumWidth: roundTo(sumWidth, 3),
    uniqueWidths: Array.from(widthSet).sort((a, b) => a - b),
    label,
  };
}

/** Returns trimmed custom note for Step 5 equipment, ignoring empty/legacy placeholder text. */
export function getCustomEquipmentNote(note?: string): string {
  const trimmed = (note ?? '').trim();
  if (!trimmed || trimmed === '自訂設備品項') return '';
  return trimmed;
}

/** Evaluates a pure arithmetic expression supporting digits, parentheses, and + - * / (incl. full-width symbols). */
export function evaluateManualFormula(expr: string): {
  value: number | null;
  error?: string;
  normalized: string;
} {
  const raw = (expr ?? '').trim();
  if (!raw) return { value: 0, normalized: '' };

  const normalized = raw
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/＋/g, '+')
    .replace(/[－—–]/g, '-')
    .replace(/[×✕✖＊xX]/g, '*')
    .replace(/[÷／]/g, '/')
    .replace(/[．。]/g, '.')
    .replace(/,/g, '')
    .trim();

  if (!normalized) return { value: 0, normalized: '' };

  if (!/^[0-9+\-*/().\s]+$/.test(normalized)) {
    return {
      value: null,
      error: '僅支援數字、括號 ( ) 與 + - * /',
      normalized,
    };
  }

  try {
    const val = evaluate(normalized);
    const num = typeof val === 'number' ? val : Number(val);
    if (!Number.isFinite(num)) {
      return { value: null, error: '公式結果非有效數值', normalized };
    }
    return { value: Math.max(0, roundTo(num, 2)), normalized };
  } catch {
    return { value: null, error: '公式語法尚未完成或有誤', normalized };
  }
}

export function describeEquipmentFormula(
  item: BillingItemConfig,
  bases: ComputedSpaceBases,
  scope: Record<string, number>,
  matrixRows?: MatrixRow[]
): string {
  if (item.manual_qty_override != null && Number.isFinite(item.manual_qty_override)) {
    return `手動覆寫 ${item.manual_qty_override}`;
  }
  if (item.kind === 'exhaust_hood' && item.exhaust_config) {
    const parts: string[] = [];
    if (item.exhaust_config.toilet_exhaust) parts.push('廁所排氣');
    if (item.exhaust_config.range_hood) parts.push('抽油煙機');
    if (item.exhaust_config.water_heater) parts.push('熱水器強排');
    return parts.length > 0 ? `排煙罩（${parts.join('＋')}）` : '排煙罩';
  }
  if (
    (item.kind === 'toilet_base' || item.kind === 'undermount_basin') &&
    item.sanitary_config
  ) {
    const m = item.sanitary_config.mode;
    return m === 'all_dry'
      ? `總浴廁 ${bases.total_baths}`
      : m === 'master_only'
        ? `總戶數 ${bases.total_units}`
        : m === 'per_unit'
          ? '各戶自訂'
          : `手動固定 ${item.sanitary_config.manual_qty ?? 0}`;
  }
  const mode = item.link_mode || 'manual';
  if (mode === 'manual') {
    const f = item.manual_formula?.trim();
    return f ? f : `手動固定 ${item.manual_qty ?? 0}`;
  }
  if (mode === 'formula') {
    return item.formula || '自訂公式';
  }
  if (mode === 'by_door_code' || mode === 'by_door_category') {
    const stats = computeDoorLinkStats(item, matrixRows);
    const mult = item.base_multiplier ?? 1;
    if (item.link_door_metric === 'width') {
      const depth = Number.isFinite(item.door_extra_depth) ? (item.door_extra_depth as number) : 0;
      const widthText = stats.uniqueWidths.length === 1 ? `寬${stats.uniqueWidths[0]}` : '門寬';
      const depthExpr =
        depth !== 0
          ? `(${widthText}${depth > 0 ? `+深${depth}` : `-深${Math.abs(depth)}`})`
          : widthText;
      return `${stats.label} ${stats.totalQty}樘 · ${depthExpr}${mult !== 1 ? `×${mult}` : ''}`;
    }
    const delta = Number.isFinite(item.base_delta) ? (item.base_delta as number) : 0;
    if (delta !== 0) {
      const signStr = delta > 0 ? `+ ${delta}` : `- ${Math.abs(delta)}`;
      return mult !== 1
        ? `(${stats.label} ${stats.totalQty}樘 ${signStr}) × ${mult}`
        : `${stats.label} ${stats.totalQty}樘 ${signStr}`;
    }
    return mult !== 1
      ? `${stats.label} ${stats.totalQty}樘 × ${mult}`
      : `${stats.label} ${stats.totalQty}樘`;
  }

  let baseLabel = '總浴廁';
  let baseVal = bases.total_baths;
  if (mode === 'per_unit') {
    baseLabel = '總戶數';
    baseVal = bases.total_units;
  } else if (mode === 'per_kitchen') {
    baseLabel = '總廚房';
    baseVal = bases.total_kitchens;
  } else if (mode === 'per_all_floors' || mode === 'per_floor') {
    baseLabel = '全案樓層';
    baseVal = scope.total_floors ?? 0;
  } else if (mode === 'per_std_floors') {
    baseLabel = '標準層';
    baseVal = bases.standard_floors;
  }

  const delta = Number.isFinite(item.base_delta) ? (item.base_delta as number) : 0;
  const mult = item.base_multiplier ?? 1;
  if (delta !== 0) {
    const signStr = delta > 0 ? `+ ${delta}` : `- ${Math.abs(delta)}`;
    return mult !== 1
      ? `(${baseLabel} ${baseVal} ${signStr}) × ${mult}`
      : `${baseLabel} ${baseVal} ${signStr}`;
  }
  return mult !== 1 ? `${baseLabel} ${baseVal} × ${mult}` : `${baseLabel} ${baseVal}`;
}

export function evaluateBillingItem(
  item: BillingItemConfig,
  bases: ComputedSpaceBases,
  scope: Record<string, number>,
  cadMetrics?: ComputedCadMetrics,
  matrixRows?: MatrixRow[]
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
    const delta = Number.isFinite(item.base_delta) ? (item.base_delta as number) : 0;
    switch (item.link_mode) {
      case 'per_unit':
        rawQty = Math.max(0, bases.total_units + delta) * mult;
        break;
      case 'per_bath':
        rawQty = Math.max(0, bases.total_baths + delta) * mult;
        break;
      case 'per_kitchen':
        rawQty = Math.max(0, bases.total_kitchens + delta) * mult;
        break;
      case 'per_floor':
      case 'per_all_floors':
        rawQty = Math.max(0, (scope.total_floors ?? 0) + delta) * mult;
        break;
      case 'per_std_floors':
        rawQty = Math.max(0, bases.standard_floors + delta) * mult;
        break;
      case 'by_door_code':
      case 'by_door_category': {
        const stats = computeDoorLinkStats(item, matrixRows);
        if (item.link_door_metric === 'width') {
          const depth = Number.isFinite(item.door_extra_depth)
            ? (item.door_extra_depth as number)
            : 0;
          rawQty = Math.max(0, stats.sumWidth + depth * stats.totalQty) * mult;
        } else {
          rawQty = Math.max(0, stats.totalQty + delta) * mult;
        }
        break;
      }
      case 'manual':
      default: {
        if (item.manual_formula && item.manual_formula.trim()) {
          const parsed = evaluateManualFormula(item.manual_formula);
          if (parsed.value != null) {
            rawQty = parsed.value;
          } else {
            formulaError = parsed.error;
            rawQty = Math.max(0, item.manual_qty ?? 0);
          }
        } else {
          rawQty = Math.max(0, item.manual_qty ?? 0);
        }
        break;
      }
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
