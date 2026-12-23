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

export interface ParseForViewerParams {
  engineBaseUrl: string;
  apiSecret: string;
  scheduleFile: File | null;
  planFiles: File[];
  projectName: string;
  unitDivisor: 100 | 1000 | 1;
}

/**
 * Direct DWG/DXF upload to `<engineBaseUrl>/api/parse-for-viewer` with `X-API-Secret` header.
 */
export async function parseCadFilesForViewer(
  params: ParseForViewerParams
): Promise<{ ok: true; payload: Record<string, unknown> }> {
  const baseUrl = normalizeBaseUrl(params.engineBaseUrl);
  if (!baseUrl) {
    throw new Error('尚未設定電腦轉檔引擎網址，請先點右上角「⚙️ 設定」填入 Tailscale 電腦網址。');
  }

  if (params.scheduleFile) {
    await validateUploadFileReadable(params.scheduleFile);
  }
  for (const pf of params.planFiles) {
    await validateUploadFileReadable(pf);
  }

  const fd = new FormData();
  if (params.scheduleFile) {
    fd.append('schedule_file', params.scheduleFile);
  }
  for (const pf of params.planFiles) {
    fd.append('plan_files', pf);
  }
  if (params.projectName.trim()) {
    fd.append('project_name', params.projectName.trim());
  }
  fd.append('unit_divisor', String(params.unitDivisor));

  const headers: Record<string, string> = {};
  if (params.apiSecret.trim()) {
    headers['X-API-Secret'] = params.apiSecret.trim();
  }

  const targetUrl = `${baseUrl}/api/parse-for-viewer`;
  const timeoutMs = 120000;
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
      'DWG 上傳解析',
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
    // non-json response
  }

  if (!res.ok) {
    const detail =
      (json && (json.detail || json.error || json.message)) ||
      `轉檔引擎解析失敗 (HTTP ${res.status})`;
    const elapsed = ((performance.now() - startedAt) / 1000).toFixed(1);
    throw new Error(
      `${String(detail)} (HTTP ${res.status}，耗時 ${elapsed}s)｜網址：${maskUrlForDiagnostic(targetUrl)}`
    );
  }

  if (!json || json.ok !== true || !json.payload || typeof json.payload !== 'object') {
    throw new Error('電腦轉檔引擎回傳格式異常，缺少 payload 欄位');
  }

  return {
    ok: true,
    payload: json.payload as Record<string, unknown>,
  };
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
  await validateUploadFileReadable(file);

  const fd = new FormData();
  fd.append('file', file);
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

  for (const f of params.files) {
    await validateUploadFileReadable(f);
  }

  const fd = new FormData();
  fd.append('project_name', params.projectName.trim());
  for (const f of params.files) {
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

export interface ParsedPdfPlanPage {
  pageNumber: number;
  sourceFile: string;
  floorTitle: string;
  rawTitle: string;
  hasTextLayer: boolean;
  bounds?: { minX: number; minY: number; maxX: number; maxY: number };
  yUp?: boolean;
  walls?: unknown[];
  cadLayers?: unknown[];
  markers?: unknown[];
  spaces?: unknown[];
  bathrooms?: unknown[];
  zones?: unknown[];
  unitMarkers?: unknown[];
  rawPage: Record<string, unknown>;
}

export interface ParsePdfPlansResponse {
  ok: boolean;
  sourceFile: string;
  totalPages: number;
  pages: ParsedPdfPlanPage[];
  scheduleDict?: Record<string, unknown>;
  payload?: Record<string, unknown>;
}

export function normalizePdfSourceName(fileName: string): string {
  return (fileName || '').replace(/\.pdf$/i, '').trim();
}

export function resolvePdfPageFloorName(
  rawTitle: string,
  sourceFile: string,
  pageNumber: number
): string {
  const cleaned = (rawTitle || '').trim();
  const isGenericPlaceholder =
    !cleaned ||
    /^(未命名(樓層)?(\s*#?\d+)?|untitled(\s*\d+)?|page\s*\d+|p\s*\d+)$/i.test(cleaned);
  if (!isGenericPlaceholder) {
    return cleaned;
  }
  const base = normalizePdfSourceName(sourceFile) || '平面圖';
  return `${base}-P${pageNumber}`;
}

function normalizeParsedPdfPageItem(
  raw: Record<string, unknown>,
  fallbackSourceFile: string,
  fallbackPageNum: number
): ParsedPdfPlanPage {
  const pageNumRaw = Number(raw.page ?? raw.page_number ?? raw.pageNumber ?? fallbackPageNum);
  const pageNumber = Number.isFinite(pageNumRaw) && pageNumRaw > 0 ? Math.floor(pageNumRaw) : fallbackPageNum;
  const sourceFile =
    typeof raw.source_file === 'string' && raw.source_file.trim()
      ? raw.source_file.trim()
      : typeof raw.sourceFile === 'string' && raw.sourceFile.trim()
        ? raw.sourceFile.trim()
        : fallbackSourceFile;
  const rawTitleVal =
    raw.floor_title ?? raw.floorTitle ?? raw.frame_title ?? raw.floor_label ?? raw.title ?? raw.name ?? '';
  const rawTitle = typeof rawTitleVal === 'string' ? rawTitleVal.trim() : '';
  const hasTextRaw = raw.hasTextLayer ?? raw.has_text_layer;
  const hasTextLayer = typeof hasTextRaw === 'boolean' ? hasTextRaw : true;

  const rawBounds =
    raw.bounds && typeof raw.bounds === 'object' && !Array.isArray(raw.bounds)
      ? (raw.bounds as Record<string, unknown>)
      : null;
  const bounds =
    rawBounds &&
    Number.isFinite(Number(rawBounds.minX)) &&
    Number.isFinite(Number(rawBounds.minY)) &&
    Number.isFinite(Number(rawBounds.maxX)) &&
    Number.isFinite(Number(rawBounds.maxY))
      ? {
          minX: Number(rawBounds.minX),
          minY: Number(rawBounds.minY),
          maxX: Number(rawBounds.maxX),
          maxY: Number(rawBounds.maxY),
        }
      : undefined;

  return {
    pageNumber,
    sourceFile,
    floorTitle: resolvePdfPageFloorName(rawTitle, sourceFile, pageNumber),
    rawTitle,
    hasTextLayer,
    bounds,
    yUp: raw.y_up !== undefined ? Boolean(raw.y_up) : raw.yUp !== undefined ? Boolean(raw.yUp) : undefined,
    walls: Array.isArray(raw.walls) ? raw.walls : Array.isArray(raw.wall_segments) ? raw.wall_segments : undefined,
    cadLayers: Array.isArray(raw.cadLayers)
      ? raw.cadLayers
      : Array.isArray(raw.cad_layers)
        ? raw.cad_layers
        : undefined,
    markers: Array.isArray(raw.markers) ? raw.markers : Array.isArray(raw.doors) ? raw.doors : undefined,
    spaces: Array.isArray(raw.spaces) ? raw.spaces : undefined,
    bathrooms: Array.isArray(raw.bathrooms) ? raw.bathrooms : undefined,
    zones: Array.isArray(raw.zones) ? raw.zones : undefined,
    unitMarkers: Array.isArray(raw.unit_markers)
      ? raw.unit_markers
      : Array.isArray(raw.unitMarkers)
        ? raw.unitMarkers
        : undefined,
    rawPage: raw,
  };
}

/**
 * POST /api/parse-pdf-plans
 * Parses a multi-page vector PDF into per-page FloorPlanData structures (zero 2-point alignment needed).
 */
export async function parsePdfPlansViaEngine(
  engineBaseUrl: string,
  apiSecret: string,
  file: File,
  projectName?: string,
  timeoutMs = 180000
): Promise<ParsePdfPlansResponse> {
  const baseUrl = normalizeBaseUrl(engineBaseUrl);
  if (!baseUrl) {
    throw new Error(
      '尚未設定電腦轉檔引擎網址，請先點右上角「⚙️ 設定」填入 Tailscale 電腦網址，或確認本機引擎已啟動。'
    );
  }

  await validateUploadFileReadable(file);

  const sendRequest = async (fieldName: 'file' | 'files') => {
    const fd = new FormData();
    fd.append(fieldName, file);
    if (projectName && projectName.trim()) {
      fd.append('project_name', projectName.trim());
    }

    const headers: Record<string, string> = {};
    if (apiSecret.trim()) {
      headers['X-API-Secret'] = apiSecret.trim();
    }

    const targetUrl = `${baseUrl}/api/parse-pdf-plans`;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);
    const startedAt = performance.now();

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
        '解析多頁向量 PDF 平面圖',
        targetUrl,
        err,
        Math.round(timeoutMs / 1000),
        performance.now() - startedAt
      );
    } finally {
      window.clearTimeout(timer);
    }
    return { res, targetUrl, startedAt };
  };

  let { res, targetUrl, startedAt } = await sendRequest('file');
  let text = await res.text();
  if (res.status === 422 && /files/i.test(text)) {
    ({ res, targetUrl, startedAt } = await sendRequest('files'));
    text = await res.text();
  }

  if (res.status === 401) {
    throw new Error(`API Secret 驗證失敗 (HTTP 401)｜網址：${maskUrlForDiagnostic(targetUrl)}`);
  }

  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    // non-json response
  }

  if (!res.ok) {
    const detail =
      (json && (json.detail || json.error || json.message)) ||
      `多頁 PDF 平面圖解析失敗 (HTTP ${res.status})`;
    const elapsed = ((performance.now() - startedAt) / 1000).toFixed(1);
    throw new Error(
      `${String(detail)} (HTTP ${res.status}，耗時 ${elapsed}s)｜網址：${maskUrlForDiagnostic(targetUrl)}`
    );
  }

  if (!json) {
    throw new Error('電腦轉檔引擎回傳非 JSON 格式，無法解析多頁 PDF');
  }

  const nestedData =
    json.data && typeof json.data === 'object' && !Array.isArray(json.data)
      ? (json.data as Record<string, unknown>)
      : null;
  const payloadObj =
    json.payload && typeof json.payload === 'object' && !Array.isArray(json.payload)
      ? (json.payload as Record<string, unknown>)
      : undefined;

  let rawList: unknown[] = [];
  if (Array.isArray(json.pages)) rawList = json.pages;
  else if (Array.isArray(json.floors)) rawList = json.floors;
  else if (nestedData && Array.isArray(nestedData.pages)) rawList = nestedData.pages;
  else if (nestedData && Array.isArray(nestedData.floors)) rawList = nestedData.floors;
  else if (payloadObj) {
    const ws =
      payloadObj.workspace_state && typeof payloadObj.workspace_state === 'object'
        ? (payloadObj.workspace_state as Record<string, unknown>)
        : payloadObj;
    const collected: unknown[] = [];
    if (ws.standard_floor && typeof ws.standard_floor === 'object') {
      collected.push(ws.standard_floor);
    }
    if (Array.isArray(ws.non_standard_floors)) {
      collected.push(...ws.non_standard_floors);
    }
    if (collected.length === 0 && Array.isArray(ws.floors)) {
      collected.push(...ws.floors);
    }
    rawList = collected;
  }

  const sourceFileName =
    typeof json.source_file === 'string' && json.source_file.trim()
      ? json.source_file.trim()
      : file.name;

  const pages: ParsedPdfPlanPage[] = rawList
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item, idx) => normalizeParsedPdfPageItem(item, sourceFileName, idx + 1));

  if (pages.length === 0) {
    throw new Error(`檔案「${file.name}」未解析出任何平面圖頁面`);
  }

  const scheduleDict =
    json.schedule_dict && typeof json.schedule_dict === 'object' && !Array.isArray(json.schedule_dict)
      ? (json.schedule_dict as Record<string, unknown>)
      : payloadObj?.schedule_dict && typeof payloadObj.schedule_dict === 'object'
        ? (payloadObj.schedule_dict as Record<string, unknown>)
        : undefined;

  return {
    ok: json.ok !== false,
    sourceFile: sourceFileName,
    totalPages: Number(json.total_pages ?? json.totalPages ?? pages.length) || pages.length,
    pages,
    scheduleDict,
    payload: payloadObj,
  };
}
