/**
 * 工程矽利康全功能雲端中繼 API
 * (雙軌儲存 + 全狀態雙向回寫 + 防覆蓋保護 + 報價單範本庫同步)
 */
const API_SECRET = 'YOUR_API_SECRET'; // 👈 部署前請在 Google Apps Script 編輯器改成你的專屬密碼（切勿寫死在公開原始碼）

const SHEETS = {
  OVERVIEW: '1_案場總覽',
  BILLING: '2_請款總表彙整',
  MATRIX: '3_標準層戶別明細',
  QUOTE_TEMPLATES: '報價單範本庫',
  SYS_DATA: 'SYS_DATA',
  SYS_TEMPLATES: 'SYS_TEMPLATES'
};

const CHUNK_SIZE = 45000; // 避開 Google Sheets 單格 50,000 字元上限

const STATUS_LABEL = {
  self: '本包施作',
  other: '他包收尾/免施作',
  pending: '介面待確認'
};

function nowStr() {
  return Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd HH:mm:ss');
}

function jsonOut(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function getOrCreateSheet(ss, name, headers, hide) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    if (headers && headers.length > 0) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      sheet.setFrozenRows(1);
      sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold').setBackground('#f1f5f9');
    }
    if (hide) sheet.hideSheet();
  }
  return sheet;
}

function ensureAllSheets(ss) {
  return {
    overview: getOrCreateSheet(ss, SHEETS.OVERVIEW, [
      '案場名稱', '最後更新時間', '更新來源', '未稅總計', '待確認預估總價',
      '待確認項數', '標準層樓層數', '每層戶數', '每層浴廁數'
    ], false),
    billing: getOrCreateSheet(ss, SHEETS.BILLING, [
      '案場名稱', '項目ID', '項次', '請款工項名稱', '狀態',
      '實作數量', '單位', '損耗係數', '合約單價', '預估金額', '備註', '最後更新時間'
    ], false),
    matrix: getOrCreateSheet(ss, SHEETS.MATRIX, [
      '案場名稱', '代表樓層', '工項分類', '圖面編號', '品項/材質',
      '高(m)', '寬(m)', '計算公式', '單顆施作尺寸', '各戶數量分布', '每層數量', '樓層數', '總數', '總米數/才數'
    ], false),
    quoteTemplates: getOrCreateSheet(ss, SHEETS.QUOTE_TEMPLATES, [
      '範本ID', '範本名稱', '建商/說明', '項次', '品項ID', '品項名稱',
      '單位', '未稅單價', '計算模式', '綁定來源(JSON)', '設備連動', '最後更新時間'
    ], false),
    sys: getOrCreateSheet(ss, SHEETS.SYS_DATA, [
      '鍵值名稱', '最後更新時間', '分段數', 'Chunk_0'
    ], true),
    templates: getOrCreateSheet(ss, SHEETS.SYS_TEMPLATES, [
      '鍵值名稱', '最後更新時間', '分段數', 'Chunk_0'
    ], true)
  };
}

// ==================== GET：測試連線 / 案場清單 / 讀取單案 / 讀取報價單範本庫 ====================
function doGet(e) {
  try {
    const p = (e && e.parameter) ? e.parameter : {};
    if (p.secret !== API_SECRET) {
      return jsonOut({ ok: false, error: '金鑰錯誤，拒絕存取' });
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheets = ensureAllSheets(ss);
    const action = p.action || 'list';

    if (action === 'ping') {
      return jsonOut({ ok: true, message: '連線成功', time: nowStr() });
    }

    if (action === 'list') {
      const lastRow = sheets.overview.getLastRow();
      if (lastRow <= 1) return jsonOut({ ok: true, projects: [] });
      const rows = sheets.overview.getRange(2, 1, lastRow - 1, 9).getValues();
      const projects = rows
        .filter(r => r[0])
        .map(r => ({
          project_name: String(r[0]),
          updated_at: String(r[1]),
          source: String(r[2]),
          confirmed_total: Number(r[3]) || 0,
          pending_total: Number(r[4]) || 0,
          pending_count: Number(r[5]) || 0,
          standard_floors: Number(r[6]) || 0,
          unit_count: Number(r[7]) || 0,
          bath_count: Number(r[8]) || 0
        }));
      return jsonOut({ ok: true, projects: projects });
    }

    if (action === 'get') {
      const projectName = p.project;
      if (!projectName) return jsonOut({ ok: false, error: '缺少 project 參數' });
      const payload = loadChunkedRecord(sheets.sys, projectName);
      if (!payload) return jsonOut({ ok: false, error: '找不到該案場資料：' + projectName });
      return jsonOut({ ok: true, data: payload });
    }

    if (action === 'get_templates') {
      const data = loadChunkedRecord(sheets.templates, 'GLOBAL_TEMPLATES') || {
        templates: [],
        custom_blocks: []
      };
      const quoteTemplates = loadQuoteTemplatesFromSheetOrChunk(sheets);
      if (quoteTemplates) {
        data.quote_templates = quoteTemplates;
      }
      return jsonOut({ ok: true, data: data });
    }

    if (action === 'get_quote_templates') {
      const quoteTemplates = loadQuoteTemplatesFromSheetOrChunk(sheets) || [];
      return jsonOut({ ok: true, quote_templates: quoteTemplates });
    }

    return jsonOut({ ok: false, error: '未知的 action: ' + action });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err) });
  }
}

// ==================== POST：整案儲存（含防覆蓋） / 單項更新 / 儲存報價單範本庫 / 刪除案場 ====================
function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(25000);
    const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    const body = JSON.parse(raw);

    if (body.secret !== API_SECRET) {
      return jsonOut({ ok: false, error: '金鑰錯誤，拒絕寫入' });
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheets = ensureAllSheets(ss);
    const action = body.action;

    // 動作 1：儲存整案（含防覆蓋檢查 expected_updated_at / force_overwrite）
    if (action === 'sync_project' || action === 'save_project') {
      const payload = body.payload;
      if (!payload || !payload.project_name) {
        return jsonOut({ ok: false, error: '缺少案場名稱 (project_name)' });
      }

      if (body.expected_updated_at && !body.force_overwrite) {
        const existing = loadChunkedRecord(sheets.sys, payload.project_name);
        if (
          existing &&
          existing.updated_at &&
          String(existing.updated_at).trim() !== String(body.expected_updated_at).trim()
        ) {
          return jsonOut({
            ok: false,
            code: 'CONFLICT',
            message: '雲端已有較新版本，請確認是否載入最新版或強制覆蓋',
            cloud_updated_at: String(existing.updated_at),
            cloud_source: String(existing.source || '其他裝置')
          });
        }
      }

      const ts = nowStr();
      payload.updated_at = ts;
      payload.source = payload.source || (action === 'save_project' ? '手機/雲端工作台編輯' : '電腦本機推播');
      recalcPayloadSummary(payload);

      saveChunkedRecord(sheets.sys, payload.project_name, payload, ts);
      upsertOverviewRow(sheets.overview, payload);
      replaceBillingRows(sheets.billing, payload);
      replaceMatrixRows(sheets.matrix, payload);

      return jsonOut({
        ok: true,
        message: '已儲存至 Google 試算表',
        project_name: payload.project_name,
        updated_at: ts,
        summary: payload.summary
      });
    }

    // 動作 2：單筆更新備註／狀態
    if (action === 'update_item_status') {
      const { project_name, item_id, status, remark } = body;
      if (!project_name || !item_id || !STATUS_LABEL[status]) {
        return jsonOut({ ok: false, error: '參數不完整或狀態值無效' });
      }

      const payload = loadChunkedRecord(sheets.sys, project_name);
      if (!payload) return jsonOut({ ok: false, error: '找不到案場：' + project_name });

      const items = payload.billing_items || [];
      const target = items.find(it => String(it.id) === String(item_id));
      if (!target) return jsonOut({ ok: false, error: '找不到工項 ID：' + item_id });

      const ts = nowStr();
      target.responsibility_status = status;
      target.interface_remark = remark !== undefined ? String(remark) : (target.interface_remark || '');
      target.updated_at = ts;

      payload.updated_at = ts;
      payload.source = '手機現場更新';
      recalcPayloadSummary(payload);

      saveChunkedRecord(sheets.sys, project_name, payload, ts);
      upsertOverviewRow(sheets.overview, payload);
      replaceBillingRows(sheets.billing, payload);

      return jsonOut({
        ok: true,
        updated_at: ts,
        updated_item: target,
        summary: payload.summary
      });
    }

    // 動作 3：儲存舊版範本與自訂積木（若附帶 quote_templates 也一併寫入「報價單範本庫」）
    if (action === 'save_templates') {
      const ts = nowStr();
      const data = body.data || { templates: [], custom_blocks: [] };
      saveChunkedRecord(sheets.templates, 'GLOBAL_TEMPLATES', data, ts);
      if (Array.isArray(data.quote_templates)) {
        saveQuoteTemplatesToSheetAndChunk(sheets, data.quote_templates, ts);
      }
      return jsonOut({ ok: true, updated_at: ts, message: '範本與積木庫已同步至雲端' });
    }

    // 動作 4：儲存「建商報價單範本庫」（同步寫入人眼可讀的「報價單範本庫」分頁 + 完整 JSON 快照）
    if (action === 'save_quote_templates') {
      const ts = nowStr();
      const quoteTemplates = Array.isArray(body.quote_templates) ? body.quote_templates : [];
      saveQuoteTemplatesToSheetAndChunk(sheets, quoteTemplates, ts);
      return jsonOut({
        ok: true,
        updated_at: ts,
        message: '已同步 ' + quoteTemplates.length + ' 套建商報價單至 Google 試算表「報價單範本庫」'
      });
    }

    // 動作 5：刪除案場
    if (action === 'delete_project') {
      const name = body.project_name;
      if (!name) return jsonOut({ ok: false, error: '缺少 project_name' });
      deleteRowsByKey(sheets.sys, name);
      deleteRowsByKey(sheets.overview, name);
      deleteRowsByKey(sheets.billing, name);
      deleteRowsByKey(sheets.matrix, name);
      return jsonOut({ ok: true, message: '已刪除案場：' + name });
    }

    return jsonOut({ ok: false, error: '未知的 POST action: ' + action });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err) });
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

// ==================== 報價單範本庫讀寫輔助函式 ====================
function saveQuoteTemplatesToSheetAndChunk(sheets, quoteTemplates, ts) {
  // 1. 完整 JSON 快照存於隱藏分頁 SYS_TEMPLATES（鍵值 QUOTE_TEMPLATES_V1）
  saveChunkedRecord(sheets.templates, 'QUOTE_TEMPLATES_V1', { quote_templates: quoteTemplates }, ts);

  // 2. 同步輸出人眼可檢視的「報價單範本庫」工作表
  const sheet = sheets.quoteTemplates;
  const lastRow = sheet.getLastRow();
  if (lastRow > 1) {
    sheet.getRange(2, 1, lastRow - 1, 12).clearContent();
  }

  const rows = [];
  quoteTemplates.forEach(function (tpl) {
    const items = Array.isArray(tpl.items) ? tpl.items : [];
    items.forEach(function (it, idx) {
      rows.push([
        String(tpl.id || ''),
        String(tpl.name || ''),
        String(tpl.description || tpl.builder_name || ''),
        idx + 1,
        String(it.id || ''),
        String(it.name || ''),
        String(it.unit || 'M'),
        Number(it.unit_price) || 0,
        String(it.source_mode || 'cad_sources'),
        JSON.stringify(Array.isArray(it.source_keys) ? it.source_keys : []),
        String(it.equipment_link || ''),
        ts || nowStr()
      ]);
    });
  });

  if (rows.length > 0) {
    sheet.getRange(2, 1, rows.length, 12).setValues(rows);
  }
}

function loadQuoteTemplatesFromSheetOrChunk(sheets) {
  // 優先讀取完整 JSON 快照
  const snap = loadChunkedRecord(sheets.templates, 'QUOTE_TEMPLATES_V1');
  if (snap && Array.isArray(snap.quote_templates) && snap.quote_templates.length > 0) {
    return snap.quote_templates;
  }

  // 若無快照則從「報價單範本庫」分頁還原
  const sheet = sheets.quoteTemplates;
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return null;

  const rows = sheet.getRange(2, 1, lastRow - 1, 12).getValues();
  const map = {};
  const order = [];

  rows.forEach(function (r) {
    const tplId = String(r[0] || '').trim();
    const tplName = String(r[1] || '').trim();
    if (!tplId || !tplName) return;

    if (!map[tplId]) {
      map[tplId] = {
        id: tplId,
        name: tplName,
        description: String(r[2] || ''),
        updated_at: String(r[11] || nowStr()),
        items: []
      };
      order.push(tplId);
    }

    let sourceKeys = [];
    try {
      const parsed = JSON.parse(String(r[9] || '[]'));
      if (Array.isArray(parsed)) sourceKeys = parsed;
    } catch (_) {}

    map[tplId].items.push({
      id: String(r[4] || ('item_' + r[3])),
      name: String(r[5] || ''),
      unit: String(r[6] || 'M'),
      unit_price: Number(r[7]) || 0,
      loss_factor: 1.0,
      source_mode: String(r[8] || 'cad_sources') === 'equipment' ? 'equipment' : 'cad_sources',
      source_keys: sourceKeys,
      equipment_link: String(r[10] || '') || undefined
    });
  });

  return order.length > 0 ? order.map(function (id) { return map[id]; }) : null;
}

// ==================== 內部輔助函式 ====================
function recalcPayloadSummary(payload) {
  const items = payload.billing_items || [];
  let confirmedTotal = 0;

  items.forEach(it => {
    const qty = Number(it.quantity) || 0;
    const loss = (it.loss_factor !== undefined && it.loss_factor !== null) ? Number(it.loss_factor) : 1;
    const price = Number(it.unit_price) || 0;
    const rawAmount = Math.round(qty * loss * price);
    it.raw_amount = rawAmount;
    it.amount = rawAmount;
    confirmedTotal += rawAmount;
  });

  payload.summary = Object.assign({}, payload.summary || {}, {
    confirmed_total: confirmedTotal,
    pending_total: 0,
    pending_count: 0
  });
}

function saveChunkedRecord(sheet, keyName, obj, ts) {
  const str = JSON.stringify(obj);
  const chunks = [];
  for (let i = 0; i < str.length; i += CHUNK_SIZE) {
    chunks.push(str.slice(i, i + CHUNK_SIZE));
  }

  const neededCols = 3 + chunks.length;
  if (sheet.getMaxColumns() < neededCols) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), neededCols - sheet.getMaxColumns());
  }
  for (let c = 0; c < chunks.length; c++) {
    const colIdx = 4 + c;
    if (!sheet.getRange(1, colIdx).getValue()) {
      sheet.getRange(1, colIdx).setValue('Chunk_' + c);
    }
  }

  const lastRow = sheet.getLastRow();
  let targetRow = -1;
  if (lastRow > 1) {
    const names = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
    for (let i = 0; i < names.length; i++) {
      if (String(names[i][0]) === String(keyName)) {
        targetRow = i + 2;
        break;
      }
    }
  }
  if (targetRow === -1) targetRow = lastRow + 1;

  const totalCols = Math.max(sheet.getLastColumn(), neededCols);
  const rowVals = [keyName, ts || nowStr(), chunks.length].concat(chunks);
  while (rowVals.length < totalCols) rowVals.push('');
  sheet.getRange(targetRow, 1, 1, totalCols).setValues([rowVals]);
}

function loadChunkedRecord(sheet, keyName) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return null;
  const lastCol = sheet.getLastColumn();
  const data = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
  for (let i = 0; i < data.length; i++) {
    if (String(data[i][0]) === String(keyName)) {
      const count = Number(data[i][2]) || 0;
      let str = '';
      for (let c = 0; c < count; c++) {
        str += String(data[i][3 + c] || '');
      }
      return JSON.parse(str);
    }
  }
  return null;
}

function deleteRowsByKey(sheet, keyName) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return;
  const names = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  for (let i = names.length - 1; i >= 0; i--) {
    if (String(names[i][0]) === String(keyName)) {
      sheet.deleteRow(i + 2);
    }
  }
}

function upsertOverviewRow(sheet, payload) {
  const s = payload.summary || {};
  const sb = payload.space_bases || {};
  const row = [
    payload.project_name,
    payload.updated_at,
    payload.source || '',
    s.confirmed_total || 0,
    s.pending_total || 0,
    s.pending_count || 0,
    sb.standard_floors || s.standard_floors || 0,
    sb.unit_count || s.unit_count || 0,
    sb.bath_count || s.bath_count || 0
  ];
  const lastRow = sheet.getLastRow();
  let targetRow = -1;
  if (lastRow > 1) {
    const names = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
    for (let i = 0; i < names.length; i++) {
      if (String(names[i][0]) === String(payload.project_name)) {
        targetRow = i + 2;
        break;
      }
    }
  }
  if (targetRow === -1) targetRow = lastRow + 1;
  sheet.getRange(targetRow, 1, 1, row.length).setValues([row]);
}

function replaceBillingRows(sheet, payload) {
  deleteRowsByKey(sheet, payload.project_name);
  const items = payload.billing_items || [];
  if (items.length === 0) return;

  const startRow = sheet.getLastRow() + 1;
  const rows = items.map((it, idx) => [
    payload.project_name,
    String(it.id || idx + 1),
    idx + 1,
    it.name || '',
    STATUS_LABEL[it.responsibility_status || 'self'] || '本包施作',
    Number(it.quantity) || 0,
    it.unit || '',
    (it.loss_factor !== undefined && it.loss_factor !== null) ? Number(it.loss_factor) : 1,
    Number(it.unit_price) || 0,
    Number(it.amount) || 0,
    it.interface_remark || '',
    it.updated_at || payload.updated_at
  ]);

  sheet.getRange(startRow, 1, rows.length, 12).setValues(rows);
}

function replaceMatrixRows(sheet, payload) {
  deleteRowsByKey(sheet, payload.project_name);
  const rowsData = payload.matrix_rows || [];
  if (rowsData.length === 0) return;

  const startRow = sheet.getLastRow() + 1;
  const rows = rowsData.map(r => [
    payload.project_name,
    r.floor_name || '',
    r.category || '',
    r.code || '',
    r.description || '',
    Number(r.height_m) || 0,
    Number(r.width_m) || 0,
    r.formula || '',
    Number(r.unit_size) || 0,
    r.unit_breakdown_text || '',
    Number(r.per_floor_qty) || 0,
    Number(r.floors) || 1,
    Number(r.total_qty) || 0,
    Number(r.total_measure) || 0
  ]);
  sheet.getRange(startRow, 1, rows.length, 14).setValues(rows);
}
