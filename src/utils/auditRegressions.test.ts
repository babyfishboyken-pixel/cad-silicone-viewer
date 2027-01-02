import { describe, expect, it } from 'vitest';
import type {
  BillingItemConfig,
  FloorPlanData,
  QuoteAllocation,
  QuoteTemplate,
  WorkspaceState,
} from '../types/project';
import { calculateProject, roundTo } from './calcEngine';
import { buildGasSavePayload } from './cloudAdapter';
import { buildProjectWorkbook } from './excelExporter';
import { aggregateScheduleCodeMetricsFromItemSheets } from '../components/ScheduleTab';
import { simulatePendingItemDelta } from './preReviewHelpers';
import {
  allocationMatchesBillingItem,
  isPerimeterModeCompatibleWithUnit,
  stripAutoWetSpaceOverrides,
  syncAllocationsAfterBillingItemsUpdate,
} from './quoteAllocations';
import {
  autoMatchQuoteItemSource,
  BUILTIN_QUOTE_TEMPLATES,
  buildBillingItemsFromQuoteTemplate,
  getSelectableCadQuoteBillingItems,
  mergeWithBuiltinQuoteTemplates,
} from './quoteTemplates';

function makeFloor(overrides: Partial<FloorPlanData> & { id: string; name: string }): FloorPlanData {
  return {
    is_standard: true,
    enabled: true,
    multiplier: 1,
    bounds: { minX: 0, minY: 0, maxX: 100, maxY: 100 },
    walls: [],
    markers: [],
    bathrooms: [],
    zones: [],
    ...overrides,
  };
}

function makeWorkspace(overrides?: Partial<WorkspaceState>): WorkspaceState {
  const stdFloor = makeFloor({
    id: 'f_std',
    name: '3F-10F 標準層',
    is_standard: true,
    multiplier: 8,
  });
  return {
    project_id: 'audit_reg_test',
    project_name: '稽核回歸測試案場',
    updated_at: '2027-01-02T00:00:00Z',
    units_list: ['A1', 'A2'],
    schedule_dict: {},
    standard_floor: stdFloor,
    standard_floors: [stdFloor],
    non_standard_floors: [],
    space_base_overrides: {},
    billing_items: [],
    ...overrides,
  };
}

describe('18-item audit regression suite (R1–R8, Y1–Y9)', () => {
  it('[R1] upgrades Baojia elevator door to CAD mode and restricts CAD picker to cad_* items', () => {
    const bjOrig = BUILTIN_QUOTE_TEMPLATES.find((t) => t.id === 'qt_baojia_original')!;
    const bjTc = BUILTIN_QUOTE_TEMPLATES.find((t) => t.id === 'qt_baojia_taichung')!;
    expect(bjOrig.items.find((i) => i.id === 'bj_orig_10')?.source_mode).toBe('cad_sources');
    expect(bjOrig.items.find((i) => i.id === 'bj_orig_10')?.source_keys).toEqual(['elevator_door_m']);
    expect(bjTc.items.find((i) => i.id === 'bj_tc_16')?.source_mode).toBe('cad_sources');
    expect(bjTc.items.find((i) => i.id === 'bj_tc_16')?.source_keys).toEqual(['elevator_door_m']);

    // autoMatchQuoteItemSource for elevator door
    expect(autoMatchQuoteItemSource('電梯門矽膠').source_mode).toBe('cad_sources');
    expect(autoMatchQuoteItemSource('電梯門矽膠').source_keys).toEqual(['elevator_door_m']);

    // mergeWithBuiltinQuoteTemplates auto-upgrades cached Baojia templates
    const legacyCached: QuoteTemplate[] = [
      {
        ...structuredClone(bjOrig),
        items: bjOrig.items.map((it) =>
          it.id === 'bj_orig_10'
            ? { ...it, source_mode: 'equipment', source_keys: [], equipment_link: 'manual_zero' }
            : it.id === 'bj_orig_12'
              ? { ...it, source_keys: ['room_door_cnt', 'toilet_door_cnt'] }
              : it
        ),
      },
    ];
    const merged = mergeWithBuiltinQuoteTemplates(legacyCached);
    const mergedOrig = merged.find((t) => t.id === 'qt_baojia_original')!;
    expect(mergedOrig.items.find((i) => i.id === 'bj_orig_10')?.source_mode).toBe('cad_sources');
    expect(mergedOrig.items.find((i) => i.id === 'bj_orig_12')?.source_keys).toContain('kitchen_door_cnt');

    // CAD selectable picker excludes pure equipment blocks
    const items = buildBillingItemsFromQuoteTemplate(bjOrig);
    const cadOnly = getSelectableCadQuoteBillingItems(items);
    expect(cadOnly.every((b) => b.kind.startsWith('cad_'))).toBe(true);
    expect(cadOnly.some((b) => b.name.includes('電梯門'))).toBe(true);
    expect(cadOnly.some((b) => b.name.includes('馬桶底座'))).toBe(false);
  });

  it('[R2] preserves floorGroups and multipliers when a billing item is disabled and re-enabled', () => {
    const bill: BillingItemConfig = {
      id: 'b_main',
      name: '【一般型】',
      category_group: 'CAD主體工程',
      kind: 'cad_quote_item',
      unit: 'M',
      formula: '0',
      unit_price: 50,
      loss_factor: 1.0,
      responsibility: 'self',
      note: '',
      enabled: true,
      source_keys: ['entry_door_m'],
    };
    const f1 = makeFloor({
      id: 'f1',
      name: '2-5F',
      multiplier: 4,
      markers: [{ id: 'm1', code: 'D1', x: 10, y: 10, unit: 'A1' }],
    });
    const f2 = makeFloor({
      id: 'f2',
      name: '6-10F',
      multiplier: 5,
      markers: [{ id: 'm2', code: 'D1', x: 10, y: 10, unit: 'A1' }],
    });
    const alloc = (id: string, mult: number): QuoteAllocation => ({
      id,
      quoteItemId: 'b_main',
      quoteItemName: '【一般型】',
      perimeterMode: 'three_sides',
      multiplier: mult,
    });
    const ws = makeWorkspace({
      standard_floor: f1,
      standard_floors: [f1, f2],
      billing_items: [bill],
      schedule_dict: {
        D1: {
          code: 'D1',
          width: 1.0,
          height: 2.0,
          category: '玄關門',
          need_interior_caulk: false,
          quoteAllocations: [alloc('a_base', 1)],
          floorGroups: [
            { id: 'g1', label: '低樓層', floorIds: ['f1'], category: '玄關門', quoteAllocations: [alloc('a_g1', 2)] },
            { id: 'g2', label: '高樓層', floorIds: ['f2'], category: '玄關門', quoteAllocations: [alloc('a_g2', 3)] },
          ],
        },
      },
    });

    const before = calculateProject(ws);
    // Expected: f1: (2*2+1)*2*4 = 40M; f2: (2*2+1)*3*5 = 75M; total 115M * $50 = $5,750
    expect(before.summary.self_total).toBe(5750);

    // Disable
    const disabledWs = syncAllocationsAfterBillingItemsUpdate(
      { ...ws, billing_items: [{ ...bill, enabled: false }] },
      { id: 'b_main', enabled: false }
    );
    expect(calculateProject(disabledWs).summary.self_total).toBe(0);
    // FloorGroup bindings MUST still exist!
    expect(disabledWs.schedule_dict.D1.floorGroups?.[0].quoteAllocations[0].multiplier).toBe(2);
    expect(disabledWs.schedule_dict.D1.floorGroups?.[1].quoteAllocations[0].multiplier).toBe(3);

    // Re-enable
    const reenabledWs = syncAllocationsAfterBillingItemsUpdate(
      { ...disabledWs, billing_items: [{ ...bill, enabled: true }] },
      { id: 'b_main', enabled: true }
    );
    expect(calculateProject(reenabledWs).summary.self_total).toBe(before.summary.self_total);
  });

  it('[R3 & R6] Excel export reconciles manual_qty_override, mergedEquipmentRows, and ROUND(ROUND(C*E,2)*F,0)', () => {
    const cadItem: BillingItemConfig = {
      id: 'b_cad',
      name: '鋁門窗塞水路',
      category_group: 'CAD主體工程',
      kind: 'cad_quote_item',
      unit: 'M',
      formula: '0',
      unit_price: 66,
      loss_factor: 1.07,
      responsibility: 'self',
      note: '',
      enabled: true,
      manual_qty_override: 12345,
      source_keys: ['alum_exterior_m'],
    };
    const laborTarget: BillingItemConfig = {
      id: 'b_labor',
      name: '點工',
      category_group: '工項積木',
      kind: 'block',
      link_mode: 'manual',
      manual_qty: 0,
      unit: '工',
      formula: '0',
      unit_price: 2800,
      loss_factor: 1.0,
      responsibility: 'self',
      note: '',
      enabled: true,
      quote_template_item_id: 'hff_03',
    };
    const mergedEq: BillingItemConfig = {
      id: 'eq_door_foot',
      name: '木門門腳點工',
      category_group: '設備與衛浴',
      kind: 'block',
      link_mode: 'manual',
      manual_qty: 33,
      unit: '工',
      formula: '33',
      unit_price: 0,
      loss_factor: 1.0,
      responsibility: 'self',
      note: '',
      enabled: true,
      equipment_mode: 'merge',
      target_billing_item_ids: ['b_labor'],
    };
    const ws = makeWorkspace({ billing_items: [cadItem, laborTarget, mergedEq] });
    const computed = calculateProject(ws);
    const wb = buildProjectWorkbook(ws, computed);
    const summaryWs = wb.Sheets['1_總表'];

    // R6 formula check
    expect(summaryWs['G4'].f).toBe('ROUND(ROUND(C4*E4,2)*F4,0)');
    expect(summaryWs['G4'].v).toBe(Math.round(roundTo(12345 * 1.07, 2) * 66));
    expect(summaryWs['H4'].v).toContain('手動覆寫');

    // R3 CAD detail sheet adjustment row sum equals manual_qty_override
    const cadSheet = wb.Sheets['鋁門窗塞水路'];
    expect(summaryWs['C4'].f).toContain('鋁門窗塞水路');
    expect(cadSheet['O3'].v).toBe(12345); // 13th col (units=2 => col idx 14 = O)
    expect(cadSheet['O4'].v).toBe(12345);

    // R3 Equipment detail sheet explicitly renders mergedEquipmentRows (units=['A1','A2'] => total col G)
    const laborSheet = wb.Sheets['點工'];
    expect(laborSheet['A4'].v).toContain('木門門腳點工');
    expect(laborSheet['G4'].v).toBe(33);
    expect(laborSheet['G5'].v).toBe(33);
  });

  it('[R4] Google Sheets Sheet 3 gasMatrixRows matches Step 6 item_sheets cadRows exactly', () => {
    const bill: BillingItemConfig = {
      id: 'b1',
      name: '【一般型】',
      category_group: 'CAD主體工程',
      kind: 'cad_quote_item',
      unit: 'M',
      formula: '0',
      unit_price: 50,
      loss_factor: 1.0,
      responsibility: 'self',
      note: '',
      enabled: true,
      source_keys: ['entry_door_m'],
    };
    const f1 = makeFloor({ id: 'f1', name: '2-4F', multiplier: 3, markers: [{ id: 'm1', code: 'D1', x: 0, y: 0, unit: 'A1' }] });
    const f2 = makeFloor({ id: 'f2', name: '5-8F', multiplier: 4, markers: [{ id: 'm2', code: 'D1', x: 0, y: 0, unit: 'A1' }] });
    const ws = makeWorkspace({
      standard_floor: f1,
      standard_floors: [f1, f2],
      billing_items: [bill],
      schedule_dict: {
        D1: {
          code: 'D1',
          width: 1,
          height: 2,
          category: '玄關門',
          need_interior_caulk: false,
          floorGroups: [
            {
              id: 'g1',
              label: '低層',
              floorIds: ['f1'],
              category: '玄關門',
              quoteAllocations: [{ id: 'a1', quoteItemId: 'b1', quoteItemName: '【一般型】', perimeterMode: 'three_sides', multiplier: 2 }],
            },
            {
              id: 'g2',
              label: '高層',
              floorIds: ['f2'],
              category: '玄關門',
              quoteAllocations: [{ id: 'a2', quoteItemId: 'b1', quoteItemName: '【一般型】', perimeterMode: 'three_sides', multiplier: 3 }],
            },
          ],
        },
      },
    });
    const computed = calculateProject(ws);
    const payload = buildGasSavePayload(ws, computed);
    const matrixRows = payload.matrix_rows as Array<{ total_measure: number; formula: string }>;
    const sheet3Sum = roundTo(matrixRows.reduce((s, r) => s + r.total_measure, 0), 2);
    const step6Sum = roundTo(computed.item_sheets['b1'].cadRows.reduce((s, r) => s + r.totalMeasure, 0), 2);
    expect(sheet3Sum).toBe(step6Sum);
    expect(matrixRows.map((r) => r.formula).sort()).toEqual(['(H * 2 + W) * 2', '(H * 2 + W) * 3']);
  });

  it('[R5] aggregateScheduleCodeMetricsFromItemSheets reflects empty marker override [] as 0', () => {
    const bill: BillingItemConfig = {
      id: 'b1',
      name: '【一般型】',
      category_group: 'CAD主體工程',
      kind: 'cad_quote_item',
      unit: 'M',
      formula: '0',
      unit_price: 50,
      loss_factor: 1.0,
      responsibility: 'self',
      note: '',
      enabled: true,
    };
    const f1 = makeFloor({
      id: 'f1',
      name: '3F',
      multiplier: 1,
      markers: [{ id: 'm1', code: 'SD1', x: 0, y: 0, unit: 'A1', override_quote_allocations: [] }],
    });
    const ws = makeWorkspace({
      standard_floor: f1,
      standard_floors: [f1],
      billing_items: [bill],
      schedule_dict: {
        SD1: {
          code: 'SD1',
          width: 1,
          height: 2,
          category: '玄關門',
          need_interior_caulk: false,
          quoteAllocations: [{ id: 'a1', quoteItemId: 'b1', quoteItemName: '【一般型】', perimeterMode: 'three_sides', multiplier: 1 }],
        },
      },
    });
    const computed = calculateProject(ws);
    const agg = aggregateScheduleCodeMetricsFromItemSheets(computed.item_sheets);
    expect(agg['SD1']?.totalMeasure ?? 0).toBe(0);
    expect(computed.unmounted_cad_codes?.some((w) => w.code === 'SD1' && w.reason === 'overridden_empty')).toBe(true);
  });

  it('[R7] blocks incompatible perimeterMode and flags legacy mismatches without silently zeroing', () => {
    expect(isPerimeterModeCompatibleWithUnit('area_cai', 'M')).toBe(false);
    expect(isPerimeterModeCompatibleWithUnit('count', 'M')).toBe(false);
    expect(isPerimeterModeCompatibleWithUnit('four_sides', 'M')).toBe(true);
    expect(isPerimeterModeCompatibleWithUnit('area_cai', '才')).toBe(true);
    expect(isPerimeterModeCompatibleWithUnit('count', '樘')).toBe(true);

    const bill: BillingItemConfig = {
      id: 'b_m',
      name: '鋁門窗塞水路',
      category_group: 'CAD主體工程',
      kind: 'cad_quote_item',
      unit: 'M',
      formula: '0',
      unit_price: 50,
      loss_factor: 1.0,
      responsibility: 'self',
      note: '',
      enabled: true,
    };
    const f1 = makeFloor({ id: 'f1', name: '3F', multiplier: 1, markers: [{ id: 'm1', code: 'W1', x: 0, y: 0, unit: 'A1' }] });
    const ws = makeWorkspace({
      standard_floor: f1,
      standard_floors: [f1],
      billing_items: [bill],
      schedule_dict: {
        W1: {
          code: 'W1',
          width: 1,
          height: 1,
          category: '落地窗、房間窗',
          need_interior_caulk: false,
          quoteAllocations: [{ id: 'a1', quoteItemId: 'b_m', quoteItemName: '鋁門窗塞水路', perimeterMode: 'area_cai', multiplier: 1 }],
        },
      },
    });
    const computed = calculateProject(ws);
    expect(computed.cad_unit_mismatches?.length).toBe(1);
    expect(computed.billing_items[0].raw_qty).toBe(10.89); // legacy value kept, flagged loudly
  });

  it('[R8] includes kitchen_door_cnt in Baojia wood door base templates', () => {
    for (const id of ['qt_baojia_original', 'qt_baojia_taichung']) {
      const tpl = BUILTIN_QUOTE_TEMPLATES.find((t) => t.id === id)!;
      const woodBase = tpl.items.find((i) => i.name.includes('木門框底座'))!;
      expect(woodBase.source_keys).toContain('kitchen_door_cnt');
    }
  });

  it('[Y2] strips dead legacy IDs while preserving disabled item allocations per [R2]', () => {
    const enabledBill: BillingItemConfig = {
      id: 'b_on',
      name: '啟用項',
      category_group: 'CAD主體工程',
      kind: 'cad_quote_item',
      unit: 'M',
      formula: '0',
      unit_price: 50,
      loss_factor: 1.0,
      responsibility: 'self',
      note: '',
      enabled: true,
    };
    const disabledBill: BillingItemConfig = {
      ...enabledBill,
      id: 'b_off',
      name: '停用項',
      enabled: false,
    };
    const f1 = makeFloor({
      id: 'f1',
      name: '3F',
      multiplier: 1,
      markers: [
        {
          id: 'm1',
          code: 'D1',
          x: 0,
          y: 0,
          unit: 'A1',
          override_quote_allocations: [
            { id: 'clone_1', quoteItemId: 'win_exterior', quoteItemName: '舊桌面外框', perimeterMode: 'four_sides', multiplier: 1 },
            { id: 'keep_off', quoteItemId: 'b_off', quoteItemName: '停用項', perimeterMode: 'three_sides', multiplier: 2 },
          ],
        },
        {
          id: 'm2',
          code: 'D2',
          x: 10,
          y: 10,
          unit: 'A1',
          override_quote_allocations: [],
        },
      ],
    });
    const ws = makeWorkspace({ standard_floor: f1, standard_floors: [f1], billing_items: [enabledBill, disabledBill] });
    const { workspace: cleaned } = stripAutoWetSpaceOverrides(ws);
    expect(cleaned.standard_floor.markers[0].override_quote_allocations?.map((a) => a.quoteItemId)).toEqual(['b_off']);
    expect(cleaned.standard_floor.markers[1].override_quote_allocations).toEqual([]);
  });

  it('[Y6] allocationMatchesBillingItem prevents double-count on duplicate names', () => {
    const a: BillingItemConfig = {
      id: 'b_1',
      name: '鋁門窗',
      category_group: 'CAD主體工程',
      kind: 'cad_quote_item',
      unit: 'M',
      formula: '0',
      unit_price: 50,
      loss_factor: 1.0,
      responsibility: 'self',
      note: '',
      enabled: true,
    };
    const b: BillingItemConfig = { ...a, id: 'b_2' };
    const known = new Set(['b_1', 'b_2']);
    const alloc: QuoteAllocation = {
      id: 'x',
      quoteItemId: 'b_1',
      quoteItemName: '鋁門窗',
      perimeterMode: 'four_sides',
      multiplier: 1,
    };
    expect(allocationMatchesBillingItem(alloc, a, known)).toBe(true);
    expect(allocationMatchesBillingItem(alloc, b, known)).toBe(false);
  });

  it('[Y7] enforces single merge target on legacy multi-select and fixes multi-std bath totals', () => {
    const t1: BillingItemConfig = {
      id: 't1',
      name: '目標一',
      category_group: 'CAD主體工程',
      kind: 'cad_quote_item',
      unit: 'M',
      formula: '0',
      unit_price: 50,
      loss_factor: 1.0,
      responsibility: 'self',
      note: '',
      enabled: true,
    };
    const t2: BillingItemConfig = { ...t1, id: 't2', name: '目標二' };
    const eq: BillingItemConfig = {
      id: 'eq1',
      name: '測試設備',
      category_group: '設備與衛浴',
      kind: 'block',
      link_mode: 'manual',
      manual_qty: 10,
      unit: 'M',
      formula: '10',
      unit_price: 0,
      loss_factor: 1.0,
      responsibility: 'self',
      note: '',
      enabled: true,
      equipment_mode: 'merge',
      target_billing_item_ids: ['t1', 't2'],
    };
    const bathEq: BillingItemConfig = {
      id: 'eq_bath',
      name: '浴廁連動項',
      category_group: '設備與衛浴',
      kind: 'block',
      link_mode: 'per_bath',
      unit: '座',
      formula: 'total_baths',
      unit_price: 100,
      loss_factor: 1.0,
      responsibility: 'self',
      note: '',
      enabled: true,
      equipment_mode: 'standalone',
    };
    const fLow = makeFloor({
      id: 'f_low',
      name: '2-5F',
      multiplier: 4,
      bathrooms: [
        { id: 'bl1', unit: 'A1', x: 0, y: 0, label: '浴廁', detection_basis: 'manual' },
        { id: 'bl2', unit: 'A2', x: 0, y: 0, label: '浴廁', detection_basis: 'manual' },
      ],
    });
    const fHigh = makeFloor({
      id: 'f_high',
      name: '6-10F',
      multiplier: 5,
      bathrooms: [
        { id: 'bh1', unit: 'A1', x: 0, y: 0, label: '浴廁', detection_basis: 'manual' },
        { id: 'bh2', unit: 'A1', x: 0, y: 0, label: '浴廁', detection_basis: 'manual' },
        { id: 'bh3', unit: 'A2', x: 0, y: 0, label: '浴廁', detection_basis: 'manual' },
      ],
    });
    const ws = makeWorkspace({
      standard_floor: fLow,
      standard_floors: [fLow, fHigh],
      billing_items: [t1, t2, eq, bathEq],
    });
    const computed = calculateProject(ws);
    expect(computed.multi_target_merge_warnings?.length).toBe(1);
    expect(computed.item_sheets['t1'].totalMeasure).toBe(10);
    expect(computed.item_sheets['t2'].totalMeasure).toBe(0); // NO double-billing!
    // Bath totals: A1 = 1*4 + 2*5 = 14, A2 = 1*4 + 1*5 = 9 => total 23, nonStandardCount = 0
    const bathRow = computed.item_sheets['eq_bath'].equipmentRow!;
    expect(bathRow.totalQty).toBe(23);
    expect(bathRow.nonStandardCount).toBe(0);
  });

  it('[Y8] simulatePendingItemDelta produces accurate non-zero delta for marker.override_category', () => {
    const ext: BillingItemConfig = {
      id: 'b_ext',
      name: '鋁門窗塞水路',
      category_group: 'CAD主體工程',
      kind: 'cad_quote_item',
      unit: 'M',
      formula: '0',
      unit_price: 100,
      loss_factor: 1.0,
      responsibility: 'self',
      note: '',
      enabled: true,
      source_keys: ['alum_exterior_m'],
    };
    const ent: BillingItemConfig = {
      id: 'b_ent',
      name: '玄關門外框',
      category_group: 'CAD主體工程',
      kind: 'cad_quote_item',
      unit: 'M',
      formula: '0',
      unit_price: 50,
      loss_factor: 1.0,
      responsibility: 'self',
      note: '',
      enabled: true,
      source_keys: ['entry_door_m'],
    };
    const f1 = makeFloor({ id: 'f1', name: '3F', multiplier: 1, markers: [{ id: 'm1', code: 'X1', x: 0, y: 0, unit: 'A1' }] });
    const ws = makeWorkspace({
      standard_floor: f1,
      standard_floors: [f1],
      billing_items: [ext, ent],
      schedule_dict: {
        X1: {
          code: 'X1',
          width: 1,
          height: 2,
          category: '落地窗、房間窗',
          need_interior_caulk: false,
          quoteAllocations: [{ id: 'a1', quoteItemId: 'b_ext', quoteItemName: '鋁門窗塞水路', perimeterMode: 'four_sides', multiplier: 1 }],
        },
      },
    });
    const computed = calculateProject(ws);
    // Current: (1+2)*2 = 6M * $100 = $600; Suggested 玄關門: (2*2+1) = 5M * $50 = $250 => delta = -$350
    const delta = simulatePendingItemDelta(
      {
        id: 'p1',
        scope: 'marker',
        floor_id: 'f1',
        target_id: 'm1',
        target_label: 'X1',
        field: 'override_category',
        current_value: '落地窗、房間窗',
        suggested_value: '玄關門',
        reason: 'test',
        confidence: 'high',
        status: 'pending',
      },
      ws,
      computed
    );
    expect(delta).toBe(-350);
  });
});
