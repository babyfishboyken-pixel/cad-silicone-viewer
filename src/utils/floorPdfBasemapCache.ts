import type { CadLayer, CadLineTuple } from '../types/project';
import { detectMobileOrTablet } from '../services/localEngineApi';

const MAX_CACHED_BASEMAPS_MOBILE = 12;
const MAX_CACHED_BASEMAPS_DESKTOP = 24;

export function getMaxCachedBasemaps(): number {
  return detectMobileOrTablet() ? MAX_CACHED_BASEMAPS_MOBILE : MAX_CACHED_BASEMAPS_DESKTOP;
}

export interface PdfOverlayMatrix {
  a: number;
  b: number;
  e: number;
  f: number;
}

export interface PdfOverlayAdjust {
  offsetX: number;
  offsetY: number;
  scaleFactor: number;
  rotationDeg: number;
}

export const DEFAULT_PDF_OVERLAY_ADJUST: PdfOverlayAdjust = {
  offsetX: 0,
  offsetY: 0,
  scaleFactor: 1,
  rotationDeg: 0,
};

export interface FloorPdfBasemapRecord {
  key: string; // `${projectId}::${floorId}`
  projectId: string;
  floorId: string;
  fileName: string;
  pageNumber: number;
  totalPages: number;
  vectorLayers?: CadLayer[];
  hiddenLayers?: string[];
  cloudUpdatedAt?: string;
  driveFileId?: string;
  layersDriveFileId?: string;
  pdfBlob?: Blob;
  imageBlob?: Blob;
  imageWidth?: number;
  imageHeight?: number;
  transform?: PdfOverlayMatrix;
  adjust?: PdfOverlayAdjust;
  visible: boolean;
  opacity: number; // 0.15..1.0
  updatedAt: number;
}

export interface Point2 {
  x: number;
  y: number;
}

const DB_NAME = 'cad_silicone_floor_pdf_basemaps_v1';
const DB_VERSION = 1;
const STORE_BASEMAPS = 'basemaps';

const memoryFallback = new Map<string, FloorPdfBasemapRecord>();
let dbPromise: Promise<IDBDatabase | null> | null = null;

function isIndexedDbAvailable(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
  } catch {
    return false;
  }
}

function openBasemapDb(): Promise<IDBDatabase | null> {
  if (!isIndexedDbAvailable()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_BASEMAPS)) {
          db.createObjectStore(STORE_BASEMAPS, { keyPath: 'key' });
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
      req.onblocked = () => resolve(null);
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

export function makeBasemapKey(projectId: string, floorId: string): string {
  const pid = String(projectId || 'default').trim() || 'default';
  const fid = String(floorId || 'floor').trim() || 'floor';
  return `${pid}::${fid}`;
}

export async function getFloorPdfBasemap(
  projectId: string,
  floorId: string
): Promise<FloorPdfBasemapRecord | null> {
  const key = makeBasemapKey(projectId, floorId);
  const db = await openBasemapDb();
  if (!db) {
    return memoryFallback.get(key) ?? null;
  }
  return new Promise<FloorPdfBasemapRecord | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_BASEMAPS, 'readonly');
      const store = tx.objectStore(STORE_BASEMAPS);
      const req = store.get(key);
      req.onsuccess = () => {
        resolve((req.result as FloorPdfBasemapRecord | undefined) ?? null);
      };
      req.onerror = () => resolve(memoryFallback.get(key) ?? null);
    } catch {
      resolve(memoryFallback.get(key) ?? null);
    }
  });
}

function evictMemoryBasemapLru(): void {
  const maxCached = getMaxCachedBasemaps();
  if (memoryFallback.size <= maxCached) return;
  const entries = Array.from(memoryFallback.values()).sort(
    (a, b) => (a.updatedAt || 0) - (b.updatedAt || 0)
  );
  const toDrop = entries.length - maxCached;
  for (let i = 0; i < toDrop; i++) {
    memoryFallback.delete(entries[i].key);
  }
}

async function evictBasemapLru(db: IDBDatabase): Promise<void> {
  const maxCached = getMaxCachedBasemaps();
  return new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_BASEMAPS, 'readwrite');
      const store = tx.objectStore(STORE_BASEMAPS);
      const getAllReq = store.getAll();
      getAllReq.onsuccess = () => {
        const items = (getAllReq.result as FloorPdfBasemapRecord[]) || [];
        if (items.length > maxCached) {
          items.sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0));
          const excess = items.length - maxCached;
          for (let i = 0; i < excess; i++) {
            store.delete(items[i].key);
            memoryFallback.delete(items[i].key);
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

export async function saveFloorPdfBasemap(record: FloorPdfBasemapRecord): Promise<void> {
  memoryFallback.set(record.key, record);
  evictMemoryBasemapLru();
  const db = await openBasemapDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_BASEMAPS, 'readwrite');
      const store = tx.objectStore(STORE_BASEMAPS);
      store.put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
  await evictBasemapLru(db);
}

export async function clearAllFloorPdfBasemaps(): Promise<void> {
  memoryFallback.clear();
  const db = await openBasemapDb();
  if (!db) return;
  return new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_BASEMAPS, 'readwrite');
      tx.objectStore(STORE_BASEMAPS).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function deleteFloorPdfBasemap(projectId: string, floorId: string): Promise<void> {
  const key = makeBasemapKey(projectId, floorId);
  memoryFallback.delete(key);
  const db = await openBasemapDb();
  if (!db) return;
  return new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_BASEMAPS, 'readwrite');
      tx.objectStore(STORE_BASEMAPS).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

/**
 * Solves similarity transform (uniform scale + rotation + translation):
 *   svgX = a * pdfX - b * pdfY + e
 *   svgY = b * pdfX + a * pdfY + f
 * Equivalent to SVG transform="matrix(a b -b a e f)".
 */
export function solveTwoPointOverlayMatrix(
  pdfP1: Point2,
  pdfP2: Point2,
  svgP1: Point2,
  svgP2: Point2
): { matrix: PdfOverlayMatrix; scale: number; rotationDeg: number } | null {
  const dxP = pdfP2.x - pdfP1.x;
  const dyP = pdfP2.y - pdfP1.y;
  const lenP2 = dxP * dxP + dyP * dyP;
  const dxS = svgP2.x - svgP1.x;
  const dyS = svgP2.y - svgP1.y;
  const lenS2 = dxS * dxS + dyS * dyS;

  if (lenP2 < 1e-6 || lenS2 < 1e-9) return null;

  const a = (dxP * dxS + dyP * dyS) / lenP2;
  const b = (dxP * dyS - dyP * dxS) / lenP2;
  const e = svgP1.x - (a * pdfP1.x - b * pdfP1.y);
  const f = svgP1.y - (b * pdfP1.x + a * pdfP1.y);

  const scale = Math.hypot(a, b);
  const rotationDeg = (Math.atan2(b, a) * 180) / Math.PI;

  return {
    matrix: { a, b, e, f },
    scale,
    rotationDeg,
  };
}

/**
 * Applies fine-tune offset, center-anchored scaleFactor, and rotationDeg
 * on top of the 2-point similarity matrix so scaling/rotating never drifts the image center.
 */
export function composePdfOverlayMatrix(
  base: PdfOverlayMatrix,
  imageWidth: number,
  imageHeight: number,
  adjust?: PdfOverlayAdjust
): PdfOverlayMatrix {
  if (!adjust) return base;
  const s = Number.isFinite(adjust.scaleFactor) && adjust.scaleFactor > 0 ? adjust.scaleFactor : 1;
  const rad = ((Number.isFinite(adjust.rotationDeg) ? adjust.rotationDeg : 0) * Math.PI) / 180;
  const ox = Number.isFinite(adjust.offsetX) ? adjust.offsetX : 0;
  const oy = Number.isFinite(adjust.offsetY) ? adjust.offsetY : 0;

  if (s === 1 && rad === 0 && ox === 0 && oy === 0) {
    return base;
  }

  const cxPdf = imageWidth / 2;
  const cyPdf = imageHeight / 2;
  const cx = base.a * cxPdf - base.b * cyPdf + base.e;
  const cy = base.b * cxPdf + base.a * cyPdf + base.f;

  const ka = s * Math.cos(rad);
  const kb = s * Math.sin(rad);
  const a = ka * base.a - kb * base.b;
  const b = kb * base.a + ka * base.b;
  const e = cx + ox - (a * cxPdf - b * cyPdf);
  const f = cy + oy - (b * cxPdf + a * cyPdf);

  return { a, b, e, f };
}

/**
 * Applies fine-tune offset, center-anchored scaleFactor, and rotationDeg to vector CadLayer[]
 * for high-DPI canvas rendering without mutating the stored base alignment.
 */
export function transformVectorLayersByAdjust(
  layers: CadLayer[],
  adjust?: PdfOverlayAdjust,
  yUp = false
): CadLayer[] {
  if (!adjust || layers.length === 0) return layers;
  const s = Number.isFinite(adjust.scaleFactor) && adjust.scaleFactor > 0 ? adjust.scaleFactor : 1;
  const rotDeg = Number.isFinite(adjust.rotationDeg) ? adjust.rotationDeg : 0;
  const ox = Number.isFinite(adjust.offsetX) ? adjust.offsetX : 0;
  // Note: UI "up" (negative offsetY in screen space) means +Y when yUp=true
  const oy = Number.isFinite(adjust.offsetY) ? (yUp ? -adjust.offsetY : adjust.offsetY) : 0;

  if (s === 1 && rotDeg === 0 && ox === 0 && oy === 0) {
    return layers;
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const l of layers) {
    for (const [x1, y1, x2, y2] of l.lines) {
      if (x1 < minX) minX = x1;
      if (x1 > maxX) maxX = x1;
      if (x2 < minX) minX = x2;
      if (x2 > maxX) maxX = x2;
      if (y1 < minY) minY = y1;
      if (y1 > maxY) maxY = y1;
      if (y2 < minY) minY = y2;
      if (y2 > maxY) maxY = y2;
    }
  }
  if (!Number.isFinite(minX)) return layers;

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  // Clockwise visual rotation when yUp=true corresponds to negative math angle
  const rad = ((yUp ? -rotDeg : rotDeg) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const txPt = (x: number, y: number): [number, number] => {
    const dx = (x - cx) * s;
    const dy = (y - cy) * s;
    return [cx + ox + (dx * cos - dy * sin), cy + oy + (dx * sin + dy * cos)];
  };

  return layers.map((layer) => ({
    ...layer,
    lines: layer.lines.map(([x1, y1, x2, y2]): CadLineTuple => {
      const [nx1, ny1] = txPt(x1, y1);
      const [nx2, ny2] = txPt(x2, y2);
      return [nx1, ny1, nx2, ny2];
    }),
  }));
}

let workerInitialized = false;

export async function renderPdfPageToImageBlob(
  pdfBlob: Blob,
  requestedPage = 1
): Promise<{
  totalPages: number;
  pageNumber: number;
  imageBlob: Blob;
  width: number;
  height: number;
}> {
  const [pdfjsLib, workerModule] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);

  if (!workerInitialized) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = workerModule.default;
    workerInitialized = true;
  }

  const data = new Uint8Array(await pdfBlob.arrayBuffer());
  const loadingTask = pdfjsLib.getDocument({ data });
  const pdf = await loadingTask.promise;

  try {
    const totalPages = Math.max(1, pdf.numPages || 1);
    const pageNumber = Math.min(totalPages, Math.max(1, Math.floor(requestedPage || 1)));
    const page = await pdf.getPage(pageNumber);

    const baseViewport = page.getViewport({ scale: 1 });
    const maxDim = Math.max(baseViewport.width, baseViewport.height, 1);
    // Keep longest side ~2600px for crisp vector lines without blowing mobile RAM
    const targetScale = Math.min(3.5, Math.max(1.25, 2600 / maxDim));
    const viewport = page.getViewport({ scale: targetScale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('無法建立畫布渲染 PDF 頁面');
    }

    // White background so dark architectural lines remain crisp
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({
      canvas,
      canvasContext: ctx,
      viewport,
    }).promise;

    const imageBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error('PDF 頁面轉換圖片失敗'));
        },
        'image/png',
        0.92
      );
    });

    return {
      totalPages,
      pageNumber,
      imageBlob,
      width: canvas.width,
      height: canvas.height,
    };
  } finally {
    try {
      await loadingTask.destroy();
    } catch {
      // ignore cleanup error
    }
  }
}
