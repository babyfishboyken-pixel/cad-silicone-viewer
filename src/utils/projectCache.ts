import type { ProjectListItem, WorkspaceState } from '../types/project';
import { detectMobileOrTablet } from '../services/localEngineApi';

const DB_NAME = 'cad_silicone_viewer_cache_v1';
const DB_VERSION = 1;
const STORE_PROJECTS = 'projects';
const MAX_CACHED_PROJECTS_MOBILE = 5;
const MAX_CACHED_PROJECTS_DESKTOP = 12;

export function getMaxCachedProjects(): number {
  return detectMobileOrTablet() ? MAX_CACHED_PROJECTS_MOBILE : MAX_CACHED_PROJECTS_DESKTOP;
}

const STORAGE_LAST_ACTIVE_PROJECT_ID = 'cad_silicone_last_active_project_id';
const STORAGE_PROJECT_LIST_META = 'cad_silicone_project_list_meta';
const STORAGE_PROJECT_ORDER = 'cad_silicone_project_order_v1';
const STORAGE_WORKFLOW_PROGRESS_META = 'cad_silicone_workflow_progress_v1';
const STORAGE_PROJECT_LAST_TAB = 'cad_silicone_project_last_tab_v1';

export interface CachedProjectRecord {
  projectId: string;
  workspace: WorkspaceState;
  updatedAt: string;
  lastAccessedAt: number;
}

// Graceful in-memory fallback when browser private mode disables IndexedDB
const memoryFallback = new Map<string, CachedProjectRecord>();
let dbPromise: Promise<IDBDatabase | null> | null = null;

function isIndexedDbAvailable(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
  } catch {
    return false;
  }
}

function openCacheDb(): Promise<IDBDatabase | null> {
  if (!isIndexedDbAvailable()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
          const store = db.createObjectStore(STORE_PROJECTS, { keyPath: 'projectId' });
          store.createIndex('lastAccessedAt', 'lastAccessedAt', { unique: false });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

function evictMemoryLru(): void {
  const maxCached = getMaxCachedProjects();
  if (memoryFallback.size <= maxCached) return;
  const entries = Array.from(memoryFallback.values()).sort(
    (a, b) => a.lastAccessedAt - b.lastAccessedAt
  );
  const toDrop = entries.length - maxCached;
  for (let i = 0; i < toDrop; i++) {
    memoryFallback.delete(entries[i].projectId);
  }
}

async function evictIndexedDbLru(db: IDBDatabase): Promise<void> {
  const maxCached = getMaxCachedProjects();
  return new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_PROJECTS, 'readwrite');
      const store = tx.objectStore(STORE_PROJECTS);
      const getAllReq = store.getAll();
      getAllReq.onsuccess = () => {
        const items = (getAllReq.result as CachedProjectRecord[]) || [];
        if (items.length > maxCached) {
          items.sort((a, b) => (a.lastAccessedAt || 0) - (b.lastAccessedAt || 0));
          const excess = items.length - maxCached;
          for (let i = 0; i < excess; i++) {
            store.delete(items[i].projectId);
          }
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

/**
 * Reads a cached full project from IndexedDB (falling back to in-memory cache if unavailable)
 * and refreshes its `lastAccessedAt` timestamp for LRU retention.
 */
export async function getCachedProject(projectId: string): Promise<CachedProjectRecord | null> {
  const key = String(projectId || '').trim();
  if (!key) return null;

  const db = await openCacheDb();
  if (!db) {
    const mem = memoryFallback.get(key);
    if (!mem) return null;
    mem.lastAccessedAt = Date.now();
    return mem;
  }

  return new Promise<CachedProjectRecord | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_PROJECTS, 'readwrite');
      const store = tx.objectStore(STORE_PROJECTS);
      const req = store.get(key);
      req.onsuccess = () => {
        const rec = req.result as CachedProjectRecord | undefined;
        if (!rec || !rec.workspace) {
          resolve(null);
          return;
        }
        const touched: CachedProjectRecord = {
          ...rec,
          lastAccessedAt: Date.now(),
        };
        try {
          store.put(touched);
        } catch {
          // ignore touch failure
        }
        memoryFallback.set(key, touched);
        resolve(touched);
      };
      req.onerror = () => {
        resolve(memoryFallback.get(key) ?? null);
      };
    } catch {
      resolve(memoryFallback.get(key) ?? null);
    }
  });
}

/**
 * Stores a single project's complete workspace state + server `updatedAt` in IndexedDB,
 * enforcing automatic LRU eviction to keep at most 20 most recently used projects.
 */
export async function putCachedProject(
  projectId: string,
  workspace: WorkspaceState,
  updatedAt: string
): Promise<void> {
  const key = String(projectId || '').trim();
  if (!key) return;

  const record: CachedProjectRecord = {
    projectId: key,
    workspace,
    updatedAt: String(updatedAt || '').trim(),
    lastAccessedAt: Date.now(),
  };

  memoryFallback.set(key, record);
  evictMemoryLru();

  const db = await openCacheDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_PROJECTS, 'readwrite');
      tx.objectStore(STORE_PROJECTS).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });

  await evictIndexedDbLru(db);
}

/**
 * Deletes a single project's IndexedDB cache entry (e.g. after cloud deletion).
 */
export async function deleteCachedProject(projectId: string): Promise<void> {
  const key = String(projectId || '').trim();
  if (!key) return;

  memoryFallback.delete(key);

  const db = await openCacheDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_PROJECTS, 'readwrite');
      tx.objectStore(STORE_PROJECTS).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

/**
 * Clears all cached full projects from IndexedDB (e.g. when clearing cloud credentials).
 */
export async function clearAllCachedProjects(): Promise<void> {
  memoryFallback.clear();

  const db = await openCacheDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_PROJECTS, 'readwrite');
      tx.objectStore(STORE_PROJECTS).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

// =========================================================================
// Lightweight localStorage Metadata (Strictly < 5 KB — NEVER stores 2D geometry!)
// =========================================================================

export function loadLastActiveProjectId(): string {
  try {
    return (localStorage.getItem(STORAGE_LAST_ACTIVE_PROJECT_ID) || '').trim();
  } catch {
    return '';
  }
}

export function saveLastActiveProjectId(projectId: string): void {
  try {
    const clean = String(projectId || '').trim();
    if (clean) {
      localStorage.setItem(STORAGE_LAST_ACTIVE_PROJECT_ID, clean);
    } else {
      localStorage.removeItem(STORAGE_LAST_ACTIVE_PROJECT_ID);
    }
  } catch {
    // ignore storage quota / private mode errors
  }
}

export function loadCachedProjectListMeta(): ProjectListItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_PROJECT_LIST_META);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((p) => p && typeof p === 'object' && typeof p.project_name === 'string')
      .map((p) => ({
        project_name: String(p.project_name),
        updated_at: String(p.updated_at || ''),
        source: p.source ? String(p.source) : undefined,
        confirmed_total: typeof p.confirmed_total === 'number' ? p.confirmed_total : undefined,
        pending_total: typeof p.pending_total === 'number' ? p.pending_total : undefined,
        pending_count: typeof p.pending_count === 'number' ? p.pending_count : undefined,
        standard_floors: typeof p.standard_floors === 'number' ? p.standard_floors : undefined,
        unit_count: typeof p.unit_count === 'number' ? p.unit_count : undefined,
        bath_count: typeof p.bath_count === 'number' ? p.bath_count : undefined,
      }));
  } catch {
    return [];
  }
}

export function saveCachedProjectListMeta(projects: ProjectListItem[]): void {
  try {
    // Strip to strict lightweight metadata fields only so localStorage stays tiny (< 5 KB)
    const slim: ProjectListItem[] = projects.map((p) => ({
      project_name: p.project_name,
      updated_at: p.updated_at || '',
      source: p.source,
      confirmed_total: p.confirmed_total,
      pending_total: p.pending_total,
      pending_count: p.pending_count,
      standard_floors: p.standard_floors,
      unit_count: p.unit_count,
      bath_count: p.bath_count,
    }));
    localStorage.setItem(STORAGE_PROJECT_LIST_META, JSON.stringify(slim));
  } catch {
    // ignore quota errors
  }
}

export function clearProjectMetaCache(): void {
  try {
    localStorage.removeItem(STORAGE_LAST_ACTIVE_PROJECT_ID);
    localStorage.removeItem(STORAGE_PROJECT_LIST_META);
    localStorage.removeItem(STORAGE_PROJECT_ORDER);
    localStorage.removeItem(STORAGE_WORKFLOW_PROGRESS_META);
    localStorage.removeItem(STORAGE_PROJECT_LAST_TAB);
  } catch {
    // ignore
  }
}

export function loadWorkflowProgressMetaMap(): Record<string, number> {
  try {
    const raw = localStorage.getItem(STORAGE_WORKFLOW_PROGRESS_META);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 6) {
        out[k] = Math.round(v);
      }
    }
    return out;
  } catch {
    return {};
  }
}

function saveWorkflowProgressMetaMap(map: Record<string, number>): void {
  try {
    localStorage.setItem(STORAGE_WORKFLOW_PROGRESS_META, JSON.stringify(map));
  } catch {
    // ignore quota errors
  }
}

export function saveProjectWorkflowCount(projectName: string, completedCount: number): void {
  const key = String(projectName || '').trim();
  if (!key) return;
  const map = loadWorkflowProgressMetaMap();
  map[key] = Math.max(0, Math.min(6, Math.round(completedCount)));
  saveWorkflowProgressMetaMap(map);
}

export function renameProjectWorkflowCount(oldName: string, newName: string): void {
  const from = String(oldName || '').trim();
  const to = String(newName || '').trim();
  if (!from || !to || from === to) return;
  const map = loadWorkflowProgressMetaMap();
  if (from in map) {
    map[to] = map[from];
    delete map[from];
    saveWorkflowProgressMetaMap(map);
  }
}

export function removeProjectWorkflowCount(projectName: string): void {
  const key = String(projectName || '').trim();
  if (!key) return;
  const map = loadWorkflowProgressMetaMap();
  if (key in map) {
    delete map[key];
    saveWorkflowProgressMetaMap(map);
  }
}

function loadProjectLastTabMap(): Record<string, string> {
  try {
    const raw = localStorage.getItem(STORAGE_PROJECT_LAST_TAB);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string' && v.trim()) out[k] = v.trim();
    }
    return out;
  } catch {
    return {};
  }
}

function saveProjectLastTabMap(map: Record<string, string>): void {
  try {
    localStorage.setItem(STORAGE_PROJECT_LAST_TAB, JSON.stringify(map));
  } catch {
    // ignore quota errors
  }
}

export function loadProjectLastTab(projectName: string): string | null {
  const key = String(projectName || '').trim();
  if (!key) return null;
  return loadProjectLastTabMap()[key] ?? null;
}

export function saveProjectLastTab(projectName: string, tab: string): void {
  const key = String(projectName || '').trim();
  const cleanTab = String(tab || '').trim();
  if (!key || !cleanTab) return;
  const map = loadProjectLastTabMap();
  if (map[key] === cleanTab) return;
  map[key] = cleanTab;
  saveProjectLastTabMap(map);
}

export function renameProjectLastTab(oldName: string, newName: string): void {
  const from = String(oldName || '').trim();
  const to = String(newName || '').trim();
  if (!from || !to || from === to) return;
  const map = loadProjectLastTabMap();
  if (from in map) {
    map[to] = map[from];
    delete map[from];
    saveProjectLastTabMap(map);
  }
}

export function removeProjectLastTab(projectName: string): void {
  const key = String(projectName || '').trim();
  if (!key) return;
  const map = loadProjectLastTabMap();
  if (key in map) {
    delete map[key];
    saveProjectLastTabMap(map);
  }
}

function normalizeOrderIds(ids: unknown): string[] {
  if (!Array.isArray(ids)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of ids) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

export function loadProjectOrder(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_PROJECT_ORDER);
    if (!raw) return [];
    return normalizeOrderIds(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function saveProjectOrder(orderIds: string[]): void {
  try {
    const clean = normalizeOrderIds(orderIds);
    localStorage.setItem(STORAGE_PROJECT_ORDER, JSON.stringify(clean));
  } catch {
    // ignore quota errors
  }
}

export function renameProjectInOrder(oldId: string, newId: string): string[] {
  const from = String(oldId || '').trim();
  const to = String(newId || '').trim();
  const current = loadProjectOrder();
  if (!from || !to || from === to) return current;
  const replaced = current.map((id) => (id === from ? to : id));
  const deduped = normalizeOrderIds(replaced);
  saveProjectOrder(deduped);
  return deduped;
}

export function removeProjectFromOrder(targetId: string): string[] {
  const target = String(targetId || '').trim();
  const current = loadProjectOrder();
  if (!target) return current;
  const next = current.filter((id) => id !== target);
  saveProjectOrder(next);
  return next;
}

export function applyProjectOrder<T extends { id: string }>(
  items: T[],
  savedOrder: string[],
  demoId = '__demo__'
): T[] {
  const orderIndex = new Map<string, number>();
  normalizeOrderIds(savedOrder).forEach((id, idx) => orderIndex.set(id, idx));

  const newCloud: T[] = [];
  const known: T[] = [];
  const demoIfNew: T[] = [];

  for (const item of items) {
    if (orderIndex.has(item.id)) {
      known.push(item);
    } else if (item.id === demoId) {
      demoIfNew.push(item);
    } else {
      newCloud.push(item);
    }
  }

  known.sort((a, b) => (orderIndex.get(a.id) ?? 0) - (orderIndex.get(b.id) ?? 0));
  return [...newCloud, ...known, ...demoIfNew];
}
