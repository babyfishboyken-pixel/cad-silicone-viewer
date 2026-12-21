import type { CategoryCheckRequest, CategoryCheckResponse } from '../types/audit';

export const LOCAL_ENGINE_BASE_URL = 'http://127.0.0.1:8000';

export type EngineProbeState = 'checking' | 'online' | 'offline';

export interface EngineConnectionInfo {
  state: EngineProbeState;
  activeUrl: string | null;
  channel: 'local' | 'remote' | null;
}

export interface EngineHealthResponse {
  ok: boolean;
  service?: string;
  oda_ready: boolean;
}

export function normalizeBaseUrl(raw?: string): string {
  return (raw || '').trim().replace(/\/+$/, '');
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
    const res = await fetch(`${cleanUrl}/api/health`, {
      method: 'GET',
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
    };
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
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
      };
    }
  }

  if (cleanRemote) {
    const remoteHealth = await checkHealthOnce(cleanRemote, 2000);
    if (remoteHealth && remoteHealth.oda_ready) {
      return {
        state: 'online',
        activeUrl: cleanRemote,
        channel: 'remote',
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
    throw new Error('目前沒有連線中的電腦轉檔引擎');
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

  const res = await fetch(`${baseUrl}/api/parse-for-viewer`, {
    method: 'POST',
    headers,
    body: fd,
  });

  if (res.status === 401) {
    throw new Error('API Secret 驗證失敗，請檢查電腦與網頁金鑰是否一致');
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
    throw new Error(String(detail));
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
    throw new Error('電腦轉檔引擎未連線，無法解析向量 PDF');
  }
  const fd = new FormData();
  fd.append('file', file);
  fd.append('page', String(page));
  const headers: Record<string, string> = {};
  if (apiSecret.trim()) headers['X-API-Secret'] = apiSecret.trim();

  const res = await fetch(`${baseUrl}/api/parse-vector-pdf`, { method: 'POST', headers, body: fd });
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
      (res.status === 404
        ? '電腦引擎尚未更新（找不到向量 PDF 功能），請重啟電腦端引擎'
        : `向量 PDF 解析失敗 (HTTP ${res.status})`);
    throw new Error(String(detail));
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

  let res: Response;
  try {
    res = await fetch(`${baseUrl}/api/audit/category-check`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('AI 健檢連線逾時（超過 90 秒），請確認電腦端網路與 Gemini 服務狀態後再試。');
    }
    throw new Error(
      '無法連線至電腦轉檔引擎（可能尚未開機或未啟動服務），請確認電腦狀態後再試。'
    );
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
