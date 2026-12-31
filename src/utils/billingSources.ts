import type {
  BillingItemConfig,
  ComputedCadMetrics,
  ComputedProjectResult,
  ComputedSpaceBases,
  MatrixRow,
} from '../types/project';
import { isDefaultCategory } from './categories';

export interface BillingSourceOption {
  key: string;
  label: string;
  group: '門窗米數與才數' | '門窗樘數' | '空間基數';
  unit: string;
  value: number;
  customCategory?: string;
}

export interface BreakdownLine {
  label: string;
  detail?: string;
  valueText: string;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * Strips parenthetical suffixes such as `(門框.玄關門...)` or `(一次)` for cleaner UI display
 * while preserving the original raw name in data storage, template sync, and Excel exports.
 */
export function formatBillingDisplayName(rawName: string): string {
  const cleaned = (rawName || '').replace(/\s*[（(][^）)]*[）)]\s*/g, '').trim();
  return cleaned || (rawName || '').trim();
}

/**
 * Returns all selectable Chinese data sources with live computed values.
 */
export function getAllBillingSourceOptions(
  bases: ComputedSpaceBases,
  cadMetrics: ComputedCadMetrics,
  customCategories: string[] = []
): BillingSourceOption[] {
  const cm = cadMetrics.custom_category_metrics || {};
  const mergedCustom = Array.from(
    new Set([
      ...customCategories.filter((c) => !isDefaultCategory(c)),
      ...Object.keys(cm).filter((c) => !isDefaultCategory(c)),
    ])
  );

  const options: BillingSourceOption[] = [
    // Group 1: Door/Window meters & cai (dry/wet granular first, legacy combined below)
    {
      key: 'room_win_ext_m',
      label: '房間／落地鋁窗外框米數（四邊×1）',
      group: '門窗米數與才數',
      unit: 'm',
      value: cadMetrics.room_win_ext_m,
    },
    {
      key: 'room_win_int_m',
      label: '房間／落地鋁窗室內側米數（四邊×1）',
      group: '門窗米數與才數',
      unit: 'm',
      value: cadMetrics.room_win_int_m,
    },
    {
      key: 'balcony_win_ext_m',
      label: '工作陽台二次窗外框米數（四邊×1）',
      group: '門窗米數與才數',
      unit: 'm',
      value: cadMetrics.balcony_win_ext_m,
    },
    {
      key: 'balcony_win_int_m',
      label: '工作陽台二次窗室內側米數（四邊×1）',
      group: '門窗米數與才數',
      unit: 'm',
      value: cadMetrics.balcony_win_int_m,
    },
    {
      key: 'smoke_win_ext_m',
      label: '梯廳排煙窗外框米數（四邊×1）',
      group: '門窗米數與才數',
      unit: 'm',
      value: cadMetrics.smoke_win_ext_m,
    },
    {
      key: 'smoke_win_int_m',
      label: '梯廳排煙窗室內側米數（四邊×1）',
      group: '門窗米數與才數',
      unit: 'm',
      value: cadMetrics.smoke_win_int_m,
    },
    {
      key: 'toilet_win_ext_m',
      label: '廁所鋁窗外框米數（四邊×1）',
      group: '門窗米數與才數',
      unit: 'm',
      value: cadMetrics.toilet_win_ext_m,
    },
    {
      key: 'toilet_win_int_m',
      label: '廁所鋁窗室內側米數（四邊×1）',
      group: '門窗米數與才數',
      unit: 'm',
      value: cadMetrics.toilet_win_int_m,
    },
    {
      key: 'balcony_door_ext_m',
      label: '工作陽台三合一門外框米數（三邊×1）',
      group: '門窗米數與才數',
      unit: 'm',
      value: cadMetrics.balcony_door_ext_m,
    },
    {
      key: 'balcony_door_int_m',
      label: '工作陽台三合一門室內側米數（三邊×1）',
      group: '門窗米數與才數',
      unit: 'm',
      value: cadMetrics.balcony_door_int_m,
    },
    {
      key: 'room_door_m',
      label: '房間木門米數（三邊×2 雙面）',
      group: '門窗米數與才數',
      unit: 'm',
      value: cadMetrics.room_door_m,
    },
    {
      key: 'toilet_door_m',
      label: '廁所木門米數（三邊×2 雙面）',
      group: '門窗米數與才數',
      unit: 'm',
      value: cadMetrics.toilet_door_m,
    },
    {
      key: 'kitchen_door_m',
      label: '廚房木門米數（三邊×2 雙面）',
      group: '門窗米數與才數',
      unit: 'm',
      value: cadMetrics.kitchen_door_m,
    },
    {
      key: 'entry_door_m',
      label: '玄關大門米數（三邊）',
      group: '門窗米數與才數',
      unit: 'm',
      value: cadMetrics.entry_door_m,
    },
    {
      key: 'fire_door_m',
      label: '防火門米數（三邊）',
      group: '門窗米數與才數',
      unit: 'm',
      value: cadMetrics.fire_door_m,
    },
    {
      key: 'metal_frame_m',
      label: '鐵製門窗／金屬門框米數',
      group: '門窗米數與才數',
      unit: 'm',
      value: cadMetrics.metal_frame_m,
    },
    {
      key: 'elevator_door_m',
      label: '電梯門米數（三邊）',
      group: '門窗米數與才數',
      unit: 'm',
      value: cadMetrics.elevator_door_m,
    },
    {
      key: 'alum_exterior_m',
      label: '鋁門窗外牆合併米數（全鋁窗＋三合一門）',
      group: '門窗米數與才數',
      unit: 'm',
      value: cadMetrics.alum_exterior_m,
    },
    {
      key: 'alum_interior_m',
      label: '鋁門窗室內側合併米數（廁所窗／濕區）',
      group: '門窗米數與才數',
      unit: 'm',
      value: cadMetrics.alum_interior_m,
    },
    {
      key: 'alum_cai',
      label: '鋁門窗拆紙才數',
      group: '門窗米數與才數',
      unit: '才',
      value: cadMetrics.alum_cai,
    },
    {
      key: 'wood_door_base_m',
      label: '木門框底座總寬米數',
      group: '門窗米數與才數',
      unit: 'm',
      value: cadMetrics.wood_door_base_m,
    },
  ];

  // Dynamic custom categories (meters)
  for (const catName of mergedCustom) {
    const stat = cm[catName];
    options.push({
      key: `custom_m::${catName}`,
      label: `${catName}米數（含室內側）`,
      group: '門窗米數與才數',
      unit: 'm',
      value: stat?.total_m ?? 0,
      customCategory: catName,
    });
    options.push({
      key: `custom_ext_m::${catName}`,
      label: `${catName}單面外框米數`,
      group: '門窗米數與才數',
      unit: 'm',
      value: stat?.exterior_m ?? 0,
      customCategory: catName,
    });
  }

  // Group 2: Door/Window counts
  options.push(
    {
      key: 'wood_door_cnt',
      label: '木門總樘數（廁所＋房間木門）',
      group: '門窗樘數',
      unit: '樘',
      value: cadMetrics.wood_door_cnt,
    },
    {
      key: 'toilet_door_cnt',
      label: '廁所木門樘數',
      group: '門窗樘數',
      unit: '樘',
      value: cadMetrics.toilet_door_cnt,
    },
    {
      key: 'room_door_cnt',
      label: '房間木門樘數',
      group: '門窗樘數',
      unit: '樘',
      value: cadMetrics.room_door_cnt,
    },
    {
      key: 'balcony_door_cnt',
      label: '工作陽台三合一門樘數',
      group: '門窗樘數',
      unit: '樘',
      value: cadMetrics.balcony_door_cnt,
    },
    {
      key: 'entry_door_cnt',
      label: '玄關大門樘數',
      group: '門窗樘數',
      unit: '樘',
      value: cadMetrics.entry_door_cnt,
    },
    {
      key: 'fire_door_cnt',
      label: '防火門樘數',
      group: '門窗樘數',
      unit: '樘',
      value: cadMetrics.fire_door_cnt,
    },
    {
      key: 'metal_frame_cnt',
      label: '鐵製門窗／金屬門框樘數',
      group: '門窗樘數',
      unit: '樘',
      value: cadMetrics.metal_frame_cnt,
    },
    {
      key: 'elevator_door_cnt',
      label: '電梯門樘數',
      group: '門窗樘數',
      unit: '樘',
      value: cadMetrics.elevator_door_cnt,
    },
    {
      key: 'kitchen_door_cnt',
      label: '廚房門樘數',
      group: '門窗樘數',
      unit: '樘',
      value: cadMetrics.kitchen_door_cnt,
    }
  );

  for (const catName of mergedCustom) {
    const stat = cm[catName];
    options.push({
      key: `custom_cnt::${catName}`,
      label: `${catName}樘數`,
      group: '門窗樘數',
      unit: '樘',
      value: stat?.qty ?? 0,
      customCategory: catName,
    });
  }

  // Group 3: Space bases
  options.push(
    {
      key: 'total_baths',
      label: '總浴廁數',
      group: '空間基數',
      unit: '間',
      value: bases.total_baths,
    },
    {
      key: 'total_units',
      label: '總戶數',
      group: '空間基數',
      unit: '戶',
      value: bases.total_units,
    },
    {
      key: 'total_kitchens',
      label: '總廚房數',
      group: '空間基數',
      unit: '廚',
      value: bases.total_kitchens,
    },
    {
      key: 'total_floors',
      label: '總樓層數（含非標準層）',
      group: '空間基數',
      unit: '層',
      value: cadMetrics.active_floors_total_mult,
    },
    {
      key: 'std_floors',
      label: '標準層數',
      group: '空間基數',
      unit: '層',
      value: bases.standard_floors,
    }
  );

  return options;
}

/**
 * Evaluates a single Chinese source key against live computed bases and CAD metrics.
 */
export function getBillingSourceValue(
  key: string,
  bases: ComputedSpaceBases,
  cadMetrics?: ComputedCadMetrics
): number {
  if (key.startsWith('custom_m::')) {
    const cat = key.slice('custom_m::'.length);
    if (cat === '金屬門框') return cadMetrics?.metal_frame_m ?? 0;
    if (cat === '廚房門') return cadMetrics?.kitchen_door_m ?? 0;
    return cadMetrics?.custom_category_metrics?.[cat]?.total_m ?? 0;
  }
  if (key.startsWith('custom_ext_m::')) {
    const cat = key.slice('custom_ext_m::'.length);
    if (cat === '金屬門框') return cadMetrics?.metal_frame_m ?? 0;
    if (cat === '廚房門') return cadMetrics?.kitchen_door_m ?? 0;
    return cadMetrics?.custom_category_metrics?.[cat]?.exterior_m ?? 0;
  }
  if (key.startsWith('custom_cnt::')) {
    const cat = key.slice('custom_cnt::'.length);
    if (cat === '金屬門框') return cadMetrics?.metal_frame_cnt ?? 0;
    if (cat === '廚房門') return cadMetrics?.kitchen_door_cnt ?? 0;
    return cadMetrics?.custom_category_metrics?.[cat]?.qty ?? 0;
  }
  switch (key) {
    case 'alum_exterior_m':
      return cadMetrics?.alum_exterior_m ?? 0;
    case 'alum_interior_m':
      return cadMetrics?.alum_interior_m ?? 0;
    case 'alum_cai':
      return cadMetrics?.alum_cai ?? 0;
    case 'room_win_ext_m':
      return cadMetrics?.room_win_ext_m ?? 0;
    case 'room_win_int_m':
      return cadMetrics?.room_win_int_m ?? 0;
    case 'balcony_win_ext_m':
      return cadMetrics?.balcony_win_ext_m ?? 0;
    case 'balcony_win_int_m':
      return cadMetrics?.balcony_win_int_m ?? 0;
    case 'smoke_win_ext_m':
      return cadMetrics?.smoke_win_ext_m ?? 0;
    case 'smoke_win_int_m':
      return cadMetrics?.smoke_win_int_m ?? 0;
    case 'toilet_win_ext_m':
      return cadMetrics?.toilet_win_ext_m ?? 0;
    case 'toilet_win_int_m':
      return cadMetrics?.toilet_win_int_m ?? 0;
    case 'balcony_door_ext_m':
      return cadMetrics?.balcony_door_ext_m ?? 0;
    case 'elevator_door_m':
      return cadMetrics?.elevator_door_m ?? 0;
    case 'elevator_door_cnt':
      return cadMetrics?.elevator_door_cnt ?? 0;
    case 'toilet_door_m':
      return cadMetrics?.toilet_door_m ?? 0;
    case 'balcony_door_int_m':
      return cadMetrics?.balcony_door_int_m ?? 0;
    case 'room_door_m':
      return cadMetrics?.room_door_m ?? 0;
    case 'bath_kitchen_m':
      return cadMetrics?.bath_kitchen_m ?? 0;
    case 'entry_door_m':
      return cadMetrics?.entry_door_m ?? 0;
    case 'fire_door_m':
      return cadMetrics?.fire_door_m ?? 0;
    case 'metal_frame_m':
      return cadMetrics?.metal_frame_m ?? 0;
    case 'kitchen_door_m':
      return cadMetrics?.kitchen_door_m ?? 0;
    case 'wood_door_base_m':
      return cadMetrics?.wood_door_base_m ?? 0;
    case 'wood_door_cnt':
      return cadMetrics?.wood_door_cnt ?? 0;
    case 'toilet_door_cnt':
      return cadMetrics?.toilet_door_cnt ?? 0;
    case 'room_door_cnt':
      return cadMetrics?.room_door_cnt ?? 0;
    case 'balcony_door_cnt':
      return cadMetrics?.balcony_door_cnt ?? 0;
    case 'entry_door_cnt':
      return cadMetrics?.entry_door_cnt ?? 0;
    case 'fire_door_cnt':
      return cadMetrics?.fire_door_cnt ?? 0;
    case 'metal_frame_cnt':
      return cadMetrics?.metal_frame_cnt ?? 0;
    case 'kitchen_door_cnt':
      return cadMetrics?.kitchen_door_cnt ?? 0;
    case 'total_baths':
      return bases.total_baths;
    case 'total_units':
      return bases.total_units;
    case 'total_kitchens':
      return bases.total_kitchens;
    case 'total_floors':
      return cadMetrics?.active_floors_total_mult ?? bases.standard_floors;
    case 'std_floors':
      return bases.standard_floors;
    default:
      return 0;
  }
}

export function getBillingSourceLabel(key: string): string {
  if (key.startsWith('custom_m::')) return `${key.slice('custom_m::'.length)}米數`;
  if (key.startsWith('custom_ext_m::')) return `${key.slice('custom_ext_m::'.length)}單面外框米數`;
  if (key.startsWith('custom_cnt::')) return `${key.slice('custom_cnt::'.length)}樘數`;
  const labels: Record<string, string> = {
    alum_exterior_m: '鋁門窗外牆合併米數',
    alum_interior_m: '鋁門窗室內側合併米數',
    alum_cai: '鋁門窗拆紙才數',
    room_win_ext_m: '房間／落地鋁窗外框',
    room_win_int_m: '房間／落地鋁窗室內側',
    balcony_win_ext_m: '工作陽台二次窗外框',
    balcony_win_int_m: '工作陽台二次窗室內側',
    smoke_win_ext_m: '梯廳排煙窗外框',
    smoke_win_int_m: '梯廳排煙窗室內側',
    toilet_win_ext_m: '廁所鋁窗外框',
    toilet_win_int_m: '廁所鋁窗室內側',
    balcony_door_ext_m: '工作陽台三合一門外框',
    elevator_door_m: '電梯門米數',
    elevator_door_cnt: '電梯門樘數',
    toilet_door_m: '廁所木門米數',
    balcony_door_int_m: '工作陽台三合一門室內側',
    room_door_m: '房間木門米數',
    bath_kitchen_m: '浴廚室內門米數',
    entry_door_m: '玄關大門米數',
    fire_door_m: '防火門米數',
    metal_frame_m: '鐵製門窗／金屬門框米數',
    kitchen_door_m: '廚房木門米數',
    wood_door_base_m: '木門框底座總寬',
    wood_door_cnt: '木門總樘數',
    toilet_door_cnt: '廁所木門樘數',
    room_door_cnt: '房間木門樘數',
    balcony_door_cnt: '工作陽台三合一門樘數',
    entry_door_cnt: '玄關大門樘數',
    fire_door_cnt: '防火門樘數',
    metal_frame_cnt: '鐵製門窗／金屬門框樘數',
    kitchen_door_cnt: '廚房木門樘數',
    total_baths: '總浴廁數',
    total_units: '總戶數',
    total_kitchens: '總廚房數',
    total_floors: '總樓層數',
    std_floors: '標準層數',
  };
  return labels[key] || key;
}

/**
 * Infers Chinese checkbox source_keys from an existing BillingItemConfig (backward compatible with legacy formula strings).
 */
export function inferSourceKeysFromItem(item: BillingItemConfig): string[] {
  if (Array.isArray(item.source_keys)) {
    return item.source_keys;
  }
  const f = (item.formula || '').trim();
  if (item.kind === 'cad_custom_category' && item.custom_category_name) {
    if (f === 'cat_ext_m') return [`custom_ext_m::${item.custom_category_name}`];
    if (f === 'cat_cnt') return [`custom_cnt::${item.custom_category_name}`];
    return [`custom_m::${item.custom_category_name}`];
  }

  const keys: string[] = [];
  const push = (k: string) => {
    if (!keys.includes(k)) keys.push(k);
  };

  if (f.includes('alum_total_m')) {
    push('alum_exterior_m');
    push('alum_interior_m');
  }
  if (f.includes('alum_exterior_m')) push('alum_exterior_m');
  if (f.includes('alum_interior_m')) push('alum_interior_m');
  if (f.includes('alum_cai') || f.includes('alum_area_m2')) push('alum_cai');
  if (f.includes('bath_kitchen_m')) {
    push('toilet_door_m');
    push('balcony_door_int_m');
  }
  if (f.includes('toilet_door_m')) push('toilet_door_m');
  if (f.includes('balcony_door_int_m')) push('balcony_door_int_m');
  if (f.includes('room_door_m')) push('room_door_m');
  if (f.includes('entry_door_m')) push('entry_door_m');
  if (f.includes('fire_door_m')) push('fire_door_m');
  if (f.includes('metal_frame_m')) push('metal_frame_m');
  if (f.includes('kitchen_door_m')) push('kitchen_door_m');
  if (f.includes('wood_door_base_m')) push('wood_door_base_m');
  if (f.includes('wood_door_cnt')) push('wood_door_cnt');
  if (f.includes('toilet_door_cnt')) push('toilet_door_cnt');
  if (f.includes('room_door_cnt')) push('room_door_cnt');
  if (f.includes('balcony_door_cnt')) push('balcony_door_cnt');
  if (f.includes('entry_door_cnt')) push('entry_door_cnt');
  if (f.includes('fire_door_cnt')) push('fire_door_cnt');
  if (f.includes('metal_frame_cnt')) push('metal_frame_cnt');
  if (f.includes('kitchen_door_cnt')) push('kitchen_door_cnt');
  if (f.includes('total_baths')) push('total_baths');
  if (f.includes('total_units')) push('total_units');
  if (f.includes('total_kitchens')) push('total_kitchens');
  if (f.includes('total_floors')) push('total_floors');
  if (f.includes('std_floors')) push('std_floors');

  if (keys.length === 0) {
    if (item.kind === 'cad_alum_silicone') return ['alum_exterior_m', 'alum_interior_m'];
    if (item.kind === 'cad_alum_peel') return ['alum_cai'];
    if (item.kind === 'cad_bath_kitchen') return ['toilet_door_m', 'balcony_door_int_m'];
    if (item.kind === 'cad_entry_door') return ['entry_door_m'];
    if (item.kind === 'cad_fire_door') return ['fire_door_m'];
    if (item.kind === 'cad_wood_door_base') return ['wood_door_cnt'];
  }

  return keys;
}

/**
 * Helper to aggregate matrix_rows by code for transparent breakdown lines.
 */
function summarizeCodes(
  rows: MatrixRow[],
  measureFn: (r: MatrixRow) => number
): { codesText: string; totalQty: number; totalMeasure: number } {
  const byCode = new Map<string, { qty: number; measure: number }>();
  for (const r of rows) {
    const m = measureFn(r);
    if (m <= 0 && r.total_qty <= 0) continue;
    const prev = byCode.get(r.code) || { qty: 0, measure: 0 };
    prev.qty += r.total_qty;
    prev.measure = round2(prev.measure + m);
    byCode.set(r.code, prev);
  }
  const sorted = Array.from(byCode.entries()).sort(([a], [b]) =>
    a.localeCompare(b, 'zh-Hant', { numeric: true })
  );
  const totalQty = sorted.reduce((s, [, v]) => s + v.qty, 0);
  const totalMeasure = round2(sorted.reduce((s, [, v]) => s + v.measure, 0));
  const codesText =
    sorted.length > 0
      ? sorted.map(([c, v]) => `${c} 實際 ${v.qty} 樘`).join('、')
      : '目前無門窗';
  return { codesText, totalQty, totalMeasure };
}

function buildSourceBreakdownLine(
  sourceKey: string,
  computed: ComputedProjectResult
): BreakdownLine {
  const { matrix_rows, space_bases, cad_metrics } = computed;

  if (sourceKey === 'alum_exterior_m') {
    const rows = matrix_rows.filter(
      (r) =>
        r.category === '落地窗、房間窗' ||
        r.category === '工作陽台二次窗' ||
        r.category === '廁所窗' ||
        r.category === '梯廳排煙窗' ||
        r.category === '工作陽台三合一門'
    );
    const s = summarizeCodes(rows, (r) => r.exterior_m);
    return {
      label: '鋁門窗外牆（含三合一門外框）',
      detail: s.codesText,
      valueText: `${cad_metrics.alum_exterior_m.toLocaleString()} 米`,
    };
  }
  if (sourceKey === 'alum_interior_m') {
    const rows = matrix_rows.filter(
      (r) =>
        (r.category === '落地窗、房間窗' ||
          r.category === '工作陽台二次窗' ||
          r.category === '廁所窗' ||
          r.category === '梯廳排煙窗') &&
        r.need_interior_caulk
    );
    const s = summarizeCodes(rows, (r) => r.interior_m);
    return {
      label: '鋁門窗（含室內側）',
      detail: s.codesText,
      valueText: `${cad_metrics.alum_interior_m.toLocaleString()} 米`,
    };
  }
  if (sourceKey === 'alum_cai') {
    const rows = matrix_rows.filter(
      (r) =>
        r.category === '落地窗、房間窗' ||
        r.category === '工作陽台二次窗' ||
        r.category === '廁所窗' ||
        r.category === '梯廳排煙窗' ||
        r.category === '工作陽台三合一門'
    );
    const s = summarizeCodes(rows, (r) => r.cai);
    return {
      label: '鋁門窗面積換算（1 m² = 10.89 才）',
      detail: s.codesText,
      valueText: `${cad_metrics.alum_cai.toLocaleString()} 才`,
    };
  }
  if (sourceKey === 'toilet_door_m') {
    const rows = matrix_rows.filter((r) => r.category === '廁所木門' && r.need_interior_caulk);
    const s = summarizeCodes(rows, (r) => r.interior_m);
    return {
      label: '廁所木門（室內側）',
      detail: s.codesText,
      valueText: `${cad_metrics.toilet_door_m.toLocaleString()} 米`,
    };
  }
  if (sourceKey === 'balcony_door_int_m') {
    const rows = matrix_rows.filter(
      (r) => r.category === '工作陽台三合一門' && r.need_interior_caulk
    );
    const s = summarizeCodes(rows, (r) => r.interior_m);
    return {
      label: '工作陽台三合一門（室內側）',
      detail: s.codesText,
      valueText: `${cad_metrics.balcony_door_int_m.toLocaleString()} 米`,
    };
  }
  if (sourceKey === 'room_door_m') {
    const rows = matrix_rows.filter((r) => r.category === '房間木門' && r.need_interior_caulk);
    const s = summarizeCodes(rows, (r) => r.interior_m);
    return {
      label: '房間木門（室內側）',
      detail: s.codesText,
      valueText: `${cad_metrics.room_door_m.toLocaleString()} 米`,
    };
  }
  if (sourceKey === 'entry_door_m') {
    const rows = matrix_rows.filter((r) => r.category === '玄關門');
    const s = summarizeCodes(rows, (r) => r.total_m);
    return {
      label: '玄關門',
      detail: s.codesText,
      valueText: `${cad_metrics.entry_door_m.toLocaleString()} 米`,
    };
  }
  if (sourceKey === 'fire_door_m') {
    const rows = matrix_rows.filter((r) => r.category === '梯廳防火門');
    const s = summarizeCodes(rows, (r) => r.total_m);
    return {
      label: '梯廳防火門',
      detail: s.codesText,
      valueText: `${cad_metrics.fire_door_m.toLocaleString()} 米`,
    };
  }
  if (sourceKey === 'metal_frame_m' || sourceKey === 'metal_frame_cnt') {
    const rows = matrix_rows.filter((r) => r.category === '鐵製門窗');
    const s = summarizeCodes(rows, (r) =>
      sourceKey === 'metal_frame_cnt' ? r.total_qty : r.total_m
    );
    return {
      label: sourceKey === 'metal_frame_cnt' ? '鐵製門窗／金屬門框（樘數）' : '鐵製門窗／金屬門框',
      detail: s.codesText,
      valueText:
        sourceKey === 'metal_frame_cnt'
          ? `${cad_metrics.metal_frame_cnt.toLocaleString()} 樘`
          : `${cad_metrics.metal_frame_m.toLocaleString()} 米`,
    };
  }
  if (sourceKey === 'elevator_door_m' || sourceKey === 'elevator_door_cnt') {
    const rows = matrix_rows.filter((r) => r.category === '電梯門');
    const s = summarizeCodes(rows, (r) =>
      sourceKey === 'elevator_door_cnt' ? r.total_qty : r.total_m
    );
    return {
      label: sourceKey === 'elevator_door_cnt' ? '電梯門（樘數）' : '電梯門',
      detail: s.codesText,
      valueText:
        sourceKey === 'elevator_door_cnt'
          ? `${cad_metrics.elevator_door_cnt.toLocaleString()} 樘`
          : `${cad_metrics.elevator_door_m.toLocaleString()} 米`,
    };
  }
  if (sourceKey === 'kitchen_door_m' || sourceKey === 'kitchen_door_cnt') {
    const rows = matrix_rows.filter((r) => r.category === '廚房木門');
    const s = summarizeCodes(rows, (r) =>
      sourceKey === 'kitchen_door_cnt' ? r.total_qty : r.total_m
    );
    return {
      label: sourceKey === 'kitchen_door_cnt' ? '廚房木門（樘數）' : '廚房木門',
      detail: s.codesText,
      valueText:
        sourceKey === 'kitchen_door_cnt'
          ? `${cad_metrics.kitchen_door_cnt.toLocaleString()} 樘`
          : `${cad_metrics.kitchen_door_m.toLocaleString()} 米`,
    };
  }
  if (sourceKey === 'toilet_door_cnt' || sourceKey === 'room_door_cnt') {
    const targetCat = sourceKey === 'toilet_door_cnt' ? '廁所木門' : '房間木門';
    const rows = matrix_rows.filter((r) => r.category === targetCat);
    const s = summarizeCodes(rows, (r) => r.total_qty);
    return {
      label: `${targetCat}（樘數）`,
      detail: s.codesText,
      valueText: `${(sourceKey === 'toilet_door_cnt'
        ? cad_metrics.toilet_door_cnt
        : cad_metrics.room_door_cnt
      ).toLocaleString()} 樘`,
    };
  }
  if (sourceKey === 'wood_door_cnt' || sourceKey === 'wood_door_base_m') {
    const rows = matrix_rows.filter(
      (r) => r.category === '廁所木門' || r.category === '房間木門'
    );
    const s = summarizeCodes(rows, (r) => r.total_qty);
    return {
      label: sourceKey === 'wood_door_cnt' ? '木門框（廁所＋房間木門）' : '木門框底座總寬',
      detail: s.codesText,
      valueText:
        sourceKey === 'wood_door_cnt'
          ? `${cad_metrics.wood_door_cnt.toLocaleString()} 樘`
          : `${cad_metrics.wood_door_base_m.toLocaleString()} 米`,
    };
  }
  if (sourceKey.startsWith('custom_m::') || sourceKey.startsWith('custom_ext_m::') || sourceKey.startsWith('custom_cnt::')) {
    const isExt = sourceKey.startsWith('custom_ext_m::');
    const isCnt = sourceKey.startsWith('custom_cnt::');
    const catName = sourceKey.split('::')[1];
    const rows = matrix_rows.filter((r) => r.category === catName);
    const s = summarizeCodes(rows, (r) => (isExt ? r.exterior_m : isCnt ? r.total_qty : r.total_m));
    const stat = cad_metrics.custom_category_metrics?.[catName];
    return {
      label: isExt ? `${catName}（單面外框）` : isCnt ? `${catName}（樘數）` : `${catName}（含室內側）`,
      detail: s.codesText,
      valueText: isCnt
        ? `${(stat?.qty ?? 0).toLocaleString()} 樘`
        : `${(isExt ? stat?.exterior_m ?? 0 : stat?.total_m ?? 0).toLocaleString()} 米`,
    };
  }

  const val = getBillingSourceValue(sourceKey, space_bases, cad_metrics);
  const label = getBillingSourceLabel(sourceKey);
  const unit = sourceKey.includes('_cnt')
    ? '樘'
    : sourceKey === 'total_baths'
      ? '間'
      : sourceKey === 'total_units'
        ? '戶'
        : sourceKey === 'total_kitchens'
          ? '廚'
          : sourceKey.includes('floors')
            ? '層'
            : '';
  return {
    label,
    valueText: `${val.toLocaleString()}${unit ? ` ${unit}` : ''}`,
  };
}

/**
 * Generates human-readable Chinese breakdown lines for the 「🧮 計算基礎」 sub-tab.
 */
export function buildItemBreakdownLines(
  item: BillingItemConfig,
  computed: ComputedProjectResult
): BreakdownLine[] {
  const { space_bases, cad_metrics } = computed;

  if (item.manual_qty_override != null) {
    return [
      {
        label: '手動固定數量覆寫',
        detail: '使用者於編輯視窗直接指定數量',
        valueText: `${item.manual_qty_override.toLocaleString()} ${item.unit}`,
      },
    ];
  }

  if (item.kind === 'exhaust_hood' && item.exhaust_config) {
    const cfg = item.exhaust_config;
    const lines: BreakdownLine[] = [];
    if (cfg.toilet_exhaust) {
      lines.push({
        label: '廁所排氣罩',
        detail: `連動全案總浴廁數`,
        valueText: `${space_bases.total_baths.toLocaleString()} 處`,
      });
    }
    if (cfg.range_hood) {
      lines.push({
        label: '廚房抽油煙機罩',
        detail: `連動全案總廚房數`,
        valueText: `${space_bases.total_kitchens.toLocaleString()} 處`,
      });
    }
    if (cfg.water_heater) {
      lines.push({
        label: '熱水器強排罩',
        detail: `連動全案總戶數`,
        valueText: `${space_bases.total_units.toLocaleString()} 處`,
      });
    }
    if (cfg.floor1_extra) {
      lines.push({
        label: '1F 公設／店面補數',
        valueText: `${cfg.floor1_extra > 0 ? '+' : ''}${cfg.floor1_extra} 處`,
      });
    }
    const adjPerFloor = Object.values(cfg.per_unit_adjust || {}).reduce(
      (a, b) => a + (Number(b) || 0),
      0
    );
    if (adjPerFloor !== 0) {
      lines.push({
        label: '標準層各戶微調',
        detail: `單層 ${adjPerFloor > 0 ? '+' : ''}${adjPerFloor} × ${space_bases.standard_floors} 層`,
        valueText: `${adjPerFloor * space_bases.standard_floors} 處`,
      });
    }
    return lines.length > 0
      ? lines
      : [{ label: '尚未勾選任何排煙罩項目', valueText: '0 處' }];
  }

  if (
    (item.kind === 'toilet_base' || item.kind === 'undermount_basin') &&
    item.sanitary_config
  ) {
    const cfg = item.sanitary_config;
    const lines: BreakdownLine[] = [];
    if (cfg.mode === 'all_dry') {
      lines.push({
        label: '全乾式衛浴（＝全案總浴廁數）',
        detail: `標準層 ${space_bases.baths_per_floor} 浴 × ${space_bases.standard_floors} 層（含非標準層）`,
        valueText: `${space_bases.total_baths.toLocaleString()} ${item.unit}`,
      });
    } else if (cfg.mode === 'master_only') {
      lines.push({
        label: '僅主浴施作（＝全案總戶數）',
        detail: `每層 ${space_bases.units_per_floor} 戶 × ${space_bases.standard_floors} 層`,
        valueText: `${space_bases.total_units.toLocaleString()} ${item.unit}`,
      });
    } else if (cfg.mode === 'per_unit') {
      const sumPerFloor = Object.values(cfg.per_unit_counts || {}).reduce(
        (a, b) => a + (Number(b) || 0),
        0
      );
      const detail = Object.entries(cfg.per_unit_counts || {})
        .filter(([, v]) => v > 0)
        .map(([u, v]) => `${u}:${v}`)
        .join('、');
      lines.push({
        label: `各戶自訂（單層 ${sumPerFloor} × ${space_bases.standard_floors} 層）`,
        detail: detail || '未設定各戶數',
        valueText: `${(sumPerFloor * space_bases.standard_floors).toLocaleString()} ${item.unit}`,
      });
    } else {
      lines.push({
        label: '手動輸入總數',
        valueText: `${(cfg.manual_qty || 0).toLocaleString()} ${item.unit}`,
      });
    }
    if (cfg.floor1_delta) {
      lines.push({
        label: '1F 公廁增減數',
        valueText: `${cfg.floor1_delta > 0 ? '+' : ''}${cfg.floor1_delta} ${item.unit}`,
      });
    }
    return lines;
  }

  if (item.kind === 'block' && !item.source_keys && item.link_mode !== 'formula') {
    const mult = item.base_multiplier ?? 1;
    switch (item.link_mode) {
      case 'per_unit':
        return [
          {
            label: '連動全案總戶數',
            detail: `${space_bases.total_units} 戶 × 倍率 ${mult}`,
            valueText: `${round2(space_bases.total_units * mult).toLocaleString()} ${item.unit}`,
          },
        ];
      case 'per_bath':
        return [
          {
            label: '連動全案總浴廁數',
            detail: `${space_bases.total_baths} 間 × 倍率 ${mult}`,
            valueText: `${round2(space_bases.total_baths * mult).toLocaleString()} ${item.unit}`,
          },
        ];
      case 'per_kitchen':
        return [
          {
            label: '連動全案總廚房數',
            detail: `${space_bases.total_kitchens} 廚 × 倍率 ${mult}`,
            valueText: `${round2(space_bases.total_kitchens * mult).toLocaleString()} ${item.unit}`,
          },
        ];
      case 'per_floor':
        return [
          {
            label: '連動全案總樓層數',
            detail: `${cad_metrics.active_floors_total_mult} 層 × 倍率 ${mult}`,
            valueText: `${round2(cad_metrics.active_floors_total_mult * mult).toLocaleString()} ${item.unit}`,
          },
        ];
      case 'manual':
      default:
        return [
          {
            label: '手動固定數量',
            valueText: `${(item.manual_qty ?? 0).toLocaleString()} ${item.unit}`,
          },
        ];
    }
  }

  // CAD items & source-checked blocks
  const keys = inferSourceKeysFromItem(item);
  if (keys.length === 0) {
    return [{ label: '尚未勾選資料來源', valueText: `0 ${item.unit}` }];
  }
  return keys.map((k) => buildSourceBreakdownLine(k, computed));
}
