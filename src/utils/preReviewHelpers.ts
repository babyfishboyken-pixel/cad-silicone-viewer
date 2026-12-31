import type { WorkspaceTabId } from '../components/WorkflowStepperBar';
import {
  DEFAULT_DOOR_CATEGORIES,
  type AiPreReviewCandidateOption,
  type AiPreReviewPendingItem,
  type FloorPlanData,
} from '../types/project';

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
