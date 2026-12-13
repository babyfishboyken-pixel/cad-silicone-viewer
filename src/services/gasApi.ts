import type {
  BlockDefinition,
  BuilderTemplate,
  GasConfig,
  ProjectListItem,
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

export async function fetchProjectList(config: GasConfig): Promise<ProjectListItem[]> {
  const data = await gasGet<unknown>(config, { action: 'list_projects' });
  if (Array.isArray(data)) {
    return data as ProjectListItem[];
  }
  if (data && typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    const list = obj.projects ?? obj.data ?? obj.items;
    if (Array.isArray(list)) return list as ProjectListItem[];
  }
  return [];
}

export async function fetchProjectState(
  config: GasConfig,
  projectId: string
): Promise<WorkspaceState> {
  const data = await gasGet<Record<string, unknown>>(config, {
    action: 'get_project',
    project_id: projectId,
  });
  const ws = (data.workspace_state ?? data.data ?? data) as WorkspaceState;
  if (!ws || !ws.standard_floor || !ws.schedule_dict) {
    throw new Error('雲端案場資料格式缺少標準層或門窗字典');
  }
  return ws;
}

export async function saveProjectToCloud(
  config: GasConfig,
  payload: SaveProjectPayload
): Promise<{ ok?: boolean; message?: string; updated_at?: string }> {
  return gasPost(config, {
    action: 'save_project',
    payload,
  });
}

export async function fetchCloudTemplates(config: GasConfig): Promise<{
  templates: BuilderTemplate[];
  custom_blocks: BlockDefinition[];
}> {
  const data = await gasGet<Record<string, unknown>>(config, {
    action: 'get_templates',
  });
  const container = (data.data as Record<string, unknown>) ?? data;
  const templates = Array.isArray(container.templates)
    ? (container.templates as BuilderTemplate[])
    : [];
  const custom_blocks = Array.isArray(container.custom_blocks)
    ? (container.custom_blocks as BlockDefinition[])
    : [];
  return { templates, custom_blocks };
}

export async function saveCloudTemplates(
  config: GasConfig,
  templates: BuilderTemplate[],
  customBlocks: BlockDefinition[]
): Promise<{ ok?: boolean; message?: string }> {
  return gasPost(config, {
    action: 'save_templates',
    payload: {
      templates,
      custom_blocks: customBlocks,
    },
  });
}
