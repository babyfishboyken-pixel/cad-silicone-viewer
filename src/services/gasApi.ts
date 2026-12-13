import type {
  BlockDefinition,
  BuilderTemplate,
  GasConfig,
  ProjectListItem,
  ResponsibilityStatus,
  WorkspaceState,
} from '../types/project';
import { adaptCloudPayloadToWorkspace } from '../utils/cloudAdapter';

const STORAGE_GAS_URL = 'cad_silicone_gas_url';
const STORAGE_GAS_SECRET = 'cad_silicone_gas_secret';
const STORAGE_LOCAL_TEMPLATES = 'cad_silicone_local_templates';
const STORAGE_LOCAL_BLOCKS = 'cad_silicone_local_custom_blocks';

export function loadGasConfig(): GasConfig {
  try {
    return {
      url: localStorage.getItem(STORAGE_GAS_URL) || '',
      secret: localStorage.getItem(STORAGE_GAS_SECRET) || '',
    };
  } catch {
    return { url: '', secret: '' };
  }
}

export function saveGasConfig(cfg: GasConfig): void {
  localStorage.setItem(STORAGE_GAS_URL, cfg.url.trim());
  localStorage.setItem(STORAGE_GAS_SECRET, cfg.secret.trim());
}

export function clearGasConfig(): void {
  localStorage.removeItem(STORAGE_GAS_URL);
  localStorage.removeItem(STORAGE_GAS_SECRET);
}

/**
 * Security requirement: support one-click binding via ?url=...&secret=...
 * and immediately strip sensitive params from browser address bar using history.replaceState.
 */
export function absorbUrlCredentials(): { bound: boolean; config: GasConfig } {
  const existing = loadGasConfig();
  if (typeof window === 'undefined') return { bound: false, config: existing };

  const params = new URLSearchParams(window.location.search);
  const urlParam = params.get('url');
  const secretParam = params.get('secret');

  if (urlParam || secretParam) {
    const nextConfig: GasConfig = {
      url: urlParam ? urlParam.trim() : existing.url,
      secret: secretParam ? secretParam.trim() : existing.secret,
    };
    saveGasConfig(nextConfig);

    params.delete('url');
    params.delete('secret');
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

function buildGetUrl(baseUrl: string, params: Record<string, string>): string {
  const u = new URL(baseUrl);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') {
      u.searchParams.set(k, v);
    }
  }
  return u.toString();
}

/**
 * Mandatory GAS CORS convention:
 * POST uses Content-Type: text/plain;charset=utf-8, JSON.stringify body, redirect: 'follow'.
 */
async function gasPost<T>(config: GasConfig, body: Record<string, unknown>): Promise<T> {
  if (!config.url) {
    throw new Error('尚未設定 Google Apps Script 網址');
  }
  const response = await fetch(config.url, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/plain;charset=utf-8',
    },
    body: JSON.stringify({
      secret: config.secret,
      ...body,
    }),
    redirect: 'follow',
  });

  if (!response.ok) {
    throw new Error(`雲端回應錯誤 (${response.status})`);
  }
  const text = await response.text();
  try {
    const json = JSON.parse(text);
    if (json && json.ok === false) {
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

async function gasGet<T>(config: GasConfig, params: Record<string, string>): Promise<T> {
  if (!config.url) {
    throw new Error('尚未設定 Google Apps Script 網址');
  }
  const url = buildGetUrl(config.url, {
    ...params,
    secret: config.secret,
  });
  const response = await fetch(url, {
    method: 'GET',
    redirect: 'follow',
  });
  if (!response.ok) {
    throw new Error(`雲端回應錯誤 (${response.status})`);
  }
  const text = await response.text();
  try {
    const json = JSON.parse(text);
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

// =========================================================================
// GET Endpoints (Strictly aligned with deployed GAS spec)
// =========================================================================

/**
 * 1. GET ?action=ping&secret=...
 * Response: { ok: true, message, time }
 */
export async function pingGas(
  config: GasConfig
): Promise<{ ok: boolean; message: string; time: string }> {
  return gasGet<{ ok: boolean; message: string; time: string }>(config, {
    action: 'ping',
  });
}

/**
 * 2. GET ?action=list&secret=...
 * Response: { ok: true, projects: [{ project_name, updated_at, source, confirmed_total, pending_total, pending_count, standard_floors, unit_count, bath_count }] }
 */
export async function fetchProjectList(config: GasConfig): Promise<ProjectListItem[]> {
  const res = await gasGet<{ ok: boolean; projects?: ProjectListItem[] }>(config, {
    action: 'list',
  });
  return Array.isArray(res.projects) ? res.projects : [];
}

/**
 * 3. GET ?action=get&project=<案場名稱>&secret=...
 * Response: { ok: true, data: <payload> }
 */
export async function fetchProjectState(
  config: GasConfig,
  projectName: string
): Promise<WorkspaceState> {
  const res = await gasGet<{ ok: boolean; data?: unknown }>(config, {
    action: 'get',
    project: projectName,
  });

  if (res.data === undefined || res.data === null) {
    throw new Error(
      `雲端找不到案場「${projectName}」的資料（回傳最外層 keys: [${Object.keys(res).join(', ')}]）`
    );
  }

  return adaptCloudPayloadToWorkspace(res.data, projectName);
}

/**
 * 4. GET ?action=get_templates&secret=...
 * Response: { ok: true, data: { templates: [], custom_blocks: [] } }
 */
export async function fetchCloudTemplates(config: GasConfig): Promise<{
  templates: BuilderTemplate[];
  custom_blocks: BlockDefinition[];
}> {
  const res = await gasGet<{
    ok: boolean;
    data?: { templates?: BuilderTemplate[]; custom_blocks?: BlockDefinition[] };
  }>(config, {
    action: 'get_templates',
  });
  const container = res.data ?? {};
  return {
    templates: Array.isArray(container.templates) ? container.templates : [],
    custom_blocks: Array.isArray(container.custom_blocks) ? container.custom_blocks : [],
  };
}

// =========================================================================
// POST Endpoints (Strictly aligned with deployed GAS spec)
// =========================================================================

/**
 * 1. POST { secret, action: "save_project", payload }
 * Response: { ok: true, message, project_name, updated_at, summary }
 */
export async function saveProjectToCloud(
  config: GasConfig,
  payload: Record<string, unknown>
): Promise<{
  ok: boolean;
  message?: string;
  project_name?: string;
  updated_at?: string;
  summary?: Record<string, unknown>;
}> {
  return gasPost(config, {
    action: 'save_project',
    payload,
  });
}

/**
 * 2. POST { secret, action: "update_item_status", project_name, item_id, status, remark }
 * Response: { ok: true, updated_at, updated_item, summary }
 */
export async function updateItemStatusInCloud(
  config: GasConfig,
  params: {
    project_name: string;
    item_id: string;
    status: ResponsibilityStatus;
    remark: string;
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
  });
}

/**
 * 3. POST { secret, action: "save_templates", data: { templates, custom_blocks } }
 * Response: { ok: true, updated_at, message }
 */
export async function saveCloudTemplates(
  config: GasConfig,
  templates: BuilderTemplate[],
  customBlocks: BlockDefinition[]
): Promise<{ ok: boolean; updated_at?: string; message?: string }> {
  return gasPost(config, {
    action: 'save_templates',
    data: {
      templates,
      custom_blocks: customBlocks,
    },
  });
}

/**
 * 4. POST { secret, action: "delete_project", project_name }
 * Response: { ok: true, message }
 */
export async function deleteProjectInCloud(
  config: GasConfig,
  projectName: string
): Promise<{ ok: boolean; message?: string }> {
  return gasPost(config, {
    action: 'delete_project',
    project_name: projectName,
  });
}
