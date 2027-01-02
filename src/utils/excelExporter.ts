import * as XLSX from 'xlsx';
import type {
  BillingItemConfig,
  BillingItemSheetData,
  ComputedBillingRow,
  ComputedProjectResult,
  WorkspaceState,
} from '../types/project';
import { roundTo } from './calcEngine';
import { PERIMETER_MODE_SHORT_LABELS } from './quoteAllocations';

function colLetter(zeroIdx: number): string {
  let n = zeroIdx + 1;
  let s = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function escapeSheetRef(name: string): string {
  return `'${name.replace(/'/g, "''")}'`;
}

/**
 * Sanitizes a sheet name to comply with Excel limits (<= 31 chars, no []:*?/\, unique in workbook).
 */
function makeUniqueSheetName(raw: string, used: Set<string>): string {
  const cleaned = raw
    .replace(/[\\/*?:[\]]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  const base = (cleaned || '明細').slice(0, 28);
  let candidate = base.slice(0, 31);
  let suffix = 2;
  while (used.has(candidate)) {
    const tag = `_${suffix}`;
    candidate = `${base.slice(0, 31 - tag.length)}${tag}`;
    suffix += 1;
  }
  used.add(candidate);
  return candidate;
}

function buildCadDetailWorksheet(
  sheet: BillingItemSheetData,
  row: ComputedBillingRow,
  isManualOverride: boolean
): {
  ws: XLSX.WorkSheet;
  totalMeasureCell: string;
} {
  const units = sheet.residentialUnits;
  // Columns:
  // 0: 圖面編號, 1: 品項說明, 2: 高(m), 3: 寬(m), 4: 計算方式, 5: 單次尺寸, 6: 次數,
  // 7..7+U-1: residentialUnits, 7+U: 公設, 8+U: 非標準層, 9+U: 每層數, 10+U: 樓層數, 11+U: 總數, 12+U: 總[unit]
  const uCount = units.length;
  const pubColIdx = 7 + uCount;
  const nonStdColIdx = 8 + uCount;
  const perFloorColIdx = 9 + uCount;
  const floorsColIdx = 10 + uCount;
  const totalQtyColIdx = 11 + uCount;
  const totalMeasureColIdx = 12 + uCount;

  const firstUnitCol = colLetter(7);
  const pubCol = colLetter(pubColIdx);
  const nonStdCol = colLetter(nonStdColIdx);
  const perFloorCol = colLetter(perFloorColIdx);
  const floorsCol = colLetter(floorsColIdx);
  const totalQtyCol = colLetter(totalQtyColIdx);
  const totalMeasureCol = colLetter(totalMeasureColIdx);

  const aoa: unknown[][] = [
    [`${sheet.itemName}（單價 $${sheet.unitPrice}/${sheet.unit} · 損耗係數 ${sheet.lossFactor}${isManualOverride ? ' · 手動覆寫' : ''}）`],
    [
      '圖面編號',
      '分類',
      '高(m)',
      '寬(m)',
      '計算基準',
      '單次尺寸',
      '次數',
      ...units,
      '公設',
      '非標準層',
      '每層數',
      '樓層數',
      '總數',
      `總${sheet.unit}`,
    ],
  ];

  const dataStartRow = 3; // 1-based Excel row index
  const mergedEqRows = sheet.mergedEquipmentRows || [];
  const detailSum = roundTo(
    sheet.cadRows.reduce((s, r) => s + r.totalMeasure, 0) +
      mergedEqRows.reduce((s, e) => s + e.totalQty, 0),
    2
  );
  const overrideDiff = roundTo(row.raw_qty - detailSum, 2);
  const needsAdjustmentRow = isManualOverride || Math.abs(overrideDiff) > 0.005;
  const baseDataRows = sheet.cadRows.length + mergedEqRows.length;
  const totalDataRows = baseDataRows + (needsAdjustmentRow ? 1 : 0);

  if (totalDataRows === 0) {
    aoa.push([
      '—',
      '目前無門窗掛載此品項',
      0,
      0,
      '—',
      0,
      0,
      ...units.map(() => 0),
      0,
      0,
      0,
      0,
      0,
      0,
    ]);
  } else {
    for (const r of sheet.cadRows) {
      aoa.push([
        r.floorGroupLabel
          ? `${r.code}（${r.floorGroupLabel}）`
          : r.isPerMarkerOverride
            ? `${r.code} (局部客製)`
            : r.code,
        r.category,
        r.height,
        r.width,
        PERIMETER_MODE_SHORT_LABELS[r.perimeterMode],
        r.singleSize,
        r.multiplier,
        ...units.map((u) => r.unitCounts[u] || 0),
        r.publicCount || 0,
        r.nonStandardCount || 0,
        r.perFloorCount,
        r.floors,
        r.totalQty,
        r.totalMeasure,
      ]);
    }
    for (const eq of mergedEqRows) {
      aoa.push([
        '設備',
        eq.name,
        '',
        '',
        eq.formulaLabel,
        '',
        '',
        ...units.map(() => 0),
        0,
        0,
        0,
        '',
        0,
        eq.totalQty,
      ]);
    }
    // [R3] Explicit manual override / adjustment row so `SUM(...)` matches 1_總表 & web 100%
    if (needsAdjustmentRow) {
      aoa.push([
        isManualOverride ? '手動覆寫' : '調整差額',
        isManualOverride
          ? `手動覆寫調整差額（原明細合計 ${detailSum} → 覆寫為 ${row.raw_qty}）`
          : `公式／明細差額調整（原明細合計 ${detailSum} → 總計 ${row.raw_qty}）`,
        '',
        '',
        isManualOverride ? '手動調整' : '差額調整',
        '',
        '',
        ...units.map(() => 0),
        0,
        0,
        0,
        '',
        0,
        overrideDiff,
      ]);
    }
  }

  const dataEndRow = dataStartRow + Math.max(1, totalDataRows) - 1;
  const totalRowIdx = dataEndRow + 1;

  // Placeholder total row
  aoa.push([
    '合計',
    mergedEqRows.length > 0
      ? `共 ${sheet.cadRows.length} 門窗 + ${mergedEqRows.length} 設備`
      : `共 ${sheet.cadRows.length} 筆`,
    '',
    '',
    '',
    '',
    '',
    ...units.map(() => 0),
    0,
    0,
    0,
    '',
    sheet.totalQty,
    sheet.totalMeasure,
  ]);

  const ws = XLSX.utils.aoa_to_sheet(aoa);

  // Inject live Excel formulas for data rows
  if (sheet.cadRows.length > 0) {
    for (let i = 0; i < sheet.cadRows.length; i++) {
      const r = dataStartRow + i;
      const rowData = sheet.cadRows[i];
      ws[`${perFloorCol}${r}`] = {
        t: 'n',
        f: `SUM(${firstUnitCol}${r}:${pubCol}${r})`,
        v: rowData.perFloorCount,
      };
      ws[`${totalQtyCol}${r}`] = {
        t: 'n',
        f: `${perFloorCol}${r}*${floorsCol}${r}+${nonStdCol}${r}`,
        v: rowData.totalQty,
      };
      ws[`${totalMeasureCol}${r}`] = {
        t: 'n',
        f: `ROUND(F${r}*G${r}*${totalQtyCol}${r},2)`,
        v: rowData.totalMeasure,
      };
    }
  }

  // Inject live SUM formulas on the footer total row
  for (let c = 7; c <= perFloorColIdx; c++) {
    const col = colLetter(c);
    ws[`${col}${totalRowIdx}`] = {
      t: 'n',
      f: `SUM(${col}${dataStartRow}:${col}${dataEndRow})`,
      v: 0,
    };
  }
  ws[`${totalQtyCol}${totalRowIdx}`] = {
    t: 'n',
    f: `SUM(${totalQtyCol}${dataStartRow}:${totalQtyCol}${dataEndRow})`,
    v: sheet.totalQty,
  };
  ws[`${totalMeasureCol}${totalRowIdx}`] = {
    t: 'n',
    f: `SUM(${totalMeasureCol}${dataStartRow}:${totalMeasureCol}${dataEndRow})`,
    v: sheet.totalMeasure,
  };

  ws['!cols'] = [
    { wch: 11 },
    { wch: 22 },
    { wch: 8 },
    { wch: 8 },
    { wch: 10 },
    { wch: 10 },
    { wch: 8 },
    ...units.map(() => ({ wch: 7 })),
    { wch: 8 },
    { wch: 10 },
    { wch: 9 },
    { wch: 8 },
    { wch: 10 },
    { wch: 13 },
  ];

  return {
    ws,
    totalMeasureCell: `${totalMeasureCol}${totalRowIdx}`,
  };
}

function buildEquipmentDetailWorksheet(
  sheet: BillingItemSheetData,
  row: ComputedBillingRow,
  isManualOverride: boolean
): {
  ws: XLSX.WorkSheet;
  totalMeasureCell: string;
} {
  const units = sheet.residentialUnits;
  const uCount = units.length;
  // Columns:
  // 0: 品項說明, 1..uCount: units, 1+uCount: 非標準層/調整, 2+uCount: 每層數, 3+uCount: 樓層數, 4+uCount: 總數, 5+uCount: 單位
  const nonStdColIdx = 1 + uCount;
  const perFloorColIdx = 2 + uCount;
  const floorsColIdx = 3 + uCount;
  const totalQtyColIdx = 4 + uCount;

  const firstUnitCol = colLetter(1);
  const lastUnitCol = colLetter(Math.max(1, uCount));
  const nonStdCol = colLetter(nonStdColIdx);
  const perFloorCol = colLetter(perFloorColIdx);
  const floorsCol = colLetter(floorsColIdx);
  const totalQtyCol = colLetter(totalQtyColIdx);

  const eq = sheet.equipmentRow;
  const mergedEqRows = sheet.mergedEquipmentRows || [];
  const mergedTotal = roundTo(
    mergedEqRows.reduce((s, r) => s + r.totalQty, 0),
    2
  );
  const baseTotalQty = isManualOverride
    ? roundTo(row.raw_qty, 2)
    : roundTo((eq?.totalQty ?? row.raw_qty) - mergedTotal, 2);
  const basePerFloor = eq?.perFloorCount ?? 0;
  const baseFloors = eq?.floors ?? 0;
  const baseNonStd =
    isManualOverride
      ? roundTo(row.raw_qty, 2)
      : basePerFloor > 0
        ? roundTo(baseTotalQty - basePerFloor * baseFloors, 2)
        : baseTotalQty;

  const aoa: unknown[][] = [
    [`${sheet.itemName}（設備與其他 · 單價 $${sheet.unitPrice}/${sheet.unit}${isManualOverride ? ' · 手動覆寫' : ''}）`],
    ['品項說明', ...units, '非標準層/調整', '每層數', '樓層數', '總數', '單位'],
  ];

  const dataStartRow = 3;
  // Base equipment row
  aoa.push([
    eq ? `${eq.name}（${eq.description}）` : sheet.itemName,
    ...units.map((u) => eq?.unitCounts[u] || 0),
    baseNonStd,
    basePerFloor,
    baseFloors,
    baseTotalQty,
    sheet.unit,
  ]);

  let rowsSum = baseTotalQty;
  // [R3] Explicitly list each merged equipment source on its own detail row (unless manual override replaced total)
  if (!isManualOverride) {
    for (const mEq of mergedEqRows) {
      aoa.push([
        `[併入設備] ${mEq.name}（${mEq.formulaLabel}）`,
        ...units.map(() => 0),
        mEq.totalQty,
        0,
        '',
        mEq.totalQty,
        mEq.unit || sheet.unit,
      ]);
      rowsSum = roundTo(rowsSum + mEq.totalQty, 2);
    }
  }

  const diff = roundTo(row.raw_qty - rowsSum, 2);
  if (Math.abs(diff) > 0.005) {
    aoa.push([
      `調整差額（原明細合計 ${rowsSum} → 總計 ${row.raw_qty}）`,
      ...units.map(() => 0),
      diff,
      0,
      '',
      diff,
      sheet.unit,
    ]);
  }

  const dataEndRow = aoa.length;
  const totalRowIdx = dataEndRow + 1;

  aoa.push([
    '合計',
    ...units.map((u) => eq?.unitCounts[u] || 0),
    roundTo(row.raw_qty - basePerFloor * baseFloors, 2),
    basePerFloor,
    '',
    row.raw_qty,
    sheet.unit,
  ]);

  const ws = XLSX.utils.aoa_to_sheet(aoa);

  if (uCount > 0) {
    ws[`${perFloorCol}3`] = {
      t: 'n',
      f: `SUM(${firstUnitCol}3:${lastUnitCol}3)`,
      v: basePerFloor,
    };
    ws[`${totalQtyCol}3`] = {
      t: 'n',
      f: `${perFloorCol}3*${floorsCol}3+${nonStdCol}3`,
      v: baseTotalQty,
    };
  }
  ws[`${totalQtyCol}${totalRowIdx}`] = {
    t: 'n',
    f: `SUM(${totalQtyCol}${dataStartRow}:${totalQtyCol}${dataEndRow})`,
    v: row.raw_qty,
  };

  ws['!cols'] = [
    { wch: 36 },
    ...units.map(() => ({ wch: 7 })),
    { wch: 13 },
    { wch: 9 },
    { wch: 8 },
    { wch: 11 },
    { wch: 8 },
  ];

  return {
    ws,
    totalMeasureCell: `${totalQtyCol}${totalRowIdx}`,
  };
}

/**
 * Pure workbook builder (reused by `exportProjectToExcel`, Vitest, and snapshot reconciliation scripts).
 */
export function buildProjectWorkbook(
  workspace: WorkspaceState,
  computed: ComputedProjectResult
): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  const usedSheetNames = new Set<string>(['1_總表']);
  const { space_bases, billing_items, summary } = computed;
  const configById = new Map<string, BillingItemConfig>(
    workspace.billing_items.map((b) => [b.id, b])
  );

  // 1. Build all detail worksheets first so `1_總表` can link directly to their total cells
  const detailSheets: Array<{
    itemId: string;
    sheetName: string;
    ws: XLSX.WorkSheet;
    totalCellRef: string;
  }> = [];

  for (const row of billing_items) {
    const sheetData = computed.item_sheets[row.id];
    if (!sheetData) continue;
    const cfg = configById.get(row.id);
    const isManualOverride = cfg?.manual_qty_override != null;
    const sheetName = makeUniqueSheetName(row.name, usedSheetNames);
    const built = sheetData.isEquipment
      ? buildEquipmentDetailWorksheet(sheetData, row, isManualOverride)
      : buildCadDetailWorksheet(sheetData, row, isManualOverride);
    detailSheets.push({
      itemId: row.id,
      sheetName,
      ws: built.ws,
      totalCellRef: `${escapeSheetRef(sheetName)}!${built.totalMeasureCell}`,
    });
  }

  const refByItemId = new Map(detailSheets.map((d) => [d.itemId, d.totalCellRef]));

  // 2. Build Sheet 1: `1_總表`
  const summaryAoa: unknown[][] = [
    [`${workspace.project_name} — 工程矽利康請款總表`],
    [
      `標準層：${space_bases.standard_floors} 層`,
      `總戶數：${space_bases.total_units} 戶`,
      `總浴廁：${space_bases.total_baths} 間`,
      `總廚房：${space_bases.total_kitchens} 廚`,
    ],
    ['項次', '請款品項名稱', '實作數量', '單位', '損耗係數', '單價', '金額', '備註'],
  ];

  const firstItemRow = 4;
  billing_items.forEach((row, idx) => {
    const isManualOverride = configById.get(row.id)?.manual_qty_override != null;
    const noteText = isManualOverride
      ? row.note
        ? `${row.note}（手動覆寫）`
        : '手動覆寫'
      : row.note || '';
    summaryAoa.push([
      idx + 1,
      row.name,
      row.raw_qty,
      row.unit,
      row.loss_factor,
      row.unit_price,
      row.amount,
      noteText,
    ]);
  });

  const lastItemRow = firstItemRow + Math.max(0, billing_items.length - 1);
  const subtotalRow = firstItemRow + billing_items.length;
  const taxRow = subtotalRow + 1;
  const grandRow = subtotalRow + 2;

  summaryAoa.push(['', '未稅總計', '', '', '', '', summary.self_total, '']);
  summaryAoa.push(['', '營業稅 (5%)', '', '', '', '', summary.self_tax_5pct, '']);
  summaryAoa.push(['', '含稅總計', '', '', '', '', summary.self_total_with_tax, '']);

  const summaryWs = XLSX.utils.aoa_to_sheet(summaryAoa);

  // Inject live formulas in `1_總表`
  billing_items.forEach((row, idx) => {
    const r = firstItemRow + idx;
    const ref = refByItemId.get(row.id);
    if (ref) {
      summaryWs[`C${r}`] = { t: 'n', f: ref, v: row.raw_qty };
    }
    // [R6] Unified rounding rule: ROUND(ROUND(raw_qty * loss_factor, 2) * unit_price, 0)
    summaryWs[`G${r}`] = {
      t: 'n',
      f: `ROUND(ROUND(C${r}*E${r},2)*F${r},0)`,
      v: row.amount,
    };
  });

  if (billing_items.length > 0) {
    summaryWs[`G${subtotalRow}`] = {
      t: 'n',
      f: `SUM(G${firstItemRow}:G${lastItemRow})`,
      v: summary.self_total,
    };
  }
  summaryWs[`G${taxRow}`] = {
    t: 'n',
    f: `ROUND(G${subtotalRow}*0.05,0)`,
    v: summary.self_tax_5pct,
  };
  summaryWs[`G${grandRow}`] = {
    t: 'n',
    f: `G${subtotalRow}+G${taxRow}`,
    v: summary.self_total_with_tax,
  };

  summaryWs['!cols'] = [
    { wch: 7 },
    { wch: 36 },
    { wch: 13 },
    { wch: 8 },
    { wch: 10 },
    { wch: 11 },
    { wch: 14 },
    { wch: 24 },
  ];

  // Append `1_總表` first, then each item's detail worksheet
  XLSX.utils.book_append_sheet(wb, summaryWs, '1_總表');
  for (const d of detailSheets) {
    XLSX.utils.book_append_sheet(wb, d.ws, d.sheetName);
  }

  return wb;
}

/**
 * Exports a complete multi-worksheet `.xlsx` quotation workbook using SheetJS (`xlsx`):
 * - Sheet 1: `1_總表` (with live cross-sheet references + 未稅/5%稅/含稅 formulas)
 * - Sheets 2..N: One dedicated matrix worksheet per enabled billing item
 */
export async function exportProjectToExcel(
  workspace: WorkspaceState,
  computed: ComputedProjectResult
): Promise<string> {
  const wb = buildProjectWorkbook(workspace, computed);

  const safeName = (workspace.project_name || '案場')
    .replace(/[\\/:*?"<>|]/g, '_')
    .trim();
  const filename = `${safeName}_矽利康請款明細.xlsx`;

  XLSX.writeFile(wb, filename);
  return filename;
}
