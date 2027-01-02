import { clearAllFloorPdfBasemaps } from './floorPdfBasemapCache';
import { clearAllCachedProjects } from './projectCache';

export interface AppVersionInfo {
  version: string;
  buildTime: string;
  fullVersion: string;
}

/**
 * Checks `./version.json` with `cache: 'no-store'` to detect a newly deployed build.
 * Returns the remote version info when it differs from the running bundle, otherwise `null`.
 */
export async function checkForNewAppVersion(): Promise<AppVersionInfo | null> {
  if (typeof window === 'undefined' || import.meta.env.DEV) {
    return null;
  }
  try {
    const res = await fetch(`./version.json?_t=${Date.now()}`, {
      method: 'GET',
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Partial<AppVersionInfo>;
    const fullVersion = typeof data.fullVersion === 'string' ? data.fullVersion.trim() : '';
    const version = typeof data.version === 'string' ? data.version.trim() : '';
    const buildTime = typeof data.buildTime === 'string' ? data.buildTime.trim() : '';
    if (!fullVersion || fullVersion === __APP_FULL_VERSION__) {
      return null;
    }
    return { version: version || fullVersion, buildTime, fullVersion };
  } catch {
    return null;
  }
}

/**
 * Strips the transient `_v` cache-busting query param added by force refresh
 * without disturbing any other params or hash.
 */
export function stripVersionQueryParam(): void {
  if (typeof window === 'undefined') return;
  try {
    const params = new URLSearchParams(window.location.search);
    if (!params.has('_v')) return;
    params.delete('_v');
    const cleanQuery = params.toString();
    const cleanUrl =
      window.location.pathname +
      (cleanQuery ? `?${cleanQuery}` : '') +
      window.location.hash;
    window.history.replaceState({}, document.title, cleanUrl);
  } catch {
    // ignore history errors
  }
}

/**
 * Safely updates the frontend bundle and clears heavy visual/project IndexedDB caches
 * while strictly preserving ALL LocalStorage entries (GAS URL, API Secret, Engine URL, etc.).
 */
export async function forceRefreshAppPreservingCredentials(options?: {
  clearVisualCaches?: boolean;
}): Promise<void> {
  if (typeof window === 'undefined') return;
  const clearVisualCaches = options?.clearVisualCaches !== false;

  const cleanupTasks: Promise<unknown>[] = [];

  if ('serviceWorker' in navigator && typeof navigator.serviceWorker?.getRegistrations === 'function') {
    cleanupTasks.push(
      navigator.serviceWorker
        .getRegistrations()
        .then((regs) => Promise.all(regs.map((r) => r.unregister())))
        .catch(() => undefined)
    );
  }

  if (typeof window.caches !== 'undefined' && typeof window.caches.keys === 'function') {
    cleanupTasks.push(
      window.caches
        .keys()
        .then((keys) => Promise.all(keys.map((k) => window.caches.delete(k))))
        .catch(() => undefined)
    );
  }

  if (clearVisualCaches) {
    cleanupTasks.push(clearAllCachedProjects().catch(() => undefined));
    cleanupTasks.push(clearAllFloorPdfBasemaps().catch(() => undefined));
  }

  await Promise.allSettled(cleanupTasks);

  const params = new URLSearchParams(window.location.search);
  params.set('_v', String(Date.now()));
  const nextUrl = `${window.location.pathname}?${params.toString()}${window.location.hash}`;
  window.location.replace(nextUrl);
}
