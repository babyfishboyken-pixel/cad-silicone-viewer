import type {
  CategoryCheckRequest,
  CategoryCheckResponse,
  DimensionAuditJobStatus,
  DimensionCheckRequest,
  DimensionCheckResponse,
  DoorWindowPdfStatus,
} from '../types/audit';

export const LOCAL_ENGINE_BASE_URL = 'http://127.0.0.1:8000';

export type EngineProbeState = 'checking' | 'online' | 'offline';

export interface EngineConnectionInfo {
  state: EngineProbeState;
  activeUrl: string | null;
  channel: 'local' | 'remote' | null;
  backendVersion?: string;
  startedAt?: string;
  geminiModel?: string;
}

export interface EngineHealthResponse {
  ok: boolean;
  service?: string;
  oda_ready: boolean;
  backend_version?: string;
  started_at?: string;
  gemini_model?: string;
}

export function normalizeBaseUrl(raw?: string): string {
  return (raw || '').trim().replace(/\/+$/, '');
}

export function maskUrlForDiagnostic(rawUrl: string): string {
  const clean = (rawUrl || '').trim();
  if (!clean) return '(未設定網址)';
  try {
    const u = new URL(clean);
    const sensitive = ['token', 'secret', 'key', 'auth', 'password'];
    u.searchParams.forEach((_v, k) => {
      if (sensitive.some((s) => k.toLowerCase().includes(s))) {
        u.searchParams.set(k, '***');
      }
    });
    return u.toString().replace(/\/$/, '');
  } catch {
    return clean.replace(/(token|secret|key|auth|password)=([^&\s]+)/gi, '$1=***');
  }
}

const MAX_MATERIALIZE_BYTES = 80 * 1024 * 1024; // 80 MB safety cap for in-memory copy

/**
 * Reads a File completely into an in-memory snapshot File so Android/iOS cloud-provider
 * content:// URIs (Google Drive, OneDrive, etc.) never fail with ERR_UPLOAD_FILE_CHANGED /
 * TypeError: Failed to fetch during FormData upload.
 */
export async function materializeUploadFile(file: File): Promise<File> {
  if (!file || file.size <= 0) {
    throw new Error(
      `檔案「${file?.name || '未命名'}」大小為 0（可能尚未從雲端下載完成），請先下載至本機後再上傳。`
    );
  }
  if (file.size > MAX_MATERIALIZE_BYTES) {
    await validateUploadFileReadable(file);
    return file;
  }

  let lastErr: unknown = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const buf = await file.arrayBuffer();
      if (!buf || buf.byteLength === 0) {
        throw new Error('empty_array_buffer');
      }
      return new File([buf], file.name, {
        type: file.type || 'application/octet-stream',
        lastModified: Date.now(),
      });
    } catch (err) {
      lastErr = err;
      if (attempt === 0) {
        await new Promise((r) => window.setTimeout(r, 300));
      }
    }
  }

  const reason = lastErr instanceof Error ? `（${lastErr.name}）` : '';
  throw new Error(
    `無法讀取雲端檔案「${file.name}」${reason}（可能尚未從雲端同步完成或暫存權限已失效），請重新選取檔案或先下載至本機後再上傳。`
  );
}

export async function validateUploadFileReadable(file: File): Promise<void> {
  if (!file || file.size <= 0) {
    throw new Error(
      `檔案「${file?.name || '未命名'}」大小為 0（可能尚未從雲端下載完成），請先下載至本機後再上傳。`
    );
  }
  try {
    const buf = await file.slice(0, Math.min(file.size, 64)).arrayBuffer();
    if (!buf || buf.byteLength === 0) {
      throw new Error('empty_slice');
    }
  } catch {
    throw new Error(
      `無法讀取檔案「${file.name}」（可能為 Android 雲端檔案尚未快取完成），請先下載至本機後再上傳。`
    );
  }
}

function formatEngineNetworkError(
  actionLabel: string,
  targetUrl: string,
  err: unknown,
  timeoutSec?: number,
  elapsedMs?: number
): Error {
  const masked = maskUrlForDiagnostic(targetUrl);
  const elapsedPart =
    typeof elapsedMs === 'number' ? `，耗時 ${(elapsedMs / 1000).toFixed(1)}s` : '';
  const limitPart = timeoutSec ? `限時 ${timeoutSec}s` : '';

  if (err instanceof DOMException && err.name === 'AbortError') {
    return new Error(
      `${actionLabel}逾時（${limitPart || '連線逾時'}${elapsedPart}，AbortError）｜網址：${masked}`
    );
  }
  const errName = err instanceof Error && err.name ? err.name : 'NetworkError';
  const reason = err instanceof Error && err.message ? err.message : String(err || '未知網路錯誤');
  const timing = [limitPart, elapsedPart ? elapsedPart.replace(/^，/, '') : '']
    .filter(Boolean)
    .join('／');
  return new Error(
    `${actionLabel}失敗（${errName}：${reason}${timing ? `，${timing}` : ''}）｜網址：${masked}`
  );
}

/**
 * Strict mobile / tablet / foldable device detection.
 * On mobile/tablet, 127.0.0.1 is NEVER probed — only an optional HTTPS remote tunnel URL.
 */
export function detectMobileOrTablet(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false;
  }

  const ua = navigator.userAgent || '';
  const isMobileUA =
    /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile|Tablet|Silk|Kindle|HarmonyOS/i.test(
      ua
    );

  const isIPadOSDesktopUA =
    navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1;

  const hasCoarsePointer =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches;

  const isTouchWithoutFineHover =
    typeof window.matchMedia === 'function' &&
    (navigator.maxTouchPoints || 0) > 0 &&
    !window.matchMedia('(hover: hover) and (pointer: fine)').matches;

  const isNarrowScreen = window.innerWidth < 768;

  return (
    isMobileUA ||
    isIPadOSDesktopUA ||
    hasCoarsePointer ||
    isTouchWithoutFineHover ||
    isNarrowScreen
  );
}

/**
 * Single-shot GET <baseUrl>/api/health with 2000ms timeout.
 * Silently returns null on timeout, offline, or network failure.
 */
async function checkHealthOnce(
  baseUrl: string,
  timeoutMs = 2000
): Promise<EngineHealthResponse | null> {
  const cleanUrl = normalizeBaseUrl(baseUrl);
  if (!cleanUrl) return null;

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${cleanUrl}/api/health?_t=${Date.now()}`, {
      method: 'GET',
      mode: 'cors',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Partial<EngineHealthResponse> & {
      oda_exists?: boolean;
    };
    if (!data || data.ok !== true) return null;
    return {
      ok: true,
      service: data.service,
      oda_ready: Boolean(data.oda_ready ?? data.oda_exists),
      backend_version:
        typeof data.backend_version === 'string' && data.backend_version.trim()
          ? data.backend_version.trim()
          : undefined,
      started_at:
        typeof data.started_at === 'string' && data.started_at.trim()
          ? data.started_at.trim()
          : undefined,
      gemini_model:
        typeof data.gemini_model === 'string' && data.gemini_model.trim()
          ? data.gemini_model.trim()
          : undefined,
    };
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function wakeUpEngineProbe(
  baseUrl: string,
  timeoutMs = 4500
): Promise<EngineHealthResponse | null> {
  return checkHealthOnce(baseUrl, timeoutMs);
}

/**
 * Zero-polling on-demand single-shot engine detection:
 * - Desktop: probes http://127.0.0.1:8000/api/health first; falls back to remoteEngineUrl if set.
 * - Mobile/Tablet: skips 127.0.0.1 completely; only probes remoteEngineUrl (returns offline immediately if unset).
 */
export async function probeEngineOnce(
  remoteEngineUrl?: string
): Promise<EngineConnectionInfo> {
  const isMobile = detectMobileOrTablet();
  const cleanRemote = normalizeBaseUrl(remoteEngineUrl);

  if (!isMobile) {
    const localHealth = await checkHealthOnce(LOCAL_ENGINE_BASE_URL, 2000);
    if (localHealth && localHealth.oda_ready) {
      return {
        state: 'online',
        activeUrl: LOCAL_ENGINE_BASE_URL,
        channel: 'local',
        backendVersion: localHealth.backend_version,
        startedAt: localHealth.started_at,
        geminiModel: localHealth.gemini_model,
      };
    }
  }

  if (cleanRemote) {
    let remoteHealth = await checkHealthOnce(cleanRemote, 5000);
    if (!remoteHealth) {
      await new Promise((r) => window.setTimeout(r, 600));
      remoteHealth = await checkHealthOnce(cleanRemote, 5000);
    }
    if (remoteHealth && remoteHealth.oda_ready) {
      return {
        state: 'online',
        activeUrl: cleanRemote,
        channel: 'remote',
        backendVersion: remoteHealth.backend_version,
        startedAt: remoteHealth.started_at,
        geminiModel: remoteHealth.gemini_model,
      };
    }
  }

  return {
    state: 'offline',
    activeUrl: null,
    channel: null,
  };
}

export interface ParseForViewerJobStatus {
  job_id: string;
  status: 'running' | 'completed' | 'failed';
  progress_pct: number;
  current_stage: string;
  elapsed_s: number;
  error?: string | null;
  result?: { ok: true; payload: Record<string, unknown> } | null;
}

export interface ParseForViewerParams {
  engineBaseUrl: string;
  apiSecret: string;
  scheduleFile: File | null;
  planFiles: File[];
  projectName: string;
  unitDivisor: 100 | 1000 | 1;
  onProgress?: (status: ParseForViewerJobStatus) => void;
  signal?: AbortSignal;
}

/**
 * Direct DWG/DXF upload to `<engineBaseUrl>/api/parse-for-viewer/start` + job polling
 * (falls back automatically to sync `/api/parse-for-viewer` if backend is an older version).
 * Eliminates 120s HTTP timeout on giant multi-floor DWGs while preserving 100% identical accuracy.
 */
export async function parseCadFilesForViewer(
  params: ParseForViewerParams
): Promise<{ ok: true; payload: Record<string, unknown> }> {
  const baseUrl = normalizeBaseUrl(params.engineBaseUrl);
  if (!baseUrl) {
    throw new Error('尚未設定電腦轉檔引擎網址，請先點右上角「⚙️ 設定」填入 Tailscale 電腦網址。');
  }

  const safeScheduleFile = params.scheduleFile
    ? await materializeUploadFile(params.scheduleFile)
    : null;
  const safePlanFiles: File[] = [];
  for (const pf of params.planFiles) {
    safePlanFiles.push(await materializeUploadFile(pf));
  }

  const buildFormData = () => {
    const fd = new FormData();
    if (safeScheduleFile) {
      fd.append('schedule_file', safeScheduleFile);
    }
    for (const pf of safePlanFiles) {
      fd.append('plan_files', pf);
    }
    if (params.projectName.trim()) {
      fd.append('project_name', params.projectName.trim());
    }
    fd.append('unit_divisor', String(params.unitDivisor));
    return fd;
  };

  const headers: Record<string, string> = {};
  if (params.apiSecret.trim()) {
    headers['X-API-Secret'] = params.apiSecret.trim();
  }

  // 1. Try async job starter first (/api/parse-for-viewer/start)
  const startUrl = `${baseUrl}/api/parse-for-viewer/start`;
  const uploadTimeoutMs = 90000;
  const startedAt = performance.now();
  const uploadController = new AbortController();
  const uploadTimer = window.setTimeout(() => uploadController.abort(), uploadTimeoutMs);
  const onExternalAbort = () => uploadController.abort();
  params.signal?.addEventListener('abort', onExternalAbort, { once: true });

  let startRes: Response;
  try {
    startRes = await fetch(startUrl, {
      method: 'POST',
      mode: 'cors',
      cache: 'no-store',
      headers,
      body: buildFormData(),
      signal: uploadController.signal,
    });
  } catch (err) {
    if (params.signal?.aborted) {
      throw new Error('已取消 DWG 解析等待');
    }
    throw formatEngineNetworkError(
      'DWG 上傳啟動',
      startUrl,
      err,
      uploadTimeoutMs / 1000,
      performance.now() - startedAt
    );
  } finally {
    window.clearTimeout(uploadTimer);
    params.signal?.removeEventListener('abort', onExternalAbort);
  }

  if (startRes.status === 401) {
    throw new Error(
      `API Secret 驗證失敗 (HTTP 401)｜網址：${maskUrlForDiagnostic(startUrl)}`
    );
  }

  // Backward-compatible fallback if talking to an older backend without /start
  if (startRes.status === 404) {
    const syncUrl = `${baseUrl}/api/parse-for-viewer`;
    const syncTimeoutMs = 120000;
    const syncController = new AbortController();
    const syncTimer = window.setTimeout(() => syncController.abort(), syncTimeoutMs);
    const onSyncAbort = () => syncController.abort();
    params.signal?.addEventListener('abort', onSyncAbort, { once: true });
    let res: Response;
    try {
      res = await fetch(syncUrl, {
        method: 'POST',
        mode: 'cors',
        cache: 'no-store',
        headers,
        body: buildFormData(),
        signal: syncController.signal,
      });
    } catch (err) {
      if (params.signal?.aborted) {
        throw new Error('已取消 DWG 解析等待');
      }
      throw formatEngineNetworkError(
        'DWG 上傳解析',
        syncUrl,
        err,
        syncTimeoutMs / 1000,
        performance.now() - startedAt
      );
    } finally {
      window.clearTimeout(syncTimer);
      params.signal?.removeEventListener('abort', onSyncAbort);
    }
    return handleEngineJsonResponse<{ ok: true; payload: Record<string, unknown> }>(
      res,
      '轉檔引擎解析失敗',
      syncUrl
    );
  }

  const startData = await handleEngineJsonResponse<ParseForViewerJobStatus>(
    startRes,
    '啟動 DWG 轉檔失敗',
    startUrl
  );
  params.onProgress?.(startData);
  if (startData.status === 'completed' && startData.result) {
    return startData.result;
  }
  if (startData.status === 'failed') {
    throw new Error(startData.error || '電腦 ODA 轉檔失敗');
  }

  // 2. Poll job status every 1.5s until completed/failed (no 120s ceiling)
  const pollUrl = `${baseUrl}/api/parse-for-viewer/jobs/${encodeURIComponent(startData.job_id)}`;
  while (true) {
    if (params.signal?.aborted) {
      throw new Error('已取消 DWG 解析等待');
    }
    await new Promise<void>((resolve, reject) => {
      const t = window.setTimeout(() => {
        params.signal?.removeEventListener('abort', onAbortWait);
        resolve();
      }, 1500);
      const onAbortWait = () => {
        window.clearTimeout(t);
        reject(new Error('已取消 DWG 解析等待'));
      };
      params.signal?.addEventListener('abort', onAbortWait, { once: true });
    });

    const pollController = new AbortController();
    const pollTimer = window.setTimeout(() => pollController.abort(), 15000);
    let pollRes: Response;
    try {
      pollRes = await fetch(pollUrl, {
        method: 'GET',
        mode: 'cors',
        cache: 'no-store',
        headers,
        signal: pollController.signal,
      });
    } catch {
      if (params.signal?.aborted) {
        throw new Error('已取消 DWG 解析等待');
      }
      continue;
    } finally {
      window.clearTimeout(pollTimer);
    }

    const job = await handleEngineJsonResponse<ParseForViewerJobStatus>(
      pollRes,
      '查詢 DWG 轉檔進度失敗',
      pollUrl
    );
    params.onProgress?.(job);
    if (job.status === 'completed' && job.result) {
      return job.result;
    }
    if (job.status === 'failed') {
      throw new Error(job.error || '電腦 ODA 轉檔失敗，請確認檔案未損毀');
    }
  }
}

export interface EngineQuotePdfResponse {
  ok: boolean;
  title?: string;
  text?: string;
  items?: Array<{
    name: string;
    unit?: string;
    unit_price?: number;
  }>;
}

/**
 * Calls local/remote engine `POST /api/parse-quote-pdf` for OCR fallback on scanned image PDFs.
 */
export async function parseQuotePdfViaEngine(
  engineBaseUrl: string,
  apiSecret: string,
  file: File
): Promise<EngineQuotePdfResponse> {
  const baseUrl = normalizeBaseUrl(engineBaseUrl);
  if (!baseUrl) {
    throw new Error('電腦轉檔引擎未連線，無法進行雲端／本機 PDF OCR');
  }

  const fd = new FormData();
  fd.append('file', file);

  const headers: Record<string, string> = {};
  if (apiSecret.trim()) {
    headers['X-API-Secret'] = apiSecret.trim();
  }

  const res = await fetch(`${baseUrl}/api/parse-quote-pdf`, {
    method: 'POST',
    headers,
    body: fd,
  });

  if (res.status === 401) {
    throw new Error('API Secret 驗證失敗，請確認電腦與網頁金鑰是否一致');
  }

  const text = await res.text();
  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    // ignore non-json
  }

  if (!res.ok) {
    const detail =
      (json && (json.detail || json.error || json.message)) ||
      `本機 OCR 引擎回應錯誤 (HTTP ${res.status})`;
    throw new Error(String(detail));
  }

  return (json || { ok: false }) as unknown as EngineQuotePdfResponse;
}

export interface VectorPdfGroup {
  groupId: string;
  label: string;
  layerName: string;
  colorHex: string;
  isDashed: boolean;
  strokeWidth: number;
  isFilled: boolean;
  segmentCount: number;
  avgLength: number;
  warning: string | null;
  /** flat [x1,y1,x2,y2,...] in PDF points, Y-up */
  lines: number[];
}

export interface VectorPdfResult {
  ok: boolean;
  pageCount: number;
  page: number;
  width: number;
  height: number;
  bbox: [number, number, number, number];
  hasLayers: boolean;
  pdfLayers: string[];
  totalSegments: number;
  warnings: string[];
  groups: VectorPdfGroup[];
}

/** Calls engine `POST /api/parse-vector-pdf` (PyMuPDF vector extraction). */
export async function parseVectorPdfViaEngine(
  engineBaseUrl: string,
  apiSecret: string,
  file: File,
  page = 1
): Promise<VectorPdfResult> {
  const baseUrl = normalizeBaseUrl(engineBaseUrl);
  if (!baseUrl) {
    throw new Error('尚未設定電腦轉檔引擎網址，請先於右上角「⚙️ 設定」確認連線。');
  }
  const safeFile = await materializeUploadFile(file);

  const fd = new FormData();
  fd.append('file', safeFile);
  fd.append('page', String(page));
  const headers: Record<string, string> = {};
  if (apiSecret.trim()) headers['X-API-Secret'] = apiSecret.trim();

  const targetUrl = `${baseUrl}/api/parse-vector-pdf`;
  const timeoutMs = 90000;
  const startedAt = performance.now();
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  let res: Response;
  try {
    res = await fetch(targetUrl, {
      method: 'POST',
      mode: 'cors',
      cache: 'no-store',
      headers,
      body: fd,
      signal: controller.signal,
    });
  } catch (err) {
    throw formatEngineNetworkError(
      '向量 PDF 解析',
      targetUrl,
      err,
      timeoutMs / 1000,
      performance.now() - startedAt
    );
  } finally {
    window.clearTimeout(timer);
  }

  if (res.status === 401) {
    throw new Error(
      `API Secret 驗證失敗 (HTTP 401)｜網址：${maskUrlForDiagnostic(targetUrl)}`
    );
  }
  const text = await res.text();
  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    // ignore non-json
  }
  if (!res.ok) {
    const detail =
      (json && (json.detail || json.error || json.message)) ||
      (res.status === 404
        ? '電腦引擎尚未更新（找不到向量 PDF 功能），請重啟電腦端引擎'
        : `向量 PDF 解析失敗 (HTTP ${res.status})`);
    const elapsed = ((performance.now() - startedAt) / 1000).toFixed(1);
    throw new Error(
      `${String(detail)} (HTTP ${res.status}，耗時 ${elapsed}s)｜網址：${maskUrlForDiagnostic(targetUrl)}`
    );
  }
  return json as unknown as VectorPdfResult;
}

/**
 * Calls engine `POST /api/audit/category-check` with X-API-Secret header.
 * Never touches Gemini API keys directly from the frontend.
 */
export async function runCategoryAuditViaEngine(
  engineBaseUrl: string,
  apiSecret: string,
  payload: CategoryCheckRequest
): Promise<CategoryCheckResponse> {
  const baseUrl = normalizeBaseUrl(engineBaseUrl);
  if (!baseUrl) {
    throw new Error(
      '尚未設定電腦轉檔引擎網址，請先點右上角「⚙️ 設定」填入 Tailscale 電腦網址，或確認本機引擎已啟動。'
    );
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (apiSecret.trim()) {
    headers['X-API-Secret'] = apiSecret.trim();
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 90000);

  const targetUrl = `${baseUrl}/api/audit/category-check`;
  let res: Response;
  try {
    res = await fetch(targetUrl, {
      method: 'POST',
      mode: 'cors',
      cache: 'no-store',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } catch (err) {
    throw formatEngineNetworkError('AI 健檢', targetUrl, err, 90);
  } finally {
    window.clearTimeout(timer);
  }

  if (res.status === 401) {
    throw new Error('API Secret 驗證失敗，請確認網頁「⚙️ 設定」與電腦端金鑰是否一致。');
  }

  const text = await res.text();
  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    // ignore non-json
  }

  if (!res.ok) {
    const detail =
      (json && (json.detail || json.error || json.message)) ||
      (res.status === 404
        ? '電腦端引擎尚未包含 AI 健檢端點 (/api/audit/category-check)，請更新並重啟後端引擎。'
        : `AI 健檢執行失敗 (HTTP ${res.status})`);
    throw new Error(String(detail));
  }

  return json as unknown as CategoryCheckResponse;
}

async function handleEngineJsonResponse<T>(
  res: Response,
  fallbackErrPrefix: string,
  targetUrl?: string
): Promise<T> {
  if (res.status === 401) {
    throw new Error('API Secret 驗證失敗，請確認網頁「⚙️ 設定」與電腦端金鑰是否一致。');
  }
  const text = await res.text();
  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    // ignore non-json
  }
  if (!res.ok) {
    const rawDetail = json && (json.detail || json.error || json.message);
    const detail = rawDetail
      ? `${String(rawDetail)} (HTTP ${res.status})`
      : res.status === 404
        ? `電腦端引擎尚未包含門窗表 PDF / 尺寸核對端點 (HTTP 404)${targetUrl ? `｜${targetUrl}` : ''}`
        : `${fallbackErrPrefix} (HTTP ${res.status})${targetUrl ? `｜${targetUrl}` : ''}`;
    throw new Error(detail);
  }
  return json as unknown as T;
}

/**
 * POST /api/assets/door-window-pdf
 * Upload / merge / page-extract Door/Window Schedule PDFs per project ($0 Gemini cost).
 */
export async function uploadDoorWindowPdfViaEngine(
  engineBaseUrl: string,
  apiSecret: string,
  params: {
    projectName: string;
    files: File[];
    selectedPages?: string;
    append?: boolean;
  }
): Promise<DoorWindowPdfStatus> {
  const baseUrl = normalizeBaseUrl(engineBaseUrl);
  if (!baseUrl) {
    throw new Error('尚未設定電腦轉檔引擎網址，請先於右上角「⚙️ 設定」確認連線。');
  }
  if (!params.projectName.trim()) {
    throw new Error('請先選擇或建立一個案場名稱。');
  }
  if (params.files.length === 0) {
    throw new Error('請先選擇至少一份門窗表 PDF 檔案。');
  }

  const safeFiles: File[] = [];
  for (const f of params.files) {
    safeFiles.push(await materializeUploadFile(f));
  }

  const fd = new FormData();
  fd.append('project_name', params.projectName.trim());
  for (const f of safeFiles) {
    fd.append('files', f);
  }
  if (params.selectedPages && params.selectedPages.trim()) {
    fd.append('selected_pages', params.selectedPages.trim());
  }
  fd.append('append', params.append ? 'true' : 'false');

  const headers: Record<string, string> = {};
  if (apiSecret.trim()) headers['X-API-Secret'] = apiSecret.trim();

  const targetUrl = `${baseUrl}/api/assets/door-window-pdf`;
  const timeoutMs = 90000;
  const startedAt = performance.now();
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  let res: Response;
  try {
    res = await fetch(targetUrl, {
      method: 'POST',
      mode: 'cors',
      cache: 'no-store',
      headers,
      body: fd,
      signal: controller.signal,
    });
  } catch (err) {
    throw formatEngineNetworkError(
      '門窗表 PDF 上傳',
      targetUrl,
      err,
      timeoutMs / 1000,
      performance.now() - startedAt
    );
  } finally {
    window.clearTimeout(timer);
  }

  return handleEngineJsonResponse<DoorWindowPdfStatus>(res, '門窗表 PDF 上傳失敗', targetUrl);
}

/**
 * GET /api/assets/door-window-pdf/status
 */
export async function getDoorWindowPdfStatusViaEngine(
  engineBaseUrl: string,
  apiSecret: string,
  projectName: string
): Promise<DoorWindowPdfStatus> {
  const baseUrl = normalizeBaseUrl(engineBaseUrl);
  if (!baseUrl) {
    throw new Error('尚未設定電腦轉檔引擎網址，請先於右上角「⚙️ 設定」確認連線。');
  }
  if (!projectName.trim()) {
    throw new Error('請先選擇或建立一個案場名稱。');
  }

  const headers: Record<string, string> = {};
  if (apiSecret.trim()) headers['X-API-Secret'] = apiSecret.trim();

  const targetUrl = `${baseUrl}/api/assets/door-window-pdf/status?project_name=${encodeURIComponent(projectName.trim())}`;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 15000);
  let res: Response;
  try {
    res = await fetch(targetUrl, {
      method: 'GET',
      mode: 'cors',
      cache: 'no-store',
      headers,
      signal: controller.signal,
    });
  } catch (err) {
    throw formatEngineNetworkError('查詢門窗表 PDF 狀態', targetUrl, err, 15);
  } finally {
    window.clearTimeout(timer);
  }

  return handleEngineJsonResponse<DoorWindowPdfStatus>(res, '查詢門窗表 PDF 狀態失敗', targetUrl);
}

/**
 * DELETE /api/assets/door-window-pdf?keep_cache=...
 */
export async function deleteDoorWindowPdfViaEngine(
  engineBaseUrl: string,
  apiSecret: string,
  projectName: string,
  keepCache: boolean
): Promise<DoorWindowPdfStatus> {
  const baseUrl = normalizeBaseUrl(engineBaseUrl);
  if (!baseUrl) {
    throw new Error('尚未設定電腦轉檔引擎網址，請先於右上角「⚙️ 設定」確認連線。');
  }

  const headers: Record<string, string> = {};
  if (apiSecret.trim()) headers['X-API-Secret'] = apiSecret.trim();

  const targetUrl = `${baseUrl}/api/assets/door-window-pdf?project_name=${encodeURIComponent(
    projectName.trim()
  )}&keep_cache=${keepCache ? 'true' : 'false'}`;
  let res: Response;
  try {
    res = await fetch(targetUrl, {
      method: 'DELETE',
      mode: 'cors',
      cache: 'no-store',
      headers,
    });
  } catch (err) {
    throw formatEngineNetworkError('清除門窗表 PDF', targetUrl, err);
  }

  return handleEngineJsonResponse<DoorWindowPdfStatus>(res, '清除門窗表 PDF 失敗', targetUrl);
}

/**
 * POST /api/audit/dimension-check
 */
export async function runDimensionAuditViaEngine(
  engineBaseUrl: string,
  apiSecret: string,
  payload: DimensionCheckRequest
): Promise<DimensionCheckResponse> {
  const baseUrl = normalizeBaseUrl(engineBaseUrl);
  if (!baseUrl) {
    throw new Error(
      '尚未設定電腦轉檔引擎網址，請先點右上角「⚙️ 設定」填入 Tailscale 電腦網址，或確認本機引擎已啟動。'
    );
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (apiSecret.trim()) headers['X-API-Secret'] = apiSecret.trim();

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 180000);

  const targetUrl = `${baseUrl}/api/audit/dimension-check`;
  let res: Response;
  try {
    res = await fetch(targetUrl, {
      method: 'POST',
      mode: 'cors',
      cache: 'no-store',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } catch (err) {
    throw formatEngineNetworkError('門窗尺寸核對', targetUrl, err, 180);
  } finally {
    window.clearTimeout(timer);
  }

  return handleEngineJsonResponse<DimensionCheckResponse>(res, '門窗尺寸核對失敗', targetUrl);
}

/**
 * POST /api/audit/dimension-check/start
 * Starts an asynchronous background dimension extraction & audit job and returns job_id immediately.
 */
export async function startDimensionAuditViaEngine(
  engineBaseUrl: string,
  apiSecret: string,
  payload: DimensionCheckRequest
): Promise<DimensionAuditJobStatus> {
  const baseUrl = normalizeBaseUrl(engineBaseUrl);
  if (!baseUrl) {
    throw new Error(
      '尚未設定電腦轉檔引擎網址，請先點右上角「⚙️ 設定」填入 Tailscale 電腦網址，或確認本機引擎已啟動。'
    );
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (apiSecret.trim()) headers['X-API-Secret'] = apiSecret.trim();

  const targetUrl = `${baseUrl}/api/audit/dimension-check/start`;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 45000);
  let res: Response;
  try {
    res = await fetch(targetUrl, {
      method: 'POST',
      mode: 'cors',
      cache: 'no-store',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } catch (err) {
    throw formatEngineNetworkError('啟動門窗尺寸核對', targetUrl, err, 45);
  } finally {
    window.clearTimeout(timer);
  }

  return handleEngineJsonResponse<DimensionAuditJobStatus>(res, '啟動門窗尺寸核對失敗', targetUrl);
}

/**
 * GET /api/audit/dimension-check/jobs/{job_id}
 */
export async function getDimensionAuditJobStatusViaEngine(
  engineBaseUrl: string,
  apiSecret: string,
  jobId: string
): Promise<DimensionAuditJobStatus> {
  const baseUrl = normalizeBaseUrl(engineBaseUrl);
  if (!baseUrl) {
    throw new Error('尚未設定電腦轉檔引擎網址，請先於右上角「⚙️ 設定」確認連線。');
  }

  const headers: Record<string, string> = {};
  if (apiSecret.trim()) headers['X-API-Secret'] = apiSecret.trim();

  const targetUrl = `${baseUrl}/api/audit/dimension-check/jobs/${encodeURIComponent(jobId)}`;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 20000);
  let res: Response;
  try {
    res = await fetch(targetUrl, {
      method: 'GET',
      mode: 'cors',
      cache: 'no-store',
      headers,
      signal: controller.signal,
    });
  } catch (err) {
    throw formatEngineNetworkError('查詢門窗尺寸核對進度', targetUrl, err, 20);
  } finally {
    window.clearTimeout(timer);
  }

  return handleEngineJsonResponse<DimensionAuditJobStatus>(res, '查詢門窗尺寸核對進度失敗', targetUrl);
}

export interface PreReviewBundleMeta {
  project_id: string;
  project_name: string;
  project_key: string;
  generated_at: string;
  bundle_dir: string;
  summary_path: string;
  contact_sheets: string[];
  floor_images: Array<{
    floor_id: string;
    floor_name: string;
    path: string;
    zoom_path?: string | null;
  }>;
  floor_count: number;
  pdf_schedule?: {
    has_pdf: boolean;
    total_pages: number;
    page_image_count: number;
    has_cached_dimensions?: boolean;
    cached_code_count?: number;
  };
  has_cad_text_hints?: boolean;
  has_adjustments: boolean;
  adjustments_hash?: string | null;
  adjustments_generated_at?: string | null;
  adjustments_mtime?: string | null;
}

export interface ReviewMemoryRule {
  id: string;
  scope: 'global' | 'template';
  template_id?: string | null;
  action: string;
  item_scope: string;
  code?: string | null;
  field: string;
  ai_value?: unknown;
  user_value?: unknown;
  note?: string;
  project_name?: string;
  created_at: string;
}

export interface ReviewMemoryResponse {
  ok: boolean;
  global_rules: ReviewMemoryRule[];
  template_rules: Record<string, ReviewMemoryRule[]>;
}

export interface PreReviewGenerateJobStatus {
  job_id: string;
  status: 'running' | 'completed' | 'failed';
  progress_pct: number;
  current_stage: string;
  elapsed_s: number;
  error?: string | null;
  result?: { ok: boolean; bundle: PreReviewBundleMeta } | null;
}

export async function generatePreReviewBundleViaEngine(
  engineBaseUrl: string,
  apiSecret: string,
  projectId: string,
  workspaceData: unknown,
  floorIds?: string[],
  onProgress?: (status: PreReviewGenerateJobStatus) => void
): Promise<{ ok: boolean; bundle: PreReviewBundleMeta }> {
  const baseUrl = normalizeBaseUrl(engineBaseUrl);
  if (!baseUrl) {
    throw new Error('尚未設定電腦轉檔引擎網址，請先於右上角「⚙️ 設定」確認連線。');
  }
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (apiSecret.trim()) headers['X-API-Secret'] = apiSecret.trim();

  const bodyJson = JSON.stringify({
    project_id: projectId,
    workspace_data: workspaceData,
    ...(floorIds && floorIds.length > 0 ? { floor_ids: floorIds } : {}),
  });

  // 1. Try async job starter first (/api/pre-review/generate/start) to avoid 120s timeout on large projects
  const startUrl = `${baseUrl}/api/pre-review/generate/start`;
  const startController = new AbortController();
  const startTimer = window.setTimeout(() => startController.abort(), 60000);
  let startRes: Response;
  try {
    startRes = await fetch(startUrl, {
      method: 'POST',
      mode: 'cors',
      cache: 'no-store',
      headers,
      body: bodyJson,
      signal: startController.signal,
    });
  } catch (err) {
    throw formatEngineNetworkError('啟動 AI 預審包背景任務', startUrl, err, 60);
  } finally {
    window.clearTimeout(startTimer);
  }

  if (startRes.status === 401) {
    throw new Error(
      `API Secret 驗證失敗 (HTTP 401)｜網址：${maskUrlForDiagnostic(startUrl)}`
    );
  }

  // Backward-compatible fallback if talking to an older backend without /generate/start
  if (startRes.status === 404) {
    const targetUrl = `${baseUrl}/api/pre-review/generate`;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 120000);
    let res: Response;
    try {
      res = await fetch(targetUrl, {
        method: 'POST',
        mode: 'cors',
        cache: 'no-store',
        headers,
        body: bodyJson,
        signal: controller.signal,
      });
    } catch (err) {
      throw formatEngineNetworkError('產生 AI 預審包', targetUrl, err, 120);
    } finally {
      window.clearTimeout(timer);
    }
    return handleEngineJsonResponse(res, '產生 AI 預審包失敗', targetUrl);
  }

  const startData = await handleEngineJsonResponse<PreReviewGenerateJobStatus>(
    startRes,
    '啟動 AI 預審包失敗',
    startUrl
  );
  onProgress?.(startData);
  if (startData.status === 'completed' && startData.result) {
    return startData.result;
  }
  if (startData.status === 'failed') {
    throw new Error(startData.error || '產生 AI 預審包失敗');
  }

  // 2. Poll job status every 1.5s until completed/failed (no 120s timeout ceiling)
  const pollUrl = `${baseUrl}/api/pre-review/generate/jobs/${encodeURIComponent(startData.job_id)}`;
  let consecutiveErrors = 0;
  while (true) {
    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, 1500);
    });

    const pollController = new AbortController();
    const pollTimer = window.setTimeout(() => pollController.abort(), 20000);
    let pollRes: Response;
    try {
      pollRes = await fetch(pollUrl, {
        method: 'GET',
        mode: 'cors',
        cache: 'no-store',
        headers,
        signal: pollController.signal,
      });
      consecutiveErrors = 0;
    } catch (err) {
      consecutiveErrors += 1;
      if (consecutiveErrors >= 10) {
        throw formatEngineNetworkError('查詢 AI 預審包進度', pollUrl, err, 20);
      }
      continue;
    } finally {
      window.clearTimeout(pollTimer);
    }

    const job = await handleEngineJsonResponse<PreReviewGenerateJobStatus>(
      pollRes,
      '查詢 AI 預審包進度失敗',
      pollUrl
    );
    onProgress?.(job);
    if (job.status === 'completed' && job.result) {
      return job.result;
    }
    if (job.status === 'failed') {
      throw new Error(job.error || '產生 AI 預審包失敗');
    }
  }
}

export async function getPreReviewStatusViaEngine(
  engineBaseUrl: string,
  apiSecret: string,
  projectId: string
): Promise<{ ok: boolean; bundle: PreReviewBundleMeta; adjustments: unknown | null }> {
  const baseUrl = normalizeBaseUrl(engineBaseUrl);
  if (!baseUrl) {
    throw new Error('尚未設定電腦轉檔引擎網址，請先於右上角「⚙️ 設定」確認連線。');
  }
  const headers: Record<string, string> = {};
  if (apiSecret.trim()) headers['X-API-Secret'] = apiSecret.trim();

  const targetUrl = `${baseUrl}/api/pre-review/${encodeURIComponent(projectId)}`;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 20000);
  let res: Response;
  try {
    res = await fetch(targetUrl, {
      method: 'GET',
      mode: 'cors',
      cache: 'no-store',
      headers,
      signal: controller.signal,
    });
  } catch (err) {
    throw formatEngineNetworkError('查詢 AI 預審狀態', targetUrl, err, 20);
  } finally {
    window.clearTimeout(timer);
  }
  return handleEngineJsonResponse(res, '查詢 AI 預審狀態失敗', targetUrl);
}

export async function applyPreReviewViaEngine(
  engineBaseUrl: string,
  apiSecret: string,
  projectId: string,
  workspaceData: unknown
): Promise<{ ok: boolean; workspace_data: unknown; report: unknown }> {
  const baseUrl = normalizeBaseUrl(engineBaseUrl);
  if (!baseUrl) {
    throw new Error('尚未設定電腦轉檔引擎網址，請先於右上角「⚙️ 設定」確認連線。');
  }
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (apiSecret.trim()) headers['X-API-Secret'] = apiSecret.trim();

  const targetUrl = `${baseUrl}/api/pre-review/${encodeURIComponent(projectId)}/apply`;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 120000);
  let res: Response;
  try {
    res = await fetch(targetUrl, {
      method: 'POST',
      mode: 'cors',
      cache: 'no-store',
      headers,
      body: JSON.stringify({ workspace_data: workspaceData }),
      signal: controller.signal,
    });
  } catch (err) {
    throw formatEngineNetworkError('套用 AI 預審結果', targetUrl, err, 120);
  } finally {
    window.clearTimeout(timer);
  }
  return handleEngineJsonResponse(res, '套用 AI 預審結果失敗', targetUrl);
}

export async function getPreReviewMemoryViaEngine(
  engineBaseUrl: string,
  apiSecret: string,
  templateId?: string | null
): Promise<ReviewMemoryResponse> {
  const baseUrl = normalizeBaseUrl(engineBaseUrl);
  if (!baseUrl) {
    throw new Error('尚未設定電腦轉檔引擎網址。');
  }
  const headers: Record<string, string> = {};
  if (apiSecret.trim()) headers['X-API-Secret'] = apiSecret.trim();

  const qs = templateId && templateId.trim() ? `?template_id=${encodeURIComponent(templateId.trim())}` : '';
  const targetUrl = `${baseUrl}/api/pre-review/memory${qs}`;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 15000);
  let res: Response;
  try {
    res = await fetch(targetUrl, {
      method: 'GET',
      mode: 'cors',
      cache: 'no-store',
      headers,
      signal: controller.signal,
    });
  } catch (err) {
    throw formatEngineNetworkError('讀取 AI 習慣記憶庫', targetUrl, err, 15);
  } finally {
    window.clearTimeout(timer);
  }
  return handleEngineJsonResponse<ReviewMemoryResponse>(res, '讀取 AI 習慣記憶庫失敗', targetUrl);
}

export async function recordPreReviewFeedbackViaEngine(
  engineBaseUrl: string,
  apiSecret: string,
  payload: {
    scope: 'global' | 'template';
    template_id?: string | null;
    action: string;
    item_scope: string;
    code?: string | null;
    field: string;
    ai_value?: unknown;
    user_value?: unknown;
    note?: string;
    project_name?: string;
  }
): Promise<{ ok: boolean; rule: ReviewMemoryRule }> {
  const baseUrl = normalizeBaseUrl(engineBaseUrl);
  if (!baseUrl) {
    throw new Error('尚未設定電腦轉檔引擎網址。');
  }
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (apiSecret.trim()) headers['X-API-Secret'] = apiSecret.trim();

  const targetUrl = `${baseUrl}/api/pre-review/feedback`;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 15000);
  let res: Response;
  try {
    res = await fetch(targetUrl, {
      method: 'POST',
      mode: 'cors',
      cache: 'no-store',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } catch (err) {
    throw formatEngineNetworkError('寫入 AI 習慣記憶', targetUrl, err, 15);
  } finally {
    window.clearTimeout(timer);
  }
  return handleEngineJsonResponse(res, '寫入 AI 習慣記憶失敗', targetUrl);
}

export async function deletePreReviewMemoryViaEngine(
  engineBaseUrl: string,
  apiSecret: string,
  ruleId: string
): Promise<{ ok: boolean; deleted_id: string }> {
  const baseUrl = normalizeBaseUrl(engineBaseUrl);
  if (!baseUrl) {
    throw new Error('尚未設定電腦轉檔引擎網址。');
  }
  const headers: Record<string, string> = {};
  if (apiSecret.trim()) headers['X-API-Secret'] = apiSecret.trim();

  const targetUrl = `${baseUrl}/api/pre-review/memory/${encodeURIComponent(ruleId)}`;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 15000);
  let res: Response;
  try {
    res = await fetch(targetUrl, {
      method: 'DELETE',
      mode: 'cors',
      cache: 'no-store',
      headers,
      signal: controller.signal,
    });
  } catch (err) {
    throw formatEngineNetworkError('刪除 AI 習慣記憶', targetUrl, err, 15);
  } finally {
    window.clearTimeout(timer);
  }
  return handleEngineJsonResponse(res, '刪除 AI 習慣記憶失敗', targetUrl);
}

/**
 * Fetches a pre-rendered door/window PDF schedule page PNG from the local/remote engine
 * and returns an Object URL (caller must revoke when done).
 */
export async function fetchPreReviewPdfPageBlobUrl(
  engineBaseUrl: string,
  apiSecret: string,
  projectId: string,
  page: number
): Promise<string> {
  const baseUrl = normalizeBaseUrl(engineBaseUrl);
  if (!baseUrl) {
    throw new Error('尚未設定電腦轉檔引擎網址，無法載入門窗詳圖預覽。');
  }
  const headers: Record<string, string> = {};
  if (apiSecret.trim()) headers['X-API-Secret'] = apiSecret.trim();

  const targetUrl = `${baseUrl}/api/pre-review/${encodeURIComponent(projectId)}/pdf-page/${page}`;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 20000);
  let res: Response;
  try {
    res = await fetch(targetUrl, {
      method: 'GET',
      mode: 'cors',
      cache: 'no-store',
      headers,
      signal: controller.signal,
    });
  } catch (err) {
    throw formatEngineNetworkError(`載入門窗詳圖第 ${page} 頁`, targetUrl, err, 20);
  } finally {
    window.clearTimeout(timer);
  }

  if (res.status === 401) {
    throw new Error('API Secret 驗證失敗，無法載入門窗詳圖預覽。');
  }
  if (!res.ok) {
    throw new Error(`載入門窗詳圖第 ${page} 頁失敗 (HTTP ${res.status})`);
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}
