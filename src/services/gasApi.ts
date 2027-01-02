import type {
  BlockDefinition,
  BuilderTemplate,
  CadLayer,
  GasConfig,
  ProjectListItem,
  QuoteTemplate,
  ResponsibilityStatus,
  WorkspaceState,
} from '../types/project';
import { adaptCloudPayloadToWorkspace } from '../utils/cloudAdapter';

const STORAGE_GAS_URL = 'cad_silicone_gas_url';
const STORAGE_GAS_SECRET = 'cad_silicone_gas_secret';
const STORAGE_ENGINE_URL = 'cad_silicone_engine_url';
const STORAGE_LOCAL_TEMPLATES = 'cad_silicone_local_templates';
const STORAGE_LOCAL_BLOCKS = 'cad_silicone_local_custom_blocks';
const STORAGE_LOCAL_QUOTE_TEMPLATES = 'cad_silicone_quote_templates_v1';

export interface SaveConflictDetails {
  code: 'CONFLICT';
  message: string;
  cloud_updated_at: string;
  cloud_source: string;
  cloud_confirmed_total?: number;
}

export class SaveConflictError extends Error {
  code = 'CONFLICT' as const;
  cloud_updated_at: string;
  cloud_source: string;
  cloud_confirmed_total?: number;

  constructor(details: SaveConflictDetails) {
    super(details.message || '雲端已有較新版本，請確認是否覆蓋');
    this.name = 'SaveConflictError';
    this.cloud_updated_at = details.cloud_updated_at || '';
    this.cloud_source = details.cloud_source || '其他裝置';
    this.cloud_confirmed_total = details.cloud_confirmed_total;
  }
}

export function loadGasConfig(): GasConfig {
  try {
    return {
      url: localStorage.getItem(STORAGE_GAS_URL) || '',
      secret: localStorage.getItem(STORAGE_GAS_SECRET) || '',
      engineUrl: localStorage.getItem(STORAGE_ENGINE_URL) || '',
    };
  } catch {
    return { url: '', secret: '', engineUrl: '' };
  }
}

export function saveGasConfig(cfg: GasConfig): void {
  localStorage.setItem(STORAGE_GAS_URL, cfg.url.trim());
  localStorage.setItem(STORAGE_GAS_SECRET, cfg.secret.trim());
  localStorage.setItem(STORAGE_ENGINE_URL, (cfg.engineUrl || '').trim().replace(/\/+$/, ''));
}

export function clearGasConfig(): void {
  localStorage.removeItem(STORAGE_GAS_URL);
  localStorage.removeItem(STORAGE_GAS_SECRET);
  localStorage.removeItem(STORAGE_ENGINE_URL);
}

/**
 * Security requirement: support one-click binding via ?url=...&secret=...&engine=...
 * and immediately strip sensitive params from browser address bar using history.replaceState.
 */
export function absorbUrlCredentials(): { bound: boolean; config: GasConfig } {
  const existing = loadGasConfig();
  if (typeof window === 'undefined') return { bound: false, config: existing };

  const params = new URLSearchParams(window.location.search);
  const urlParam = params.get('url');
  const secretParam = params.get('secret');
  const engineParam = params.get('engine');

  if (urlParam || secretParam || engineParam) {
    const nextConfig: GasConfig = {
      url: urlParam ? urlParam.trim() : existing.url,
      secret: secretParam ? secretParam.trim() : existing.secret,
      engineUrl: engineParam
        ? engineParam.trim().replace(/\/+$/, '')
        : existing.engineUrl || '',
    };
    saveGasConfig(nextConfig);

    params.delete('url');
    params.delete('secret');
    params.delete('engine');
    const cleanQuery = params.toString();
    const cleanUrl =
      window.location.pathname +
      (cleanQuery ? `?${cleanQuery}` : '') +
      window.location.hash;
    window.history.replaceState({}, document.title, cleanUrl);
    return { bound: true, config: nextConfig };
  }

  return { bound: false, config: existing };
}

export function loadCachedTemplates(): BuilderTemplate[] | null {
  try {
    const raw = localStorage.getItem(STORAGE_LOCAL_TEMPLATES);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function saveCachedTemplates(templates: BuilderTemplate[]): void {
  try {
    localStorage.setItem(STORAGE_LOCAL_TEMPLATES, JSON.stringify(templates));
  } catch {
    // ignore quota errors
  }
}

export function loadCachedCustomBlocks(): BlockDefinition[] {
  try {
    const raw = localStorage.getItem(STORAGE_LOCAL_BLOCKS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveCachedCustomBlocks(blocks: BlockDefinition[]): void {
  try {
    localStorage.setItem(STORAGE_LOCAL_BLOCKS, JSON.stringify(blocks));
  } catch {
    // ignore
  }
}

export function loadCachedQuoteTemplates(): QuoteTemplate[] | null {
  try {
    const raw = localStorage.getItem(STORAGE_LOCAL_QUOTE_TEMPLATES);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as QuoteTemplate[]) : null;
  } catch {
    return null;
  }
}

export function saveCachedQuoteTemplates(quoteTemplates: QuoteTemplate[]): void {
  try {
    localStorage.setItem(STORAGE_LOCAL_QUOTE_TEMPLATES, JSON.stringify(quoteTemplates));
  } catch {
    // ignore quota errors
  }
}

function buildGetUrl(baseUrl: string, params: Record<string, string>): string {
  const u = new URL(baseUrl);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') {
      u.searchParams.set(k, v);
    }
  }
  return u.toString();
}

function markUncertainTransport(err: Error): Error {
  (err as Error & { isUncertainTransport?: boolean }).isUncertainTransport = true;
  return err;
}

const gasVersionCache = new Map<string, string>();

function recordGasVersionFromResponse(url: string, json: unknown, actionHint?: string): void {
  const key = String(url || '').trim();
  if (!key || !json || typeof json !== 'object' || Array.isArray(json)) return;
  const obj = json as Record<string, unknown>;
  if (typeof obj.gas_version === 'string' && obj.gas_version.trim()) {
    gasVersionCache.set(key, obj.gas_version.trim());
    return;
  }
  if (actionHint === 'ping' || actionHint === 'list') {
    if (!gasVersionCache.has(key)) {
      gasVersionCache.set(key, '3.0');
    }
  }
}

export function getDetectedGasVersion(url: string): string | null {
  const key = String(url || '').trim();
  if (!key) return null;
  return gasVersionCache.get(key) ?? null;
}

export function isGasVersionAtLeast(
  url: string,
  minMajor: number,
  minMinor = 0
): boolean {
  const v = getDetectedGasVersion(url);
  if (!v) return false;
  const parts = v.split('.');
  const major = parseInt(parts[0] || '0', 10);
  const minor = parseInt(parts[1] || '0', 10);
  if (!Number.isFinite(major)) return false;
  if (major > minMajor) return true;
  if (major < minMajor) return false;
  return (Number.isFinite(minor) ? minor : 0) >= minMinor;
}

export function isGasV4OrNewer(url: string): boolean {
  return isGasVersionAtLeast(url, 4, 0);
}

export function supportsBrowserGzip(): boolean {
  try {
    return (
      typeof CompressionStream === 'function' &&
      typeof DecompressionStream === 'function' &&
      typeof Response === 'function' &&
      typeof Blob === 'function'
    );
  } catch {
    return false;
  }
}

async function gzipStringToBase64(text: string): Promise<string> {
  const rawBytes = new TextEncoder().encode(text);
  const cs = new CompressionStream('gzip');
  const stream = new Blob([rawBytes]).stream().pipeThrough(cs);
  const buf = new Uint8Array(await new Response(stream).arrayBuffer());
  return bytesToBase64(buf);
}

async function gunzipBase64ToString(b64: string): Promise<string> {
  const bytes = base64ToBytes(b64);
  const ds = new DecompressionStream('gzip');
  const stream = new Blob([bytes.buffer as ArrayBuffer]).stream().pipeThrough(ds);
  const buf = await new Response(stream).arrayBuffer();
  return new TextDecoder('utf-8').decode(buf);
}

/**
 * Mandatory GAS CORS convention:
 * POST uses Content-Type: text/plain;charset=utf-8, JSON.stringify body, redirect: 'follow'.
 */
async function gasPost<T>(
  config: GasConfig,
  body: Record<string, unknown>,
  timeoutMs = 60000
): Promise<T> {
  if (!config.url) {
    throw new Error('尚未設定 Google Apps Script 網址');
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  try {
    response = await fetch(config.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      body: JSON.stringify({
        secret: config.secret,
        ...body,
      }),
      redirect: 'follow',
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw markUncertainTransport(
        new Error('雲端請求逾時（未在時間內收到回應，請確認網路狀態或稍後重試）')
      );
    }
    if (err instanceof TypeError) {
      throw markUncertainTransport(
        new Error('無法連線至 Google 試算表（網路中斷或連線逾時）')
      );
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
  }

  if (!response.ok) {
    const statusErr = new Error(
      `雲端回應錯誤 (HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ''})`
    );
    if (response.status >= 500) {
      throw markUncertainTransport(statusErr);
    }
    throw statusErr;
  }
  const text = await response.text();
  try {
    const json = JSON.parse(text);
    recordGasVersionFromResponse(config.url, json, String(body.action || ''));
    if (json && json.ok === false) {
      if (json.code === 'CONFLICT') {
        const rawTotal = json.cloud_confirmed_total ?? json.cloudConfirmedTotal;
        const parsedTotal =
          rawTotal !== undefined && rawTotal !== null && Number.isFinite(Number(rawTotal))
            ? Number(rawTotal)
            : undefined;
        throw new SaveConflictError({
          code: 'CONFLICT',
          message: String(json.message || '雲端已有較新版本，請確認是否覆蓋'),
          cloud_updated_at: String(json.cloud_updated_at || json.cloudUpdatedAt || ''),
          cloud_source: String(json.cloud_source || json.cloudSource || ''),
          ...(parsedTotal !== undefined ? { cloud_confirmed_total: parsedTotal } : {}),
        });
      }
      throw new Error(json.error || json.message || 'GAS 處理失敗');
    }
    return json as T;
  } catch (err) {
    if (err instanceof SyntaxError) {
      throw new Error('無法解析 GAS 回傳內容，請確認部署權限為「所有人」');
    }
    throw err;
  }
}

async function gasGet<T>(
  config: GasConfig,
  params: Record<string, string>,
  timeoutMs = 30000
): Promise<T> {
  if (!config.url) {
    throw new Error('尚未設定 Google Apps Script 網址');
  }
  const url = buildGetUrl(config.url, {
    ...params,
    secret: config.secret,
  });

  const maxAttempts = 2;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
      });
    } catch (err) {
      window.clearTimeout(timer);
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw markUncertainTransport(
          new Error('雲端請求逾時（未在時間內收到回應，請確認網路狀態或稍後重試）')
        );
      }
      if (err instanceof TypeError) {
        if (attempt + 1 < maxAttempts) {
          await new Promise((r) => window.setTimeout(r, 1200));
          continue;
        }
        throw markUncertainTransport(
          new Error('無法連線至 Google 試算表（網路中斷或連線逾時）')
        );
      }
      throw err;
    }
    window.clearTimeout(timer);

    if (!response.ok) {
      const statusErr = new Error(
        `雲端回應錯誤 (HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ''})`
      );
      if (response.status >= 500) {
        if (attempt + 1 < maxAttempts) {
          await new Promise((r) => window.setTimeout(r, 1200));
          continue;
        }
        throw markUncertainTransport(statusErr);
      }
      throw statusErr;
    }
    const text = await response.text();
    try {
      const json = JSON.parse(text);
      recordGasVersionFromResponse(config.url, json, params.action);
      if (json && json.ok === false) {
        throw new Error(json.error || json.message || 'GAS 驗證或讀取失敗');
      }
      return json as T;
    } catch (err) {
      if (err instanceof SyntaxError) {
        throw new Error('無法解析 GAS 回傳 JSON，請確認網址與 API Secret');
      }
      throw err;
    }
  }
  throw markUncertainTransport(new Error('無法連線至 Google 試算表（已重試仍失敗）'));
}

// =========================================================================
// GET Endpoints
// =========================================================================

export async function pingGas(
  config: GasConfig
): Promise<{
  ok: boolean;
  message: string;
  time: string;
  gas_version?: string;
  capabilities?: string[];
}> {
  return gasGet<{
    ok: boolean;
    message: string;
    time: string;
    gas_version?: string;
    capabilities?: string[];
  }>(config, {
    action: 'ping',
  });
}

export interface ProjectListResponse {
  projects: ProjectListItem[];
  /** Non-empty only when an older GAS backend returns full project payloads in list mode */
  legacyFullProjects: Array<{
    id: string;
    workspace: WorkspaceState;
    updatedAt: string;
  }>;
}

function isLegacyFullProjectObject(obj: Record<string, unknown>): boolean {
  return (
    'workspace_state' in obj ||
    'standard_floor' in obj ||
    Array.isArray(obj.floors) ||
    'schedule_dict' in obj
  );
}

function normalizeListItem(raw: Record<string, unknown>): ProjectListItem | null {
  const name = String(raw.project_name ?? raw.name ?? raw.id ?? '').trim();
  if (!name) return null;
  const updatedAt = String(raw.updatedAt ?? raw.updated_at ?? '').trim();
  const totalRaw = raw.totalAmount ?? raw.confirmed_total ?? (raw.summary as Record<string, unknown> | undefined)?.confirmed_total;
  const confirmedTotal = totalRaw !== undefined && totalRaw !== null ? Number(totalRaw) || 0 : undefined;

  return {
    project_name: name,
    updated_at: updatedAt,
    source: raw.source ? String(raw.source) : undefined,
    confirmed_total: confirmedTotal,
    pending_total: raw.pending_total !== undefined ? Number(raw.pending_total) || 0 : undefined,
    pending_count: raw.pending_count !== undefined ? Number(raw.pending_count) || 0 : undefined,
    standard_floors: raw.standard_floors !== undefined ? Number(raw.standard_floors) || 0 : undefined,
    unit_count: raw.unit_count !== undefined ? Number(raw.unit_count) || 0 : undefined,
    bath_count: raw.bath_count !== undefined ? Number(raw.bath_count) || 0 : undefined,
  };
}

export async function fetchProjectList(
  config: GasConfig,
  options?: { timeoutMs?: number }
): Promise<ProjectListResponse> {
  const res = await gasGet<
    | {
        ok?: boolean;
        mode?: string;
        gas_version?: string;
        projects?: unknown[];
        data?: unknown[];
      }
    | unknown[]
  >(
    config,
    {
      action: 'list',
    },
    options?.timeoutMs ?? 30000
  );

  const rawArray = Array.isArray(res)
    ? res
    : Array.isArray(res.projects)
      ? res.projects
      : Array.isArray(res.data)
        ? res.data
        : [];

  const projects: ProjectListItem[] = [];
  const legacyFullProjects: ProjectListResponse['legacyFullProjects'] = [];

  for (const item of rawArray) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const meta = normalizeListItem(obj);
    if (!meta) continue;
    projects.push(meta);

    // Seamless fallback if an older GAS script returns full project payloads inside the list response
    if (isLegacyFullProjectObject(obj)) {
      try {
        const ws = adaptCloudPayloadToWorkspace(obj, meta.project_name);
        legacyFullProjects.push({
          id: meta.project_name,
          workspace: ws,
          updatedAt: meta.updated_at || ws.updated_at || '',
        });
      } catch {
        // Ignore malformed legacy item; it can still be fetched individually
      }
    }
  }

  return { projects, legacyFullProjects };
}

export async function fetchProjectState(
  config: GasConfig,
  projectId: string
): Promise<{ workspace: WorkspaceState; serverUpdatedAt: string }> {
  // Send BOTH `id` (new v3/v4 Code.gs) and `project` (legacy Code.gs) for seamless compatibility
  const params: Record<string, string> = {
    action: 'get',
    id: projectId,
    project: projectId,
  };
  if (supportsBrowserGzip()) {
    params.accept_gz = '1';
  }
  const res = await gasGet<{
    ok: boolean;
    mode?: string;
    encoding?: string;
    gas_version?: string;
    updatedAt?: string;
    updated_at?: string;
    project_gz_b64?: string;
    project?: unknown;
    data?: unknown;
  }>(config, params, 60000);

  let payload: unknown =
    res.project !== undefined && res.project !== null ? res.project : res.data;

  if (
    typeof res.project_gz_b64 === 'string' &&
    res.project_gz_b64 &&
    (res.encoding === 'gzip_base64' || payload === undefined || payload === null)
  ) {
    const jsonText = await gunzipBase64ToString(res.project_gz_b64);
    payload = JSON.parse(jsonText);
  }

  if (payload === undefined || payload === null) {
    throw new Error(
      `雲端找不到案場「${projectId}」的資料（回傳最外層 keys: [${Object.keys(res).join(', ')}]）`
    );
  }

  const rawObj =
    payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : null;
  const serverUpdatedAt = String(
    res.updatedAt ||
      res.updated_at ||
      rawObj?.updatedAt ||
      rawObj?.updated_at ||
      ''
  ).trim();

  const workspace = adaptCloudPayloadToWorkspace(payload, projectId);
  return { workspace, serverUpdatedAt };
}

export async function fetchCloudTemplates(config: GasConfig): Promise<{
  templates: BuilderTemplate[];
  custom_blocks: BlockDefinition[];
  quote_templates?: QuoteTemplate[];
}> {
  const res = await gasGet<{
    ok: boolean;
    data?: {
      templates?: BuilderTemplate[];
      custom_blocks?: BlockDefinition[];
      quote_templates?: QuoteTemplate[];
    };
  }>(config, {
    action: 'get_templates',
  });
  const container = res.data ?? {};
  return {
    templates: Array.isArray(container.templates) ? container.templates : [],
    custom_blocks: Array.isArray(container.custom_blocks) ? container.custom_blocks : [],
    quote_templates: Array.isArray(container.quote_templates)
      ? container.quote_templates
      : undefined,
  };
}

/**
 * Fetches builder quote templates from Google Sheets (`報價單範本庫` via `action=get_quote_templates`),
 * falling back seamlessly to `get_templates` if an older GAS script is deployed.
 */
export async function fetchCloudQuoteTemplates(
  config: GasConfig
): Promise<QuoteTemplate[] | null> {
  try {
    const res = await gasGet<{
      ok: boolean;
      quote_templates?: QuoteTemplate[];
      data?: { quote_templates?: QuoteTemplate[] } | QuoteTemplate[];
    }>(config, {
      action: 'get_quote_templates',
    });
    if (Array.isArray(res.quote_templates)) return res.quote_templates;
    if (Array.isArray(res.data)) return res.data;
    if (res.data && Array.isArray(res.data.quote_templates)) {
      return res.data.quote_templates;
    }
    return null;
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('未知的 action')) {
      const legacy = await fetchCloudTemplates(config);
      return legacy.quote_templates ?? null;
    }
    throw err;
  }
}

// =========================================================================
// POST Endpoints
// =========================================================================

export async function saveProjectToCloud(
  config: GasConfig,
  payload: Record<string, unknown>,
  options?: {
    expected_updated_at?: string;
    force_overwrite?: boolean;
    client_save_id?: string;
    device_id?: string;
    skip_matrix?: boolean;
  }
): Promise<{
  ok: boolean;
  gas_version?: string;
  message?: string;
  id?: string;
  project_name?: string;
  updatedAt?: string;
  updated_at?: string;
  summary?: Record<string, unknown>;
}> {
  const isForce = options?.force_overwrite === true;
  const skipMatrix = options?.skip_matrix === true;
  const metaOpts: Record<string, unknown> = {
    ...(isForce
      ? { force_overwrite: true, forceOverwrite: true }
      : options?.expected_updated_at
        ? { expected_updated_at: options.expected_updated_at }
        : {}),
    ...(options?.client_save_id ? { client_save_id: options.client_save_id } : {}),
    ...(options?.device_id ? { device_id: options.device_id } : {}),
    ...(skipMatrix ? { skip_matrix: true } : {}),
  };

  const effectivePayload: Record<string, unknown> = skipMatrix
    ? { ...payload, matrix_rows: [] }
    : payload;
  const payloadJson = JSON.stringify(effectivePayload);
  const detectedVer = getDetectedGasVersion(config.url);
  const shouldTryGzip =
    supportsBrowserGzip() &&
    (isGasV4OrNewer(config.url) || (detectedVer === null && payloadJson.length >= 200_000));

  if (shouldTryGzip) {
    const gzB64 = await gzipStringToBase64(payloadJson);
    try {
      return await gasPost(
        config,
        {
          action: 'save_project',
          payload_gz_b64: gzB64,
          ...metaOpts,
        },
        90000
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      // Seamless fallback if deployed GAS is still legacy v3.0 and ignores payload_gz_b64
      if (msg.includes('缺少案場名稱')) {
        gasVersionCache.set(config.url.trim(), '3.0');
        return gasPost(
          config,
          {
            action: 'save_project',
            payload: effectivePayload,
            ...metaOpts,
          },
          90000
        );
      }
      throw err;
    }
  }

  return gasPost(
    config,
    {
      action: 'save_project',
      payload: effectivePayload,
      ...metaOpts,
    },
    90000
  );
}

export async function updateItemStatusInCloud(
  config: GasConfig,
  params: {
    project_name: string;
    item_id: string;
    status: ResponsibilityStatus;
    remark: string;
    expected_updated_at?: string;
    force_overwrite?: boolean;
  }
): Promise<{
  ok: boolean;
  updated_at?: string;
  updated_item?: Record<string, unknown>;
  summary?: Record<string, unknown>;
}> {
  return gasPost(config, {
    action: 'update_item_status',
    project_name: params.project_name,
    item_id: params.item_id,
    status: params.status,
    remark: params.remark,
    ...(params.force_overwrite
      ? { force_overwrite: true, forceOverwrite: true }
      : params.expected_updated_at
        ? { expected_updated_at: params.expected_updated_at }
        : {}),
  });
}

export async function saveCloudTemplates(
  config: GasConfig,
  templates: BuilderTemplate[],
  customBlocks: BlockDefinition[],
  quoteTemplates?: QuoteTemplate[]
): Promise<{ ok: boolean; updated_at?: string; message?: string }> {
  return gasPost(config, {
    action: 'save_templates',
    data: {
      templates,
      custom_blocks: customBlocks,
      ...(quoteTemplates ? { quote_templates: quoteTemplates } : {}),
    },
  });
}

/**
 * Saves builder quote templates to Google Sheets (`報價單範本庫` via `action: "save_quote_templates"`),
 * falling back to `save_templates` if an older GAS script is deployed.
 */
export async function saveCloudQuoteTemplates(
  config: GasConfig,
  quoteTemplates: QuoteTemplate[],
  legacyFallback?: {
    templates: BuilderTemplate[];
    customBlocks: BlockDefinition[];
  },
  options?: {
    expected_updated_at?: string;
    force_overwrite?: boolean;
  }
): Promise<{ ok: boolean; updatedAt?: string; updated_at?: string; message?: string }> {
  try {
    return await gasPost(config, {
      action: 'save_quote_templates',
      quote_templates: quoteTemplates,
      ...(options?.force_overwrite
        ? { force_overwrite: true, forceOverwrite: true }
        : options?.expected_updated_at
          ? { expected_updated_at: options.expected_updated_at }
          : {}),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('未知的 POST action') && legacyFallback) {
      return saveCloudTemplates(
        config,
        legacyFallback.templates,
        legacyFallback.customBlocks,
        quoteTemplates
      );
    }
    throw err;
  }
}

export async function renameProjectInCloud(
  config: GasConfig,
  oldName: string,
  newName: string
): Promise<{
  ok: boolean;
  gas_version?: string;
  project_name?: string;
  updatedAt?: string;
  updated_at?: string;
  message?: string;
}> {
  const from = String(oldName || '').trim();
  const to = String(newName || '').trim();
  if (!from || !to) {
    throw new Error('案場名稱不可為空白');
  }
  const res = await gasPost<{
    ok: boolean;
    gas_version?: string;
    project_name?: string;
    updatedAt?: string;
    updated_at?: string;
    message?: string;
  }>(
    config,
    {
      action: 'rename_project',
      old_name: from,
      new_name: to,
    },
    60000
  );
  if (!res || res.ok !== true) {
    throw new Error(res?.message || '雲端改名失敗（未收到確認回應）');
  }
  return res;
}

export async function deleteProjectInCloud(
  config: GasConfig,
  projectName: string
): Promise<{ ok: boolean; message?: string }> {
  const cleanName = String(projectName || '').trim();
  if (!cleanName) {
    throw new Error('案場名稱不可為空，無法刪除');
  }
  const res = await gasPost<{ ok: boolean; message?: string }>(
    config,
    {
      action: 'delete_project',
      project_name: cleanName,
      id: cleanName,
    },
    60000
  );
  if (!res || res.ok !== true) {
    throw new Error(res?.message || '雲端刪除失敗（未收到確認回應）');
  }
  return res;
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunk = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function uploadFloorUnderlayToDrive(
  config: GasConfig,
  params: {
    projectName: string;
    floorId: string;
    fileName: string;
    page: number;
    vectorLayers: CadLayer[];
    pdfFile?: File | null;
    updatedAt: string;
  }
): Promise<{
  ok: boolean;
  assetKey: string;
  driveFileId: string;
  layersDriveFileId?: string;
  updatedAt: string;
}> {
  const layersJson = JSON.stringify(params.vectorLayers);
  const layersBytes = new TextEncoder().encode(layersJson);
  const layersBase64 = bytesToBase64(layersBytes);

  let pdfBase64 = '';
  if (params.pdfFile && params.pdfFile.size > 0 && params.pdfFile.size <= 12 * 1024 * 1024) {
    const buf = new Uint8Array(await params.pdfFile.arrayBuffer());
    pdfBase64 = bytesToBase64(buf);
  }

  return gasPost(config, {
    action: 'upload_floor_underlay',
    project_name: params.projectName,
    floor_id: params.floorId,
    file_name: params.fileName,
    page: params.page,
    updated_at: params.updatedAt,
    layers_json_base64: layersBase64,
    ...(pdfBase64 ? { pdf_base64: pdfBase64 } : {}),
  });
}

export async function downloadFloorUnderlayFromDrive(
  config: GasConfig,
  params: {
    projectName: string;
    floorId: string;
    layersDriveFileId?: string;
    driveFileId?: string;
  }
): Promise<{
  driveFileId: string;
  fileName: string;
  vectorLayers?: CadLayer[];
  pdfBlob?: Blob;
  updatedAt?: string;
}> {
  const targetFileId = params.layersDriveFileId || params.driveFileId || '';
  const kind = params.layersDriveFileId ? 'layers' : 'pdf';
  const res = await gasGet<{
    ok: boolean;
    driveFileId: string;
    fileName: string;
    mimeType?: string;
    content_base64: string;
    updatedAt?: string;
  }>(config, {
    action: 'get_floor_underlay',
    project: params.projectName,
    floor_id: params.floorId,
    kind,
    ...(targetFileId ? { file_id: targetFileId } : {}),
  });

  const bytes = base64ToBytes(res.content_base64 || '');
  const isJson =
    kind === 'layers' ||
    (res.mimeType && res.mimeType.includes('json')) ||
    (res.fileName && res.fileName.toLowerCase().endsWith('.json'));

  if (isJson) {
    const jsonText = new TextDecoder().decode(bytes);
    const parsed = JSON.parse(jsonText);
    return {
      driveFileId: res.driveFileId,
      fileName: res.fileName,
      vectorLayers: Array.isArray(parsed) ? (parsed as CadLayer[]) : undefined,
      updatedAt: res.updatedAt,
    };
  }

  return {
    driveFileId: res.driveFileId,
    fileName: res.fileName,
    pdfBlob: new Blob([bytes.buffer as ArrayBuffer], { type: res.mimeType || 'application/pdf' }),
    updatedAt: res.updatedAt,
  };
}

export async function deleteFloorUnderlayFromDrive(
  config: GasConfig,
  params: {
    projectName: string;
    floorId: string;
    driveFileId?: string;
    layersDriveFileId?: string;
  }
): Promise<{ ok: boolean }> {
  return gasPost(config, {
    action: 'delete_floor_underlay',
    project_name: params.projectName,
    floor_id: params.floorId,
    ...(params.driveFileId ? { drive_file_id: params.driveFileId } : {}),
    ...(params.layersDriveFileId ? { layers_file_id: params.layersDriveFileId } : {}),
  });
}
