import { describe, expect, it } from 'vitest';
import type {
  BillingItemConfig,
  FloorPlanData,
  QuoteAllocation,
  ScheduleEntry,
  WorkspaceState,
} from '../types/project';
import {
  areBillingUnitsCompatible,
  calculateProject,
  normalizeUnitDimension,
  roundTo,
} from './calcEngine';
import { buildGasSavePayload } from './cloudAdapter';
import { createDemoWorkspace } from './demoData';
import { simulateCandidateCategoryDelta } from './preReviewHelpers';
import {
  BUILTIN_QUOTE_TEMPLATES,
  buildBillingItemsFromQuoteTemplate,
} from './quoteTemplates';
import { applyDefaultAllocationsToWorkspace } from './quoteAllocations';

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

function makeBaseBillingItems(): BillingItemConfig[] {
  return [
    {
      id: 'b_ext',
      name: '鋁門窗塞水路矽膠',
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
    },
    {
      id: 'b_int',
      name: '浴廚室內門窗矽膠',
      category_group: 'CAD主體工程',
      kind: 'cad_quote_item',
      unit: 'M',
      formula: '0',
      unit_price: 50,
      loss_factor: 1.0,
      responsibility: 'self',
      note: '',
      enabled: true,
      source_keys: ['room_door_m', 'toilet_door_m', 'kitchen_door_m', 'alum_interior_m'],
    },
  ];
}

function makeMinimalWorkspace(overrides?: Partial<WorkspaceState>): WorkspaceState {
  const stdFloor = makeFloor({
    id: 'f_std',
    name: '3F-10F 標準層',
    is_standard: true,
    multiplier: 8,
  });

  const base: WorkspaceState = {
    project_id: 'golden_test',
    project_name: '黃金測試案場',
    updated_at: '2027-01-01T00:00:00Z',
    units_list: ['A1'],
    schedule_dict: {},
    standard_floor: stdFloor,
    standard_floors: [stdFloor],
    non_standard_floors: [],
    space_base_overrides: {},
    billing_items: makeBaseBillingItems(),
  };

  return { ...base, ...overrides };
}

describe('calcEngine golden suite', () => {
  it('computes split-floor (floorGroups) allocations accurately and syncs category delta across all groups', () => {
    const fLow = makeFloor({
      id: 'f_low',
      name: '2-9F 標準層',
      is_standard: true,
      multiplier: 8,
      markers: [{ id: 'm_low', code: 'W1', x: 10, y: 10, unit: 'A1' }],
    });
    const fHigh = makeFloor({
      id: 'f_high',
      name: '10-15F 標準層',
      is_standard: true,
      multiplier: 6,
      markers: [{ id: 'm_high', code: 'W1', x: 20, y: 20, unit: 'A1' }],
    });

    const allocExt: QuoteAllocation = {
      id: 'alloc_ext',
      quoteItemId: 'b_ext',
      quoteItemName: '鋁門窗塞水路矽膠',
      perimeterMode: 'four_sides',
      multiplier: 1,
    };
    const allocInt: QuoteAllocation = {
      id: 'alloc_int',
      quoteItemId: 'b_int',
      quoteItemName: '浴廚室內門窗矽膠',
      perimeterMode: 'four_sides',
      multiplier: 1,
    };

    // W1: 2.0m x 1.0m -> four-sided = 6.0m
    // Low group (8F): billed to b_ext -> 8 * 6 = 48m ($4,800)
    // High group (6F): billed to b_int -> 6 * 6 = 36m ($1,800)
    const entry: ScheduleEntry = {
      code: 'W1',
      label: '測試窗',
      width: 2.0,
      height: 1.0,
      category: '落地窗、房間窗',
      need_interior_caulk: false,
      quoteAllocations: [allocExt],
      floorGroups: [
        {
          id: 'fg_low',
          label: '低樓層',
          floorIds: ['f_low'],
          category: '落地窗、房間窗',
          quoteAllocations: [allocExt],
        },
        {
          id: 'fg_high',
          label: '高樓層',
          floorIds: ['f_high'],
          category: '落地窗、房間窗',
          quoteAllocations: [allocInt],
        },
      ],
    };

    const ws = makeMinimalWorkspace({
      standard_floor: fLow,
      standard_floors: [fLow, fHigh],
      non_standard_floors: [],
      schedule_dict: { W1: entry },
    });

    const computed = calculateProject(ws);
    const extRow = computed.billing_items.find((b) => b.id === 'b_ext');
    const intRow = computed.billing_items.find((b) => b.id === 'b_int');
    expect(extRow?.raw_qty).toBe(48);
    expect(extRow?.amount).toBe(4800);
    expect(intRow?.raw_qty).toBe(36);
    expect(intRow?.amount).toBe(1800);
    expect(computed.summary.self_total).toBe(6600);

    // Changing W1 category via AI pre-review delta simulator updates ALL floorGroups
    // Switching to 房間木門 -> default allocation moves to b_int ($50/M) across all 14 floors with double-sided 3-side (2*1+2)*2 = 8m
    const delta = simulateCandidateCategoryDelta('W1', '房間木門', ws, computed);
    expect(delta).not.toBeNull();
    expect(delta).toBe(14 * 8 * 50 - 6600);
  });

  it('detects step 5 cross-unit compatibility and flags legacy cross-unit merges while preserving totals', () => {
    expect(normalizeUnitDimension('米')).toBe('length');
    expect(normalizeUnitDimension('M')).toBe('length');
    expect(normalizeUnitDimension('座')).toBe('count');
    expect(areBillingUnitsCompatible('座', 'M')).toBe(false);
    expect(areBillingUnitsCompatible('樘', 'M')).toBe(false);
    expect(areBillingUnitsCompatible('座', '只')).toBe(true);
    expect(areBillingUnitsCompatible('M', '米')).toBe(true);
    expect(areBillingUnitsCompatible('才', 'M')).toBe(false);

    const ws = makeMinimalWorkspace({
      billing_items: [
        ...makeBaseBillingItems(),
        {
          id: 'eq_legacy_mismatch',
          name: '舊案跨單位設備',
          category_group: '設備與衛浴',
          kind: 'block',
          unit: '座',
          formula: '3',
          unit_price: 0,
          loss_factor: 1.0,
          responsibility: 'self',
          note: '',
          enabled: true,
          link_mode: 'manual',
          base_multiplier: 1,
          manual_qty: 3,
          equipment_mode: 'merge',
          target_billing_item_ids: ['b_ext'],
        },
        {
          id: 'eq_same_unit_ok',
          name: '同單位折算設備',
          category_group: '設備與衛浴',
          kind: 'block',
          unit: 'M',
          formula: '5',
          unit_price: 0,
          loss_factor: 1.0,
          responsibility: 'self',
          note: '',
          enabled: true,
          link_mode: 'manual',
          base_multiplier: 1,
          manual_qty: 5,
          equipment_mode: 'merge',
          target_billing_item_ids: ['b_ext'],
        },
      ],
    });

    const computed = calculateProject(ws);
    const extSheet = computed.item_sheets['b_ext'];
    expect(extSheet).toBeDefined();
    expect(extSheet.mergedEquipmentRows?.length).toBe(2);

    const mismatchRow = extSheet.mergedEquipmentRows?.find((r) => r.id === 'eq_legacy_mismatch');
    const okRow = extSheet.mergedEquipmentRows?.find((r) => r.id === 'eq_same_unit_ok');
    expect(mismatchRow?.unitMismatch).toBe(true);
    expect(mismatchRow?.targetUnit).toBe('M');
    expect(mismatchRow?.totalQty).toBe(3);

    expect(okRow?.unitMismatch).toBeFalsy();
    expect(okRow?.totalQty).toBe(5);

    // Legacy quote sum is preserved (3 + 5 = 8) rather than silently dropped
    const extRow = computed.billing_items.find((b) => b.id === 'b_ext');
    expect(extRow?.raw_qty).toBe(8);
    expect(extRow?.amount).toBe(800);
  });

  it('keeps non-standard-only doors at floors = 0 in single-standard-floor projects', () => {
    const stdFloor = makeFloor({
      id: 'f_std',
      name: '2F-10F 標準層',
      is_standard: true,
      multiplier: 9,
    });
    const floor1F = makeFloor({
      id: 'f_1f',
      name: '1F 大廳',
      is_standard: false,
      multiplier: 1,
      markers: [
        { id: 'm_1f_1', code: 'SD1', x: 10, y: 10, unit: '公設' },
        { id: 'm_1f_2', code: 'SD1', x: 20, y: 20, unit: '公設' },
      ],
    });

    const ws = makeMinimalWorkspace({
      standard_floor: stdFloor,
      standard_floors: [stdFloor],
      non_standard_floors: [floor1F],
      schedule_dict: {
        SD1: {
          code: 'SD1',
          label: '一樓防火門',
          width: 1.0,
          height: 2.0,
          category: '梯廳防火門',
          need_interior_caulk: false,
          quoteAllocations: [
            {
              id: 'a_sd1',
              quoteItemId: 'b_ext',
              quoteItemName: '鋁門窗塞水路矽膠',
              perimeterMode: 'three_sides',
              multiplier: 1,
            },
          ],
        },
      },
    });

    const computed = calculateProject(ws);
    const extSheet = computed.item_sheets['b_ext'];
    const sd1AllocRow = extSheet.cadRows.find((r) => r.code === 'SD1');
    expect(sd1AllocRow).toBeDefined();
    expect(sd1AllocRow?.floors).toBe(0);
    expect(sd1AllocRow?.nonStandardCount).toBe(2);
    expect(sd1AllocRow?.totalQty).toBe(2);
    // Three-sided perimeter: H*2 + W = 2*2 + 1 = 5m per door * 2 doors = 10m
    expect(sd1AllocRow?.totalMeasure).toBe(10);
  });

  it('produces deterministic totals across all 3 built-in quote templates on the demo workspace', () => {
    const demo = createDemoWorkspace();
    const expectedIds = ['qt_baojia_original', 'qt_baojia_taichung', 'qt_hsingfufa_central'];

    for (const tplId of expectedIds) {
      const tpl = BUILTIN_QUOTE_TEMPLATES.find((t) => t.id === tplId);
      expect(tpl, `missing builtin template ${tplId}`).toBeDefined();
      const nextItems = buildBillingItemsFromQuoteTemplate(tpl!, demo.billing_items);
      const ws: WorkspaceState = applyDefaultAllocationsToWorkspace(
        {
          ...demo,
          active_quote_template_id: tpl!.id,
          billing_items: nextItems,
        },
        { overwriteExisting: true }
      );
      const result = calculateProject(ws);
      expect(result.summary.self_total).toBeGreaterThan(0);
      expect(Number.isFinite(result.summary.self_total)).toBe(true);
      const sumFromRows = roundTo(
        result.billing_items
          .filter((row) => row.responsibility === 'self')
          .reduce((acc, row) => acc + row.amount, 0),
        0
      );
      expect(result.summary.self_total).toBe(sumFromRows);
    }
  });

  it('writes Sheet 3 matrix_rows formula text matching double-sided wood door and window formulas', () => {
    const ws = makeMinimalWorkspace({
      schedule_dict: {
        D1: {
          code: 'D1',
          label: '臥室木門',
          width: 0.9,
          height: 2.1,
          category: '房間木門',
          need_interior_caulk: false,
        },
        W1: {
          code: 'W1',
          label: '客廳窗',
          width: 2.0,
          height: 1.5,
          category: '落地窗、房間窗',
          need_interior_caulk: false,
        },
        W2: {
          code: 'W2',
          label: '浴室窗',
          width: 0.8,
          height: 0.8,
          category: '廁所窗',
          need_interior_caulk: true,
        },
      },
      standard_floor: makeFloor({
        id: 'f_std',
        name: '3F-10F 標準層',
        is_standard: true,
        multiplier: 8,
        markers: [
          { id: 'm1', code: 'D1', x: 10, y: 10, unit: 'A1' },
          { id: 'm2', code: 'W1', x: 20, y: 20, unit: 'A1' },
          { id: 'm3', code: 'W2', x: 30, y: 30, unit: 'A1' },
        ],
      }),
    });
    ws.standard_floors = [ws.standard_floor];

    const computed = calculateProject(ws);
    const payload = buildGasSavePayload(ws, computed);
    const rows = payload.matrix_rows as Array<{ code: string; formula: string }>;
    const byCode = new Map(rows.map((r) => [r.code, r.formula]));
    expect(byCode.get('D1')).toBe('(H * 2 + W) * 2');
    expect(byCode.get('W1')).toBe('(H + W) * 2');
    expect(byCode.get('W2')).toBe('(H + W) * 2 * 2');
  });
});
