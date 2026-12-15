import {
  DEFAULT_DOOR_CATEGORIES,
  type BillingItemConfig,
  type DoorCategory,
  type FloorPlanData,
  type ScheduleEntry,
  type WorkspaceState,
} from '../types/project';

export const ADD_CUSTOM_CATEGORY_SENTINEL = '__ADD_CUSTOM_CATEGORY__';

export const DEFAULT_CATEGORY_BADGE_COLORS: Record<string, string> = {
  鋁門窗: 'bg-sky-500/20 text-sky-300 border-sky-500/40',
  玄關大門: 'bg-violet-500/20 text-violet-300 border-violet-500/40',
  防火門: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
  金屬門框: 'bg-indigo-500/20 text-indigo-300 border-indigo-500/40',
  廁所木門: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40',
  房間木門: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
  廚房門: 'bg-orange-500/20 text-orange-300 border-orange-500/40',
  工作陽台三合一門: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
  其他: 'bg-slate-600/30 text-slate-300 border-slate-500/40',
};

const CUSTOM_BADGE_PALETTE: string[] = [
  'bg-orange-500/20 text-orange-300 border-orange-500/45',
  'bg-fuchsia-500/20 text-fuchsia-300 border-fuchsia-500/45',
  'bg-lime-500/20 text-lime-300 border-lime-500/45',
  'bg-indigo-500/20 text-indigo-300 border-indigo-500/45',
  'bg-pink-500/20 text-pink-300 border-pink-500/45',
  'bg-teal-500/20 text-teal-300 border-teal-500/45',
  'bg-yellow-500/20 text-yellow-300 border-yellow-500/45',
  'bg-purple-500/20 text-purple-300 border-purple-500/45',
];

const DEFAULT_SET = new Set<string>(DEFAULT_DOOR_CATEGORIES);

export function isDefaultCategory(category: string): boolean {
  return DEFAULT_SET.has(category);
}

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

export function getCategoryBadgeClass(
  category: DoorCategory,
  customCategories: string[] = []
): string {
  if (DEFAULT_CATEGORY_BADGE_COLORS[category]) {
    return DEFAULT_CATEGORY_BADGE_COLORS[category];
  }
  const idx = customCategories.indexOf(category);
  const colorIdx =
    idx >= 0 ? idx % CUSTOM_BADGE_PALETTE.length : hashString(category) % CUSTOM_BADGE_PALETTE.length;
  return CUSTOM_BADGE_PALETTE[colorIdx];
}

/**
 * Collects all custom categories (excluding the 7 built-in defaults) from explicit list,
 * schedule_dict, and floor marker overrides.
 */
export function collectCustomCategories(
  explicitCustomCategories: string[] = [],
  scheduleDict?: Record<string, ScheduleEntry>,
  floors?: FloorPlanData[]
): string[] {
  const result: string[] = [];
  const seen = new Set<string>(DEFAULT_DOOR_CATEGORIES);

  const push = (raw?: string) => {
    if (!raw) return;
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    result.push(trimmed);
  };

  for (const c of explicitCustomCategories) push(c);
  if (scheduleDict) {
    for (const entry of Object.values(scheduleDict)) {
      push(entry.category);
    }
  }
  if (floors) {
    for (const fl of floors) {
      for (const m of fl.markers) {
        push(m.override_category);
      }
    }
  }

  return result;
}

/**
 * Returns the full ordered list of categories: 7 defaults + all custom categories.
 */
export function getAllCategories(
  customCategories: string[] = [],
  scheduleDict?: Record<string, ScheduleEntry>,
  floors?: FloorPlanData[]
): DoorCategory[] {
  const custom = collectCustomCategories(customCategories, scheduleDict, floors);
  return [...DEFAULT_DOOR_CATEGORIES, ...custom];
}

/**
 * Deterministic ID for a custom category's auto-linked CAD billing item.
 */
export function getCustomCategoryBillingId(categoryName: string): string {
  const hex = Array.from(categoryName)
    .map((ch) => ch.codePointAt(0)?.toString(16) || '0')
    .join('_');
  return `bill_custom_cat_${hex}`;
}

export function createCustomCategoryBillingItem(categoryName: string): BillingItemConfig {
  return {
    id: getCustomCategoryBillingId(categoryName),
    name: `${categoryName}矽利康`,
    category_group: 'CAD主體工程',
    kind: 'cad_custom_category',
    custom_category_name: categoryName,
    unit: 'M',
    formula: 'cat_m',
    unit_price: 50,
    loss_factor: 1.0,
    responsibility: 'self',
    note: `自訂分類「${categoryName}」自動連動算量`,
    enabled: true,
  };
}

/**
 * Ensures any custom category referenced in schedule_dict or floor markers is listed in
 * `custom_categories` and has an editable CAD billing item in `billing_items`.
 */
export function syncCustomCategoriesAndBilling(state: WorkspaceState): WorkspaceState {
  const allFloors = [state.standard_floor, ...state.non_standard_floors];
  const mergedCustom = collectCustomCategories(
    state.custom_categories || [],
    state.schedule_dict,
    allFloors
  );

  // Determine which custom categories are actually referenced by schedule_dict or markers
  const usedCustomSet = new Set<string>();
  for (const entry of Object.values(state.schedule_dict)) {
    if (!isDefaultCategory(entry.category)) {
      usedCustomSet.add(entry.category);
    }
  }
  for (const fl of allFloors) {
    for (const m of fl.markers) {
      if (m.override_category && !isDefaultCategory(m.override_category)) {
        usedCustomSet.add(m.override_category);
      }
    }
  }

  let billingItems = state.billing_items;
  let billingChanged = false;

  for (const catName of usedCustomSet) {
    const exists = billingItems.some(
      (b) => b.kind === 'cad_custom_category' && b.custom_category_name === catName
    );
    if (!exists) {
      if (!billingChanged) {
        billingItems = [...billingItems];
        billingChanged = true;
      }
      const newItem = createCustomCategoryBillingItem(catName);
      // Insert right after existing CAD主體工程 items so it groups naturally
      let lastCadIdx = -1;
      for (let i = 0; i < billingItems.length; i++) {
        if (billingItems[i].category_group === 'CAD主體工程') {
          lastCadIdx = i;
        }
      }
      if (lastCadIdx >= 0) {
        billingItems.splice(lastCadIdx + 1, 0, newItem);
      } else {
        billingItems.unshift(newItem);
      }
    }
  }

  const prevCustom = state.custom_categories || [];
  const customChanged =
    mergedCustom.length !== prevCustom.length ||
    mergedCustom.some((c, i) => c !== prevCustom[i]);

  if (!customChanged && !billingChanged) {
    return state;
  }

  return {
    ...state,
    custom_categories: mergedCustom,
    billing_items: billingItems,
  };
}
