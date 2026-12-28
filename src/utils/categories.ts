import {
  DEFAULT_DOOR_CATEGORIES,
  type BillingItemConfig,
  type DoorCategory,
  type FloorPlanData,
  type ScheduleEntry,
  type WorkspaceState,
} from '../types/project';
import { getAllWorkspaceFloors } from './floorHelpers';

export const ADD_CUSTOM_CATEGORY_SENTINEL = '__ADD_CUSTOM_CATEGORY__';

export const DEFAULT_CATEGORY_BADGE_COLORS: Record<string, string> = {
  '落地窗、房間窗': 'bg-sky-500/20 text-sky-300 border-sky-500/40',
  工作陽台三合一門: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
  工作陽台二次窗: 'bg-teal-500/20 text-teal-300 border-teal-500/40',
  廁所窗: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40',
  廁所木門: 'bg-blue-500/20 text-blue-300 border-blue-500/40',
  房間木門: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
  廚房木門: 'bg-orange-500/20 text-orange-300 border-orange-500/40',
  玄關門: 'bg-violet-500/20 text-violet-300 border-violet-500/40',
  梯廳防火門: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
  梯廳排煙窗: 'bg-fuchsia-500/20 text-fuchsia-300 border-fuchsia-500/40',
  電梯門: 'bg-purple-500/20 text-purple-300 border-purple-500/40',
  鐵製門窗: 'bg-indigo-500/20 text-indigo-300 border-indigo-500/40',
};

/** 12 standard physical categories -> concise 1-3 char short labels for 2D Category Mode & Stamp Palette */
export const CATEGORY_SHORT_LABELS: Record<string, string> = {
  '落地窗、房間窗': '落房窗',
  工作陽台三合一門: '三一',
  工作陽台二次窗: '二次',
  廁所窗: '廁窗',
  廁所木門: '廁門',
  房間木門: '房門',
  廚房木門: '廚門',
  玄關門: '玄關',
  梯廳防火門: '防火',
  梯廳排煙窗: '排煙',
  電梯門: '電梯',
  鐵製門窗: '鐵',
};

export interface CategorySvgPalette {
  fill: string;
  stroke: string;
  text: string;
  chipActive: string;
  chipIdle: string;
}

const DEFAULT_CATEGORY_SVG_PALETTES: Record<string, CategorySvgPalette> = {
  '落地窗、房間窗': {
    fill: '#0369a1',
    stroke: '#38bdf8',
    text: '#f0f9ff',
    chipActive: 'bg-sky-500 text-slate-950 border-sky-200 shadow-sky-500/40',
    chipIdle: 'bg-sky-950/85 text-sky-200 border-sky-500/45 hover:bg-sky-900/90',
  },
  工作陽台三合一門: {
    fill: '#047857',
    stroke: '#34d399',
    text: '#ecfdf5',
    chipActive: 'bg-emerald-500 text-slate-950 border-emerald-200 shadow-emerald-500/40',
    chipIdle: 'bg-emerald-950/85 text-emerald-200 border-emerald-500/45 hover:bg-emerald-900/90',
  },
  工作陽台二次窗: {
    fill: '#0f766e',
    stroke: '#2dd4bf',
    text: '#f0fdfa',
    chipActive: 'bg-teal-400 text-slate-950 border-teal-100 shadow-teal-500/40',
    chipIdle: 'bg-teal-950/85 text-teal-200 border-teal-500/45 hover:bg-teal-900/90',
  },
  廁所窗: {
    fill: '#0e7490',
    stroke: '#22d3ee',
    text: '#ecfeff',
    chipActive: 'bg-cyan-400 text-slate-950 border-cyan-100 shadow-cyan-500/40',
    chipIdle: 'bg-cyan-950/85 text-cyan-200 border-cyan-500/45 hover:bg-cyan-900/90',
  },
  廁所木門: {
    fill: '#1d4ed8',
    stroke: '#60a5fa',
    text: '#eff6ff',
    chipActive: 'bg-blue-400 text-slate-950 border-blue-100 shadow-blue-500/40',
    chipIdle: 'bg-blue-950/85 text-blue-200 border-blue-500/45 hover:bg-blue-900/90',
  },
  房間木門: {
    fill: '#b45309',
    stroke: '#fbbf24',
    text: '#fffbeb',
    chipActive: 'bg-amber-400 text-slate-950 border-amber-100 shadow-amber-500/40',
    chipIdle: 'bg-amber-950/85 text-amber-200 border-amber-500/45 hover:bg-amber-900/90',
  },
  廚房木門: {
    fill: '#c2410c',
    stroke: '#fb923c',
    text: '#fff7ed',
    chipActive: 'bg-orange-400 text-slate-950 border-orange-100 shadow-orange-500/40',
    chipIdle: 'bg-orange-950/85 text-orange-200 border-orange-500/45 hover:bg-orange-900/90',
  },
  玄關門: {
    fill: '#6d28d9',
    stroke: '#a78bfa',
    text: '#f5f3ff',
    chipActive: 'bg-violet-400 text-slate-950 border-violet-100 shadow-violet-500/40',
    chipIdle: 'bg-violet-950/85 text-violet-200 border-violet-500/45 hover:bg-violet-900/90',
  },
  梯廳防火門: {
    fill: '#be123c',
    stroke: '#fb7185',
    text: '#fff1f2',
    chipActive: 'bg-rose-400 text-slate-950 border-rose-100 shadow-rose-500/40',
    chipIdle: 'bg-rose-950/85 text-rose-200 border-rose-500/45 hover:bg-rose-900/90',
  },
  梯廳排煙窗: {
    fill: '#a21caf',
    stroke: '#e879f9',
    text: '#fdf4ff',
    chipActive: 'bg-fuchsia-400 text-slate-950 border-fuchsia-100 shadow-fuchsia-500/40',
    chipIdle: 'bg-fuchsia-950/85 text-fuchsia-200 border-fuchsia-500/45 hover:bg-fuchsia-900/90',
  },
  電梯門: {
    fill: '#7e22ce',
    stroke: '#c084fc',
    text: '#faf5ff',
    chipActive: 'bg-purple-400 text-slate-950 border-purple-100 shadow-purple-500/40',
    chipIdle: 'bg-purple-950/85 text-purple-200 border-purple-500/45 hover:bg-purple-900/90',
  },
  鐵製門窗: {
    fill: '#3730a3',
    stroke: '#818cf8',
    text: '#eef2ff',
    chipActive: 'bg-indigo-400 text-slate-950 border-indigo-100 shadow-indigo-500/40',
    chipIdle: 'bg-indigo-950/85 text-indigo-200 border-indigo-500/45 hover:bg-indigo-900/90',
  },
};

const CUSTOM_SVG_FALLBACK_PALETTES: CategorySvgPalette[] = [
  {
    fill: '#4d7c0f',
    stroke: '#a3e635',
    text: '#f7fee7',
    chipActive: 'bg-lime-400 text-slate-950 border-lime-100',
    chipIdle: 'bg-lime-950/85 text-lime-200 border-lime-500/45 hover:bg-lime-900/90',
  },
  {
    fill: '#be185d',
    stroke: '#f472b6',
    text: '#fdf2f8',
    chipActive: 'bg-pink-400 text-slate-950 border-pink-100',
    chipIdle: 'bg-pink-950/85 text-pink-200 border-pink-500/45 hover:bg-pink-900/90',
  },
  {
    fill: '#a16207',
    stroke: '#facc15',
    text: '#fefce8',
    chipActive: 'bg-yellow-400 text-slate-950 border-yellow-100',
    chipIdle: 'bg-yellow-950/85 text-yellow-200 border-yellow-500/45 hover:bg-yellow-900/90',
  },
  {
    fill: '#334155',
    stroke: '#94a3b8',
    text: '#f8fafc',
    chipActive: 'bg-slate-300 text-slate-950 border-white',
    chipIdle: 'bg-slate-900/90 text-slate-200 border-slate-500/50 hover:bg-slate-800',
  },
];

export function getCategoryShortLabel(category: DoorCategory): string {
  const clean = (category || '').trim();
  if (CATEGORY_SHORT_LABELS[clean]) return CATEGORY_SHORT_LABELS[clean];
  const chars = Array.from(clean);
  if (chars.length <= 3) return clean || '其他';
  return chars.slice(0, 3).join('');
}

export function getCategorySvgPalette(
  category: DoorCategory,
  customCategories: string[] = []
): CategorySvgPalette {
  if (DEFAULT_CATEGORY_SVG_PALETTES[category]) {
    return DEFAULT_CATEGORY_SVG_PALETTES[category];
  }
  const idx = customCategories.indexOf(category);
  const colorIdx =
    idx >= 0
      ? idx % CUSTOM_SVG_FALLBACK_PALETTES.length
      : hashString(category) % CUSTOM_SVG_FALLBACK_PALETTES.length;
  return CUSTOM_SVG_FALLBACK_PALETTES[colorIdx];
}

/**
 * Smoothly migrates legacy category names (e.g. 鋁門窗, 玄關大門, 防火門, 金屬門框, 廚房門, 其他)
 * into the 12 standardized physical categories without resetting saved quoteAllocations.
 */
export function migrateLegacyCategoryName(
  rawCategory: string | undefined | null,
  labelHint?: string,
  noteHint?: string
): DoorCategory {
  const cat = (rawCategory || '').trim();
  if (isDefaultCategory(cat)) return cat as DoorCategory;

  const hint = `${labelHint || ''} ${noteHint || ''}`;

  if (cat === '鋁門窗' || cat === 'aluminum_window' || cat === 'exterior_window') {
    if (/浴|廁|衛|WC|BATH|TOILET/i.test(hint)) return '廁所窗';
    if (/排煙|梯廳/i.test(hint)) return '梯廳排煙窗';
    if (/二次/i.test(hint)) return '工作陽台二次窗';
    return '落地窗、房間窗';
  }
  if (cat === 'three_in_one_door' || cat === '三合一門' || cat.includes('三合一')) {
    return '工作陽台三合一門';
  }
  if (cat.includes('二次窗')) return '工作陽台二次窗';
  if (cat.includes('排煙窗')) return '梯廳排煙窗';
  if (cat === 'bath_door' || cat === '廁所門') return '廁所木門';
  if (cat === 'room_door' || cat === '房間門') return '房間木門';
  if (cat === 'kitchen_door' || cat === '廚房門' || cat === '廚房木門') return '廚房木門';
  if (cat === 'entrance_door' || cat === '玄關大門' || cat === '玄關門') return '玄關門';
  if (
    cat === '防火門' ||
    cat === 'fire_door' ||
    cat === 'fire_door_double' ||
    cat === 'fire_door_single' ||
    cat.includes('防火') ||
    cat.includes('安全梯')
  ) {
    return '梯廳防火門';
  }
  if (cat.includes('電梯')) return '電梯門';
  if (
    cat === '金屬門框' ||
    cat === 'metal_frame' ||
    cat === 'metal_door' ||
    cat === '金屬門' ||
    cat === '鐵製門窗' ||
    cat === '其他' ||
    cat === 'shower_door'
  ) {
    return '鐵製門窗';
  }

  // Heuristic fallback for unfamiliar labels
  if (cat.includes('窗')) {
    if (/浴|廁|衛/i.test(cat + hint)) return '廁所窗';
    if (/排煙/i.test(cat + hint)) return '梯廳排煙窗';
    if (/二次/i.test(cat + hint)) return '工作陽台二次窗';
    return '落地窗、房間窗';
  }
  if (/廁|浴/i.test(cat)) return '廁所木門';
  if (/廚/i.test(cat)) return '廚房木門';
  if (/玄關|大門/i.test(cat)) return '玄關門';
  if (/房|臥/i.test(cat)) return '房間木門';

  return cat || '鐵製門窗';
}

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
  const allFloors = getAllWorkspaceFloors(state);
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
