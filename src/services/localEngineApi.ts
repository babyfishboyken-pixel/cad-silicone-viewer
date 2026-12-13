export const LOCAL_ENGINE_BASE_URL = 'http://127.0.0.1:8000';

export type LocalEngineStatus =
  | 'mobile_locked'
  | 'checking'
  | 'offline'
  | 'oda_missing'
  | 'ready';

export interface LocalEngineHealth {
  ok: boolean;
  status?: string;
  service?: string;
  version?: string;
  oda_ready: boolean;
  oda_exists?: boolean;
  oda_path?: string;
}

/**
 * Strict mobile / tablet / foldable device detection.
 * Combines User-Agent, pointer/hover media queries, touch capability, and viewport width.
 * When true, the frontend MUST NOT send any request to 127.0.0.1.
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

  // iPadOS 13+ desktop-class Safari reports MacIntel with multi-touch points
  const isIPadOSDesktopUA =
    navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1;

  // Coarse primary pointer (phones, tablets, unfolded foldables)
  const hasCoarsePointer =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches;

  // Touch-only device without fine hover mouse (catches unfolded foldables even at wide widths)
  const isTouchWithoutFineHover =
    typeof window.matchMedia === 'function' &&
    (navigator.maxTouchPoints || 0) > 0 &&
    !window.matchMedia('(hover: hover) and (pointer: fine)').matches;

  // Narrow mobile viewport (< 768px)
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
 * Lightweight heartbeat against local FastAPI ODA engine (timeout 1500ms).
 * Fails silently and returns null if offline or blocked.
 */
export async function checkLocalEngineHealth(
  timeoutMs = 1500
): Promise<LocalEngineHealth | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${LOCAL_ENGINE_BASE_URL}/api/health`, {
      method: 'GET',
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Partial<LocalEngineHealth>;
    if (!data || data.ok !== true) return null;
    return {
      ok: true,
      status: data.status,
      service: data.service,
      version: data.version,
      oda_ready: Boolean(data.oda_ready ?? data.oda_exists),
      oda_exists: Boolean(data.oda_exists ?? data.oda_ready),
      oda_path: data.oda_path,
    };
  } catch {
    // Silent failure when desktop engine is not running
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

export interface ParseForViewerParams {
  scheduleFile: File | null;
  planFiles: File[];
  projectName: string;
  unitDivisor: 100 | 1000 | 1;
}

/**
 * Sends DWG/DXF files via multipart FormData to local FastAPI engine
 * `POST http://127.0.0.1:8000/api/parse-for-viewer`.
 */
export async function parseCadFilesForViewer(
  params: ParseForViewerParams
): Promise<{ ok: true; payload: Record<string, unknown> }> {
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

  const res = await fetch(`${LOCAL_ENGINE_BASE_URL}/api/parse-for-viewer`, {
    method: 'POST',
    body: fd,
  });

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
      `本機引擎解析失敗 (HTTP ${res.status})`;
    throw new Error(String(detail));
  }

  if (!json || json.ok !== true || !json.payload || typeof json.payload !== 'object') {
    throw new Error('本機引擎回傳格式異常，缺少 payload 欄位');
  }

  return {
    ok: true,
    payload: json.payload as Record<string, unknown>,
  };
}
