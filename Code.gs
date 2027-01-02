/**
 * 工程矽利康全功能雲端中繼 API (v4.1 — 懶載入分頁 + Gzip 壓縮傳輸 + Drive 快照快取 + 原子改名 + O(1) 批次寫入 + 防覆蓋保護)
 *
 * 支援 GET 端點（皆須帶 secret）：
 *   - ?action=ping
 *   - ?action=list                    -> 輕量案場目錄（僅開 1_案場總覽，絕不讀 2D 線段）
 *   - ?action=get&id=<projectId>      -> 單一案場按需載入（僅開 SYS_DATA，支援 &accept_gz=1 直接回傳 Drive Gzip 快照）
 *   - ?action=get_templates
 *   - ?action=get_quote_templates
 *   - （未帶 action 預設同 list，向下相容舊版客戶端）
 *
 * 支援 POST 端點（Content-Type: text/plain;charset=utf-8，Body JSON 含 secret 與 action）：
 *   - save_project / sync_project / save  -> 儲存整案（支援 payload_gz_b64 與 skip_matrix 快速自動存檔；>250KB 自動存 Drive Gzip 快照）
 *   - rename_project                      -> 原子重新命名案場（保留底圖參照與其他案場）
 *   - update_item_status                  -> 單筆更新備註／狀態
 *   - save_templates                      -> 儲存範本與自訂積木
 *   - save_quote_templates                -> 儲存建商報價單範本庫
 *   - delete_project                      -> 刪除指定案場（清理 project_snapshots 快照，保留 project_assets 原始圖資）
 */
const API_SECRET = 'YOUR_API_SECRET'; // 👈 部署前請在 Google Apps Script 編輯器改成你的專屬密碼（切勿寫死在公開原始碼）
const GAS_VERSION = '4.1';
const GAS_CAPABILITIES = ['gzip_payload', 'drive_snapshot', 'batch_sheets', 'rename_project', 'fast_autosave'];
const PROJECT_ASSETS_PATH = ['數量計算APP資料', 'project_assets'];
const PROJECT_SNAPSHOTS_PATH = ['數量計算APP資料', 'project_snapshots'];
const DRIVE_SNAPSHOT_THRESHOLD_CHARS = 250000;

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

/** 統一由伺服器產生的標準 ISO-8601 時間戳記（供前後端快取精準比對） */
function nowIso() {
  return new Date().toISOString();
}

/** 將試算表讀取的 Date 物件或舊版字串統一標準化為可穩定比對的時間字串 */
function normalizeTimestamp(val) {
  if (val === null || val === undefined || val === '') return '';
  if (Object.prototype.toString.call(val) === '[object Date]') {
    if (!isNaN(val.getTime())) return val.toISOString();
    return '';
  }
  return String(val).trim();
}

/** 將時間戳記轉為 epoch 毫秒，供前後端容錯比對（避開格式差異與毫秒誤差） */
function parseTimestampMs(val) {
  var s = normalizeTimestamp(val);
  if (!s) return null;
  if (/^\d{10,13}$/.test(s)) {
    var n = Number(s);
    if (!isNaN(n)) return s.length === 10 ? n * 1000 : n;
  }
  if (/^\d{4}[-\/]\d{1,2}[-\/]\d{1,2}\s+\d{1,2}:\d{2}(:\d{2})?$/.test(s)) {
    var norm = s.replace(/\//g, '-').replace(/\s+/, 'T');
    if (/^\d{4}-\d{1,2}-\d{1,2}T\d{1,2}:\d{2}$/.test(norm)) norm += ':00';
    var msTw = Date.parse(norm + '+08:00');
    return isNaN(msTw) ? null : msTw;
  }
  var ms = Date.parse(s);
  return isNaN(ms) ? null : ms;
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

const SHEET_DEFS = {
  overview: {
    name: SHEETS.OVERVIEW,
    headers: [
      '案場名稱', '最後更新時間', '更新來源', '未稅總計', '待確認預估總價',
      '待確認項數', '標準層樓層數', '每層戶數', '每層浴廁數'
    ],
    hide: false
  },
  billing: {
    name: SHEETS.BILLING,
    headers: [
      '案場名稱', '項目ID', '項次', '請款工項名稱', '狀態',
      '實作數量', '單位', '損耗係數', '合約單價', '預估金額', '備註', '最後更新時間'
    ],
    hide: false
  },
  matrix: {
    name: SHEETS.MATRIX,
    headers: [
      '案場名稱', '代表樓層', '工項分類', '圖面編號', '品項/材質',
      '高(m)', '寬(m)', '計算公式', '單顆施作尺寸', '各戶數量分布', '每層數量', '樓層數', '總數', '總米數/才數'
    ],
    hide: false
  },
  quoteTemplates: {
    name: SHEETS.QUOTE_TEMPLATES,
    headers: [
      '範本ID', '範本名稱', '建商/說明', '項次', '品項ID', '品項名稱',
      '單位', '未稅單價', '計算模式', '綁定來源(JSON)', '設備連動', '最後更新時間'
    ],
    hide: false
  },
  sys: {
    name: SHEETS.SYS_DATA,
    headers: ['鍵值名稱', '最後更新時間', '分段數', 'Chunk_0'],
    hide: true
  },
  templates: {
    name: SHEETS.SYS_TEMPLATES,
    headers: ['鍵值名稱', '最後更新時間', '分段數', 'Chunk_0'],
    hide: true
  }
};

function getSheet(ss, key) {
  const def = SHEET_DEFS[key];
  return getOrCreateSheet(ss, def.name, def.headers, def.hide);
}

function ensureAllSheets(ss) {
  return {
    overview: getSheet(ss, 'overview'),
    billing: getSheet(ss, 'billing'),
    matrix: getSheet(ss, 'matrix'),
    quoteTemplates: getSheet(ss, 'quoteTemplates'),
    sys: getSheet(ss, 'sys'),
    templates: getSheet(ss, 'templates')
  };
}

// ==================== GET：測試連線 / 輕量案場清單 / 單筆按需載入 / 範本庫 ====================
function doGet(e) {
  try {
    const p = (e && e.parameter) ? e.parameter : {};
    if (p.secret !== API_SECRET) {
      return jsonOut({ ok: false, error: '金鑰錯誤，拒絕存取' });
    }

    // 未帶 action 參數時維持 list 預設行為，確保舊版客戶端向下相容
    const action = p.action || 'list';

    if (action === 'ping') {
      return jsonOut({
        ok: true,
        message: '連線成功',
        time: nowIso(),
        gas_version: GAS_VERSION,
        capabilities: GAS_CAPABILITIES
      });
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();

    // 1. 輕量案場清單：只開 1_案場總覽 9 欄摘要（絕不讀 SYS_DATA 分塊 JSON，體積 < 5 KB）
    if (action === 'list') {
      const overviewSheet = getSheet(ss, 'overview');
      const lastRow = overviewSheet.getLastRow();
      if (lastRow <= 1) {
        return jsonOut({
          ok: true,
          mode: 'list',
          gas_version: GAS_VERSION,
          capabilities: GAS_CAPABILITIES,
          projects: []
        });
      }
      const rows = overviewSheet.getRange(2, 1, lastRow - 1, 9).getValues();

      // 僅在有舊資料列缺 updatedAt 時，才輕量讀取 SYS_DATA 第 1~2 欄（完全不讀分塊內容）
      let sysMetaMap = null;
      const needsSysFallback = rows.some(function (r) {
        return r[0] && !normalizeTimestamp(r[1]);
      });
      if (needsSysFallback) {
        sysMetaMap = loadSysTimestampsOnly(getSheet(ss, 'sys'));
      }

      const projects = rows
        .filter(function (r) { return Boolean(String(r[0] || '').trim()); })
        .map(function (r) {
          const name = String(r[0]).trim();
          const updatedAt = normalizeTimestamp(r[1]) || (sysMetaMap && sysMetaMap[name]) || '';
          const totalAmount = Number(r[3]) || 0;
          const standardFloors = Number(r[6]) || 0;
          const unitCount = Number(r[7]) || 0;
          const bathCount = Number(r[8]) || 0;
          return {
            // 新版標準欄位
            id: name,
            name: name,
            totalAmount: totalAmount,
            updatedAt: updatedAt,
            // 向下相容舊欄位
            project_name: name,
            updated_at: updatedAt,
            source: String(r[2] || ''),
            confirmed_total: totalAmount,
            pending_total: Number(r[4]) || 0,
            pending_count: Number(r[5]) || 0,
            standard_floors: standardFloors,
            unit_count: unitCount,
            bath_count: bathCount
          };
        });

      return jsonOut({
        ok: true,
        mode: 'list',
        gas_version: GAS_VERSION,
        capabilities: GAS_CAPABILITIES,
        projects: projects
      });
    }

    // 2. 單一案場按需下載：支援 ?action=get&id=<projectId>&accept_gz=1 與舊參數 ?action=get&project=<projectName>
    if (action === 'get') {
      const projectId = String(p.id || p.project || '').trim();
      if (!projectId) {
        return jsonOut({ ok: false, error: '缺少 id（或 project）參數' });
      }
      const wantGz = String(p.accept_gz || '') === '1';
      const rec = loadProjectSnapshotWithMeta(getSheet(ss, 'sys'), projectId, wantGz);
      if (!rec) {
        return jsonOut({ ok: false, error: '找不到該案場資料：' + projectId });
      }

      if (rec.isRawGzip) {
        const gzUpdatedAt = normalizeTimestamp(rec.updatedAt);
        return jsonOut({
          ok: true,
          mode: 'get',
          encoding: 'gzip_base64',
          gas_version: GAS_VERSION,
          capabilities: GAS_CAPABILITIES,
          updatedAt: gzUpdatedAt,
          updated_at: gzUpdatedAt,
          project_gz_b64: rec.gzipBase64
        });
      }

      if (!rec.payload) {
        return jsonOut({ ok: false, error: '找不到該案場資料：' + projectId });
      }

      const payload = rec.payload;
      const effectiveUpdatedAt =
        normalizeTimestamp(rec.updatedAt) ||
        normalizeTimestamp(payload.updatedAt) ||
        normalizeTimestamp(payload.updated_at);

      payload.id = payload.id || projectId;
      payload.name = payload.name || payload.project_name || projectId;
      payload.project_name = payload.project_name || projectId;
      if (effectiveUpdatedAt) {
        payload.updatedAt = effectiveUpdatedAt;
        payload.updated_at = effectiveUpdatedAt;
      }

      return jsonOut({
        ok: true,
        mode: 'get',
        gas_version: GAS_VERSION,
        capabilities: GAS_CAPABILITIES,
        updatedAt: effectiveUpdatedAt,
        updated_at: effectiveUpdatedAt,
        project: payload,
        data: payload
      });
    }

    if (action === 'get_templates') {
      const tplSheets = {
        templates: getSheet(ss, 'templates'),
        quoteTemplates: getSheet(ss, 'quoteTemplates')
      };
      const data = loadChunkedRecord(tplSheets.templates, 'GLOBAL_TEMPLATES') || {
        templates: [],
        custom_blocks: []
      };
      const quoteTemplates = loadQuoteTemplatesFromSheetOrChunk(tplSheets);
      if (quoteTemplates) {
        data.quote_templates = quoteTemplates;
      }
      return jsonOut({ ok: true, data: data });
    }

    if (action === 'get_quote_templates') {
      const tplSheets = {
        templates: getSheet(ss, 'templates'),
        quoteTemplates: getSheet(ss, 'quoteTemplates')
      };
      const quoteTemplates = loadQuoteTemplatesFromSheetOrChunk(tplSheets) || [];
      const meta = findSysRowMeta(tplSheets.templates, 'QUOTE_TEMPLATES_V1');
      const updatedAt = (meta && meta.updatedAt) ? meta.updatedAt : '';
      return jsonOut({
        ok: true,
        quote_templates: quoteTemplates,
        updatedAt: updatedAt,
        updated_at: updatedAt
      });
    }

    // 動作：從 Google Drive project_assets 讀取指定樓層 PDF 底圖（或向量圖層 JSON）
    if (action === 'get_floor_underlay') {
      const projectName = String(e.parameter.project || e.parameter.project_name || '').trim();
      const floorId = String(e.parameter.floor_id || '').trim();
      const fileIdParam = String(e.parameter.file_id || '').trim();
      const preferKind = String(e.parameter.kind || 'layers').trim(); // 'layers' | 'pdf'

      let targetFile = null;
      if (fileIdParam) {
        try {
          const f = DriveApp.getFileById(fileIdParam);
          if (f && !f.isTrashed()) targetFile = f;
        } catch (_) {}
      }

      let manifestEntry = null;
      if (projectName && floorId) {
        const folder = getOrCreateProjectAssetFolder(ss, projectName, false);
        if (folder) {
          const manifest = readProjectManifest(folder);
          manifestEntry = (manifest.underlays && manifest.underlays[floorId]) || null;
          if (!targetFile && manifestEntry) {
            const fid =
              preferKind === 'pdf'
                ? manifestEntry.driveFileId
                : (manifestEntry.layersDriveFileId || manifestEntry.driveFileId);
            if (fid) {
              try {
                const f = DriveApp.getFileById(fid);
                if (f && !f.isTrashed()) targetFile = f;
              } catch (_) {}
            }
          }
        }
      }

      if (!targetFile) {
        return jsonOut({ ok: false, error: '找不到該樓層的雲端 PDF 底圖檔案' });
      }

      const blob = targetFile.getBlob();
      return jsonOut({
        ok: true,
        driveFileId: targetFile.getId(),
        fileName: targetFile.getName(),
        mimeType: blob.getContentType(),
        content_base64: Utilities.base64Encode(blob.getBytes()),
        updatedAt: (manifestEntry && manifestEntry.updatedAt) || nowIso()
      });
    }

    return jsonOut({ ok: false, error: '未知的 action: ' + action });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err) });
  }
}

// ==================== POST：整案儲存（含 ISO 時間戳與防覆蓋） / 單項更新 / 報價單範本 / 刪除 ====================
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
    const action = body.action;

    // 動作 1：儲存整案（支援 payload_gz_b64 與 skip_matrix 快速自動存檔；>250KB 自動存 Drive Gzip 快照）
    if (action === 'sync_project' || action === 'save_project' || action === 'save') {
      let payload = body.payload || body.project;
      if (!payload && typeof body.payload_gz_b64 === 'string' && body.payload_gz_b64) {
        const gzBytes = Utilities.base64Decode(body.payload_gz_b64);
        const gzBlob = Utilities.newBlob(gzBytes, 'application/x-gzip', 'payload.json.gz');
        payload = JSON.parse(Utilities.ungzip(gzBlob).getDataAsString('UTF-8'));
      }
      const projectName = payload ? String(payload.project_name || payload.name || payload.id || '').trim() : '';
      if (!payload || !projectName) {
        return jsonOut({ ok: false, error: '缺少案場名稱 (project_name)' });
      }
      payload.project_name = projectName;
      payload.id = payload.id || projectName;
      payload.name = payload.name || projectName;

      const sysSheet = getSheet(ss, 'sys');
      const expectedTs = normalizeTimestamp(body.expected_updated_at || body.expectedUpdatedAt);
      const clientSaveId = String(body.client_save_id || body.clientSaveId || '').trim();
      const forceFlag = body.force_overwrite === true || body.forceOverwrite === true;
      if (expectedTs && !forceFlag) {
        const existingMeta = findSysRowMeta(sysSheet, projectName);
        if (existingMeta && existingMeta.updatedAt) {
          const existingMs = parseTimestampMs(existingMeta.updatedAt);
          const expectedMs = parseTimestampMs(expectedTs);
          const isDiff = (existingMs !== null && expectedMs !== null)
            ? Math.abs(existingMs - expectedMs) > 1000
            : (existingMeta.updatedAt !== expectedTs);
          if (isDiff) {
            const ptr = readFirstChunkPointer(sysSheet, existingMeta.rowIndex);
            let existingLastSaveId = '';
            let existingSource = '其他裝置';
            let existingConfirmedTotal = 0;
            if (ptr && ptr.__storage === 'drive_gzip') {
              existingLastSaveId = String(ptr.last_client_save_id || '');
              existingSource = String(ptr.source || '其他裝置');
              existingConfirmedTotal = Number(ptr.confirmed_total) || 0;
            } else {
              const existingRec = loadProjectSnapshotWithMeta(sysSheet, projectName, false);
              const existingPayload = existingRec ? existingRec.payload : null;
              existingLastSaveId = String((existingPayload && existingPayload.last_client_save_id) || '');
              existingSource = String((existingPayload && existingPayload.source) || '其他裝置');
              existingConfirmedTotal = Number((existingPayload && existingPayload.summary && existingPayload.summary.confirmed_total) || 0);
            }
            const isIdempotentRetry = clientSaveId && existingLastSaveId === clientSaveId;
            if (!isIdempotentRetry) {
              return jsonOut({
                ok: false,
                code: 'CONFLICT',
                gas_version: GAS_VERSION,
                capabilities: GAS_CAPABILITIES,
                message: '雲端已有較新版本，請確認是否載入最新版或強制覆蓋',
                cloud_updated_at: existingMeta.updatedAt,
                cloudUpdatedAt: existingMeta.updatedAt,
                cloud_source: existingSource,
                cloud_confirmed_total: existingConfirmedTotal
              });
            }
          }
        }
      }

      const ts = nowIso();
      payload.updatedAt = ts;
      payload.updated_at = ts;
      if (clientSaveId) {
        payload.last_client_save_id = clientSaveId;
      }
      payload.source = payload.source || (action === 'sync_project' ? '電腦本機推播' : '手機/雲端工作台編輯');
      recalcPayloadSummary(payload);

      saveProjectSnapshot(sysSheet, projectName, payload, ts);
      upsertOverviewRow(getSheet(ss, 'overview'), payload);
      replaceBillingRows(getSheet(ss, 'billing'), payload);
      if (body.skip_matrix !== true) {
        replaceMatrixRows(getSheet(ss, 'matrix'), payload);
      }
      SpreadsheetApp.flush();

      return jsonOut({
        ok: true,
        gas_version: GAS_VERSION,
        capabilities: GAS_CAPABILITIES,
        message: '已儲存至 Google 試算表',
        id: projectName,
        project_name: projectName,
        updatedAt: ts,
        updated_at: ts,
        summary: payload.summary
      });
    }

    // 動作 2：單筆更新備註／狀態
    if (action === 'update_item_status') {
      const projectName = String(body.project_name || body.id || '').trim();
      const itemId = body.item_id;
      const status = body.status;
      const remark = body.remark;
      if (!projectName || !itemId || !STATUS_LABEL[status]) {
        return jsonOut({ ok: false, error: '參數不完整或狀態值無效' });
      }

      const sysSheet = getSheet(ss, 'sys');
      const expectedTs = normalizeTimestamp(body.expected_updated_at || body.expectedUpdatedAt);
      const forceFlag = body.force_overwrite === true || body.forceOverwrite === true;
      if (expectedTs && !forceFlag) {
        const existingMeta = findSysRowMeta(sysSheet, projectName);
        if (existingMeta && existingMeta.updatedAt) {
          const existingMs = parseTimestampMs(existingMeta.updatedAt);
          const expectedMs = parseTimestampMs(expectedTs);
          const isDiff = (existingMs !== null && expectedMs !== null)
            ? Math.abs(existingMs - expectedMs) > 1000
            : (existingMeta.updatedAt !== expectedTs);
          if (isDiff) {
            return jsonOut({
              ok: false,
              code: 'CONFLICT',
              gas_version: GAS_VERSION,
              capabilities: GAS_CAPABILITIES,
              message: '雲端案場已有較新版本，請重新整理後再更新工項狀態',
              cloud_updated_at: existingMeta.updatedAt,
              cloudUpdatedAt: existingMeta.updatedAt,
              cloud_source: '其他裝置'
            });
          }
        }
      }

      const existingRec = loadProjectSnapshotWithMeta(sysSheet, projectName, false);
      const payload = existingRec ? existingRec.payload : null;
      if (!payload) return jsonOut({ ok: false, error: '找不到案場：' + projectName });

      const items = payload.billing_items || [];
      const target = items.find(function (it) { return String(it.id) === String(itemId); });
      if (!target) return jsonOut({ ok: false, error: '找不到工項 ID：' + itemId });

      const ts = nowIso();
      target.responsibility_status = status;
      target.interface_remark = remark !== undefined ? String(remark) : (target.interface_remark || '');
      target.updated_at = ts;

      payload.updatedAt = ts;
      payload.updated_at = ts;
      payload.source = '手機現場更新';
      recalcPayloadSummary(payload);

      saveProjectSnapshot(sysSheet, projectName, payload, ts);
      upsertOverviewRow(getSheet(ss, 'overview'), payload);
      replaceBillingRows(getSheet(ss, 'billing'), payload);
      SpreadsheetApp.flush();

      return jsonOut({
        ok: true,
        gas_version: GAS_VERSION,
        updatedAt: ts,
        updated_at: ts,
        updated_item: target,
        summary: payload.summary
      });
    }

    // 動作 3：儲存舊版範本與自訂積木（若附帶 quote_templates 也一併寫入「報價單範本庫」）
    if (action === 'save_templates') {
      const ts = nowIso();
      const data = body.data || { templates: [], custom_blocks: [] };
      const tplSheet = getSheet(ss, 'templates');
      saveChunkedRecord(tplSheet, 'GLOBAL_TEMPLATES', data, ts);
      if (Array.isArray(data.quote_templates)) {
        saveQuoteTemplatesToSheetAndChunk(
          { templates: tplSheet, quoteTemplates: getSheet(ss, 'quoteTemplates') },
          data.quote_templates,
          ts
        );
      }
      SpreadsheetApp.flush();
      return jsonOut({ ok: true, updatedAt: ts, updated_at: ts, message: '範本與積木庫已同步至雲端' });
    }

    // 動作 4：儲存「建商報價單範本庫」
    if (action === 'save_quote_templates') {
      const tplSheet = getSheet(ss, 'templates');
      const expectedTs = normalizeTimestamp(body.expected_updated_at || body.expectedUpdatedAt);
      const forceFlag = body.force_overwrite === true || body.forceOverwrite === true;
      if (expectedTs && !forceFlag) {
        const existingMeta = findSysRowMeta(tplSheet, 'QUOTE_TEMPLATES_V1');
        if (existingMeta && existingMeta.updatedAt) {
          const existingMs = parseTimestampMs(existingMeta.updatedAt);
          const expectedMs = parseTimestampMs(expectedTs);
          const isDiff = (existingMs !== null && expectedMs !== null)
            ? Math.abs(existingMs - expectedMs) > 1000
            : (existingMeta.updatedAt !== expectedTs);
          if (isDiff) {
            return jsonOut({
              ok: false,
              code: 'CONFLICT',
              gas_version: GAS_VERSION,
              capabilities: GAS_CAPABILITIES,
              message: '雲端報價單範本庫已有較新版本，請重新整理後再儲存',
              cloud_updated_at: existingMeta.updatedAt,
              cloudUpdatedAt: existingMeta.updatedAt,
              cloud_source: '其他裝置'
            });
          }
        }
      }

      const ts = nowIso();
      const quoteTemplates = Array.isArray(body.quote_templates) ? body.quote_templates : [];
      saveQuoteTemplatesToSheetAndChunk(
        { templates: tplSheet, quoteTemplates: getSheet(ss, 'quoteTemplates') },
        quoteTemplates,
        ts
      );
      SpreadsheetApp.flush();
      return jsonOut({
        ok: true,
        updatedAt: ts,
        updated_at: ts,
        message: '已同步 ' + quoteTemplates.length + ' 套建商報價單至 Google 試算表「報價單範本庫」'
      });
    }

    // 動作 4.5：原子重新命名案場（保留底圖參照與其他案場）
    if (action === 'rename_project') {
      const oldName = String(body.old_name || body.oldName || '').trim();
      const newName = String(body.new_name || body.newName || '').trim();
      if (!oldName || !newName) {
        return jsonOut({ ok: false, error: '缺少 old_name 或 new_name' });
      }
      if (oldName === newName) {
        return jsonOut({ ok: true, gas_version: GAS_VERSION, project_name: newName, message: '案場名稱未變更' });
      }

      const sysSheet = getSheet(ss, 'sys');
      const overviewSheet = getSheet(ss, 'overview');
      if (findSysRowMeta(sysSheet, newName)) {
        return jsonOut({ ok: false, error: '案場名稱已存在：' + newName });
      }

      const oldMeta = findSysRowMeta(sysSheet, oldName);
      if (!oldMeta) {
        return jsonOut({ ok: false, error: '找不到原案場資料：' + oldName });
      }
      const oldPtr = readFirstChunkPointer(sysSheet, oldMeta.rowIndex);
      const oldRec = loadProjectSnapshotWithMeta(sysSheet, oldName, false);
      if (!oldRec || !oldRec.payload) {
        return jsonOut({ ok: false, error: '無法讀取原案場內容：' + oldName });
      }

      const ts = nowIso();
      const payload = oldRec.payload;
      payload.project_name = newName;
      payload.name = newName;
      payload.updatedAt = ts;
      payload.updated_at = ts;

      saveProjectSnapshot(sysSheet, newName, payload, ts);
      const newMeta = findSysRowMeta(sysSheet, newName);
      const newPtr = newMeta ? readFirstChunkPointer(sysSheet, newMeta.rowIndex) : null;

      // 更新 1_案場總覽 案場名稱與時間戳（找不到舊列則補插）
      renameOverviewRow(overviewSheet, oldName, newName, payload);
      renameColumnAInBatch(getSheet(ss, 'billing'), oldName, newName);
      renameColumnAInBatch(getSheet(ss, 'matrix'), oldName, newName);

      // 刪除舊 SYS_DATA 列與不同 ID 的舊 Drive 快照
      deleteRowsByKey(sysSheet, oldName);
      if (
        oldPtr &&
        oldPtr.__storage === 'drive_gzip' &&
        oldPtr.driveFileId &&
        (!newPtr || newPtr.driveFileId !== oldPtr.driveFileId)
      ) {
        trashDriveFileById(oldPtr.driveFileId);
      }
      SpreadsheetApp.flush();

      return jsonOut({
        ok: true,
        gas_version: GAS_VERSION,
        capabilities: GAS_CAPABILITIES,
        project_name: newName,
        updatedAt: ts,
        updated_at: ts,
        message: '已將案場重新命名為：' + newName
      });
    }

    // 動作 5：刪除案場（清理 project_snapshots 快照，保留 project_assets 原始圖資）
    if (action === 'delete_project') {
      const name = String(body.project_name || body.id || '').trim();
      if (!name) return jsonOut({ ok: false, error: '缺少 project_name' });
      const sysSheet = getSheet(ss, 'sys');
      const sysMeta = findSysRowMeta(sysSheet, name);
      if (sysMeta) {
        const ptr = readFirstChunkPointer(sysSheet, sysMeta.rowIndex);
        if (ptr && ptr.__storage === 'drive_gzip' && ptr.driveFileId) {
          trashDriveFileById(ptr.driveFileId);
        }
      }
      deleteRowsByKey(sysSheet, name);
      deleteRowsByKey(getSheet(ss, 'overview'), name);
      replaceRowsByKeyBatch(getSheet(ss, 'billing'), name, 12, []);
      replaceRowsByKeyBatch(getSheet(ss, 'matrix'), name, 14, []);
      SpreadsheetApp.flush();
      return jsonOut({ ok: true, gas_version: GAS_VERSION, message: '已刪除案場：' + name });
    }

    // 動作 6：上傳／更新樓層 PDF 底圖至 Google Drive (project_assets/<案場>/ + manifest.json)
    if (action === 'upload_floor_underlay') {
      const projectName = String(body.project_name || '').trim();
      const floorId = String(body.floor_id || '').trim();
      const fileName = String(body.file_name || 'underlay.pdf').trim();
      const page = Math.max(1, Number(body.page) || 1);
      const pdfBase64 = typeof body.pdf_base64 === 'string' ? body.pdf_base64 : '';
      const layersBase64 = typeof body.layers_json_base64 === 'string' ? body.layers_json_base64 : '';
      if (!projectName || !floorId) {
        return jsonOut({ ok: false, error: '缺少 project_name 或 floor_id' });
      }
      if (!pdfBase64 && !layersBase64) {
        return jsonOut({ ok: false, error: '缺少底圖檔案內容 (pdf_base64 / layers_json_base64)' });
      }

      const folder = getOrCreateProjectAssetFolder(ss, projectName, true);
      const safeFloorId = sanitizeDriveName(floorId);
      const manifest = readProjectManifest(folder);
      manifest.underlays = manifest.underlays || {};
      const prevEntry = manifest.underlays[floorId] || {};

      let driveFileId = prevEntry.driveFileId || '';
      if (pdfBase64) {
        const pdfBytes = Utilities.base64Decode(pdfBase64);
        const pdfBlob = Utilities.newBlob(pdfBytes, 'application/pdf', 'underlay_' + safeFloorId + '.pdf');
        driveFileId = upsertDriveFile(folder, 'underlay_' + safeFloorId + '.pdf', pdfBlob);
      }

      let layersDriveFileId = prevEntry.layersDriveFileId || '';
      if (layersBase64) {
        const layerBytes = Utilities.base64Decode(layersBase64);
        const layerBlob = Utilities.newBlob(layerBytes, 'application/json', 'underlay_' + safeFloorId + '_layers.json');
        layersDriveFileId = upsertDriveFile(folder, 'underlay_' + safeFloorId + '_layers.json', layerBlob);
      }

      const ts = String(body.updated_at || nowIso());
      const assetKey = 'underlay_' + safeFloorId;
      manifest.project_name = projectName;
      manifest.updated_at = ts;
      manifest.underlays[floorId] = {
        assetKey: assetKey,
        driveFileId: driveFileId,
        layersDriveFileId: layersDriveFileId,
        fileName: fileName,
        page: page,
        updatedAt: ts
      };
      writeProjectManifest(folder, manifest);

      return jsonOut({
        ok: true,
        assetKey: assetKey,
        driveFileId: driveFileId,
        layersDriveFileId: layersDriveFileId,
        updatedAt: ts
      });
    }

    // 動作 7：刪除樓層 PDF 底圖（清理 Drive 檔案與 manifest.json）
    if (action === 'delete_floor_underlay') {
      const projectName = String(body.project_name || '').trim();
      const floorId = String(body.floor_id || '').trim();
      const driveFileId = String(body.drive_file_id || '').trim();
      const layersFileId = String(body.layers_file_id || '').trim();

      if (driveFileId) trashDriveFileById(driveFileId);
      if (layersFileId) trashDriveFileById(layersFileId);

      if (projectName && floorId) {
        const folder = getOrCreateProjectAssetFolder(ss, projectName, false);
        if (folder) {
          const manifest = readProjectManifest(folder);
          if (manifest.underlays && manifest.underlays[floorId]) {
            const ent = manifest.underlays[floorId];
            if (ent.driveFileId) trashDriveFileById(ent.driveFileId);
            if (ent.layersDriveFileId) trashDriveFileById(ent.layersDriveFileId);
            delete manifest.underlays[floorId];
            manifest.updated_at = nowIso();
            writeProjectManifest(folder, manifest);
          }
        }
      }
      return jsonOut({ ok: true, message: '已清理雲端 PDF 底圖與 manifest 索引' });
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
  saveChunkedRecord(sheets.templates, 'QUOTE_TEMPLATES_V1', { quote_templates: quoteTemplates }, ts);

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
        ts || nowIso()
      ]);
    });
  });

  if (rows.length > 0) {
    sheet.getRange(2, 1, rows.length, 12).setValues(rows);
  }
}

function loadQuoteTemplatesFromSheetOrChunk(sheets) {
  const snap = loadChunkedRecord(sheets.templates, 'QUOTE_TEMPLATES_V1');
  if (snap && Array.isArray(snap.quote_templates) && snap.quote_templates.length > 0) {
    return snap.quote_templates;
  }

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
        updated_at: normalizeTimestamp(r[11]) || nowIso(),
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

// ==================== 高效能單列分塊讀寫與中繼資料輔助函式 ====================
function recalcPayloadSummary(payload) {
  const items = payload.billing_items || [];
  let confirmedTotal = 0;

  items.forEach(function (it) {
    const qty = Number(it.quantity) || 0;
    const loss = (it.loss_factor !== undefined && it.loss_factor !== null) ? Number(it.loss_factor) : 1;
    const price = Number(it.unit_price) || 0;
    const effectiveQty = Math.round((qty * loss + Number.EPSILON) * 100) / 100;
    const rawAmount = Math.round(effectiveQty * price);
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

/** 僅讀取 SYS_DATA 前兩欄（鍵值與時間戳記），絕不讀分塊內容 */
function loadSysTimestampsOnly(sheet) {
  const result = {};
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return result;
  const rows = sheet.getRange(2, 1, lastRow - 1, 2).getValues();
  for (let i = 0; i < rows.length; i++) {
    const key = String(rows[i][0] || '').trim();
    if (key) {
      result[key] = normalizeTimestamp(rows[i][1]);
    }
  }
  return result;
}

/** 精準定位單一案場在 SYS_DATA 的列號與時間戳記（僅讀前 3 欄，絕不讀其他案場分塊） */
function findSysRowMeta(sheet, keyName) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return null;
  const metaRows = sheet.getRange(2, 1, lastRow - 1, 3).getValues();
  const target = String(keyName).trim();
  for (let i = 0; i < metaRows.length; i++) {
    if (String(metaRows[i][0] || '').trim() === target) {
      return {
        rowIndex: i + 2,
        updatedAt: normalizeTimestamp(metaRows[i][1]),
        chunkCount: Number(metaRows[i][2]) || 0
      };
    }
  }
  return null;
}

function readFirstChunkPointer(sheet, rowIndex) {
  try {
    const raw = String(sheet.getRange(rowIndex, 4).getValue() || '').trim();
    if (!raw || raw.indexOf('{"__storage":') !== 0) return null;
    const parsed = JSON.parse(raw);
    return (parsed && parsed.__storage === 'drive_gzip') ? parsed : null;
  } catch (_) {
    return null;
  }
}

function getOrCreateSnapshotsFolder(createIfMissing) {
  const props = PropertiesService.getScriptProperties();
  const cachedId = props.getProperty('SNAPSHOTS_FOLDER_ID');
  if (cachedId) {
    try {
      const cachedFolder = DriveApp.getFolderById(cachedId);
      if (cachedFolder && !cachedFolder.isTrashed()) {
        return cachedFolder;
      }
    } catch (_) {}
  }
  let current = DriveApp.getRootFolder();
  for (let i = 0; i < PROJECT_SNAPSHOTS_PATH.length; i++) {
    current = getOrCreateChildFolder(current, PROJECT_SNAPSHOTS_PATH[i], createIfMissing);
    if (!current) return null;
  }
  try {
    props.setProperty('SNAPSHOTS_FOLDER_ID', current.getId());
  } catch (_) {}
  return current;
}

function saveProjectSnapshot(sysSheet, projectName, payload, ts) {
  const str = JSON.stringify(payload);
  if (str.length > DRIVE_SNAPSHOT_THRESHOLD_CHARS) {
    try {
      const folder = getOrCreateSnapshotsFolder(true);
      const snapFileName = sanitizeDriveName(projectName) + '_snapshot.json.gz';
      const plainBlob = Utilities.newBlob(str, 'application/json', 'snapshot.json');
      const gzBlob = Utilities.gzip(plainBlob).setName(snapFileName);
      const gzBytesLen = gzBlob.getBytes().length;
      const driveFileId = upsertDriveFile(folder, snapFileName, gzBlob);
      const pointer = {
        __storage: 'drive_gzip',
        driveFileId: driveFileId,
        fileName: snapFileName,
        sizeBytes: gzBytesLen,
        updatedAt: ts,
        source: String(payload.source || ''),
        last_client_save_id: String(payload.last_client_save_id || ''),
        confirmed_total: Number((payload.summary && payload.summary.confirmed_total) || 0)
      };
      saveChunkedRecord(sysSheet, projectName, pointer, ts);
      return;
    } catch (driveErr) {
      if (str.length > 2000000) {
        throw new Error(
          'Google Drive 寫入權限尚未授權，無法儲存大型多樓層案場快照（請於 GAS 編輯器執行授權後重新部署）：' +
          String(driveErr)
        );
      }
      // 小於 2MB 時若 Drive 權限尚未授權則暫時退回分塊寫入
    }
  }
  saveChunkedRecord(sysSheet, projectName, payload, ts);
}

function loadProjectSnapshotWithMeta(sysSheet, keyName, wantRawGzip) {
  const rec = loadChunkedRecordWithMeta(sysSheet, keyName);
  if (!rec || !rec.payload) return null;
  if (rec.payload.__storage === 'drive_gzip' && rec.payload.driveFileId) {
    const file = DriveApp.getFileById(rec.payload.driveFileId);
    const blob = file.getBlob();
    const effTs = normalizeTimestamp(rec.updatedAt) || normalizeTimestamp(rec.payload.updatedAt);
    if (wantRawGzip) {
      return {
        isRawGzip: true,
        gzipBase64: Utilities.base64Encode(blob.getBytes()),
        updatedAt: effTs,
        pointer: rec.payload
      };
    }
    const gzBlob = Utilities.newBlob(blob.getBytes(), 'application/x-gzip', 'snapshot.json.gz');
    const jsonText = Utilities.ungzip(gzBlob).getDataAsString('UTF-8');
    return {
      isRawGzip: false,
      payload: JSON.parse(jsonText),
      updatedAt: effTs
    };
  }
  return {
    isRawGzip: false,
    payload: rec.payload,
    updatedAt: rec.updatedAt
  };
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

  // O(1) 單次批次讀寫表頭（避免原本數百次 getRange/setValue RPC 逾時）
  const headerRange = sheet.getRange(1, 1, 1, neededCols);
  const headers = headerRange.getValues()[0];
  let headerChanged = false;
  for (let c = 0; c < chunks.length; c++) {
    const idx = 3 + c;
    if (!headers[idx]) {
      headers[idx] = 'Chunk_' + c;
      headerChanged = true;
    }
  }
  if (headerChanged) {
    headerRange.setValues([headers]);
  }

  const existingMeta = findSysRowMeta(sheet, keyName);
  const targetRow = existingMeta ? existingMeta.rowIndex : sheet.getLastRow() + 1;

  // 加前綴單引號防止 Google Sheets 將 ISO 字串轉型成失去毫秒精度之 Date 物件
  const storedTs = "'" + String(ts || nowIso());
  const rowVals = [keyName, storedTs, chunks.length].concat(chunks);
  sheet.getRange(targetRow, 1, 1, neededCols).setValues([rowVals]);
  if (existingMeta && existingMeta.chunkCount > chunks.length) {
    sheet
      .getRange(targetRow, 4 + chunks.length, 1, existingMeta.chunkCount - chunks.length)
      .clearContent();
  }
}

/** 精準單列讀取指定案場分塊（O(1) 單列讀取，大幅降低 GAS 執行時間與記憶體用量） */
function loadChunkedRecordWithMeta(sheet, keyName) {
  const meta = findSysRowMeta(sheet, keyName);
  if (!meta || meta.chunkCount <= 0) return null;

  const chunkRow = sheet.getRange(meta.rowIndex, 4, 1, meta.chunkCount).getValues()[0];
  let str = '';
  for (let c = 0; c < meta.chunkCount; c++) {
    str += String(chunkRow[c] || '');
  }
  if (!str) return null;

  return {
    payload: JSON.parse(str),
    updatedAt: meta.updatedAt
  };
}

function loadChunkedRecord(sheet, keyName) {
  const rec = loadChunkedRecordWithMeta(sheet, keyName);
  return rec ? rec.payload : null;
}

function deleteRowsByKey(sheet, keyName) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return;
  const names = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  const target = String(keyName).trim();
  for (let i = names.length - 1; i >= 0; i--) {
    if (String(names[i][0] || '').trim() === target) {
      sheet.deleteRow(i + 2);
    }
  }
}

function upsertOverviewRow(sheet, payload) {
  const s = payload.summary || {};
  const sb = payload.space_bases || {};
  const storedTs = "'" + String(payload.updatedAt || payload.updated_at || nowIso());
  const row = [
    payload.project_name,
    storedTs,
    payload.source || '',
    s.confirmed_total || 0,
    s.pending_total || 0,
    s.pending_count || 0,
    sb.standard_floors || s.standard_floors || 0,
    sb.units_per_floor || sb.unit_count || s.unit_count || 0,
    sb.baths_per_floor || sb.bath_count || s.bath_count || 0
  ];
  const lastRow = sheet.getLastRow();
  let targetRow = -1;
  if (lastRow > 1) {
    const names = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
    for (let i = 0; i < names.length; i++) {
      if (String(names[i][0] || '').trim() === String(payload.project_name).trim()) {
        targetRow = i + 2;
        break;
      }
    }
  }
  if (targetRow === -1) targetRow = lastRow + 1;
  sheet.getRange(targetRow, 1, 1, row.length).setValues([row]);
}

function replaceRowsByKeyBatch(sheet, keyName, colCount, newRows) {
  const target = String(keyName).trim();
  const lastRow = sheet.getLastRow();
  const prevDataRows = lastRow > 1 ? lastRow - 1 : 0;
  let kept = [];
  let removedCount = 0;
  if (prevDataRows > 0) {
    const existing = sheet.getRange(2, 1, prevDataRows, colCount).getValues();
    for (let i = 0; i < existing.length; i++) {
      const k = String(existing[i][0] || '').trim();
      if (k === target) {
        removedCount++;
      } else if (k) {
        kept.push(existing[i]);
      }
    }
  }
  const addRows = newRows || [];
  if (removedCount === 0 && addRows.length === 0) {
    return;
  }
  const finalRows = kept.concat(addRows);
  if (finalRows.length > 0) {
    const neededRows = 1 + finalRows.length;
    if (sheet.getMaxRows() < neededRows) {
      sheet.insertRowsAfter(sheet.getMaxRows(), neededRows - sheet.getMaxRows());
    }
    sheet.getRange(2, 1, finalRows.length, colCount).setValues(finalRows);
  }
  if (prevDataRows > finalRows.length) {
    const excess = prevDataRows - finalRows.length;
    const clearStart = 2 + finalRows.length;
    sheet.getRange(clearStart, 1, excess, colCount).clearContent();
    if (sheet.getMaxRows() - excess >= 2) {
      sheet.deleteRows(clearStart, excess);
    }
  }
}

function renameOverviewRow(sheet, oldName, newName, payload) {
  const lastRow = sheet.getLastRow();
  if (lastRow > 1) {
    const names = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
    const target = String(oldName).trim();
    for (let i = 0; i < names.length; i++) {
      if (String(names[i][0] || '').trim() === target) {
        const storedTs = "'" + String(payload.updatedAt || payload.updated_at || nowIso());
        sheet.getRange(i + 2, 1, 1, 2).setValues([[newName, storedTs]]);
        return;
      }
    }
  }
  upsertOverviewRow(sheet, payload);
}

function renameColumnAInBatch(sheet, oldName, newName) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return;
  const range = sheet.getRange(2, 1, lastRow - 1, 1);
  const vals = range.getValues();
  const target = String(oldName).trim();
  let changed = false;
  for (let i = 0; i < vals.length; i++) {
    if (String(vals[i][0] || '').trim() === target) {
      vals[i][0] = newName;
      changed = true;
    }
  }
  if (changed) {
    range.setValues(vals);
  }
}

function replaceBillingRows(sheet, payload) {
  const items = payload.billing_items || [];
  const rows = items.map(function (it, idx) {
    return [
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
      "'" + String(it.updated_at || payload.updatedAt || payload.updated_at || nowIso())
    ];
  });
  replaceRowsByKeyBatch(sheet, payload.project_name, 12, rows);
}

function replaceMatrixRows(sheet, payload) {
  const rowsData = payload.matrix_rows || [];
  const rows = rowsData.map(function (r) {
    return [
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
    ];
  });
  replaceRowsByKeyBatch(sheet, payload.project_name, 14, rows);
}

// ==================== Google Drive project_assets 與 manifest.json 輔助函式 ====================
function sanitizeDriveName(name) {
  return String(name || 'item')
    .replace(/[\\/:*?"<>|#%]+/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 80) || 'item';
}

function getOrCreateChildFolder(parentFolder, folderName, createIfMissing) {
  const it = parentFolder.getFoldersByName(folderName);
  if (it.hasNext()) return it.next();
  return createIfMissing ? parentFolder.createFolder(folderName) : null;
}

function getOrCreateProjectAssetFolder(_ss, projectName, createIfMissing) {
  let current = DriveApp.getRootFolder();
  for (let i = 0; i < PROJECT_ASSETS_PATH.length; i++) {
    current = getOrCreateChildFolder(current, PROJECT_ASSETS_PATH[i], createIfMissing);
    if (!current) return null;
  }
  return getOrCreateChildFolder(current, sanitizeDriveName(projectName), createIfMissing);
}

function readProjectManifest(folder) {
  const it = folder.getFilesByName('manifest.json');
  if (!it.hasNext()) return { underlays: {} };
  try {
    const parsed = JSON.parse(it.next().getBlob().getDataAsString('UTF-8'));
    return parsed && typeof parsed === 'object' ? parsed : { underlays: {} };
  } catch (_) {
    return { underlays: {} };
  }
}

function writeProjectManifest(folder, manifest) {
  const content = JSON.stringify(manifest, null, 2);
  const it = folder.getFilesByName('manifest.json');
  if (it.hasNext()) {
    const file = it.next();
    file.setContent(content);
    return file.getId();
  }
  const created = folder.createFile('manifest.json', content, MimeType.PLAIN_TEXT);
  return created.getId();
}

function upsertDriveFile(folder, fileName, blob) {
  // Atomic write: create new file FIRST, then trash older duplicates only after creation succeeds
  const created = folder.createFile(blob);
  const newId = created.getId();
  const it = folder.getFilesByName(fileName);
  while (it.hasNext()) {
    const existing = it.next();
    if (existing.getId() !== newId) {
      try { existing.setTrashed(true); } catch (_) {}
    }
  }
  return newId;
}

function trashDriveFileById(fileId) {
  if (!fileId) return;
  try {
    const f = DriveApp.getFileById(fileId);
    if (f && !f.isTrashed()) f.setTrashed(true);
  } catch (_) {}
}
