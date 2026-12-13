import type {
  BlockDefinition,
  BuilderTemplate,
  GasConfig,
  ProjectListItem,
  ResponsibilityStatus,
  SaveProjectPayload,
  WorkspaceState,
} from '../types/project';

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
  const res = await gasGet<{ ok: boolean; data?: Record<string, unknown> }>(config, {
    action: 'get',
    project: projectName,
  });

  const payload = res.data;
  if (!payload || typeof payload !== 'object') {
    throw new Error(`雲端找不到案場「${projectName}」的資料`);
  }

  const rawWs = (payload.workspace_state ?? payload) as Partial<WorkspaceState>;
  if (!rawWs || !rawWs.standard_floor || !rawWs.schedule_dict) {
    throw new Error('雲端案場資料格式缺少標準層 (standard_floor) 或門窗字典 (schedule_dict)');
  }

  const resolvedName =
    rawWs.project_name ||
    (typeof payload.project_name === 'string' ? payload.project_name : projectName);

  return {
    project_id: rawWs.project_id || resolvedName,
    project_name: resolvedName,
    updated_at:
      rawWs.updated_at ||
      (typeof payload.updated_at === 'string' ? payload.updated_at : new Date().toISOString()),
    units_list:
      Array.isArray(rawWs.units_list) && rawWs.units_list.length > 0
        ? rawWs.units_list
        : ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', '公設'],
    schedule_dict: rawWs.schedule_dict,
    standard_floor: {
      ...rawWs.standard_floor,
      zones: Array.isArray(rawWs.standard_floor.zones) ? rawWs.standard_floor.zones : [],
      markers: Array.isArray(rawWs.standard_floor.markers) ? rawWs.standard_floor.markers : [],
      bathrooms: Array.isArray(rawWs.standard_floor.bathrooms)
        ? rawWs.standard_floor.bathrooms
        : [],
      walls: Array.isArray(rawWs.standard_floor.walls) ? rawWs.standard_floor.walls : [],
    },
    non_standard_floors: Array.isArray(rawWs.non_standard_floors)
      ? rawWs.non_standard_floors.map((fl) => ({
          ...fl,
          zones: Array.isArray(fl.zones) ? fl.zones : [],
          markers: Array.isArray(fl.markers) ? fl.markers : [],
          bathrooms: Array.isArray(fl.bathrooms) ? fl.bathrooms : [],
          walls: Array.isArray(fl.walls) ? fl.walls : [],
        }))
      : [],
    space_base_overrides: rawWs.space_base_overrides ?? {},
    billing_items: Array.isArray(rawWs.billing_items) ? rawWs.billing_items : [],
  };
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
  payload: SaveProjectPayload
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
