import type {
  BillingItemConfig,
  BlockLinkMode,
  QuoteEquipmentLink,
  QuoteItemSourceMode,
  QuoteTemplate,
  QuoteTemplateItem,
} from '../types/project';
import { getBillingSourceLabel } from './billingSources';

export interface AutoMatchResult {
  source_mode: QuoteItemSourceMode;
  source_keys: string[];
  equipment_link?: QuoteEquipmentLink;
  default_manual_qty?: number;
  summaryLabel: string;
}

export const EQUIPMENT_LINK_LABELS: Record<QuoteEquipmentLink, string> = {
  manual_zero: '設備與其他（預設 0，手動調整）',
  per_bath: '設備與其他（連動總浴廁數）',
  per_kitchen: '設備與其他（連動總廚房數）',
  per_unit: '設備與其他（連動總戶數）',
  per_floor: '設備與其他（連動總樓層數）',
};

/**
 * Formats a concise Chinese badge label describing how a QuoteTemplateItem calculates quantity.
 */
export function formatQuoteItemSourceSummary(item: {
  source_mode: QuoteItemSourceMode;
  source_keys: string[];
  equipment_link?: QuoteEquipmentLink;
}): string {
  if (item.source_mode === 'equipment') {
    const link = item.equipment_link || 'manual_zero';
    return EQUIPMENT_LINK_LABELS[link] || '設備與其他獨立品項';
  }
  if (!item.source_keys || item.source_keys.length === 0) {
    return '未綁定來源（0）';
  }
  return item.source_keys.map((k) => getBillingSourceLabel(k)).join(' + ');
}

/**
 * Keyword-based automatic source matcher for quote line items (including compound parenthetical items
 * such as Hsingfufa's `(門框.玄關門.電梯門框.踢腳板)` and `(窗框.門框.浴缸.門檻.浴室………等處)`).
 */
export function autoMatchQuoteItemSource(itemName: string, unit = ''): AutoMatchResult {
  const raw = (itemName || '').trim();
  const normalized = raw
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/\s+/g, '');
  const cleanUnit = (unit || '').trim().toUpperCase();

  const makeCad = (keys: string[]): AutoMatchResult => {
    const deduped = Array.from(new Set(keys));
    return {
      source_mode: 'cad_sources',
      source_keys: deduped,
      summaryLabel: formatQuoteItemSourceSummary({
        source_mode: 'cad_sources',
        source_keys: deduped,
      }),
    };
  };

  const makeEquip = (link: QuoteEquipmentLink = 'manual_zero'): AutoMatchResult => ({
    source_mode: 'equipment',
    source_keys: [],
    equipment_link: link,
    default_manual_qty: 0,
    summaryLabel: formatQuoteItemSourceSummary({
      source_mode: 'equipment',
      source_keys: [],
      equipment_link: link,
    }),
  });

  // 1. Compound parenthetical items & dry/wet type matching (e.g. 興富發 【一般型】 vs 【防霉型】)
  const isAntiMoldName = normalized.includes('防霉') || normalized.includes('防黴');
  const isGeneralName = normalized.includes('一般型') && !isAntiMoldName;
  if (isGeneralName) {
    return makeCad([
      'room_win_ext_m',
      'balcony_win_ext_m',
      'smoke_win_ext_m',
      'balcony_door_ext_m',
      'room_door_m',
      'entry_door_m',
      'fire_door_m',
      'metal_frame_m',
      'elevator_door_m',
    ]);
  }
  if (isAntiMoldName) {
    return makeCad([
      'toilet_win_ext_m',
      'toilet_win_int_m',
      'toilet_door_m',
      'kitchen_door_m',
    ]);
  }

  const parenMatch = normalized.match(/\(([^()]+)\)/);
  if (parenMatch) {
    const inside = parenMatch[1];
    const hasCompoundSeparator = /[.、,，・/…\u2026]/.test(inside);
    if (hasCompoundSeparator) {
      const keys: string[] = [];
      const isAntiMold =
        normalized.includes('防霉') ||
        inside.includes('浴室') ||
        inside.includes('浴廁') ||
        inside.includes('浴缸');
      const isGeneralType = normalized.includes('一般型') || inside.includes('電梯門框');

      if (inside.includes('窗框') || inside.includes('鋁門窗') || inside.includes('鋁窗')) {
        keys.push('alum_exterior_m');
        if (isAntiMold || inside.includes('室內')) {
          keys.push('alum_interior_m');
        }
      }
      if (inside.includes('玄關門') || inside.includes('玄關大門')) {
        keys.push('entry_door_m');
      }
      if (inside.includes('防火門')) {
        keys.push('fire_door_m');
      }
      if (
        inside.includes('金屬門') ||
        inside.includes('電梯門框') ||
        (inside.includes('門框') && isGeneralType && !isAntiMold)
      ) {
        keys.push('metal_frame_m');
      }
      if (inside.includes('浴室') || inside.includes('浴廁') || inside.includes('廁所')) {
        keys.push('toilet_door_m');
        if (isAntiMold || inside.includes('門框')) {
          keys.push('kitchen_door_m');
        }
      }
      if (inside.includes('廚房')) {
        keys.push('kitchen_door_m');
      }
      if (inside.includes('三合一')) {
        keys.push('balcony_door_int_m');
      }
      if (inside.includes('房間門') || inside.includes('臥室門')) {
        keys.push('room_door_m');
      }

      if (keys.length > 0) {
        return makeCad(keys);
      }
    }
  }

  // 2. Peel / 拆紙
  if (normalized.includes('拆紙')) {
    return makeCad(['alum_cai']);
  }

  // 3. Bath/Kitchen interior door & window
  if (
    normalized.includes('浴廚') ||
    ((normalized.includes('浴室') || normalized.includes('浴廁')) && normalized.includes('門窗'))
  ) {
    return makeCad(['toilet_door_m', 'kitchen_door_m', 'alum_interior_m']);
  }

  // 4. Wood door base (木門框底座 — 包含房間木門、廁所木門、廚房木門)
  if (normalized.includes('木門框底座') || (normalized.includes('木門') && normalized.includes('底座'))) {
    return makeCad(['room_door_cnt', 'toilet_door_cnt', 'kitchen_door_cnt']);
  }

  // 5. Space-linked equipment items
  if (normalized.includes('馬桶')) {
    return makeEquip('per_bath');
  }
  if (
    normalized.includes('下崁臉盆') ||
    normalized.includes('下嵌臉盆') ||
    (normalized.includes('下崁') && normalized.includes('臉盆'))
  ) {
    return makeEquip('per_bath');
  }
  if (normalized.includes('排煙罩')) {
    return makeEquip('per_kitchen');
  }

  // 6. Independent manual-zero equipment items
  const manualEquipKeywords = [
    '檯面臉盆',
    '台面臉盆',
    '浴缸',
    '維修孔',
    '消防箱',
    '消防閘門',
    '排煙閘門',
    '浴室地板',
    '點工',
    '淋浴門檻',
    '廚具檯面',
    '踢腳板',
  ];
  if (manualEquipKeywords.some((kw) => normalized.includes(kw))) {
    return makeEquip('manual_zero');
  }

  if (normalized.includes('電梯門')) {
    return makeCad(['elevator_door_m']);
  }

  // 7. Specific door/window CAD categories
  if (
    (normalized.includes('鋁門窗') || normalized.includes('鋁窗') || normalized.includes('窗框')) &&
    !normalized.includes('拆紙')
  ) {
    if (normalized.includes('室內') && !normalized.includes('外框') && !normalized.includes('塞水路')) {
      return makeCad(['alum_interior_m']);
    }
    if (normalized.includes('外框') && normalized.includes('室內')) {
      return makeCad(['alum_exterior_m', 'alum_interior_m']);
    }
    return makeCad(['alum_exterior_m']);
  }

  if (normalized.includes('玄關門') || normalized.includes('玄關大門')) {
    return makeCad(['entry_door_m']);
  }
  if (normalized.includes('防火門')) {
    return makeCad(['fire_door_m']);
  }
  if (normalized.includes('金屬門')) {
    return makeCad(['metal_frame_m']);
  }
  if (normalized.includes('廚房門')) {
    return makeCad(['kitchen_door_m']);
  }
  if (normalized.includes('廁所木門') || normalized.includes('廁所門')) {
    return makeCad(['toilet_door_m']);
  }
  if (normalized.includes('房間木門') || normalized.includes('房間門')) {
    return makeCad(['room_door_m']);
  }
  if (normalized.includes('三合一')) {
    return makeCad(['balcony_door_int_m']);
  }

  // 8. Unit-based fallback
  if (cleanUnit === '才') {
    return makeCad(['alum_cai']);
  }

  return makeEquip('manual_zero');
}

// =========================================================================
// 3 Built-In Builder Quote Templates
// =========================================================================

export const BUILTIN_QUOTE_TEMPLATES: QuoteTemplate[] = [
  {
    id: 'qt_baojia_original',
    name: '恩宇－寶佳原單價版',
    builder_name: '寶佳建設',
    description: '寶佳原報價單（共 17 項，鋁窗 $66/M、室內 $50/M、拆紙 $3/才）',
    updated_at: '2026-12-15T00:00:00Z',
    is_builtin: true,
    items: [
      {
        id: 'bj_orig_01',
        name: '鋁門窗塞水路矽膠',
        unit: 'M',
        unit_price: 66,
        loss_factor: 1.0,
        source_mode: 'cad_sources',
        source_keys: ['alum_exterior_m'],
      },
      {
        id: 'bj_orig_02',
        name: '浴廚室內門窗矽膠',
        unit: 'M',
        unit_price: 50,
        loss_factor: 1.0,
        source_mode: 'cad_sources',
        source_keys: ['toilet_door_m', 'room_door_m', 'kitchen_door_m', 'alum_interior_m'],
      },
      {
        id: 'bj_orig_03',
        name: '金屬門框矽膠',
        unit: 'M',
        unit_price: 50,
        loss_factor: 1.0,
        source_mode: 'cad_sources',
        source_keys: ['metal_frame_m'],
      },
      {
        id: 'bj_orig_04',
        name: '玄關門外框矽膠',
        unit: 'M',
        unit_price: 50,
        loss_factor: 1.0,
        source_mode: 'cad_sources',
        source_keys: ['entry_door_m'],
      },
      {
        id: 'bj_orig_05',
        name: '防火門矽膠',
        unit: 'M',
        unit_price: 50,
        loss_factor: 1.0,
        source_mode: 'cad_sources',
        source_keys: ['fire_door_m'],
      },
      {
        id: 'bj_orig_06',
        name: '浴缸矽膠',
        unit: 'M',
        unit_price: 50,
        loss_factor: 1.0,
        source_mode: 'equipment',
        source_keys: [],
        equipment_link: 'manual_zero',
        default_manual_qty: 0,
      },
      {
        id: 'bj_orig_07',
        name: '浴缸維修孔',
        unit: '只',
        unit_price: 50,
        loss_factor: 1.0,
        source_mode: 'equipment',
        source_keys: [],
        equipment_link: 'manual_zero',
        default_manual_qty: 0,
      },
      {
        id: 'bj_orig_08',
        name: '排煙罩矽膠',
        unit: '只',
        unit_price: 60,
        loss_factor: 1.0,
        source_mode: 'equipment',
        source_keys: [],
        equipment_link: 'per_kitchen',
      },
      {
        id: 'bj_orig_09',
        name: '消防箱矽膠',
        unit: 'M',
        unit_price: 50,
        loss_factor: 1.0,
        source_mode: 'equipment',
        source_keys: [],
        equipment_link: 'manual_zero',
        default_manual_qty: 0,
      },
      {
        id: 'bj_orig_10',
        name: '電梯門矽膠',
        unit: 'M',
        unit_price: 50,
        loss_factor: 1.0,
        source_mode: 'cad_sources',
        source_keys: ['elevator_door_m'],
      },
      {
        id: 'bj_orig_11',
        name: '下崁臉盆矽膠',
        unit: '只',
        unit_price: 90,
        loss_factor: 1.0,
        source_mode: 'equipment',
        source_keys: [],
        equipment_link: 'per_bath',
      },
      {
        id: 'bj_orig_12',
        name: '木門框底座矽膠',
        unit: '樘',
        unit_price: 70,
        loss_factor: 1.0,
        source_mode: 'cad_sources',
        source_keys: ['room_door_cnt', 'toilet_door_cnt', 'kitchen_door_cnt'],
      },
      {
        id: 'bj_orig_13',
        name: '馬桶底座矽膠',
        unit: '個',
        unit_price: 115,
        loss_factor: 1.0,
        source_mode: 'equipment',
        source_keys: [],
        equipment_link: 'per_bath',
      },
      {
        id: 'bj_orig_14',
        name: '鋁窗拆紙工程',
        unit: '才',
        unit_price: 3,
        loss_factor: 1.0,
        source_mode: 'cad_sources',
        source_keys: ['alum_cai'],
      },
      {
        id: 'bj_orig_15',
        name: '檯面臉盆矽膠',
        unit: 'M',
        unit_price: 50,
        loss_factor: 1.0,
        source_mode: 'equipment',
        source_keys: [],
        equipment_link: 'manual_zero',
        default_manual_qty: 0,
      },
      {
        id: 'bj_orig_16',
        name: '浴室地板矽膠',
        unit: 'M',
        unit_price: 50,
        loss_factor: 1.0,
        source_mode: 'equipment',
        source_keys: [],
        equipment_link: 'manual_zero',
        default_manual_qty: 0,
      },
      {
        id: 'bj_orig_17',
        name: '消防閘門矽膠',
        unit: 'M',
        unit_price: 50,
        loss_factor: 1.0,
        source_mode: 'equipment',
        source_keys: [],
        equipment_link: 'manual_zero',
        default_manual_qty: 0,
      },
    ],
  },
  {
    id: 'qt_baojia_taichung',
    name: '恩宇－寶佳議價後版（台中）',
    builder_name: '寶佳建設（台中）',
    description: '寶佳議價後台中版（共 17 項，鋁窗 $60/M、門框 $45/M、拆紙 $2.7/才）',
    updated_at: '2026-12-15T00:00:00Z',
    is_builtin: true,
    items: [
      {
        id: 'bj_tc_01',
        name: '玄關門外框矽膠',
        unit: 'M',
        unit_price: 45,
        loss_factor: 1.0,
        source_mode: 'cad_sources',
        source_keys: ['entry_door_m'],
      },
      {
        id: 'bj_tc_02',
        name: '金屬門框矽膠',
        unit: 'M',
        unit_price: 45,
        loss_factor: 1.0,
        source_mode: 'cad_sources',
        source_keys: ['metal_frame_m'],
      },
      {
        id: 'bj_tc_03',
        name: '排煙罩矽膠',
        unit: '只',
        unit_price: 54,
        loss_factor: 1.0,
        source_mode: 'equipment',
        source_keys: [],
        equipment_link: 'per_kitchen',
      },
      {
        id: 'bj_tc_04',
        name: '浴缸矽膠',
        unit: 'M',
        unit_price: 45,
        loss_factor: 1.0,
        source_mode: 'equipment',
        source_keys: [],
        equipment_link: 'manual_zero',
        default_manual_qty: 0,
      },
      {
        id: 'bj_tc_05',
        name: '浴缸維修孔',
        unit: '只',
        unit_price: 45,
        loss_factor: 1.0,
        source_mode: 'equipment',
        source_keys: [],
        equipment_link: 'manual_zero',
        default_manual_qty: 0,
      },
      {
        id: 'bj_tc_06',
        name: '防火門矽膠',
        unit: 'M',
        unit_price: 45,
        loss_factor: 1.0,
        source_mode: 'cad_sources',
        source_keys: ['fire_door_m'],
      },
      {
        id: 'bj_tc_07',
        name: '鋁門窗矽膠(一次)',
        unit: 'M',
        unit_price: 60,
        loss_factor: 1.0,
        source_mode: 'cad_sources',
        source_keys: ['alum_exterior_m'],
      },
      {
        id: 'bj_tc_08',
        name: '檯面臉盆矽膠',
        unit: 'M',
        unit_price: 45,
        loss_factor: 1.0,
        source_mode: 'equipment',
        source_keys: [],
        equipment_link: 'manual_zero',
        default_manual_qty: 0,
      },
      {
        id: 'bj_tc_09',
        name: '浴廚室內門窗矽膠',
        unit: 'M',
        unit_price: 45,
        loss_factor: 1.0,
        source_mode: 'cad_sources',
        source_keys: ['toilet_door_m', 'room_door_m', 'kitchen_door_m', 'alum_interior_m'],
      },
      {
        id: 'bj_tc_10',
        name: '浴室地板矽膠',
        unit: 'M',
        unit_price: 45,
        loss_factor: 1.0,
        source_mode: 'equipment',
        source_keys: [],
        equipment_link: 'manual_zero',
        default_manual_qty: 0,
      },
      {
        id: 'bj_tc_11',
        name: '木門框底座矽膠',
        unit: '樘',
        unit_price: 63,
        loss_factor: 1.0,
        source_mode: 'cad_sources',
        source_keys: ['room_door_cnt', 'toilet_door_cnt', 'kitchen_door_cnt'],
      },
      {
        id: 'bj_tc_12',
        name: '消防箱矽膠',
        unit: 'M',
        unit_price: 45,
        loss_factor: 1.0,
        source_mode: 'equipment',
        source_keys: [],
        equipment_link: 'manual_zero',
        default_manual_qty: 0,
      },
      {
        id: 'bj_tc_13',
        name: '排煙閘門矽膠',
        unit: 'M',
        unit_price: 45,
        loss_factor: 1.0,
        source_mode: 'equipment',
        source_keys: [],
        equipment_link: 'manual_zero',
        default_manual_qty: 0,
      },
      {
        id: 'bj_tc_14',
        name: '馬桶底座矽膠',
        unit: '座',
        unit_price: 103,
        loss_factor: 1.0,
        source_mode: 'equipment',
        source_keys: [],
        equipment_link: 'per_bath',
      },
      {
        id: 'bj_tc_15',
        name: '下崁臉盆矽膠',
        unit: '只',
        unit_price: 81,
        loss_factor: 1.0,
        source_mode: 'equipment',
        source_keys: [],
        equipment_link: 'per_bath',
      },
      {
        id: 'bj_tc_16',
        name: '電梯門矽膠',
        unit: 'M',
        unit_price: 45,
        loss_factor: 1.0,
        source_mode: 'cad_sources',
        source_keys: ['elevator_door_m'],
      },
      {
        id: 'bj_tc_17',
        name: '鋁門窗拆紙',
        unit: '才',
        unit_price: 2.7,
        loss_factor: 1.0,
        source_mode: 'cad_sources',
        source_keys: ['alum_cai'],
      },
    ],
  },
  {
    id: 'qt_hsingfufa_central',
    name: '俊宇－興富發版（中工區）',
    builder_name: '興富發建設',
    description: '興富發中工區精簡 3 項報價單（一般型 $50/M、防霉型 $50/M、點工 $2,800/工）',
    updated_at: '2026-12-15T00:00:00Z',
    is_builtin: true,
    items: [
      {
        id: 'hff_01',
        name: '【一般型】矽利康填縫工程(門框.玄關門.電梯門框.踢腳板)',
        unit: 'M',
        unit_price: 50,
        loss_factor: 1.0,
        source_mode: 'cad_sources',
        source_keys: [
          'room_win_ext_m',
          'balcony_win_ext_m',
          'smoke_win_ext_m',
          'balcony_door_ext_m',
          'room_door_m',
          'entry_door_m',
          'fire_door_m',
          'metal_frame_m',
          'elevator_door_m',
        ],
      },
      {
        id: 'hff_02',
        name: '【防霉型】矽利康填縫工程(窗框.門框.浴缸.門檻.浴室………等處)',
        unit: 'M',
        unit_price: 50,
        loss_factor: 1.0,
        source_mode: 'cad_sources',
        source_keys: [
          'toilet_win_ext_m',
          'toilet_win_int_m',
          'toilet_door_m',
          'kitchen_door_m',
        ],
      },
      {
        id: 'hff_03',
        name: '點工',
        unit: '工',
        unit_price: 2800,
        loss_factor: 1.0,
        source_mode: 'equipment',
        source_keys: [],
        equipment_link: 'manual_zero',
        default_manual_qty: 0,
      },
    ],
  },
];

/**
 * Merges cloud/cached quote templates with the 3 built-in templates so built-ins are always present
 * while respecting user edits to built-ins or newly added custom templates.
 */
export function mergeWithBuiltinQuoteTemplates(
  incoming?: QuoteTemplate[] | null
): QuoteTemplate[] {
  if (!Array.isArray(incoming) || incoming.length === 0) {
    return structuredClone(BUILTIN_QUOTE_TEMPLATES);
  }
  const map = new Map<string, QuoteTemplate>();
  for (const tpl of incoming) {
    if (tpl && tpl.id && tpl.name && Array.isArray(tpl.items)) {
      map.set(tpl.id, tpl);
    }
  }
  // Ensure built-ins exist if never saved before
  const result: QuoteTemplate[] = [];
  const added = new Set<string>();
  for (const builtin of BUILTIN_QUOTE_TEMPLATES) {
    let existing = map.get(builtin.id);
    if (existing && builtin.id === 'qt_hsingfufa_central') {
      // Smoothly upgrade untouched legacy Hsingfufa source_keys to granular dry/wet defaults
      const h1 = existing.items.find((i) => i.id === 'hff_01');
      const h2 = existing.items.find((i) => i.id === 'hff_02');
      const isLegacyH1 =
        h1 &&
        JSON.stringify([...(h1.source_keys || [])].sort()) ===
          JSON.stringify(['entry_door_m', 'metal_frame_m']);
      const isLegacyH2 =
        h2 &&
        JSON.stringify([...(h2.source_keys || [])].sort()) ===
          JSON.stringify(['alum_exterior_m', 'alum_interior_m', 'kitchen_door_m', 'toilet_door_m']);
      if (isLegacyH1 && isLegacyH2) {
        const b1 = builtin.items.find((i) => i.id === 'hff_01')!;
        const b2 = builtin.items.find((i) => i.id === 'hff_02')!;
        existing = {
          ...existing,
          items: existing.items.map((it) =>
            it.id === 'hff_01'
              ? { ...it, source_keys: [...b1.source_keys] }
              : it.id === 'hff_02'
                ? { ...it, source_keys: [...b2.source_keys] }
                : it
          ),
        };
      }
    }
    if (existing && (builtin.id === 'qt_baojia_original' || builtin.id === 'qt_baojia_taichung')) {
      const targetBkId = builtin.id === 'qt_baojia_original' ? 'bj_orig_02' : 'bj_tc_09';
      const elevId = builtin.id === 'qt_baojia_original' ? 'bj_orig_10' : 'bj_tc_16';
      const woodBaseId = builtin.id === 'qt_baojia_original' ? 'bj_orig_12' : 'bj_tc_11';
      let nextItems = existing.items;
      let changed = false;

      const oldBk = nextItems.find((i) => i.id === targetBkId);
      if (
        oldBk &&
        JSON.stringify([...(oldBk.source_keys || [])].sort()) ===
          JSON.stringify(['alum_interior_m', 'kitchen_door_m', 'toilet_door_m'])
      ) {
        const newBk = builtin.items.find((i) => i.id === targetBkId)!;
        nextItems = nextItems.map((it) =>
          it.id === targetBkId ? { ...it, source_keys: [...newBk.source_keys] } : it
        );
        changed = true;
      }

      // [R1] Upgrade cached Baojia elevator door item to CAD mode
      const oldElev = nextItems.find((i) => i.id === elevId);
      if (
        oldElev &&
        oldElev.source_mode === 'equipment' &&
        (oldElev.name || '').includes('電梯門')
      ) {
        nextItems = nextItems.map((it) =>
          it.id === elevId
            ? {
                ...it,
                source_mode: 'cad_sources' as const,
                source_keys: ['elevator_door_m'],
                equipment_link: undefined,
                default_manual_qty: undefined,
              }
            : it
        );
        changed = true;
      }

      // [R8] Upgrade cached Baojia wood door base item to include kitchen wood doors
      const oldWoodBase = nextItems.find((i) => i.id === woodBaseId);
      if (
        oldWoodBase &&
        JSON.stringify([...(oldWoodBase.source_keys || [])].sort()) ===
          JSON.stringify(['room_door_cnt', 'toilet_door_cnt'])
      ) {
        nextItems = nextItems.map((it) =>
          it.id === woodBaseId
            ? { ...it, source_keys: ['room_door_cnt', 'toilet_door_cnt', 'kitchen_door_cnt'] }
            : it
        );
        changed = true;
      }

      if (changed) {
        existing = { ...existing, items: nextItems };
      }
    }
    result.push(existing || structuredClone(builtin));
    added.add(builtin.id);
  }
  for (const tpl of incoming) {
    if (tpl && tpl.id && !added.has(tpl.id) && Array.isArray(tpl.items)) {
      result.push(tpl);
      added.add(tpl.id);
    }
  }
  return result;
}

function mapEquipmentLinkToBlockMode(link?: QuoteEquipmentLink): BlockLinkMode {
  switch (link) {
    case 'per_bath':
      return 'per_bath';
    case 'per_kitchen':
      return 'per_kitchen';
    case 'per_unit':
      return 'per_unit';
    case 'per_floor':
      return 'per_floor';
    case 'manual_zero':
    default:
      return 'manual';
  }
}

export function isQuoteTemplateBillingItem(b: BillingItemConfig): boolean {
  return Boolean(b.quote_template_item_id) || b.id.startsWith('bill_qt_');
}

/**
 * Determines whether a billing item is a Step 5 equipment source in "merge" mode
 * (hidden from Step 6 as a standalone row; its quantity merges into target billing items).
 * - CAD items, active quote-template items (e.g. 「點工」 or Baojia built-in equipment),
 *   and manually added Step 6 billing items are NEVER merged equipment rows.
 * - Custom Step 5 equipment items default to merged mode (even legacy items with
 *   `equipment_mode === undefined`) unless explicitly set to `'standalone'`.
 */
export function isMergedEquipmentItem(b: BillingItemConfig): boolean {
  if (b.kind.startsWith('cad_')) return false;
  if (isQuoteTemplateBillingItem(b)) return false;
  if (b.is_manual_billing_item === true) return false;
  return b.equipment_mode !== 'standalone';
}

/**
 * Single source of truth for Step 2 / 3 / 4 / 5 selectable quote billing items:
 * includes enabled items from the active builder quote template plus any items
 * manually added by the user in Step 6 (`is_manual_billing_item`), while
 * excluding unrelated Step 5 equipment blocks.
 */
export function getSelectableQuoteBillingItems(
  billingItems: BillingItemConfig[]
): BillingItemConfig[] {
  const enabled = billingItems.filter((b) => b.enabled);
  const primary = enabled.filter(
    (b) => isQuoteTemplateBillingItem(b) || b.is_manual_billing_item === true
  );
  const pool =
    primary.length > 0 ? primary : enabled.filter((b) => b.kind.startsWith('cad_'));
  return [
    ...pool.filter((b) => b.kind.startsWith('cad_')),
    ...pool.filter((b) => !b.kind.startsWith('cad_')),
  ];
}

/**
 * [R1] Returns ONLY CAD-compatible quote billing items (`kind.startsWith('cad_')`)
 * for door/window allocation pickers (prevents mounting openings onto pure equipment blocks).
 */
export function getSelectableCadQuoteBillingItems(
  billingItems: BillingItemConfig[]
): BillingItemConfig[] {
  return getSelectableQuoteBillingItems(billingItems).filter((b) => b.kind.startsWith('cad_'));
}

export function buildSingleTemplateBillingItem(
  templateId: string,
  qt: QuoteTemplateItem,
  idx: number,
  prev?: BillingItemConfig
): BillingItemConfig {
  const lossFactor =
    qt.loss_factor != null && Number.isFinite(qt.loss_factor) && qt.loss_factor > 0
      ? qt.loss_factor
      : 1.0;

  if (qt.source_mode === 'cad_sources') {
    const sourceKeys = Array.isArray(qt.source_keys) ? [...qt.source_keys] : [];
    const formula = sourceKeys.length > 0 ? sourceKeys.join(' + ') : '0';
    return {
      id: `bill_qt_${templateId}_${qt.id || idx + 1}`,
      quote_template_item_id: qt.id,
      name: qt.name,
      category_group: 'CAD主體工程',
      kind: 'cad_quote_item',
      unit: qt.unit || 'M',
      formula,
      source_keys: sourceKeys,
      unit_price: Number(qt.unit_price) || 0,
      loss_factor: lossFactor,
      responsibility: 'self',
      note: qt.note ?? '',
      enabled: prev ? prev.enabled : true,
      manual_qty_override: prev ? prev.manual_qty_override ?? null : null,
    };
  }

  // Equipment / independent item -> appears in BOTH 「設備與其他」 and 「請款報價台」
  const linkMode = mapEquipmentLinkToBlockMode(qt.equipment_link);
  const defaultManual = qt.default_manual_qty ?? 0;
  const preservedManual =
    linkMode === 'manual' && prev && prev.manual_qty != null
      ? prev.manual_qty
      : defaultManual;

  const formula =
    linkMode === 'per_bath'
      ? 'total_baths'
      : linkMode === 'per_kitchen'
        ? 'total_kitchens'
        : linkMode === 'per_unit'
          ? 'total_units'
          : linkMode === 'per_floor'
            ? 'total_floors'
            : String(preservedManual);

  return {
    id: `bill_qt_${templateId}_${qt.id || idx + 1}`,
    quote_template_item_id: qt.id,
    name: qt.name,
    category_group: linkMode === 'manual' && qt.unit === '工' ? '工項積木' : '設備與衛浴',
    kind: 'block',
    unit: qt.unit || '式',
    formula,
    unit_price: Number(qt.unit_price) || 0,
    loss_factor: lossFactor,
    responsibility: 'self',
    note: qt.note ?? '',
    enabled: prev ? prev.enabled : true,
    link_mode: prev?.link_mode ?? linkMode,
    base_delta: prev?.base_delta,
    base_multiplier: prev?.base_multiplier ?? 1,
    manual_qty: preservedManual,
    manual_qty_override: prev ? prev.manual_qty_override ?? null : null,
    ...(prev?.reviewed ? { reviewed: true } : {}),
    ...(prev?.edited_at ? { edited_at: prev.edited_at } : {}),
  };
}

/**
 * Non-destructively ensures every item in `activeTemplate` exists in `billingItems`
 * (e.g. restores missing template items like 「點工」 on older snapshots without touching
 * existing items, quantities, or totals).
 */
export function ensureActiveQuoteTemplateItems(
  billingItems: BillingItemConfig[],
  activeTemplate: QuoteTemplate | null | undefined
): { items: BillingItemConfig[]; changed: boolean } {
  if (!activeTemplate || !Array.isArray(activeTemplate.items) || activeTemplate.items.length === 0) {
    return { items: billingItems, changed: false };
  }

  const missing: BillingItemConfig[] = [];
  activeTemplate.items.forEach((qt, idx) => {
    const expectedId = `bill_qt_${activeTemplate.id}_${qt.id || idx + 1}`;
    const exists = billingItems.some(
      (b) => b.quote_template_item_id === qt.id || b.id === expectedId
    );
    if (!exists) {
      missing.push(buildSingleTemplateBillingItem(activeTemplate.id, qt, idx));
    }
  });

  if (missing.length === 0) {
    return { items: billingItems, changed: false };
  }

  const next = [...billingItems];
  let insertAfter = -1;
  for (let i = 0; i < next.length; i++) {
    if (isQuoteTemplateBillingItem(next[i])) {
      insertAfter = i;
    }
  }
  if (insertAfter >= 0) {
    next.splice(insertAfter + 1, 0, ...missing);
  } else {
    next.unshift(...missing);
  }
  return { items: next, changed: true };
}

/**
 * Converts a QuoteTemplate into a complete BillingItemConfig[] list while:
 * - loading all items from the new template (preserving matched template item manual qty / review flags)
 * - preserving user manually added Step 6 billing items (`is_manual_billing_item`)
 * - preserving Step 5 custom equipment names/quantities, BUT resetting them to
 *   `equipment_mode: 'merge'` with `target_billing_item_ids: []` so they NEVER leak into Step 6!
 */
export function buildBillingItemsFromQuoteTemplate(
  template: QuoteTemplate,
  previousItems: BillingItemConfig[] = []
): BillingItemConfig[] {
  const prevByQtId = new Map<string, BillingItemConfig>();
  const prevByName = new Map<string, BillingItemConfig>();
  for (const prev of previousItems) {
    if (prev.quote_template_item_id) prevByQtId.set(prev.quote_template_item_id, prev);
    prevByName.set(prev.name.trim(), prev);
  }

  const newTemplateItems = template.items.map((qt, idx) => {
    const prev = prevByQtId.get(qt.id) || prevByName.get(qt.name.trim());
    return buildSingleTemplateBillingItem(template.id, qt, idx, prev);
  });

  const preservedManualBilling = previousItems.filter(
    (b) => b.is_manual_billing_item === true
  );

  const preservedEquipment = previousItems
    .filter(
      (b) =>
        !b.kind.startsWith('cad_') &&
        !isQuoteTemplateBillingItem(b) &&
        b.is_manual_billing_item !== true
    )
    .map((eq) => ({
      ...eq,
      equipment_mode: 'merge' as const,
      target_billing_item_ids: [],
    }));

  return [...newTemplateItems, ...preservedManualBilling, ...preservedEquipment];
}

export function createBlankQuoteTemplateItem(index = 1): QuoteTemplateItem {
  return {
    id: `qti_${Date.now()}_${index}`,
    name: '',
    unit: 'M',
    unit_price: 50,
    loss_factor: 1.0,
    source_mode: 'cad_sources',
    source_keys: ['alum_exterior_m'],
    equipment_link: 'manual_zero',
    default_manual_qty: 0,
  };
}
