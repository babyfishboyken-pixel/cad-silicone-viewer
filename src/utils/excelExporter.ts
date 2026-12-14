import ExcelJS from 'exceljs';
import type {
  ComputedProjectResult,
  MatrixRow,
  ResponsibilityStatus,
  WorkspaceState,
} from '../types/project';

const HEADER_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FF0F172A' },
};

const SUBHEADER_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FF1E293B' },
};

const TOTAL_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFE2E8F0' },
};

const RESP_STYLES: Record<
  ResponsibilityStatus,
  { label: string; fillArgb: string; fontArgb: string }
> = {
  self: { label: '本包施作', fillArgb: 'FFD1FAE5', fontArgb: 'FF065F46' },
  other: { label: '他包收尾', fillArgb: 'FFE2E8F0', fontArgb: 'FF475569' },
  pending: { label: '介面待確認', fillArgb: 'FFFEF3C7', fontArgb: 'FF92400E' },
};

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
};

function styleTitleRow(ws: ExcelJS.Worksheet, title: string, colCount: number) {
  ws.mergeCells(1, 1, 1, colCount);
  const cell = ws.getCell(1, 1);
  cell.value = title;
  cell.font = { name: 'Microsoft JhengHei', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
  cell.fill = HEADER_FILL;
  cell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(1).height = 28;
}

function styleTableHeader(ws: ExcelJS.Worksheet, headers: string[], rowIndex = 2) {
  const row = ws.getRow(rowIndex);
  headers.forEach((h, i) => {
    const c = row.getCell(i + 1);
    c.value = h;
    c.font = { name: 'Microsoft JhengHei', size: 10, bold: true, color: { argb: 'FFF8FAFC' } };
    c.fill = SUBHEADER_FILL;
    c.alignment = { vertical: 'middle', horizontal: 'center' };
    c.border = THIN_BORDER;
  });
  row.height = 22;
  ws.views = [{ state: 'frozen', ySplit: rowIndex }];
}

function applyRowBorder(row: ExcelJS.Row, colCount: number) {
  for (let i = 1; i <= colCount; i++) {
    const c = row.getCell(i);
    c.border = THIN_BORDER;
    if (!c.font) {
      c.font = { name: 'Microsoft JhengHei', size: 10 };
    }
  }
}

function populateMatrixSheet(
  wb: ExcelJS.Workbook,
  sheetName: string,
  title: string,
  rows: MatrixRow[],
  mode: 'alum_silicone' | 'alum_peel' | 'bath_kitchen' | 'entry' | 'fire' | 'wood_base'
): { totalCellRef: string; extTotalCellRef?: string; intTotalCellRef?: string } {
  const ws = wb.addWorksheet(sheetName);

  if (mode === 'alum_silicone') {
    const headers = [
      '樓層',
      '戶別',
      '編號',
      '類別',
      '寬(m)',
      '高(m)',
      '單層數',
      '乘數',
      '外框米數(M)',
      '室內側米數(M)',
      '合計米數(M)',
    ];
    styleTitleRow(ws, title, headers.length);
    styleTableHeader(ws, headers, 2);

    let r = 3;
    for (const item of rows) {
      const row = ws.getRow(r);
      const is3Side = item.category === '工作陽台三合一門';
      const perimFormula = is3Side ? `(E${r}+2*F${r})` : `2*(E${r}+F${r})`;
      const intFormula =
        item.category === '鋁門窗' && item.need_interior_caulk
          ? `ROUND(${perimFormula}*G${r}*H${r}, 2)`
          : '0';

      row.values = [
        item.floor_name,
        item.unit,
        item.code,
        item.category,
        item.width,
        item.height,
        item.qty_per_floor,
        item.floor_multiplier,
        { formula: `ROUND(${perimFormula}*G${r}*H${r}, 2)`, result: item.exterior_m },
        {
          formula: intFormula,
          result: item.category === '鋁門窗' ? item.interior_m : 0,
        },
        {
          formula: `ROUND(I${r}+J${r}, 2)`,
          result: item.exterior_m + (item.category === '鋁門窗' ? item.interior_m : 0),
        },
      ];
      applyRowBorder(row, headers.length);
      row.getCell(5).numFmt = '0.00';
      row.getCell(6).numFmt = '0.00';
      row.getCell(9).numFmt = '#,##0.00';
      row.getCell(10).numFmt = '#,##0.00';
      row.getCell(11).numFmt = '#,##0.00';
      r++;
    }

    const totalRow = ws.getRow(r);
    const lastData = r - 1;
    const sumExt = rows.reduce((s, x) => s + x.exterior_m, 0);
    const sumInt = rows.reduce((s, x) => s + (x.category === '鋁門窗' ? x.interior_m : 0), 0);
    totalRow.values = [
      '合計',
      '',
      '',
      '',
      '',
      '',
      lastData >= 3 ? { formula: `SUM(G3:G${lastData})`, result: rows.reduce((s, x) => s + x.qty_per_floor, 0) } : 0,
      '',
      lastData >= 3 ? { formula: `ROUND(SUM(I3:I${lastData}), 2)`, result: sumExt } : 0,
      lastData >= 3 ? { formula: `ROUND(SUM(J3:J${lastData}), 2)`, result: sumInt } : 0,
      lastData >= 3 ? { formula: `ROUND(SUM(K3:K${lastData}), 2)`, result: sumExt + sumInt } : 0,
    ];
    applyRowBorder(totalRow, headers.length);
    for (let i = 1; i <= headers.length; i++) {
      totalRow.getCell(i).fill = TOTAL_FILL;
      totalRow.getCell(i).font = { name: 'Microsoft JhengHei', size: 10, bold: true };
    }
    ws.columns = [
      { width: 20 },
      { width: 10 },
      { width: 10 },
      { width: 18 },
      { width: 9 },
      { width: 9 },
      { width: 9 },
      { width: 8 },
      { width: 14 },
      { width: 15 },
      { width: 14 },
    ];
    return {
      totalCellRef: `'${sheetName}'!K${r}`,
      extTotalCellRef: `'${sheetName}'!I${r}`,
      intTotalCellRef: `'${sheetName}'!J${r}`,
    };
  }

  if (mode === 'alum_peel') {
    const headers = ['樓層', '戶別', '編號', '寬(m)', '高(m)', '單樘面積(m²)', '總樘數', '總才數(才)'];
    styleTitleRow(ws, title, headers.length);
    styleTableHeader(ws, headers, 2);

    let r = 3;
    for (const item of rows) {
      const row = ws.getRow(r);
      row.values = [
        item.floor_name,
        item.unit,
        item.code,
        item.width,
        item.height,
        { formula: `ROUND(D${r}*E${r}, 3)`, result: Number((item.width * item.height).toFixed(3)) },
        item.total_qty,
        { formula: `ROUND(F${r}*10.89*G${r}, 1)`, result: item.cai },
      ];
      applyRowBorder(row, headers.length);
      row.getCell(4).numFmt = '0.00';
      row.getCell(5).numFmt = '0.00';
      row.getCell(6).numFmt = '0.000';
      row.getCell(8).numFmt = '#,##0.0';
      r++;
    }
    const totalRow = ws.getRow(r);
    const lastData = r - 1;
    const sumCai = rows.reduce((s, x) => s + x.cai, 0);
    totalRow.values = [
      '合計',
      '',
      '',
      '',
      '',
      '',
      lastData >= 3 ? { formula: `SUM(G3:G${lastData})`, result: rows.reduce((s, x) => s + x.total_qty, 0) } : 0,
      lastData >= 3 ? { formula: `ROUND(SUM(H3:H${lastData}), 1)`, result: sumCai } : 0,
    ];
    applyRowBorder(totalRow, headers.length);
    for (let i = 1; i <= headers.length; i++) {
      totalRow.getCell(i).fill = TOTAL_FILL;
      totalRow.getCell(i).font = { name: 'Microsoft JhengHei', size: 10, bold: true };
    }
    ws.columns = [
      { width: 20 },
      { width: 10 },
      { width: 10 },
      { width: 9 },
      { width: 9 },
      { width: 14 },
      { width: 10 },
      { width: 14 },
    ];
    return { totalCellRef: `'${sheetName}'!H${r}` };
  }

  if (mode === 'wood_base') {
    const headers = ['樓層', '戶別', '編號', '類別', '寬(m)', '單層數', '乘數', '總樘數', '底座總寬(M)'];
    styleTitleRow(ws, title, headers.length);
    styleTableHeader(ws, headers, 2);

    let r = 3;
    for (const item of rows) {
      const row = ws.getRow(r);
      row.values = [
        item.floor_name,
        item.unit,
        item.code,
        item.category,
        item.width,
        item.qty_per_floor,
        item.floor_multiplier,
        { formula: `F${r}*G${r}`, result: item.total_qty },
        { formula: `ROUND(E${r}*H${r}, 2)`, result: Number((item.width * item.total_qty).toFixed(2)) },
      ];
      applyRowBorder(row, headers.length);
      row.getCell(5).numFmt = '0.00';
      row.getCell(9).numFmt = '#,##0.00';
      r++;
    }
    const totalRow = ws.getRow(r);
    const lastData = r - 1;
    const sumQty = rows.reduce((s, x) => s + x.total_qty, 0);
    const sumWidth = rows.reduce((s, x) => s + x.width * x.total_qty, 0);
    totalRow.values = [
      '合計',
      '',
      '',
      '',
      '',
      '',
      '',
      lastData >= 3 ? { formula: `SUM(H3:H${lastData})`, result: sumQty } : 0,
      lastData >= 3 ? { formula: `ROUND(SUM(I3:I${lastData}), 2)`, result: Number(sumWidth.toFixed(2)) } : 0,
    ];
    applyRowBorder(totalRow, headers.length);
    for (let i = 1; i <= headers.length; i++) {
      totalRow.getCell(i).fill = TOTAL_FILL;
      totalRow.getCell(i).font = { name: 'Microsoft JhengHei', size: 10, bold: true };
    }
    ws.columns = [
      { width: 20 },
      { width: 10 },
      { width: 10 },
      { width: 14 },
      { width: 9 },
      { width: 9 },
      { width: 8 },
      { width: 10 },
      { width: 14 },
    ];
    return { totalCellRef: `'${sheetName}'!H${r}` };
  }

  // bath_kitchen | entry | fire (3-side perimeter formula)
  const headers = ['樓層', '戶別', '編號', '類別', '寬(m)', '高(m)', '單層數', '乘數', '合計米數(M)'];
  styleTitleRow(ws, title, headers.length);
  styleTableHeader(ws, headers, 2);

  let r = 3;
  for (const item of rows) {
    const row = ws.getRow(r);
    const sides =
      mode === 'bath_kitchen'
        ? 1
        : item.need_interior_caulk
          ? 2
          : 1;
    const val = mode === 'bath_kitchen' ? item.interior_m : item.total_m;
    row.values = [
      item.floor_name,
      item.unit,
      item.code,
      item.category,
      item.width,
      item.height,
      item.qty_per_floor,
      item.floor_multiplier,
      { formula: `ROUND((E${r}+2*F${r})*${sides}*G${r}*H${r}, 2)`, result: val },
    ];
    applyRowBorder(row, headers.length);
    row.getCell(5).numFmt = '0.00';
    row.getCell(6).numFmt = '0.00';
    row.getCell(9).numFmt = '#,##0.00';
    r++;
  }

  const totalRow = ws.getRow(r);
  const lastData = r - 1;
  const sumVal = rows.reduce((s, x) => s + (mode === 'bath_kitchen' ? x.interior_m : x.total_m), 0);
  totalRow.values = [
    '合計',
    '',
    '',
    '',
    '',
    '',
    lastData >= 3 ? { formula: `SUM(G3:G${lastData})`, result: rows.reduce((s, x) => s + x.qty_per_floor, 0) } : 0,
    '',
    lastData >= 3 ? { formula: `ROUND(SUM(I3:I${lastData}), 2)`, result: Number(sumVal.toFixed(2)) } : 0,
  ];
  applyRowBorder(totalRow, headers.length);
  for (let i = 1; i <= headers.length; i++) {
    totalRow.getCell(i).fill = TOTAL_FILL;
    totalRow.getCell(i).font = { name: 'Microsoft JhengHei', size: 10, bold: true };
  }
  ws.columns = [
    { width: 20 },
    { width: 10 },
    { width: 10 },
    { width: 18 },
    { width: 9 },
    { width: 9 },
    { width: 9 },
    { width: 8 },
    { width: 14 },
  ];
  return { totalCellRef: `'${sheetName}'!I${r}` };
}

/**
 * Generates a multi-sheet live-formula .xlsx workbook in the browser using ExcelJS
 * and returns the ArrayBuffer (and optionally triggers browser download).
 */
export async function buildProjectExcelBuffer(
  state: WorkspaceState,
  computed: ComputedProjectResult
): Promise<ArrayBuffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = '工程矽利康雲端算量與報價工作台';
  wb.created = new Date();

  // Create 1_總表 first so it's the first tab, populate after detail sheets so we know exact cell refs!
  const summaryWs = wb.addWorksheet('1_總表');

  // 2. 鋁門窗矽膠
  const alumRows = computed.matrix_rows.filter(
    (r) => r.category === '鋁門窗' || r.category === '工作陽台三合一門'
  );
  const alumRef = populateMatrixSheet(
    wb,
    '鋁門窗矽膠',
    `${state.project_name} — 鋁門窗矽利康明細`,
    alumRows,
    'alum_silicone'
  );

  // 3. 鋁窗拆紙
  const peelRef = populateMatrixSheet(
    wb,
    '鋁窗拆紙',
    `${state.project_name} — 鋁窗保護膜拆紙才數明細`,
    alumRows,
    'alum_peel'
  );

  // 4. 浴廚室內門窗矽膠
  const bathKitchenRows = computed.matrix_rows.filter(
    (r) =>
      (r.category === '廁所木門' || r.category === '工作陽台三合一門') &&
      r.need_interior_caulk
  );
  const bathKitchenRef = populateMatrixSheet(
    wb,
    '浴廚室內門窗矽膠',
    `${state.project_name} — 浴廚室內門窗防霉矽膠明細`,
    bathKitchenRows,
    'bath_kitchen'
  );

  // 5. 玄關門外框矽膠
  const entryRows = computed.matrix_rows.filter((r) => r.category === '玄關大門');
  const entryRef = populateMatrixSheet(
    wb,
    '玄關門外框矽膠',
    `${state.project_name} — 玄關大門外框矽膠明細`,
    entryRows,
    'entry'
  );

  // 6. 防火門矽膠
  const fireRows = computed.matrix_rows.filter((r) => r.category === '防火門');
  const fireRef = populateMatrixSheet(
    wb,
    '防火門矽膠',
    `${state.project_name} — 防火門外框矽膠明細`,
    fireRows,
    'fire'
  );

  // 7. 木門框底座矽膠
  const woodRows = computed.matrix_rows.filter(
    (r) => r.category === '廁所木門' || r.category === '房間木門'
  );
  const woodRef = populateMatrixSheet(
    wb,
    '木門框底座矽膠',
    `${state.project_name} — 木門框底座防水矽膠明細`,
    woodRows,
    'wood_base'
  );

  // 8. 排煙罩
  const exhaustWs = wb.addWorksheet('排煙罩');
  styleTitleRow(exhaustWs, `${state.project_name} — 外牆排煙罩配料明細`, 5);
  styleTableHeader(exhaustWs, ['配料項目', '啟用', '基數說明', '數量(處)', '備註'], 2);
  const exhaustItem = state.billing_items.find((i) => i.kind === 'exhaust_hood' && i.enabled);
  const exCfg = exhaustItem?.exhaust_config;
  const exAdjPerFloor = Object.values(exCfg?.per_unit_adjust || {}).reduce((a, b) => a + b, 0);
  const exRowsData: [string, string, string, number, string][] = [
    [
      '廁所排氣罩',
      exCfg?.toilet_exhaust ? '✓' : '—',
      `總浴廁數 (${computed.space_bases.total_baths})`,
      exCfg?.toilet_exhaust ? computed.space_bases.total_baths : 0,
      '中性防霉矽利康',
    ],
    [
      '廚房抽油煙機罩',
      exCfg?.range_hood ? '✓' : '—',
      `總廚房數 (${computed.space_bases.total_kitchens})`,
      exCfg?.range_hood ? computed.space_bases.total_kitchens : 0,
      '外牆耐候膠',
    ],
    [
      '熱水器強排罩',
      exCfg?.water_heater ? '✓' : '—',
      `總戶數 (${computed.space_bases.total_units})`,
      exCfg?.water_heater ? computed.space_bases.total_units : 0,
      '工作陽台排氣管',
    ],
    [
      '1F 公設／店面補數',
      '✓',
      '手動補數',
      exCfg?.floor1_extra ?? 0,
      '1F 額外排氣孔',
    ],
    [
      '標準層各戶微調合計',
      '✓',
      `單層 ${exAdjPerFloor} × ${computed.space_bases.standard_floors} 層`,
      exAdjPerFloor * computed.space_bases.standard_floors,
      '各戶增減調整',
    ],
  ];
  let er = 3;
  for (const d of exRowsData) {
    const row = exhaustWs.getRow(er);
    row.values = d;
    applyRowBorder(row, 5);
    er++;
  }
  const exTotalRow = exhaustWs.getRow(er);
  const exSum = exRowsData.reduce((s, d) => s + d[3], 0);
  exTotalRow.values = ['排煙罩合計', '', '', { formula: `SUM(D3:D${er - 1})`, result: exSum }, ''];
  applyRowBorder(exTotalRow, 5);
  for (let i = 1; i <= 5; i++) {
    exTotalRow.getCell(i).fill = TOTAL_FILL;
    exTotalRow.getCell(i).font = { name: 'Microsoft JhengHei', size: 10, bold: true };
  }
  exhaustWs.columns = [{ width: 22 }, { width: 8 }, { width: 22 }, { width: 12 }, { width: 22 }];
  const exhaustRef = `'排煙罩'!D${er}`;

  // 9. 馬桶洗臉盆下崁
  const sanWs = wb.addWorksheet('馬桶洗臉盆下崁');
  styleTitleRow(sanWs, `${state.project_name} — 馬桶底座＆洗臉盆下崁明細`, 5);
  styleTableHeader(sanWs, ['衛浴工項', '配料模式', '主體基數', '1F增減', '合計數量(座)'], 2);
  const toiletItem = state.billing_items.find((i) => i.kind === 'toilet_base' && i.enabled);
  const basinItem = state.billing_items.find((i) => i.kind === 'undermount_basin' && i.enabled);

  const modeLabel = (m?: string) =>
    m === 'all_dry'
      ? '全乾式(=總浴廁)'
      : m === 'master_only'
        ? '僅主浴(=總戶數)'
        : m === 'per_unit'
          ? '各戶自訂'
          : '手動輸入';

  const getSanBase = (item?: typeof toiletItem) => {
    const c = item?.sanitary_config;
    if (!c) return 0;
    if (c.mode === 'all_dry') return computed.space_bases.total_baths;
    if (c.mode === 'master_only') return computed.space_bases.total_units;
    if (c.mode === 'per_unit') {
      return (
        Object.values(c.per_unit_counts || {}).reduce((a, b) => a + b, 0) *
        computed.space_bases.standard_floors
      );
    }
    return c.manual_qty || 0;
  };

  const tBase = getSanBase(toiletItem);
  const tDelta = toiletItem?.sanitary_config?.floor1_delta ?? 0;
  const rToilet = sanWs.getRow(3);
  rToilet.values = [
    toiletItem?.name || '馬桶底座乾式防霉矽利康',
    modeLabel(toiletItem?.sanitary_config?.mode),
    tBase,
    tDelta,
    { formula: `MAX(0, C3+D3)`, result: Math.max(0, tBase + tDelta) },
  ];
  applyRowBorder(rToilet, 5);

  const bBase = getSanBase(basinItem);
  const bDelta = basinItem?.sanitary_config?.floor1_delta ?? 0;
  const rBasin = sanWs.getRow(4);
  rBasin.values = [
    basinItem?.name || '洗臉盆下崁檯面防霉矽利康',
    modeLabel(basinItem?.sanitary_config?.mode),
    bBase,
    bDelta,
    { formula: `MAX(0, C4+D4)`, result: Math.max(0, bBase + bDelta) },
  ];
  applyRowBorder(rBasin, 5);

  sanWs.columns = [{ width: 28 }, { width: 18 }, { width: 12 }, { width: 12 }, { width: 14 }];
  const toiletRef = `'馬桶洗臉盆下崁'!E3`;
  const basinRef = `'馬桶洗臉盆下崁'!E4`;

  // 10. 其他積木明細
  const blkWs = wb.addWorksheet('其他積木明細');
  styleTitleRow(blkWs, `${state.project_name} — 其他工項積木明細`, 8);
  styleTableHeader(
    blkWs,
    ['工項名稱', '連動模式', '淨數量', '單位', '損耗係數', '單價', '金額', '介面備註'],
    2
  );
  const blockRows = computed.billing_items.filter((b) => b.kind === 'block');
  const blockCellMap = new Map<string, string>();
  let br = 3;
  for (const blk of blockRows) {
    const cfg = state.billing_items.find((i) => i.id === blk.id);
    const row = blkWs.getRow(br);
    row.values = [
      blk.name,
      cfg?.link_mode || 'manual',
      blk.raw_qty,
      blk.unit,
      blk.loss_factor,
      blk.unit_price,
      { formula: `ROUND(C${br}*E${br}*F${br}, 0)`, result: blk.amount },
      blk.note,
    ];
    applyRowBorder(row, 8);
    row.getCell(6).numFmt = '#,##0';
    row.getCell(7).numFmt = '#,##0';
    blockCellMap.set(blk.id, `'其他積木明細'!C${br}`);
    br++;
  }
  blkWs.columns = [
    { width: 28 },
    { width: 14 },
    { width: 10 },
    { width: 8 },
    { width: 10 },
    { width: 10 },
    { width: 14 },
    { width: 26 },
  ];

  // 10B. 自訂分類明細 (when custom category CAD billing items exist)
  const customCatItems = computed.billing_items.filter((b) => b.kind === 'cad_custom_category');
  const customCatCellMap = new Map<string, string>();
  if (customCatItems.length > 0) {
    const ccWs = wb.addWorksheet('自訂分類明細');
    styleTitleRow(ccWs, `${state.project_name} — 自訂工項分類矽膠明細`, 9);
    styleTableHeader(
      ccWs,
      ['自訂分類', '樓層', '戶別', '編號', '寬(m)', '高(m)', '單層數', '乘數', '合計米數(M)'],
      2
    );
    let cr = 3;
    for (const cItem of customCatItems) {
      const cfg = state.billing_items.find((i) => i.id === cItem.id);
      const catName = cfg?.custom_category_name;
      if (!catName) continue;
      const catRows = computed.matrix_rows.filter((r) => r.category === catName);
      const startRow = cr;
      for (const mr of catRows) {
        const row = ccWs.getRow(cr);
        const isWin = mr.category.includes('窗');
        const perimFormula = isWin ? `2*(E${cr}+F${cr})` : `(E${cr}+2*F${cr})`;
        const sidesMult = mr.need_interior_caulk ? '*2' : '';
        row.values = [
          mr.category,
          mr.floor_name,
          mr.unit,
          mr.code,
          mr.width,
          mr.height,
          mr.qty_per_floor,
          mr.floor_multiplier,
          { formula: `ROUND(${perimFormula}${sidesMult}*G${cr}*H${cr}, 2)`, result: mr.total_m },
        ];
        applyRowBorder(row, 9);
        row.getCell(5).numFmt = '0.00';
        row.getCell(6).numFmt = '0.00';
        row.getCell(9).numFmt = '#,##0.00';
        cr++;
      }
      const subRow = ccWs.getRow(cr);
      const sumM = catRows.reduce((s, x) => s + x.total_m, 0);
      subRow.values = [
        `${catName} 合計`,
        '',
        '',
        '',
        '',
        '',
        cr > startRow ? { formula: `SUM(G${startRow}:G${cr - 1})`, result: catRows.reduce((s, x) => s + x.qty_per_floor, 0) } : 0,
        '',
        cr > startRow ? { formula: `ROUND(SUM(I${startRow}:I${cr - 1}), 2)`, result: sumM } : 0,
      ];
      applyRowBorder(subRow, 9);
      for (let i = 1; i <= 9; i++) {
        subRow.getCell(i).fill = TOTAL_FILL;
        subRow.getCell(i).font = { name: 'Microsoft JhengHei', size: 10, bold: true };
      }
      if (cfg?.formula.trim() === 'cat_m') {
        customCatCellMap.set(cItem.id, `'自訂分類明細'!I${cr}`);
      }
      cr++;
    }
    ccWs.columns = [
      { width: 16 },
      { width: 20 },
      { width: 10 },
      { width: 10 },
      { width: 9 },
      { width: 9 },
      { width: 9 },
      { width: 8 },
      { width: 14 },
    ];
  }

  // =========================================================================
  // 1. Populate 1_總表 with Live Cross-Sheet Formulas & Responsibility Colors
  // =========================================================================
  const sumHeaders = [
    '項次',
    '工項名稱',
    '責任介面',
    '單位',
    '淨數量（跨頁公式）',
    '損耗係數',
    '單價($)',
    '預估金額($)',
    '介面與施工備註',
  ];
  styleTitleRow(
    summaryWs,
    `${state.project_name} — 工程矽利康請款報價總表（標準層 ${computed.space_bases.standard_floors}F · ${computed.space_bases.total_units}戶 · ${computed.space_bases.total_baths}浴）`,
    sumHeaders.length
  );
  styleTableHeader(summaryWs, sumHeaders, 2);

  let sr = 3;
  computed.billing_items.forEach((item, idx) => {
    const row = summaryWs.getRow(sr);
    let qtyFormula: string | null = null;
    if (item.kind === 'cad_alum_silicone') {
      qtyFormula =
        item.formula.trim() === 'alum_exterior_m' && alumRef.extTotalCellRef
          ? alumRef.extTotalCellRef
          : alumRef.totalCellRef;
    } else if (item.kind === 'cad_alum_peel') {
      qtyFormula = peelRef.totalCellRef;
    } else if (item.kind === 'cad_bath_kitchen') {
      qtyFormula = bathKitchenRef.totalCellRef;
    } else if (item.kind === 'cad_entry_door') {
      qtyFormula = entryRef.totalCellRef;
    } else if (item.kind === 'cad_fire_door') {
      qtyFormula = fireRef.totalCellRef;
    } else if (item.kind === 'cad_wood_door_base') {
      qtyFormula = woodRef.totalCellRef;
    } else if (item.kind === 'exhaust_hood') {
      qtyFormula = exhaustRef;
    } else if (item.kind === 'toilet_base') {
      qtyFormula = toiletRef;
    } else if (item.kind === 'undermount_basin') {
      qtyFormula = basinRef;
    } else if (item.kind === 'cad_custom_category' && customCatCellMap.has(item.id)) {
      qtyFormula = customCatCellMap.get(item.id)!;
    } else if (item.kind === 'block' && blockCellMap.has(item.id)) {
      qtyFormula = blockCellMap.get(item.id)!;
    }

    const respStyle = RESP_STYLES[item.responsibility];

    row.values = [
      idx + 1,
      item.name,
      respStyle.label,
      item.unit,
      qtyFormula ? { formula: qtyFormula, result: item.raw_qty } : item.raw_qty,
      item.loss_factor,
      item.unit_price,
      { formula: `ROUND(E${sr}*F${sr}*G${sr}, 0)`, result: item.amount },
      item.note,
    ];
    applyRowBorder(row, sumHeaders.length);

    // Highlight responsibility badge cell
    const respCell = row.getCell(3);
    respCell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: respStyle.fillArgb },
    };
    respCell.font = {
      name: 'Microsoft JhengHei',
      size: 10,
      bold: true,
      color: { argb: respStyle.fontArgb },
    };
    respCell.alignment = { vertical: 'middle', horizontal: 'center' };

    row.getCell(1).alignment = { horizontal: 'center' };
    row.getCell(4).alignment = { horizontal: 'center' };
    row.getCell(5).numFmt = '#,##0.00';
    row.getCell(6).numFmt = '0.00';
    row.getCell(7).numFmt = '#,##0';
    row.getCell(8).numFmt = '#,##0';
    row.height = 22;
    sr++;
  });

  const lastItemRow = sr - 1;
  sr++; // blank separator row

  // Live SUMIF Summary Block
  const addSummaryTotalRow = (
    label: string,
    formula: string,
    result: number,
    fillArgb: string,
    fontArgb: string
  ) => {
    const r = summaryWs.getRow(sr);
    summaryWs.mergeCells(sr, 1, sr, 7);
    r.getCell(1).value = label;
    r.getCell(1).alignment = { horizontal: 'right', vertical: 'middle' };
    r.getCell(8).value = { formula, result };
    r.getCell(8).numFmt = '$#,##0';
    r.height = 24;
    for (let i = 1; i <= sumHeaders.length; i++) {
      const c = r.getCell(i);
      c.border = THIN_BORDER;
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fillArgb } };
      c.font = {
        name: 'Microsoft JhengHei',
        size: 11,
        bold: true,
        color: { argb: fontArgb },
      };
    }
    sr++;
    return sr - 1;
  };

  const selfRowIdx = addSummaryTotalRow(
    '🟢 本包確定總價（未稅）',
    `SUMIF(C3:C${lastItemRow},"本包施作",H3:H${lastItemRow})`,
    computed.summary.self_total,
    'FFD1FAE5',
    'FF065F46'
  );
  const taxRowIdx = addSummaryTotalRow(
    '營業稅 (5%)',
    `ROUND(H${selfRowIdx}*0.05, 0)`,
    computed.summary.self_tax_5pct,
    'FFF1F5F9',
    'FF334155'
  );
  addSummaryTotalRow(
    '本包含稅總計',
    `H${selfRowIdx}+H${taxRowIdx}`,
    computed.summary.self_total_with_tax,
    'FF0F172A',
    'FFFFFFFF'
  );
  addSummaryTotalRow(
    '🟡 介面待確認預估小計',
    `SUMIF(C3:C${lastItemRow},"介面待確認",H3:H${lastItemRow})`,
    computed.summary.pending_total,
    'FFFEF3C7',
    'FF92400E'
  );
  addSummaryTotalRow(
    '⚪ 他包收尾參考小計（不計入本包）',
    `SUMIF(C3:C${lastItemRow},"他包收尾",H3:H${lastItemRow})`,
    computed.summary.other_total,
    'FFE2E8F0',
    'FF475569'
  );

  summaryWs.columns = [
    { width: 7 },
    { width: 32 },
    { width: 14 },
    { width: 8 },
    { width: 18 },
    { width: 10 },
    { width: 12 },
    { width: 16 },
    { width: 32 },
  ];

  const buffer = await wb.xlsx.writeBuffer();
  return buffer as ArrayBuffer;
}

export async function exportProjectToExcel(
  state: WorkspaceState,
  computed: ComputedProjectResult
): Promise<string> {
  const buffer = await buildProjectExcelBuffer(state, computed);
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });

  const dateTag = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const safeName = (state.project_name || '矽利康報價單').replace(/[\\/:*?"<>|]/g, '_');
  const filename = `${safeName}_活公式報價_${dateTag}.xlsx`;

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  return filename;
}
