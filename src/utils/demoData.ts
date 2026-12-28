import {
  DEFAULT_WORKFLOW_PROGRESS,
  type BillingItemConfig,
  type BlockDefinition,
  type BuilderTemplate,
  type CadLayer,
  type CadLineTuple,
  type FloorPlanData,
  type ScheduleEntry,
  type WallSegment,
  type WorkspaceState,
} from '../types/project';
import { applyDefaultAllocationsToWorkspace } from './quoteAllocations';
import {
  buildBillingItemsFromQuoteTemplate,
  BUILTIN_QUOTE_TEMPLATES,
} from './quoteTemplates';

export const BUILTIN_BLOCKS: BlockDefinition[] = [
  {
    id: 'blk_exhaust_hood',
    name: '外牆排煙罩（衛浴/抽油煙/強排）',
    unit: '處',
    default_price: 120,
    default_loss_factor: 1.0,
    link_mode: 'per_bath',
    base_multiplier: 1,
    default_responsibility: 'self',
    default_note: '含不鏽鋼防蟲網周邊中性防霉矽膠',
    kind: 'exhaust_hood',
  },
  {
    id: 'blk_wet_inner_corner',
    name: '廚房／廁所陰角防霉矽利康',
    unit: '間',
    default_price: 280,
    default_loss_factor: 1.0,
    link_mode: 'per_bath',
    base_multiplier: 1,
    default_responsibility: 'self',
    default_note: '衛浴與廚房磁磚牆角陰角防霉收邊',
  },
  {
    id: 'blk_bathtub',
    name: '浴缸收邊矽利康',
    unit: '座',
    default_price: 450,
    default_loss_factor: 1.0,
    link_mode: 'per_unit',
    base_multiplier: 1,
    default_responsibility: 'pending',
    default_note: '確認主浴是否配置浴缸',
  },
  {
    id: 'blk_kitchen_counter',
    name: '廚具人造石檯面＆背牆收邊',
    unit: '戶',
    default_price: 550,
    default_loss_factor: 1.0,
    link_mode: 'per_kitchen',
    base_multiplier: 1,
    default_responsibility: 'other',
    default_note: '廚具廠商收尾',
  },
  {
    id: 'blk_shower_curb',
    name: '乾濕分離淋浴門檻＆玻璃隔間',
    unit: '組',
    default_price: 380,
    default_loss_factor: 1.0,
    link_mode: 'per_bath',
    base_multiplier: 1,
    default_responsibility: 'pending',
    default_note: '確認淋浴拉門廠是否自打',
  },
  {
    id: 'blk_fire_cabinet',
    name: '梯廳消防栓箱外框收邊',
    unit: '座',
    default_price: 180,
    default_loss_factor: 1.0,
    link_mode: 'per_floor',
    base_multiplier: 2,
    default_responsibility: 'self',
    default_note: '每層左右梯廳各 1 座',
  },
  {
    id: 'blk_1f_metal_frame',
    name: '1F 大廳金屬門框＆玻璃帷幕',
    unit: 'M',
    default_price: 75,
    default_loss_factor: 1.05,
    link_mode: 'manual',
    base_multiplier: 1,
    manual_qty: 168,
    default_responsibility: 'self',
    default_note: '1F 挑高大廳及店面鋁包板收邊',
  },
  {
    id: 'blk_rear_balcony_window',
    name: '後陽台二次施工氣密窗',
    unit: '戶',
    default_price: 680,
    default_loss_factor: 1.0,
    link_mode: 'per_unit',
    base_multiplier: 1,
    default_responsibility: 'other',
    default_note: '本案未承攬（交屋後二工）',
  },
  {
    id: 'blk_elevator_frame',
    name: '電梯三方框不鏽鋼收邊',
    unit: '樘',
    default_price: 260,
    default_loss_factor: 1.0,
    link_mode: 'per_floor',
    base_multiplier: 2,
    default_responsibility: 'self',
    default_note: '雙部客貨梯每層 2 樘',
  },
  {
    id: 'blk_day_labor',
    name: '零星修補＆交屋點工',
    unit: '工',
    default_price: 3800,
    default_loss_factor: 1.0,
    link_mode: 'manual',
    base_multiplier: 1,
    manual_qty: 6,
    default_responsibility: 'pending',
    default_note: '依現場主任簽認實做實算',
  },
];

export const DEFAULT_TEMPLATES: BuilderTemplate[] = [
  {
    id: 'tpl_sakura_standard',
    name: '櫻花標準包',
    description: '鋁窗雙面施作、馬桶全乾式、廚具歸廚具廠、木門底座歸裝潢',
    updated_at: '2026-12-01T09:00:00Z',
    item_overrides: {
      bill_alum_silicone: {
        unit_price: 52,
        loss_factor: 1.05,
        formula: 'alum_exterior_m + alum_interior_m',
        responsibility: 'self',
        note: '鋁窗室內外雙面中性耐候矽利康',
      },
      bill_alum_peel: {
        unit_price: 14,
        loss_factor: 1.0,
        formula: 'alum_cai',
        responsibility: 'self',
        note: '含撕除保護膜與清潔',
      },
      bill_bath_kitchen: {
        unit_price: 48,
        loss_factor: 1.05,
        responsibility: 'self',
        note: '防霉矽利康施作',
      },
      bill_entry_door: {
        unit_price: 62,
        loss_factor: 1.0,
        responsibility: 'self',
      },
      bill_fire_door: {
        unit_price: 55,
        loss_factor: 1.0,
        responsibility: 'self',
      },
      bill_wood_base: {
        unit_price: 85,
        responsibility: 'other',
        note: '裝潢工班收尾',
      },
      bill_exhaust_hood: {
        unit_price: 120,
        responsibility: 'self',
        exhaust_config: {
          toilet_exhaust: true,
          range_hood: true,
          water_heater: true,
          floor1_extra: 4,
          per_unit_adjust: {},
        },
      },
      bill_toilet_base: {
        unit_price: 220,
        responsibility: 'self',
        sanitary_config: {
          mode: 'all_dry',
          floor1_delta: 2,
          per_unit_counts: {},
          manual_qty: 0,
        },
      },
      bill_undermount_basin: {
        unit_price: 260,
        responsibility: 'self',
        sanitary_config: {
          mode: 'all_dry',
          floor1_delta: 2,
          per_unit_counts: {},
          manual_qty: 0,
        },
      },
    },
    included_block_ids: ['blk_fire_cabinet', 'blk_elevator_frame'],
  },
  {
    id: 'tpl_wet_minimal',
    name: '濕式精簡包',
    description: '鋁窗僅外框、濕式馬桶免打、僅主浴下崁臉盆、精簡單價',
    updated_at: '2026-12-01T09:00:00Z',
    item_overrides: {
      bill_alum_silicone: {
        unit_price: 45,
        loss_factor: 1.0,
        formula: 'alum_exterior_m',
        responsibility: 'self',
        note: '鋁窗僅打外框（室內側油漆收尾）',
      },
      bill_alum_peel: {
        unit_price: 12,
        responsibility: 'other',
        note: '鋁窗廠自理',
      },
      bill_wood_base: {
        unit_price: 80,
        responsibility: 'other',
        note: '油漆工班收尾',
      },
      bill_toilet_base: {
        unit_price: 200,
        responsibility: 'other',
        note: '濕式馬桶免打',
      },
      bill_undermount_basin: {
        unit_price: 240,
        responsibility: 'self',
        sanitary_config: {
          mode: 'master_only',
          floor1_delta: 0,
          per_unit_counts: {},
          manual_qty: 0,
        },
      },
      bill_exhaust_hood: {
        unit_price: 110,
        responsibility: 'self',
        exhaust_config: {
          toilet_exhaust: true,
          range_hood: true,
          water_heater: false,
          floor1_extra: 2,
          per_unit_adjust: {},
        },
      },
    },
  },
  {
    id: 'tpl_luxury_full',
    name: '精裝全包統包版',
    description: '全案矽利康統包（含鋁窗雙面、木門底座、浴缸、淋浴門檻與1F大廳）',
    updated_at: '2026-12-01T09:00:00Z',
    item_overrides: {
      bill_alum_silicone: {
        unit_price: 58,
        loss_factor: 1.08,
        formula: 'alum_exterior_m + alum_interior_m',
        responsibility: 'self',
        note: '進口道康寧耐候膠雙面施作',
      },
      bill_alum_peel: {
        unit_price: 16,
        responsibility: 'self',
      },
      bill_wood_base: {
        unit_price: 95,
        responsibility: 'self',
        note: '本包全室木門底座同色膠收邊',
      },
      bill_toilet_base: {
        unit_price: 250,
        responsibility: 'self',
        sanitary_config: {
          mode: 'all_dry',
          floor1_delta: 2,
          per_unit_counts: {},
          manual_qty: 0,
        },
      },
      bill_undermount_basin: {
        unit_price: 280,
        responsibility: 'self',
        sanitary_config: {
          mode: 'all_dry',
          floor1_delta: 2,
          per_unit_counts: {},
          manual_qty: 0,
        },
      },
    },
    included_block_ids: [
      'blk_bathtub',
      'blk_shower_curb',
      'blk_fire_cabinet',
      'blk_1f_metal_frame',
      'blk_elevator_frame',
    ],
  },
];

export function createBlockBillingItem(block: BlockDefinition): BillingItemConfig {
  const baseFormula =
    block.link_mode === 'per_unit'
      ? `total_units * ${block.base_multiplier}`
      : block.link_mode === 'per_bath'
        ? `total_baths * ${block.base_multiplier}`
        : block.link_mode === 'per_kitchen'
          ? `total_kitchens * ${block.base_multiplier}`
          : block.link_mode === 'per_floor'
            ? `total_floors * ${block.base_multiplier}`
            : String(block.manual_qty ?? 1);

  return {
    id: block.id.startsWith('bill_') ? block.id : `bill_${block.id}`,
    name: block.name,
    category_group: block.kind === 'exhaust_hood' ? '設備與衛浴' : '工項積木',
    kind: block.kind ?? 'block',
    unit: block.unit,
    formula: baseFormula,
    unit_price: block.default_price,
    loss_factor: block.default_loss_factor || 1.0,
    responsibility: block.default_responsibility,
    note: block.default_note,
    enabled: true,
    link_mode: block.link_mode,
    base_multiplier: block.base_multiplier,
    manual_qty: block.manual_qty ?? 1,
    ...(block.kind === 'exhaust_hood'
      ? {
          exhaust_config: {
            toilet_exhaust: true,
            range_hood: true,
            water_heater: true,
            floor1_extra: 2,
            per_unit_adjust: {},
          },
        }
      : {}),
  };
}

/**
 * Generates a realistic architectural tower standard floor plan (A1~A7 + central core + 13 bathrooms)
 * plus non-standard floors (1F, 2F Mezzanine, B1~B4, R1F, and a duplicate standard floor warning).
 */
export function createDemoWorkspace(): WorkspaceState {
  const schedule_dict: Record<string, ScheduleEntry> = {
    W1: {
      code: 'W1',
      label: '客廳落地氣密窗',
      width: 2.8,
      height: 2.35,
      category: '落地窗、房間窗',
      need_interior_caulk: true,
      note: '複層 Low-E 玻璃落地窗',
    },
    W2: {
      code: 'W2',
      label: '主臥大面採光窗',
      width: 2.1,
      height: 1.65,
      category: '落地窗、房間窗',
      need_interior_caulk: true,
    },
    W3: {
      code: 'W3',
      label: '次臥氣密橫拉窗',
      width: 1.5,
      height: 1.45,
      category: '落地窗、房間窗',
      need_interior_caulk: true,
    },
    W4: {
      code: 'W4',
      label: '衛浴開窗（霧面）',
      width: 0.75,
      height: 0.9,
      category: '廁所窗',
      need_interior_caulk: true,
      note: '衛浴內側使用防霉矽膠',
    },
    DW1: {
      code: 'DW1',
      label: '工作陽台三合一通風門',
      width: 0.95,
      height: 2.15,
      category: '工作陽台三合一門',
      need_interior_caulk: true,
    },
    D1: {
      code: 'D1',
      label: '玄關鑄鋁防暴大門',
      width: 1.05,
      height: 2.2,
      category: '玄關門',
      need_interior_caulk: false,
      note: '外框耐候膠收邊',
    },
    D2: {
      code: 'D2',
      label: '臥室實木貼皮門',
      width: 0.88,
      height: 2.1,
      category: '房間木門',
      need_interior_caulk: false,
    },
    D3: {
      code: 'D3',
      label: '浴廁塑鋼／防水木門',
      width: 0.78,
      height: 2.1,
      category: '廁所木門',
      need_interior_caulk: true,
      note: '浴廁內側門框防霉矽膠',
    },
    D4: {
      code: 'D4',
      label: '廚房玻璃木拉門',
      width: 0.9,
      height: 2.1,
      category: '廚房木門',
      need_interior_caulk: true,
      note: '廚房出入口門框收邊',
    },
    FD1: {
      code: 'FD1',
      label: '安全梯 60A 防火門',
      width: 1.1,
      height: 2.15,
      category: '梯廳防火門',
      need_interior_caulk: false,
    },
    FD2: {
      code: 'FD2',
      label: '機電／管道間雙開防火門',
      width: 1.6,
      height: 2.15,
      category: '梯廳防火門',
      need_interior_caulk: false,
    },
    GW1: {
      code: 'GW1',
      label: '1F 大廳落地玻璃門',
      width: 3.4,
      height: 3.2,
      category: '落地窗、房間窗',
      need_interior_caulk: true,
    },
  };

  // Architectural wall lines for standard floor (1000 x 620 CAD space)
  // Top wing: A1 (0..260), A2 (260..500), A3 (500..740), A4 (740..1000) — y: 40..255
  // Central corridor & elevator core: y: 255..365
  // Bottom wing: A5 (0..330), A6 (330..670), A7 (670..1000) — y: 365..580
  const stdWalls: WallSegment[] = [
    // Outer building envelope (structural walls)
    { x1: 20, y1: 40, x2: 980, y2: 40, layer: 'wall', layerType: 'wall' },
    { x1: 980, y1: 40, x2: 980, y2: 580, layer: 'wall', layerType: 'wall' },
    { x1: 980, y1: 580, x2: 20, y2: 580, layer: 'wall', layerType: 'wall' },
    { x1: 20, y1: 580, x2: 20, y2: 40, layer: 'wall', layerType: 'wall' },

    // Balconies (fine detail lines)
    { x1: 20, y1: 12, x2: 980, y2: 12, layer: 'balcony', layerType: 'detail' },
    { x1: 20, y1: 12, x2: 20, y2: 40, layer: 'balcony', layerType: 'detail' },
    { x1: 980, y1: 12, x2: 980, y2: 40, layer: 'balcony', layerType: 'detail' },
    { x1: 20, y1: 608, x2: 980, y2: 608, layer: 'balcony', layerType: 'detail' },
    { x1: 20, y1: 580, x2: 20, y2: 608, layer: 'balcony', layerType: 'detail' },
    { x1: 980, y1: 580, x2: 980, y2: 608, layer: 'balcony', layerType: 'detail' },

    // Corridor boundaries (structural walls)
    { x1: 20, y1: 255, x2: 980, y2: 255, layer: 'wall', layerType: 'wall' },
    { x1: 20, y1: 365, x2: 980, y2: 365, layer: 'wall', layerType: 'wall' },

    // Central Core (Elevators & Stairs — structural walls)
    { x1: 390, y1: 265, x2: 610, y2: 265, layer: 'core', layerType: 'wall' },
    { x1: 390, y1: 355, x2: 610, y2: 355, layer: 'core', layerType: 'wall' },
    { x1: 390, y1: 265, x2: 390, y2: 355, layer: 'core', layerType: 'wall' },
    { x1: 610, y1: 265, x2: 610, y2: 355, layer: 'core', layerType: 'wall' },
    { x1: 465, y1: 265, x2: 465, y2: 355, layer: 'core', layerType: 'wall' },
    { x1: 535, y1: 265, x2: 535, y2: 355, layer: 'core', layerType: 'wall' },

    // Top unit party walls (A1 | A2 | A3 | A4)
    { x1: 260, y1: 40, x2: 260, y2: 255, layer: 'wall', layerType: 'wall' },
    { x1: 500, y1: 40, x2: 500, y2: 255, layer: 'wall', layerType: 'wall' },
    { x1: 740, y1: 40, x2: 740, y2: 255, layer: 'wall', layerType: 'wall' },

    // Bottom unit party walls (A5 | A6 | A7)
    { x1: 340, y1: 365, x2: 340, y2: 580, layer: 'wall', layerType: 'wall' },
    { x1: 660, y1: 365, x2: 660, y2: 580, layer: 'wall', layerType: 'wall' },

    // Interior room/bath partitions (fine detail lines)
    // A1 partitions
    { x1: 120, y1: 40, x2: 120, y2: 185, layer: 'partition', layerType: 'detail' },
    { x1: 20, y1: 165, x2: 200, y2: 165, layer: 'partition', layerType: 'detail' },
    { x1: 185, y1: 165, x2: 185, y2: 255, layer: 'partition', layerType: 'detail' },
    // A2 partitions
    { x1: 380, y1: 40, x2: 380, y2: 185, layer: 'partition', layerType: 'detail' },
    { x1: 260, y1: 165, x2: 440, y2: 165, layer: 'partition', layerType: 'detail' },
    { x1: 425, y1: 165, x2: 425, y2: 255, layer: 'partition', layerType: 'detail' },
    // A3 partitions
    { x1: 620, y1: 40, x2: 620, y2: 185, layer: 'partition', layerType: 'detail' },
    { x1: 500, y1: 165, x2: 680, y2: 165, layer: 'partition', layerType: 'detail' },
    { x1: 665, y1: 165, x2: 665, y2: 255, layer: 'partition', layerType: 'detail' },
    // A4 partitions
    { x1: 860, y1: 40, x2: 860, y2: 185, layer: 'partition', layerType: 'detail' },
    { x1: 740, y1: 165, x2: 920, y2: 165, layer: 'partition', layerType: 'detail' },
    { x1: 905, y1: 165, x2: 905, y2: 255, layer: 'partition', layerType: 'detail' },
    // A5 partitions
    { x1: 175, y1: 430, x2: 175, y2: 580, layer: 'partition', layerType: 'detail' },
    { x1: 20, y1: 455, x2: 260, y2: 455, layer: 'partition', layerType: 'detail' },
    { x1: 245, y1: 365, x2: 245, y2: 455, layer: 'partition', layerType: 'detail' },
    // A6 partitions
    { x1: 500, y1: 430, x2: 500, y2: 580, layer: 'partition', layerType: 'detail' },
    { x1: 340, y1: 455, x2: 580, y2: 455, layer: 'partition', layerType: 'detail' },
    { x1: 565, y1: 365, x2: 565, y2: 455, layer: 'partition', layerType: 'detail' },
    // A7 partitions
    { x1: 820, y1: 430, x2: 820, y2: 580, layer: 'partition', layerType: 'detail' },
    { x1: 660, y1: 455, x2: 890, y2: 455, layer: 'partition', layerType: 'detail' },
  ];

  const stdWallLines: CadLineTuple[] = stdWalls
    .filter((w) => w.layerType === 'wall')
    .map((w) => [w.x1, w.y1, w.x2, w.y2]);
  const stdDetailLines: CadLineTuple[] = stdWalls
    .filter((w) => w.layerType !== 'wall')
    .map((w) => [w.x1, w.y1, w.x2, w.y2]);
  const stdFurnMiscLines: CadLineTuple[] = [
    // Furniture / balcony railing detail lines that users can test LAYOFF on
    [45, 55, 105, 55],
    [45, 55, 45, 110],
    [105, 55, 105, 110],
    [45, 110, 105, 110],
    [290, 55, 355, 55],
    [290, 55, 290, 110],
    [355, 55, 355, 110],
    [290, 110, 355, 110],
    [530, 55, 595, 55],
    [530, 110, 595, 110],
    [770, 55, 835, 55],
    [770, 110, 835, 110],
    [55, 515, 140, 515],
    [55, 560, 140, 560],
    [380, 515, 465, 515],
    [380, 560, 465, 560],
  ];
  const stdBeamLines: CadLineTuple[] = [
    [20, 150, 980, 150],
    [20, 310, 980, 310],
    [20, 470, 980, 470],
    [260, 40, 260, 580],
    [500, 40, 500, 580],
    [740, 40, 740, 580],
  ];
  const stdFarGridLines: CadLineTuple[] = [
    // Far-outside construction axis lines (default hidden; proves visible-only Fit-to-View)
    [-420, 310, 1420, 310],
    [500, -320, 500, 940],
    [-420, -320, 1420, -320],
    [-420, 940, 1420, 940],
  ];

  const stdCadLayers: CadLayer[] = [
    {
      name: 'A-WALL',
      role: 'wall',
      isDashed: false,
      defaultVisible: true,
      lines: stdWallLines,
    },
    {
      name: 'A-DETAIL',
      role: 'detail',
      isDashed: false,
      defaultVisible: true,
      lines: stdDetailLines,
    },
    {
      name: 'A-FURN-MISC',
      role: 'other',
      isDashed: false,
      defaultVisible: true,
      lines: stdFurnMiscLines,
    },
    {
      name: 'S-BEAM',
      role: 'beam',
      isDashed: true,
      defaultVisible: false,
      lines: stdBeamLines,
    },
    {
      name: 'A-GRID-EXT',
      role: 'beam',
      isDashed: true,
      defaultVisible: false,
      lines: stdFarGridLines,
    },
  ];

  const stdFloor: FloorPlanData = {
    id: 'fl_std',
    name: '標準層 (3F~14F)',
    is_standard: true,
    enabled: true,
    multiplier: 12,
    bounds: { minX: 0, minY: 0, maxX: 1000, maxY: 620 },
    walls: stdWalls,
    cadLayers: stdCadLayers,
    hiddenLayers: ['S-BEAM', 'A-GRID-EXT'],
    spaces: [
      // Top wing residential room labels
      { name: '客廳', x: 110, y: 80 },
      { name: '廚房', x: 220, y: 95 },
      { name: '主臥', x: 175, y: 145 },
      { name: '陽台', x: 130, y: 26 },
      { name: '客廳', x: 355, y: 80 },
      { name: '廚房', x: 460, y: 95 },
      { name: '主臥', x: 415, y: 145 },
      { name: '陽台', x: 380, y: 26 },
      { name: '客廳', x: 595, y: 80 },
      { name: '廚房', x: 700, y: 95 },
      { name: '主臥', x: 655, y: 145 },
      { name: '陽台', x: 620, y: 26 },
      { name: '客廳', x: 835, y: 80 },
      { name: '廚房', x: 940, y: 95 },
      { name: '主臥', x: 895, y: 145 },
      { name: '陽台', x: 860, y: 26 },
      // Central public core
      { name: '梯廳', x: 500, y: 315 },
      // Bottom wing residential room labels
      { name: '客廳', x: 120, y: 540 },
      { name: '廚房', x: 285, y: 530 },
      { name: '主臥', x: 195, y: 480 },
      { name: '陽台', x: 165, y: 594 },
      { name: '客廳', x: 445, y: 540 },
      { name: '廚房', x: 605, y: 530 },
      { name: '主臥', x: 515, y: 480 },
      { name: '陽台', x: 490, y: 594 },
      { name: '客廳', x: 775, y: 540 },
      { name: '廚房', x: 925, y: 530 },
      { name: '主臥', x: 840, y: 480 },
      { name: '陽台', x: 820, y: 594 },
    ],
    zones: [
      {
        id: 'z_a1',
        unit: 'A1',
        type: 'rect',
        points: [
          { x: 20, y: 12 },
          { x: 260, y: 12 },
          { x: 260, y: 260 },
          { x: 20, y: 260 },
        ],
      },
      {
        id: 'z_a2',
        unit: 'A2',
        type: 'rect',
        points: [
          { x: 260, y: 12 },
          { x: 500, y: 12 },
          { x: 500, y: 260 },
          { x: 260, y: 260 },
        ],
      },
      {
        id: 'z_a3',
        unit: 'A3',
        type: 'rect',
        points: [
          { x: 500, y: 12 },
          { x: 740, y: 12 },
          { x: 740, y: 260 },
          { x: 500, y: 260 },
        ],
      },
      {
        id: 'z_a4',
        unit: 'A4',
        type: 'rect',
        points: [
          { x: 740, y: 12 },
          { x: 980, y: 12 },
          { x: 980, y: 260 },
          { x: 740, y: 260 },
        ],
      },
      {
        id: 'z_a5',
        unit: 'A5',
        type: 'rect',
        points: [
          { x: 20, y: 360 },
          { x: 340, y: 360 },
          { x: 340, y: 608 },
          { x: 20, y: 608 },
        ],
      },
      {
        id: 'z_a6',
        unit: 'A6',
        type: 'rect',
        points: [
          { x: 340, y: 360 },
          { x: 660, y: 360 },
          { x: 660, y: 608 },
          { x: 340, y: 608 },
        ],
      },
      {
        id: 'z_a7',
        unit: 'A7',
        type: 'rect',
        points: [
          { x: 660, y: 360 },
          { x: 980, y: 360 },
          { x: 980, y: 608 },
          { x: 660, y: 608 },
        ],
      },
    ],
    markers: [
      // A1
      { id: 'm_a1_w1', code: 'W1', x: 75, y: 40, unit: 'A1' },
      { id: 'm_a1_w2', code: 'W2', x: 185, y: 40, unit: 'A1' },
      { id: 'm_a1_w4', code: 'W4', x: 20, y: 115, unit: 'A1' },
      { id: 'm_a1_dw1', code: 'DW1', x: 230, y: 40, unit: 'A1' },
      { id: 'm_a1_d1', code: 'D1', x: 220, y: 255, unit: 'A1' },
      { id: 'm_a1_d2a', code: 'D2', x: 120, y: 120, unit: 'A1' },
      { id: 'm_a1_d2b', code: 'D2', x: 155, y: 165, unit: 'A1' },
      { id: 'm_a1_d3a', code: 'D3', x: 78, y: 165, unit: 'A1' },
      { id: 'm_a1_d3b', code: 'D3', x: 185, y: 210, unit: 'A1' },
      { id: 'm_a1_d4', code: 'D4', x: 210, y: 120, unit: 'A1' },

      // A2
      { id: 'm_a2_w1', code: 'W1', x: 320, y: 40, unit: 'A2' },
      { id: 'm_a2_w2', code: 'W2', x: 430, y: 40, unit: 'A2' },
      { id: 'm_a2_dw1', code: 'DW1', x: 475, y: 40, unit: 'A2' },
      { id: 'm_a2_d1', code: 'D1', x: 460, y: 255, unit: 'A2' },
      { id: 'm_a2_d2a', code: 'D2', x: 380, y: 120, unit: 'A2' },
      { id: 'm_a2_d2b', code: 'D2', x: 395, y: 165, unit: 'A2' },
      { id: 'm_a2_d3a', code: 'D3', x: 315, y: 165, unit: 'A2' },
      { id: 'm_a2_d3b', code: 'D3', x: 425, y: 210, unit: 'A2' },
      { id: 'm_a2_d4', code: 'D4', x: 450, y: 120, unit: 'A2' },

      // A3
      { id: 'm_a3_w1', code: 'W1', x: 560, y: 40, unit: 'A3' },
      { id: 'm_a3_w2', code: 'W2', x: 670, y: 40, unit: 'A3' },
      { id: 'm_a3_dw1', code: 'DW1', x: 715, y: 40, unit: 'A3' },
      { id: 'm_a3_d1', code: 'D1', x: 700, y: 255, unit: 'A3' },
      { id: 'm_a3_d2a', code: 'D2', x: 620, y: 120, unit: 'A3' },
      { id: 'm_a3_d2b', code: 'D2', x: 635, y: 165, unit: 'A3' },
      { id: 'm_a3_d3a', code: 'D3', x: 555, y: 165, unit: 'A3' },
      { id: 'm_a3_d3b', code: 'D3', x: 665, y: 210, unit: 'A3' },
      { id: 'm_a3_d4', code: 'D4', x: 690, y: 120, unit: 'A3' },

      // A4
      { id: 'm_a4_w1', code: 'W1', x: 800, y: 40, unit: 'A4' },
      { id: 'm_a4_w2', code: 'W2', x: 910, y: 40, unit: 'A4' },
      { id: 'm_a4_w4', code: 'W4', x: 980, y: 115, unit: 'A4' },
      { id: 'm_a4_dw1', code: 'DW1', x: 955, y: 40, unit: 'A4' },
      { id: 'm_a4_d1', code: 'D1', x: 940, y: 255, unit: 'A4' },
      { id: 'm_a4_d2a', code: 'D2', x: 860, y: 120, unit: 'A4' },
      { id: 'm_a4_d2b', code: 'D2', x: 875, y: 165, unit: 'A4' },
      { id: 'm_a4_d3a', code: 'D3', x: 795, y: 165, unit: 'A4' },
      { id: 'm_a4_d3b', code: 'D3', x: 905, y: 210, unit: 'A4' },
      { id: 'm_a4_d4', code: 'D4', x: 930, y: 120, unit: 'A4' },

      // A5
      { id: 'm_a5_w1', code: 'W1', x: 95, y: 580, unit: 'A5' },
      { id: 'm_a5_w2', code: 'W2', x: 235, y: 580, unit: 'A5' },
      { id: 'm_a5_w4', code: 'W4', x: 20, y: 505, unit: 'A5' },
      { id: 'm_a5_dw1', code: 'DW1', x: 305, y: 580, unit: 'A5' },
      { id: 'm_a5_d1', code: 'D1', x: 295, y: 365, unit: 'A5' },
      { id: 'm_a5_d2a', code: 'D2', x: 175, y: 505, unit: 'A5' },
      { id: 'm_a5_d2b', code: 'D2', x: 215, y: 455, unit: 'A5' },
      { id: 'm_a5_d3a', code: 'D3', x: 95, y: 455, unit: 'A5' },
      { id: 'm_a5_d3b', code: 'D3', x: 245, y: 410, unit: 'A5' },
      { id: 'm_a5_d4', code: 'D4', x: 280, y: 505, unit: 'A5' },

      // A6
      { id: 'm_a6_w1', code: 'W1', x: 420, y: 580, unit: 'A6' },
      { id: 'm_a6_w2', code: 'W2', x: 560, y: 580, unit: 'A6' },
      { id: 'm_a6_dw1', code: 'DW1', x: 625, y: 580, unit: 'A6' },
      { id: 'm_a6_d1', code: 'D1', x: 615, y: 365, unit: 'A6' },
      { id: 'm_a6_d2a', code: 'D2', x: 500, y: 505, unit: 'A6' },
      { id: 'm_a6_d2b', code: 'D2', x: 535, y: 455, unit: 'A6' },
      { id: 'm_a6_d3a', code: 'D3', x: 415, y: 455, unit: 'A6' },
      { id: 'm_a6_d3b', code: 'D3', x: 565, y: 410, unit: 'A6' },
      { id: 'm_a6_d4', code: 'D4', x: 600, y: 505, unit: 'A6' },

      // A7 (2-bedroom, 1 bath)
      { id: 'm_a7_w1', code: 'W1', x: 745, y: 580, unit: 'A7' },
      { id: 'm_a7_w3', code: 'W3', x: 880, y: 580, unit: 'A7' },
      { id: 'm_a7_w4', code: 'W4', x: 980, y: 505, unit: 'A7' },
      { id: 'm_a7_dw1', code: 'DW1', x: 945, y: 580, unit: 'A7' },
      { id: 'm_a7_d1', code: 'D1', x: 710, y: 365, unit: 'A7' },
      { id: 'm_a7_d2a', code: 'D2', x: 820, y: 505, unit: 'A7' },
      { id: 'm_a7_d3a', code: 'D3', x: 855, y: 455, unit: 'A7' },
      { id: 'm_a7_d4', code: 'D4', x: 920, y: 505, unit: 'A7' },

      // Public Core Fire Doors
      { id: 'm_pub_fd1a', code: 'FD1', x: 390, y: 310, unit: '公設' },
      { id: 'm_pub_fd1b', code: 'FD1', x: 610, y: 310, unit: '公設' },
      { id: 'm_pub_fd2', code: 'FD2', x: 500, y: 265, unit: '公設' },
    ],
    bathrooms: [
      { id: 'b1', label: '浴1', x: 75, y: 210, unit: 'A1', detection_basis: '馬桶圖塊 + 淋浴間 + D3鄰近' },
      { id: 'b2', label: '浴2', x: 150, y: 210, unit: 'A1', detection_basis: '馬桶圖塊 + 降板文字「客浴」' },
      { id: 'b3', label: '浴3', x: 315, y: 210, unit: 'A2', detection_basis: '馬桶圖塊 + 臉盆圖塊' },
      { id: 'b4', label: '浴4', x: 390, y: 210, unit: 'A2', detection_basis: '馬桶圖塊 + D3鄰近' },
      { id: 'b5', label: '浴5', x: 555, y: 210, unit: 'A3', detection_basis: '馬桶圖塊 + 淋浴間' },
      { id: 'b6', label: '浴6', x: 630, y: 210, unit: 'A3', detection_basis: '馬桶圖塊 + D3鄰近' },
      { id: 'b7', label: '浴7', x: 795, y: 210, unit: 'A4', detection_basis: '馬桶圖塊 + W4衛浴開窗' },
      { id: 'b8', label: '浴8', x: 870, y: 210, unit: 'A4', detection_basis: '馬桶圖塊 + 臉盆圖塊' },
      { id: 'b9', label: '浴9', x: 95, y: 410, unit: 'A5', detection_basis: '馬桶圖塊 + 浴缸圖塊' },
      { id: 'b10', label: '浴10', x: 205, y: 410, unit: 'A5', detection_basis: '馬桶圖塊 + D3鄰近' },
      { id: 'b11', label: '浴11', x: 415, y: 410, unit: 'A6', detection_basis: '馬桶圖塊 + 淋浴間' },
      { id: 'b12', label: '浴12', x: 525, y: 410, unit: 'A6', detection_basis: '馬桶圖塊 + D3鄰近' },
      { id: 'b13', label: '浴13', x: 875, y: 410, unit: 'A7', detection_basis: '馬桶圖塊 + W4開窗 + D3鄰近' },
    ],
  };

  // Non-standard floors
  const lobbyWalls: WallSegment[] = [
    { x1: 60, y1: 60, x2: 940, y2: 60, layer: 'wall', layerType: 'wall' },
    { x1: 940, y1: 60, x2: 940, y2: 540, layer: 'wall', layerType: 'wall' },
    { x1: 940, y1: 540, x2: 60, y2: 540, layer: 'wall', layerType: 'wall' },
    { x1: 60, y1: 540, x2: 60, y2: 60, layer: 'wall', layerType: 'wall' },
    { x1: 350, y1: 60, x2: 350, y2: 540, layer: 'partition', layerType: 'detail' },
    { x1: 650, y1: 60, x2: 650, y2: 540, layer: 'partition', layerType: 'detail' },
    { x1: 420, y1: 220, x2: 580, y2: 220, layer: 'core', layerType: 'wall' },
    { x1: 420, y1: 360, x2: 580, y2: 360, layer: 'core', layerType: 'wall' },
    { x1: 420, y1: 220, x2: 420, y2: 360, layer: 'core', layerType: 'wall' },
    { x1: 580, y1: 220, x2: 580, y2: 360, layer: 'core', layerType: 'wall' },
  ];

  const lobbyCadLayers: CadLayer[] = [
    {
      name: 'A-WALL',
      role: 'wall',
      isDashed: false,
      defaultVisible: true,
      lines: lobbyWalls
        .filter((w) => w.layerType === 'wall')
        .map((w) => [w.x1, w.y1, w.x2, w.y2]),
    },
    {
      name: 'A-DETAIL',
      role: 'detail',
      isDashed: false,
      defaultVisible: true,
      lines: lobbyWalls
        .filter((w) => w.layerType !== 'wall')
        .map((w) => [w.x1, w.y1, w.x2, w.y2]),
    },
    {
      name: 'S-BEAM',
      role: 'beam',
      isDashed: true,
      defaultVisible: false,
      lines: [
        [60, 290, 940, 290],
        [350, 60, 350, 540],
        [650, 60, 650, 540],
      ],
    },
  ];

  const non_standard_floors: FloorPlanData[] = [
    {
      id: 'fl_1f',
      name: '1F 大廳＆店面層',
      is_standard: false,
      enabled: true,
      multiplier: 1,
      hint: '挑高門廳與左右店面，含 2 間公設廁所',
      bounds: { minX: 0, minY: 0, maxX: 1000, maxY: 600 },
      walls: lobbyWalls,
      cadLayers: lobbyCadLayers,
      hiddenLayers: ['S-BEAM'],
      zones: [],
      markers: [
        { id: 'm_1f_gw1', code: 'GW1', x: 500, y: 540, unit: '公設' },
        { id: 'm_1f_gw2', code: 'GW1', x: 200, y: 540, unit: '店面A' },
        { id: 'm_1f_gw3', code: 'GW1', x: 800, y: 540, unit: '店面B' },
        { id: 'm_1f_w1a', code: 'W1', x: 200, y: 60, unit: '店面A' },
        { id: 'm_1f_w1b', code: 'W1', x: 800, y: 60, unit: '店面B' },
        { id: 'm_1f_d3a', code: 'D3', x: 400, y: 140, unit: '公設' },
        { id: 'm_1f_d3b', code: 'D3', x: 600, y: 140, unit: '公設' },
        { id: 'm_1f_fd1a', code: 'FD1', x: 420, y: 290, unit: '公設' },
        { id: 'm_1f_fd1b', code: 'FD1', x: 580, y: 290, unit: '公設' },
        { id: 'm_1f_fd2', code: 'FD2', x: 500, y: 220, unit: '公設' },
      ],
      bathrooms: [
        { id: 'b_1f_1', label: '1F男廁', x: 400, y: 105, unit: '公設', detection_basis: '1F公廁標記' },
        { id: 'b_1f_2', label: '1F女廁', x: 600, y: 105, unit: '公設', detection_basis: '1F公廁標記' },
      ],
    },
    {
      id: 'fl_2f_mezz',
      name: '2F 夾層公設（健身房／閱覽室）',
      is_standard: false,
      enabled: true,
      multiplier: 1,
      hint: '公設層採光窗與安全梯門',
      bounds: { minX: 0, minY: 0, maxX: 1000, maxY: 600 },
      walls: lobbyWalls,
      zones: [],
      markers: [
        { id: 'm_2f_w1a', code: 'W1', x: 200, y: 540, unit: '公設' },
        { id: 'm_2f_w1b', code: 'W1', x: 500, y: 540, unit: '公設' },
        { id: 'm_2f_w1c', code: 'W1', x: 800, y: 540, unit: '公設' },
        { id: 'm_2f_w2a', code: 'W2', x: 200, y: 60, unit: '公設' },
        { id: 'm_2f_w2b', code: 'W2', x: 800, y: 60, unit: '公設' },
        { id: 'm_2f_fd1a', code: 'FD1', x: 420, y: 290, unit: '公設' },
        { id: 'm_2f_fd1b', code: 'FD1', x: 580, y: 290, unit: '公設' },
      ],
      bathrooms: [],
    },
    {
      id: 'fl_dup_std',
      name: '8F 平面圖（重複標準層）',
      is_standard: false,
      enabled: false,
      multiplier: 1,
      is_duplicate_standard: true,
      hint: '偵測到與標準層圖面重複，預設關閉以避免重複計算',
      bounds: { minX: 0, minY: 0, maxX: 1000, maxY: 620 },
      walls: stdWalls,
      zones: [],
      markers: stdFloor.markers.slice(0, 12).map((m) => ({ ...m, id: `dup_${m.id}` })),
      bathrooms: [],
    },
    {
      id: 'fl_b1_b4',
      name: 'B1F~B4F 地下停車層',
      is_standard: false,
      enabled: true,
      multiplier: 4,
      hint: '地下室梯廳與機房防火門（4 層共用乘數）',
      bounds: { minX: 0, minY: 0, maxX: 1000, maxY: 600 },
      walls: lobbyWalls,
      zones: [],
      markers: [
        { id: 'm_b_fd1a', code: 'FD1', x: 420, y: 290, unit: '公設' },
        { id: 'm_b_fd1b', code: 'FD1', x: 580, y: 290, unit: '公設' },
        { id: 'm_b_fd2a', code: 'FD2', x: 200, y: 120, unit: '公設' },
        { id: 'm_b_fd2b', code: 'FD2', x: 800, y: 120, unit: '公設' },
      ],
      bathrooms: [],
    },
    {
      id: 'fl_r1f',
      name: 'R1F 屋突層',
      is_standard: false,
      enabled: true,
      multiplier: 1,
      hint: '屋頂平台出入口防火門與機房通風窗',
      bounds: { minX: 0, minY: 0, maxX: 1000, maxY: 600 },
      walls: lobbyWalls.slice(6),
      zones: [],
      markers: [
        { id: 'm_r1_fd1a', code: 'FD1', x: 420, y: 290, unit: '公設' },
        { id: 'm_r1_fd1b', code: 'FD1', x: 580, y: 290, unit: '公設' },
        { id: 'm_r1_w3', code: 'W3', x: 500, y: 220, unit: '公設' },
      ],
      bathrooms: [],
    },
  ];

  const billing_items: BillingItemConfig[] = [
    {
      id: 'bill_alum_silicone',
      name: '鋁門窗矽利康（外框＋室內側）',
      category_group: 'CAD主體工程',
      kind: 'cad_alum_silicone',
      unit: 'M',
      formula: 'alum_exterior_m + alum_interior_m',
      unit_price: 52,
      loss_factor: 1.05,
      responsibility: 'self',
      note: '道康寧中性耐候矽利康，雙面填縫',
      enabled: true,
    },
    {
      id: 'bill_alum_peel',
      name: '鋁窗保護膜拆紙＆殘膠清潔',
      category_group: 'CAD主體工程',
      kind: 'cad_alum_peel',
      unit: '才',
      formula: 'alum_cai',
      unit_price: 14,
      loss_factor: 1.0,
      responsibility: 'self',
      note: '依鋁窗面積 1m² = 10.89 才核算',
      enabled: true,
    },
    {
      id: 'bill_bath_kitchen',
      name: '浴廚室內門窗防霉矽利康',
      category_group: 'CAD主體工程',
      kind: 'cad_bath_kitchen',
      unit: 'M',
      formula: 'bath_kitchen_m',
      unit_price: 48,
      loss_factor: 1.05,
      responsibility: 'self',
      note: '含廁所木門內側、三合一門內側防霉膠',
      enabled: true,
    },
    {
      id: 'bill_entry_door',
      name: '玄關大門外框矽利康',
      category_group: 'CAD主體工程',
      kind: 'cad_entry_door',
      unit: 'M',
      formula: 'entry_door_m',
      unit_price: 62,
      loss_factor: 1.0,
      responsibility: 'self',
      note: '梯廳側石材與金屬門框接縫',
      enabled: true,
    },
    {
      id: 'bill_fire_door',
      name: '防火門外框矽利康（含地下室／屋突）',
      category_group: 'CAD主體工程',
      kind: 'cad_fire_door',
      unit: 'M',
      formula: 'fire_door_m',
      unit_price: 55,
      loss_factor: 1.0,
      responsibility: 'self',
      note: '安全梯 60A 防火門及管道間雙開門',
      enabled: true,
    },
    {
      id: 'bill_wood_base',
      name: '木門框底座防水矽利康',
      category_group: 'CAD主體工程',
      kind: 'cad_wood_door_base',
      unit: '樘',
      formula: 'wood_door_cnt',
      unit_price: 85,
      loss_factor: 1.0,
      responsibility: 'self',
      note: '木門框底座防水填縫收邊',
      enabled: false,
    },
    {
      id: 'bill_exhaust_hood',
      name: '外牆排煙罩周邊矽利康',
      category_group: '設備與衛浴',
      kind: 'exhaust_hood',
      unit: '處',
      formula: 'total_baths + total_kitchens + total_units',
      unit_price: 120,
      loss_factor: 1.0,
      responsibility: 'self',
      note: '衛浴排氣＋抽油煙機＋熱水器強排',
      enabled: true,
      exhaust_config: {
        toilet_exhaust: true,
        range_hood: true,
        water_heater: true,
        floor1_extra: 4,
        per_unit_adjust: {},
      },
    },
    {
      id: 'bill_toilet_base',
      name: '馬桶底座乾式防霉矽利康',
      category_group: '設備與衛浴',
      kind: 'toilet_base',
      unit: '座',
      formula: 'total_baths',
      unit_price: 220,
      loss_factor: 1.0,
      responsibility: 'self',
      note: '主次浴乾式馬桶底座防霉收邊',
      enabled: true,
      sanitary_config: {
        mode: 'all_dry',
        floor1_delta: 2,
        per_unit_counts: { A1: 2, A2: 2, A3: 2, A4: 2, A5: 2, A6: 2, A7: 1 },
        manual_qty: 158,
      },
    },
    {
      id: 'bill_undermount_basin',
      name: '洗臉盆下崁檯面防霉矽利康',
      category_group: '設備與衛浴',
      kind: 'undermount_basin',
      unit: '座',
      formula: 'total_baths',
      unit_price: 260,
      loss_factor: 1.0,
      responsibility: 'self',
      note: '全戶浴櫃檯面＋下崁盆周邊防霉膠',
      enabled: true,
      sanitary_config: {
        mode: 'all_dry',
        floor1_delta: 2,
        per_unit_counts: { A1: 2, A2: 2, A3: 2, A4: 2, A5: 2, A6: 2, A7: 1 },
        manual_qty: 158,
      },
    },
    {
      id: 'bill_blk_shower_curb',
      name: '乾濕分離淋浴門檻＆玻璃隔間',
      category_group: '工項積木',
      kind: 'block',
      unit: '組',
      formula: 'total_baths * 1',
      unit_price: 380,
      loss_factor: 1.0,
      responsibility: 'self',
      note: '衛浴乾濕分離門檻防霉矽利康',
      enabled: false,
      link_mode: 'per_bath',
      base_multiplier: 1,
      manual_qty: 0,
    },
    {
      id: 'bill_blk_fire_cabinet',
      name: '梯廳消防栓箱外框收邊',
      category_group: '工項積木',
      kind: 'block',
      unit: '座',
      formula: 'total_floors * 2',
      unit_price: 180,
      loss_factor: 1.0,
      responsibility: 'self',
      note: '每層左右梯廳各 1 座',
      enabled: true,
      link_mode: 'per_floor',
      base_multiplier: 2,
      manual_qty: 0,
    },
  ];

  const defaultQuote = BUILTIN_QUOTE_TEMPLATES[0];
  const initialQuoteBillingItems = buildBillingItemsFromQuoteTemplate(defaultQuote, billing_items);

  return applyDefaultAllocationsToWorkspace(
    {
      project_id: 'demo_jade_forest_15f',
      project_name: '範例案場 — 翡翠森活 15F（Demo）',
      updated_at: new Date().toISOString(),
      custom_categories: [],
      active_quote_template_id: defaultQuote.id,
      deletedUnits: [],
      units_list: ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', '公設'],
      schedule_dict,
      standard_floor: stdFloor,
      standard_floors: [stdFloor],
      non_standard_floors,
      space_base_overrides: {},
      billing_items: initialQuoteBillingItems,
      workflowProgress: { ...DEFAULT_WORKFLOW_PROGRESS },
    },
    { overwriteExisting: true }
  );
}
