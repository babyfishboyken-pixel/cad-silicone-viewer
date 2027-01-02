import type { WorkspaceTabId } from '../components/WorkflowStepperBar';
import {
  DEFAULT_DOOR_CATEGORIES,
  type AiPreReviewCandidateOption,
  type AiPreReviewPendingItem,
  type BillingItemConfig,
  type BlockLinkMode,
  type ComputedProjectResult,
  type DoorCategory,
  type FloorPlanData,
  type WorkspaceState,
} from '../types/project';
import { calculateProject } from './calcEngine';
import { findScheduleEntry, normalizeCode } from './codeUtils';
import { getStandardFloors, withSyncedFloors } from './floorHelpers';
import {
  buildDefaultAllocationsForCategory,
  isScheduleEntryWetZone,
} from './quoteAllocations';

export interface StepJumpTarget {
  tab: WorkspaceTabId;
  stepNum: number;
  label: string;
  shortLabel: string;
}

export interface DuplicateMarkerInfo {
  isDuplicateWarning: boolean;
  markerIds: string[];
  code: string | null;
}

const STEP_META: Record<WorkspaceTabId, StepJumpTarget> = {
  floor_setup: {
    tab: 'floor_setup',
    stepNum: 1,
    label: '前往步驟 1：設定樓層',
    shortLabel: '步驟 1',
  },
  map: {
    tab: 'map',
    stepNum: 2,
    label: '前往步驟 2：標準層圖面',
    shortLabel: '步驟 2',
  },
  floors: {
    tab: 'floors',
    stepNum: 3,
    label: '前往步驟 3：各層檢視',
    shortLabel: '步驟 3',
  },
  schedule: {
    tab: 'schedule',
    stepNum: 4,
    label: '前往步驟 4：門窗尺寸與分類',
    shortLabel: '步驟 4',
  },
  equipment: {
    tab: 'equipment',
    stepNum: 5,
    label: '前往步驟 5：設備與空間基數',
    shortLabel: '步驟 5',
  },
  billing: {
    tab: 'billing',
    stepNum: 6,
    label: '前往步驟 6：報價總表',
    shortLabel: '步驟 6',
  },
};

export function getStepTargetForPendingItem(
  item: Pick<
    AiPreReviewPendingItem,
    'scope' | 'field' | 'floor_id' | 'target_label' | 'group_label' | 'reason'
  >,
  floors: FloorPlanData[]
): StepJumpTarget {
  const combinedText = `${item.group_label || ''} ${item.target_label || ''} ${item.reason || ''}`;

  if (item.scope === 'schedule') return STEP_META.schedule;
  if (item.scope === 'equipment') return STEP_META.equipment;
  if (item.scope === 'billing') return STEP_META.billing;
  if (item.scope === 'project') return STEP_META.floor_setup;

  if (item.scope === 'floor') {
    if (item.field === 'note' && item.floor_id) {
      const fl = floors.find((f) => f.id === item.floor_id);
      if (fl?.is_standard) return STEP_META.map;
      return STEP_META.floors;
    }
    return STEP_META.floor_setup;
  }

  if (
    item.scope === 'unit_zones' ||
    item.scope === 'bathrooms' ||
    item.scope === 'marker' ||
    item.scope === 'marker_addition'
  ) {
    if (item.floor_id) {
      const fl = floors.find((f) => f.id === item.floor_id);
      if (fl?.is_standard) return STEP_META.map;
    }
    return STEP_META.floors;
  }

  if (/步驟\s*6|報價/.test(combinedText)) return STEP_META.billing;
  if (/步驟\s*5|設備|空間基數|浴廁基數|馬桶|臉盆|排煙/.test(combinedText)) return STEP_META.equipment;
  if (/步驟\s*4|門窗表|門窗詳圖|分類/.test(combinedText)) return STEP_META.schedule;
  if (/步驟\s*3|非標準層|地下室/.test(combinedText)) return STEP_META.floors;
  if (/步驟\s*2|標準層圖/.test(combinedText)) return STEP_META.map;
  return STEP_META.floor_setup;
}

/**
 * Extracts clickable candidate options for conflict items (e.g. D16 cross-floor category conflict).
 * 1. Uses explicit `item.candidate_options` or `item.extra_meta.candidate_options` if provided.
 * 2. Otherwise, for schedule category/note conflict items, scans `suggested_value` and `current_value`
 *    against known door categories so existing `ai_adjustments.json` reports immediately gain 1-click buttons.
 */
export function extractCandidateOptions(
  item: AiPreReviewPendingItem,
  allCategories?: string[]
): AiPreReviewCandidateOption[] {
  const rawExplicit =
    item.candidate_options ??
    (Array.isArray(item.extra_meta?.candidate_options)
      ? (item.extra_meta?.candidate_options as unknown[])
      : undefined);

  if (Array.isArray(rawExplicit) && rawExplicit.length > 0) {
    const parsed: AiPreReviewCandidateOption[] = [];
    for (const opt of rawExplicit) {
      if (typeof opt === 'string' && opt.trim()) {
        parsed.push({
          label: opt.trim(),
          value: opt.trim(),
          field: item.scope === 'schedule' ? 'category' : item.field,
        });
      } else if (opt && typeof opt === 'object' && !Array.isArray(opt)) {
        const o = opt as Record<string, unknown>;
        const val = o.value ?? o.label;
        const lbl = String(o.label ?? o.value ?? '').trim();
        if (lbl) {
          parsed.push({
            label: lbl,
            value: val,
            field:
              typeof o.field === 'string'
                ? o.field
                : item.scope === 'schedule'
                  ? 'category'
                  : item.field,
            description: typeof o.description === 'string' ? o.description : undefined,
          });
        }
      }
    }
    if (parsed.length > 0) return parsed;
  }

  // Smart fallback for schedule category conflicts (e.g. D16 34F vs 35F)
  if (
    item.scope === 'schedule' &&
    item.target_id &&
    (item.field === 'note' || item.field === 'category')
  ) {
    const catalog = Array.from(
      new Set([...(allCategories || []), ...DEFAULT_DOOR_CATEGORIES])
    ).sort((a, b) => b.length - a.length);

    const suggestedText = typeof item.suggested_value === 'string' ? item.suggested_value : '';
    const currentText = typeof item.current_value === 'string' ? item.current_value : '';
    const reasonOnlyText = item.reason || '';
    const reasonText = `${item.target_label || ''} ${reasonOnlyText}`;

    const looksLikeCategoryConflict =
      item.field === 'category' ||
      /分類|衝突|拍板|歸屬/.test(`${suggestedText} ${currentText} ${reasonText}`);

    if (!looksLikeCategoryConflict) return [];

    const orderedMatches: Array<{ cat: string; pos: number; priority: number }> = [];
    const seen = new Set<string>();

    const scanText = (text: string, priority: number) => {
      const localMatches: Array<{ cat: string; pos: number; priority: number }> = [];
      for (const cat of catalog) {
        if (seen.has(cat)) continue;
        const idx = text.indexOf(cat);
        if (idx >= 0) {
          seen.add(cat);
          localMatches.push({ cat, pos: idx, priority });
        }
      }
      localMatches.sort((a, b) => a.pos - b.pos);
      orderedMatches.push(...localMatches);
    };

    // Priority: 1. suggested_value, 2. reason (e.g. D15/D15A "請確認歸類「鐵製門窗」或「廁所木門」"), 3. current_value
    scanText(suggestedText, 0);
    scanText(reasonOnlyText, 1);
    scanText(currentText, 2);

    const finalCats = orderedMatches.map((m) => m.cat);
    if (finalCats.length >= 2) {
      return finalCats.map((cat) => ({
        label: cat,
        value: cat,
        field: 'category',
      }));
    }
  }

  return [];
}

/**
 * Detects duplicate-marker review items (e.g. B3F D1C item-409 & item-3068)
 * and extracts referenced marker IDs + door/window code for guided 2D inspection.
 */
export function detectDuplicateMarkerWarning(item: AiPreReviewPendingItem): DuplicateMarkerInfo {
  const extraIds = Array.isArray(item.extra_meta?.duplicate_marker_ids)
    ? item.extra_meta.duplicate_marker_ids.map((x) => String(x)).filter(Boolean)
    : [];

  const text = [
    item.target_label || '',
    typeof item.current_value === 'string' ? item.current_value : '',
    typeof item.suggested_value === 'string' ? item.suggested_value : '',
    item.reason || '',
  ].join(' ');

  const isDuplicateWarning =
    item.extra_meta?.warning_kind === 'duplicate_marker' ||
    extraIds.length >= 2 ||
    /雙門|重複點位|誤多抓|多出\s*\d+\s*樘|重疊.*標點/.test(text);

  if (!isDuplicateWarning) {
    return { isDuplicateWarning: false, markerIds: [], code: null };
  }

  const regexIds = Array.from(new Set(text.match(/\bitem-\d+\b/gi) || []));
  const markerIds = extraIds.length > 0 ? extraIds : regexIds;

  let code: string | null = null;
  if (item.target_id && /^[A-Za-z]{1,3}\d+[A-Za-z0-9]*$/.test(item.target_id.trim())) {
    code = item.target_id.trim().toUpperCase();
  } else {
    const codeMatch = (item.target_label || '').match(/\b([DWFS][A-Z]?\d+[A-Z0-9]*)\b/i);
    if (codeMatch) {
      code = codeMatch[1].toUpperCase();
    }
  }

  return {
    isDuplicateWarning: true,
    markerIds,
    code,
  };
}

export function getHumanFieldLabel(
  scope: string,
  field: string,
  opts?: { hasCandidates?: boolean; isDuplicateWarning?: boolean }
): string {
  if (opts?.hasCandidates) return '分類衝突待拍板';
  if (opts?.isDuplicateWarning) return '重複點位核對';

  const map: Record<string, string> = {
    is_standard: '樓層角色',
    is_sub_standard: '次標準層',
    is_duplicate_standard: '重複標準層',
    enabled: '樓層啟用',
    name: '樓層命名',
    multiplier: '樓層倍率',
    floor_order: '樓層排序',
    dimensions: '門窗尺寸',
    width: '門窗寬度',
    height: '門窗高度',
    category: '門窗分類',
    need_interior_caulk: '室內填縫',
    hidden: '隱藏編號',
    override_category: '單點分類',
    override_unit: '單點戶別',
    ignored: '排除點位',
    unit_zones: '戶別分區',
    zones: '戶別分區',
    bathrooms: '浴廁標記',
    bath_count_override: '浴廁數覆寫',
    bath_parity: '浴廁核對',
    total_units: '總戶數基數',
    total_kitchens: '總廚房數基數',
    total_baths: '總浴廁數基數',
    standard_floors: '標準層數',
    units_per_floor: '單層戶數',
    manual_qty: '手動數量',
    manual_qty_override: '手動覆寫數量',
    base_multiplier: '計算倍數',
    base_delta: '增減調整',
    link_mode: '數量連動方式',
    link_door_code: '連動門窗編號',
    link_door_category: '連動門窗分類',
    link_door_metric: '門窗計算基準',
    door_extra_depth: '門檻深度',
    equipment_mode: '計價合併方式',
    target_billing_item_ids: '合併目標請款項',
    loss_factor: '損耗率',
    responsibility: '責任歸屬',
    source_keys: '算量來源',
    exhaust_config: '排煙罩設定',
    sanitary_config: '衛浴設備設定',
    note: '人工核對提醒',
  };

  if (map[field]) return map[field];
  if (scope === 'marker_addition') return '補建標點';
  if (scope === 'equipment') return '設備設定';
  if (scope === 'billing') return '報價稽核';
  return field;
}

export function getHighlightCodeForItem(item: AiPreReviewPendingItem): string | null {
  if (item.scope === 'schedule' && item.target_id) {
    return item.target_id.trim();
  }
  const dup = detectDuplicateMarkerWarning(item);
  if (dup.code) return dup.code;
  const m = (item.target_label || '').match(/\b([DWFS][A-Z]?\d+[A-Z0-9]*)\b/i);
  return m ? m[1].toUpperCase() : null;
}

// =========================================================================
// Impact Scope & Pure-Memory Amount Delta Simulation (NO calcEngine changes)
// =========================================================================

export function formatSignedCurrency(delta: number | null | undefined): string | null {
  if (delta == null || !Number.isFinite(delta)) return null;
  const rounded = Math.round(delta);
  if (rounded === 0) return '$0';
  return rounded > 0
    ? `+$${rounded.toLocaleString('zh-TW')}`
    : `-$${Math.abs(rounded).toLocaleString('zh-TW')}`;
}

export function simulateWorkspaceDeltaAmount(
  baseWs: WorkspaceState,
  baseSelfTotal: number,
  mutator: (ws: WorkspaceState) => WorkspaceState
): number | null {
  try {
    const nextWs = mutator(baseWs);
    const nextComputed = calculateProject(nextWs);
    return Math.round(nextComputed.summary.self_total - baseSelfTotal);
  } catch {
    return null;
  }
}

export function getEffectiveFloorMultiplier(
  floor: FloorPlanData,
  workspace: WorkspaceState,
  computed: ComputedProjectResult
): number {
  if (!floor.enabled) return 0;
  if (floor.is_standard) {
    const enabledStds = getStandardFloors(workspace).filter((f) => f.enabled);
    return enabledStds.length === 1
      ? computed.space_bases.standard_floors
      : Math.max(0, floor.multiplier);
  }
  return Math.max(0, floor.multiplier);
}

export function countCodeMarkersAcrossEnabledFloors(
  code: string,
  workspace: WorkspaceState,
  computed: ComputedProjectResult
): { count: number; floorCount: number } {
  const norm = normalizeCode(code);
  if (!norm) return { count: 0, floorCount: 0 };
  const allFloors = [...getStandardFloors(workspace), ...workspace.non_standard_floors];
  let count = 0;
  let floorCount = 0;
  for (const fl of allFloors) {
    const mult = getEffectiveFloorMultiplier(fl, workspace, computed);
    if (mult <= 0) continue;
    let onFloor = 0;
    for (const m of fl.markers) {
      if (!m.ignored && normalizeCode(m.code) === norm) {
        onFloor += 1;
      }
    }
    if (onFloor > 0) {
      count += onFloor * mult;
      floorCount += mult;
    }
  }
  return { count, floorCount };
}

export function computePendingItemImpactLabel(
  item: AiPreReviewPendingItem,
  workspace: WorkspaceState,
  computed: ComputedProjectResult
): string | null {
  const allFloors = [...getStandardFloors(workspace), ...workspace.non_standard_floors];

  if (item.scope === 'schedule' && item.target_id) {
    const { count, floorCount } = countCodeMarkersAcrossEnabledFloors(
      item.target_id,
      workspace,
      computed
    );
    if (count > 0) return `影響 ${count} 樘・${floorCount} 層`;
  }

  const dup = detectDuplicateMarkerWarning(item);
  if (dup.isDuplicateWarning && dup.code) {
    const { count, floorCount } = countCodeMarkersAcrossEnabledFloors(
      dup.code,
      workspace,
      computed
    );
    if (item.floor_id) {
      const fl = allFloors.find((f) => f.id === item.floor_id);
      if (fl) {
        const onFl = fl.markers.filter(
          (m) => !m.ignored && normalizeCode(m.code) === normalizeCode(dup.code!)
        ).length;
        return `${fl.name} ${onFl} 樘（全案 ${count} 樘・${floorCount} 層）`;
      }
    }
    if (count > 0) return `影響 ${count} 樘・${floorCount} 層`;
  }

  if (item.floor_id && (item.scope === 'floor' || item.scope === 'unit_zones' || item.scope === 'bathrooms')) {
    const fl = allFloors.find((f) => f.id === item.floor_id);
    if (fl) {
      if (item.scope === 'bathrooms' && Array.isArray(item.suggested_value)) {
        return `影響 ${item.suggested_value.length} 間浴廁（${fl.name}）`;
      }
      const mult = Math.max(1, fl.multiplier || 1);
      const activeMarkers = fl.markers.filter((m) => !m.ignored).length;
      if (activeMarkers > 0) {
        return mult > 1
          ? `影響 ${activeMarkers * mult} 樘（${fl.name} ×${mult}層）`
          : `影響 ${activeMarkers} 樘（${fl.name}）`;
      }
    }
  }

  if (item.scope === 'equipment' && item.target_id === 'space_base_overrides') {
    const cur = item.current_value ?? computed.space_bases.auto_values?.[item.field as keyof ComputedProjectResult['space_bases']['auto_values']];
    if (item.suggested_value != null) {
      return `基數：${cur ?? '自動'} → ${String(item.suggested_value)}`;
    }
  }

  return null;
}

export function simulateCandidateCategoryDelta(
  code: string,
  category: string,
  workspace: WorkspaceState,
  computed: ComputedProjectResult
): number | null {
  const norm = normalizeCode(code);
  if (!norm) return null;
  return simulateWorkspaceDeltaAmount(workspace, computed.summary.self_total, (ws) => {
    const found = findScheduleEntry(ws.schedule_dict, code);
    if (!found) return ws;
    const nextCat = category as DoorCategory;
    const rebuilt = buildDefaultAllocationsForCategory(nextCat, ws.billing_items, {
      isWetZone: isScheduleEntryWetZone(found.entry),
      codePrefix: `sim_${found.key}`,
    });
    const nextFloorGroups =
      Array.isArray(found.entry.floorGroups) && found.entry.floorGroups.length >= 2
        ? found.entry.floorGroups.map((g) => ({
            ...g,
            category: nextCat,
            quoteAllocations: buildDefaultAllocationsForCategory(nextCat, ws.billing_items, {
              isWetZone: isScheduleEntryWetZone({ ...found.entry, category: nextCat }),
              codePrefix: `sim_${found.key}_${g.id}`,
            }),
          }))
        : found.entry.floorGroups;
    const clearOv = (fl: FloorPlanData): FloorPlanData => ({
      ...fl,
      markers: fl.markers.map((m) => {
        if (normalizeCode(m.code) !== norm) return m;
        if (m.override_category === undefined && m.override_quote_allocations === undefined) {
          return m;
        }
        const copy = { ...m };
        delete copy.override_category;
        delete copy.override_quote_allocations;
        return copy;
      }),
    });
    return withSyncedFloors(
      {
        ...ws,
        schedule_dict: {
          ...ws.schedule_dict,
          [found.key]: {
            ...found.entry,
            category: nextCat,
            quoteAllocations: rebuilt,
            ...(nextFloorGroups ? { floorGroups: nextFloorGroups } : {}),
          },
        },
      },
      getStandardFloors(ws).map(clearOv),
      ws.non_standard_floors.map(clearOv)
    );
  });
}

export function simulatePendingItemDelta(
  item: AiPreReviewPendingItem,
  workspace: WorkspaceState,
  computed: ComputedProjectResult
): number | null {
  const baseTotal = computed.summary.self_total;

  if (item.scope === 'floor' && item.floor_id) {
    if (item.field === 'is_standard') {
      return simulateWorkspaceDeltaAmount(workspace, baseTotal, (ws) => {
        const stdFls = getStandardFloors(ws);
        const nonStdFls = ws.non_standard_floors;
        const target =
          stdFls.find((f) => f.id === item.floor_id) ??
          nonStdFls.find((f) => f.id === item.floor_id);
        if (!target) return ws;
        const wantStd = Boolean(item.suggested_value);
        const updated: FloorPlanData = { ...target, is_standard: wantStd };
        if (wantStd) {
          return withSyncedFloors(
            ws,
            stdFls.some((f) => f.id === item.floor_id)
              ? stdFls.map((f) => (f.id === item.floor_id ? updated : f))
              : [...stdFls, updated],
            nonStdFls.filter((f) => f.id !== item.floor_id)
          );
        }
        return withSyncedFloors(
          ws,
          stdFls.filter((f) => f.id !== item.floor_id),
          nonStdFls.some((f) => f.id === item.floor_id)
            ? nonStdFls.map((f) => (f.id === item.floor_id ? updated : f))
            : [updated, ...nonStdFls]
        );
      });
    }
    if (
      item.field === 'enabled' ||
      item.field === 'multiplier' ||
      item.field === 'bath_count_override'
    ) {
      return simulateWorkspaceDeltaAmount(workspace, baseTotal, (ws) => {
        const patch = (fl: FloorPlanData): FloorPlanData =>
          fl.id === item.floor_id ? { ...fl, [item.field]: item.suggested_value } : fl;
        return withSyncedFloors(
          ws,
          getStandardFloors(ws).map(patch),
          ws.non_standard_floors.map(patch)
        );
      });
    }
  }

  if (item.scope === 'bathrooms' && item.floor_id && Array.isArray(item.suggested_value)) {
    return simulateWorkspaceDeltaAmount(workspace, baseTotal, (ws) => {
      const patch = (fl: FloorPlanData): FloorPlanData =>
        fl.id === item.floor_id
          ? { ...fl, bathrooms: item.suggested_value as FloorPlanData['bathrooms'] }
          : fl;
      return withSyncedFloors(
        ws,
        getStandardFloors(ws).map(patch),
        ws.non_standard_floors.map(patch)
      );
    });
  }

  if (item.scope === 'schedule' && item.target_id) {
    const found = findScheduleEntry(workspace.schedule_dict, item.target_id);
    if (!found) return null;
    if (item.field === 'category') {
      return simulateCandidateCategoryDelta(
        item.target_id,
        String(item.suggested_value),
        workspace,
        computed
      );
    }
    if (
      item.field === 'dimensions' &&
      item.suggested_value &&
      typeof item.suggested_value === 'object'
    ) {
      const dv = item.suggested_value as Record<string, unknown>;
      const nw = Number(dv.width ?? dv.width_m ?? found.entry.width);
      const nh = Number(dv.height ?? dv.height_m ?? found.entry.height);
      return simulateWorkspaceDeltaAmount(workspace, baseTotal, (ws) => ({
        ...ws,
        schedule_dict: {
          ...ws.schedule_dict,
          [found.key]: { ...found.entry, width: nw, height: nh },
        },
      }));
    }
    if (item.field === 'width' || item.field === 'height') {
      const numVal = Number(item.suggested_value);
      return simulateWorkspaceDeltaAmount(workspace, baseTotal, (ws) => ({
        ...ws,
        schedule_dict: {
          ...ws.schedule_dict,
          [found.key]: { ...found.entry, [item.field]: numVal },
        },
      }));
    }
    if (item.field === 'need_interior_caulk') {
      return simulateWorkspaceDeltaAmount(workspace, baseTotal, (ws) => ({
        ...ws,
        schedule_dict: {
          ...ws.schedule_dict,
          [found.key]: { ...found.entry, need_interior_caulk: Boolean(item.suggested_value) },
        },
      }));
    }
  }

  if (item.scope === 'equipment') {
    if (
      item.target_id === 'space_base_overrides' ||
      item.extra_meta?.target === 'space_base_overrides'
    ) {
      return simulateWorkspaceDeltaAmount(workspace, baseTotal, (ws) => ({
        ...ws,
        space_base_overrides: {
          ...ws.space_base_overrides,
          [item.field]: item.suggested_value,
        },
      }));
    }
    if (item.target_id) {
      return simulateWorkspaceDeltaAmount(workspace, baseTotal, (ws) => ({
        ...ws,
        billing_items: ws.billing_items.map((bi) =>
          bi.id === item.target_id ? { ...bi, [item.field]: item.suggested_value } : bi
        ),
      }));
    }
  }

  if (item.scope === 'marker' && item.floor_id && item.target_id) {
    if (item.field === 'ignored') {
      return simulateWorkspaceDeltaAmount(workspace, baseTotal, (ws) => {
        const patch = (fl: FloorPlanData): FloorPlanData =>
          fl.id !== item.floor_id
            ? fl
            : {
                ...fl,
                markers: fl.markers.map((m) =>
                  m.id === item.target_id ? { ...m, ignored: Boolean(item.suggested_value) } : m
                ),
              };
        return withSyncedFloors(
          ws,
          getStandardFloors(ws).map(patch),
          ws.non_standard_floors.map(patch)
        );
      });
    }
    if (item.field === 'override_category') {
      return simulateWorkspaceDeltaAmount(workspace, baseTotal, (ws) => {
        const nextCat = String(item.suggested_value) as DoorCategory;
        const patch = (fl: FloorPlanData): FloorPlanData =>
          fl.id !== item.floor_id
            ? fl
            : {
                ...fl,
                markers: fl.markers.map((m) => {
                  if (m.id !== item.target_id) return m;
                  const entry = findScheduleEntry(ws.schedule_dict, m.code)?.entry;
                  // [Y8] Rebuild override_quote_allocations so simulated dollar delta reflects the new category
                  const rebuiltAllocs = buildDefaultAllocationsForCategory(
                    nextCat,
                    ws.billing_items,
                    {
                      isWetZone: isScheduleEntryWetZone({
                        ...(entry || { code: m.code, width: m.width_m ?? 1, height: m.height_m ?? 2.1, category: nextCat, need_interior_caulk: false }),
                        category: nextCat,
                      }),
                      codePrefix: `sim_${m.id}`,
                    }
                  );
                  return {
                    ...m,
                    override_category: nextCat,
                    override_quote_allocations: rebuiltAllocs,
                  };
                }),
              };
        return withSyncedFloors(
          ws,
          getStandardFloors(ws).map(patch),
          ws.non_standard_floors.map(patch)
        );
      });
    }
  }

  return null;
}

// =========================================================================
// Feature 2: PDF Table vs Elevation Discrepancy Parser (e.g. W9B/W16/W16A/W17)
// =========================================================================

export interface PdfDiscrepancyRow {
  code: string;
  tableWidthM: number;
  tableHeightM: number;
  elevWidthM: number;
  elevHeightM: number;
  markerCount: number;
  floorCount: number;
  elevDeltaAmount: number | null;
  note: string;
}

export function extractPdfDiscrepancyRows(
  item: AiPreReviewPendingItem,
  workspace: WorkspaceState,
  computed: ComputedProjectResult
): PdfDiscrepancyRow[] {
  const buildRow = (
    code: string,
    tableW: number,
    tableH: number,
    elevW: number,
    elevH: number,
    note: string
  ): PdfDiscrepancyRow => {
    const { count, floorCount } = countCodeMarkersAcrossEnabledFloors(code, workspace, computed);
    const found = findScheduleEntry(workspace.schedule_dict, code);
    const elevDeltaAmount = found
      ? simulateWorkspaceDeltaAmount(workspace, computed.summary.self_total, (ws) => ({
          ...ws,
          schedule_dict: {
            ...ws.schedule_dict,
            [found.key]: { ...found.entry, width: elevW, height: elevH },
          },
        }))
      : null;
    return {
      code,
      tableWidthM: tableW,
      tableHeightM: tableH,
      elevWidthM: elevW,
      elevHeightM: elevH,
      markerCount: count,
      floorCount,
      elevDeltaAmount,
      note,
    };
  };

  // 1. Explicit structured rows from backend/ai_adjustments.json if present
  const rawExplicit = item.extra_meta?.pdf_discrepancies;
  if (Array.isArray(rawExplicit) && rawExplicit.length > 0) {
    const out: PdfDiscrepancyRow[] = [];
    for (const r of rawExplicit) {
      if (!r || typeof r !== 'object') continue;
      const o = r as Record<string, unknown>;
      const code = String(o.code || '').trim().toUpperCase();
      if (!code) continue;
      out.push(
        buildRow(
          code,
          Number(o.table_width_m ?? o.tableWidthM ?? 0),
          Number(o.table_height_m ?? o.tableHeightM ?? 0),
          Number(o.elev_width_m ?? o.elevWidthM ?? 0),
          Number(o.elev_height_m ?? o.elevHeightM ?? 0),
          String(o.note || '')
        )
      );
    }
    if (out.length > 0) return out;
  }

  // 2. Fallback parser for existing note items (e.g. W9B/W16/W16A/W17)
  if (item.scope !== 'schedule' || item.field !== 'note') return [];
  const text = `${typeof item.suggested_value === 'string' ? item.suggested_value : ''}；${item.reason || ''}`;
  if (!/表列/.test(text) || !/立面/.test(text)) return [];

  const rows: PdfDiscrepancyRow[] = [];
  const seen = new Set<string>();

  // 2a. Primary clause for target_id (e.g. W9B: "表列尺寸為 210×90cm，但上方立面圖標註高 170cm")
  if (item.target_id) {
    const primaryCode = item.target_id.trim().toUpperCase();
    const primaryMatch = text.match(
      /表列(?:尺寸)?(?:為)?\s*(\d+(?:\.\d+)?)\s*[×xX*]\s*(\d+(?:\.\d+)?)\s*cm[^；。]*?立面(?:圖)?(?:標註)?(高|寬)?\s*(\d+(?:\.\d+)?)(?:\s*[×xX*]\s*(\d+(?:\.\d+)?))?\s*cm/i
    );
    if (primaryMatch) {
      const tableW = Number(primaryMatch[1]) / 100;
      const tableH = Number(primaryMatch[2]) / 100;
      const axisHint = primaryMatch[3] || '';
      const elevA = Number(primaryMatch[4]) / 100;
      const elevB = primaryMatch[5] ? Number(primaryMatch[5]) / 100 : null;
      const elevW = elevB != null ? elevA : axisHint === '寬' ? elevA : tableW;
      const elevH = elevB != null ? elevB : axisHint === '寬' ? tableH : elevA;
      seen.add(primaryCode);
      rows.push(
        buildRow(
          primaryCode,
          tableW,
          tableH,
          elevW,
          elevH,
          elevB != null
            ? '表列與立面尺寸不同'
            : axisHint === '寬'
              ? '立面寬度與表列不同'
              : '立面高度與表列不同'
        )
      );
    }
  }

  // 2b. Additional clauses (e.g. "W16/W16A 表列 600cm vs 立面 605cm、W17 表列 530cm vs 立面 525cm")
  const clauseRe =
    /([A-Z]{1,3}\d+[A-Z0-9]*(?:\s*[/／、]\s*[A-Z]{1,3}\d+[A-Z0-9]*)*)\s*表列\s*(\d+(?:\.\d+)?)\s*(?:[×xX*]\s*(\d+(?:\.\d+)?))?\s*cm\s*(?:vs|VS|對比|與)\s*立面(?:圖)?(?:標註)?(高|寬)?\s*(\d+(?:\.\d+)?)\s*(?:[×xX*]\s*(\d+(?:\.\d+)?))?\s*cm/gi;

  let m: RegExpExecArray | null;
  while ((m = clauseRe.exec(text)) !== null) {
    const codeGroup = m[1].split(/[/／、]/).map((c) => c.trim().toUpperCase()).filter(Boolean);
    const tableA = Number(m[2]) / 100;
    const tableB = m[3] ? Number(m[3]) / 100 : null;
    const axisHint = m[4] || '';
    const elevA = Number(m[5]) / 100;
    const elevB = m[6] ? Number(m[6]) / 100 : null;

    for (const code of codeGroup) {
      if (seen.has(code)) continue;
      const found = findScheduleEntry(workspace.schedule_dict, code);
      const curW = found?.entry.width ?? tableA;
      const curH = found?.entry.height ?? (tableB ?? 0);

      let tableW = curW;
      let tableH = curH;
      let elevW = curW;
      let elevH = curH;
      let note = '表列與立面微差';

      if (tableB != null && elevB != null) {
        tableW = tableA;
        tableH = tableB;
        elevW = elevA;
        elevH = elevB;
      } else if (axisHint === '寬' || (!axisHint && Math.abs(curW - tableA) <= Math.abs(curH - tableA))) {
        tableW = tableA;
        elevW = elevA;
        note = '寬度微差';
      } else {
        tableH = tableA;
        elevH = elevA;
        note = '高度微差';
      }

      seen.add(code);
      rows.push(buildRow(code, tableW, tableH, elevW, elevH, note));
    }
  }

  return rows;
}

// =========================================================================
// Feature 3: Floor Bath Override Yes/No Warning (e.g. 1F 無障礙廁所 +5 間)
// =========================================================================

export interface FloorBathOverrideInfo {
  floorId: string;
  floorName: string;
  currentBaths: number;
  addBaths: number;
  nextBaths: number;
  deltaAmount: number | null;
}

export function detectFloorBathOverrideWarning(
  item: AiPreReviewPendingItem,
  floors: FloorPlanData[],
  workspace: WorkspaceState,
  computed: ComputedProjectResult
): FloorBathOverrideInfo | null {
  if (item.scope !== 'equipment' || item.field !== 'note' || !item.floor_id) return null;
  const text = `${item.target_label || ''} ${typeof item.suggested_value === 'string' ? item.suggested_value : ''} ${item.reason || ''}`;
  const isBathOverride =
    item.extra_meta?.warning_kind === 'floor_bath_override' ||
    /無障礙廁所|補加\s*\d+\s*間|浴廁基數/.test(text);
  if (!isBathOverride) return null;

  const fl = floors.find((f) => f.id === item.floor_id);
  if (!fl) return null;

  let addBaths = Number(item.extra_meta?.add_baths ?? 0);
  if (!Number.isFinite(addBaths) || addBaths <= 0) {
    const mAdd = text.match(/補加\s*(\d+)\s*間/) || text.match(/共\s*(\d+)\s*間/);
    if (mAdd) addBaths = Number(mAdd[1]);
  }
  if (!Number.isFinite(addBaths) || addBaths <= 0) return null;

  const currentBaths =
    fl.bath_count_override != null
      ? fl.bath_count_override
      : fl.bathrooms.filter((b) => !b.deleted).length;
  const nextBaths = currentBaths + addBaths;

  const deltaAmount = simulateWorkspaceDeltaAmount(workspace, computed.summary.self_total, (ws) => {
    const patch = (f: FloorPlanData): FloorPlanData =>
      f.id === fl.id ? { ...f, bath_count_override: nextBaths } : f;
    return withSyncedFloors(
      ws,
      getStandardFloors(ws).map(patch),
      ws.non_standard_floors.map(patch)
    );
  });

  return {
    floorId: fl.id,
    floorName: fl.name,
    currentBaths,
    addBaths,
    nextBaths,
    deltaAmount,
  };
}

// =========================================================================
// Feature 4: Zero-Value Manual Equipment Batch Configurator
// =========================================================================

export interface EquipmentDraft {
  billingItemId: string;
  name: string;
  unit: string;
  unitPrice: number;
  lossFactor: number;
  isSelf: boolean;
  link_mode: BlockLinkMode;
  base_multiplier: number;
  manual_qty: number;
}

export function getDefaultEquipmentDraft(bi: BillingItemConfig): EquipmentDraft {
  const name = bi.name || '';
  let linkMode: BlockLinkMode =
    bi.link_mode && bi.link_mode !== 'formula' ? bi.link_mode : 'manual';
  const mult = bi.base_multiplier ?? 1;

  if (linkMode === 'manual' && (bi.manual_qty ?? 0) === 0) {
    if (/電梯門|消防箱|消防閘門|排煙閘門/.test(name)) {
      linkMode = 'per_floor';
    } else if (/浴缸|維修孔|檯面臉盆|台面臉盆|浴室地板/.test(name)) {
      linkMode = 'per_bath';
    }
  }

  return {
    billingItemId: bi.id,
    name,
    unit: bi.unit,
    unitPrice: bi.unit_price,
    lossFactor: bi.loss_factor || 1,
    isSelf: true,
    link_mode: linkMode,
    base_multiplier: mult,
    manual_qty: bi.manual_qty ?? 0,
  };
}

export function simulateEquipmentDraftQtyAndAmount(
  draft: EquipmentDraft,
  computed: ComputedProjectResult
): { rawQty: number; amount: number; baseLabel: string; baseCount: number } {
  if (!draft.isSelf) {
    return { rawQty: 0, amount: 0, baseLabel: '非本包', baseCount: 0 };
  }
  const sb = computed.space_bases;
  const totalFloors = computed.cad_metrics.active_floors_total_mult || 0;
  let baseCount = 0;
  let baseLabel = '手動';
  let rawQty = 0;

  switch (draft.link_mode) {
    case 'per_bath':
      baseCount = sb.total_baths;
      baseLabel = '總浴廁';
      rawQty = Math.round(baseCount * draft.base_multiplier * 100) / 100;
      break;
    case 'per_unit':
      baseCount = sb.total_units;
      baseLabel = '總戶數';
      rawQty = Math.round(baseCount * draft.base_multiplier * 100) / 100;
      break;
    case 'per_kitchen':
      baseCount = sb.total_kitchens;
      baseLabel = '總廚房';
      rawQty = Math.round(baseCount * draft.base_multiplier * 100) / 100;
      break;
    case 'per_floor':
      baseCount = totalFloors;
      baseLabel = '總樓層';
      rawQty = Math.round(baseCount * draft.base_multiplier * 100) / 100;
      break;
    case 'manual':
    default:
      baseCount = draft.manual_qty;
      baseLabel = '手動';
      rawQty = Math.max(0, draft.manual_qty);
      break;
  }

  const effQty = Math.round(rawQty * (draft.lossFactor || 1) * 100) / 100;
  const amount = Math.round(effQty * draft.unitPrice);
  return { rawQty, amount, baseLabel, baseCount };
}

export function detectZeroValueEquipmentWarning(
  item: AiPreReviewPendingItem,
  workspace: WorkspaceState,
  computed: ComputedProjectResult
): BillingItemConfig[] {
  if (item.scope !== 'billing' || item.field !== 'note') return [];
  const text = `${item.target_label || ''} ${typeof item.current_value === 'string' ? item.current_value : ''} ${item.reason || ''}`;
  const isZeroEquip =
    item.extra_meta?.warning_kind === 'zero_value_equipment' ||
    /手動\s*0\s*值|0\s*值.*設備|均為\s*0/.test(text);
  if (!isZeroEquip) return [];

  const allowDayLabor = /點工/.test(`${item.target_label || ''} ${typeof item.current_value === 'string' ? item.current_value : ''}`);
  const qtyById = new Map(computed.billing_items.map((r) => [r.id, r.raw_qty]));
  return workspace.billing_items.filter((bi) => {
    if (bi.kind !== 'block') return false;
    if (!allowDayLabor && bi.name.trim() === '點工') return false;
    const rawQty = bi.enabled ? (qtyById.get(bi.id) ?? 0) : 0;
    return rawQty === 0;
  });
}
