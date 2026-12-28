const STORAGE_DEVICE_ID = 'cad_silicone_device_id_v1';
const STORAGE_UNCERTAIN_SAVES = 'cad_silicone_uncertain_saves_v1';
const UNCERTAIN_SAVE_TTL_MS = 10 * 60 * 1000;

export interface DeviceIdentity {
  deviceId: string;
  shortCode: string;
  label: string;
}

export interface UncertainSelfSaveRecord {
  projectName: string;
  deviceId: string;
  sourceLabel: string;
  clientSaveId: string;
  baseUpdatedAt: string;
  startedAtMs: number;
}

let cachedDeviceIdentity: DeviceIdentity | null = null;

function generateRandomCode(length: number): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const buf = new Uint8Array(length);
      crypto.getRandomValues(buf);
      for (let i = 0; i < length; i++) {
        out += alphabet[buf[i] % alphabet.length];
      }
      return out;
    }
  } catch {
    // fallback to Math.random
  }
  for (let i = 0; i < length; i++) {
    out += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return out;
}

function detectDeviceTypeAndBrowser(): { deviceType: string; browser: string } {
  if (typeof navigator === 'undefined') {
    return { deviceType: '電腦', browser: '瀏覽器' };
  }
  const ua = navigator.userAgent || '';
  const maxTouchPoints = typeof navigator.maxTouchPoints === 'number' ? navigator.maxTouchPoints : 0;

  let deviceType = '電腦';
  if (/iPad/i.test(ua) || (/Macintosh/i.test(ua) && maxTouchPoints > 1) || (/Android/i.test(ua) && !/Mobile/i.test(ua)) || /Tablet/i.test(ua)) {
    deviceType = '平板';
  } else if (/iPhone|iPod|Android.*Mobile|Mobile/i.test(ua)) {
    deviceType = '手機';
  }

  let browser = '瀏覽器';
  if (/Edg\//i.test(ua)) {
    browser = 'Edge';
  } else if (/LINE\//i.test(ua)) {
    browser = 'LINE';
  } else if (/Firefox|FxiOS/i.test(ua)) {
    browser = 'Firefox';
  } else if (/Chrome|CriOS/i.test(ua)) {
    browser = 'Chrome';
  } else if (/Safari/i.test(ua)) {
    browser = 'Safari';
  }

  return { deviceType, browser };
}

export function getDeviceIdentity(): DeviceIdentity {
  if (cachedDeviceIdentity) return cachedDeviceIdentity;

  let deviceId = '';
  try {
    deviceId = (localStorage.getItem(STORAGE_DEVICE_ID) || '').trim();
    if (!deviceId || !/^dev_[A-Z0-9]{6,16}$/i.test(deviceId)) {
      deviceId = `dev_${generateRandomCode(8)}`;
      localStorage.setItem(STORAGE_DEVICE_ID, deviceId);
    }
  } catch {
    deviceId = `dev_${generateRandomCode(8)}`;
  }

  const shortCode = deviceId.replace(/^dev_/i, '').slice(0, 4).toUpperCase();
  const { deviceType, browser } = detectDeviceTypeAndBrowser();
  const identity: DeviceIdentity = {
    deviceId,
    shortCode,
    label: `${deviceType} ${browser} #${shortCode}`,
  };
  cachedDeviceIdentity = identity;
  return identity;
}

export function generateClientSaveId(): string {
  const dev = getDeviceIdentity();
  return `${dev.shortCode}_${Date.now().toString(36)}_${generateRandomCode(4)}`;
}

export function parseTimestampMs(raw?: string | null): number | null {
  const s = String(raw ?? '').trim();
  if (!s) return null;

  if (/^\d{10,13}$/.test(s)) {
    const n = Number(s);
    if (!Number.isFinite(n)) return null;
    return s.length === 10 ? n * 1000 : n;
  }

  // Legacy GAS Taiwan local time without timezone, e.g. "2026-12-28 15:26:38"
  if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}\s+\d{1,2}:\d{2}(:\d{2})?$/.test(s)) {
    const normalized = s.replace(/\//g, '-').replace(/\s+/, 'T');
    const withSec = /^\d{4}-\d{1,2}-\d{1,2}T\d{1,2}:\d{2}$/.test(normalized)
      ? `${normalized}:00`
      : normalized;
    const ms = Date.parse(`${withSec}+08:00`);
    return Number.isFinite(ms) ? ms : null;
  }

  const ms = Date.parse(s);
  return Number.isFinite(ms) ? ms : null;
}

export function areTimestampsEquivalent(
  a?: string | null,
  b?: string | null,
  toleranceMs = 1000
): boolean {
  const cleanA = String(a ?? '').trim();
  const cleanB = String(b ?? '').trim();
  if (!cleanA && !cleanB) return true;
  if (!cleanA || !cleanB) return false;
  const msA = parseTimestampMs(cleanA);
  const msB = parseTimestampMs(cleanB);
  if (msA !== null && msB !== null) {
    return Math.abs(msA - msB) <= toleranceMs;
  }
  return cleanA === cleanB;
}

export function isCloudTimestampNewer(
  cloudTs?: string | null,
  localTs?: string | null,
  toleranceMs = 1000
): boolean {
  const cleanCloud = String(cloudTs ?? '').trim();
  const cleanLocal = String(localTs ?? '').trim();
  if (!cleanCloud) return false;
  if (!cleanLocal) return true;
  const cloudMs = parseTimestampMs(cleanCloud);
  const localMs = parseTimestampMs(cleanLocal);
  if (cloudMs !== null && localMs !== null) {
    return cloudMs > localMs + toleranceMs;
  }
  return cleanCloud !== cleanLocal;
}

export function formatTaiwanDateTime(raw?: string | null): string {
  const s = String(raw ?? '').trim();
  if (!s) return '未知';
  const ms = parseTimestampMs(s);
  if (ms === null) return s;
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Taipei',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(new Date(ms));
    const get = (t: string) => parts.find((p) => p.type === t)?.value || '00';
    return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}:${get('second')}`;
  } catch {
    return s;
  }
}

export function formatTimeDiffLabel(
  cloudTs?: string | null,
  localTs?: string | null
): string | null {
  const cloudMs = parseTimestampMs(cloudTs);
  const localMs = parseTimestampMs(localTs);
  if (cloudMs === null || localMs === null) return null;

  const diffSec = Math.round((cloudMs - localMs) / 1000);
  const absSec = Math.abs(diffSec);
  if (absSec <= 1) {
    return '兩邊時間幾乎相同（相差 < 1 秒）';
  }

  let dur = '';
  if (absSec < 60) {
    dur = `${absSec} 秒`;
  } else if (absSec < 3600) {
    const m = Math.floor(absSec / 60);
    const s = absSec % 60;
    dur = `${m} 分${s > 0 ? ` ${s} 秒` : ''}`;
  } else if (absSec < 86400) {
    const h = Math.floor(absSec / 3600);
    const m = Math.floor((absSec % 3600) / 60);
    dur = `${h} 小時${m > 0 ? ` ${m} 分` : ''}`;
  } else {
    const d = Math.floor(absSec / 86400);
    const h = Math.floor((absSec % 86400) / 3600);
    dur = `${d} 天${h > 0 ? ` ${h} 小時` : ''}`;
  }

  return diffSec > 0 ? `雲端較新（相差 ${dur}）` : `本機基準較新（相差 ${dur}）`;
}

function readUncertainSavesMap(): Record<string, UncertainSelfSaveRecord> {
  try {
    const raw = localStorage.getItem(STORAGE_UNCERTAIN_SAVES);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, UncertainSelfSaveRecord>;
  } catch {
    return {};
  }
}

function writeUncertainSavesMap(map: Record<string, UncertainSelfSaveRecord>): void {
  try {
    if (Object.keys(map).length === 0) {
      localStorage.removeItem(STORAGE_UNCERTAIN_SAVES);
    } else {
      localStorage.setItem(STORAGE_UNCERTAIN_SAVES, JSON.stringify(map));
    }
  } catch {
    // ignore storage quota errors
  }
}

export function recordUncertainSelfSave(rec: UncertainSelfSaveRecord): void {
  const key = String(rec.projectName || '').trim();
  if (!key) return;
  const map = readUncertainSavesMap();
  map[key] = rec;
  writeUncertainSavesMap(map);
}

export function clearUncertainSelfSave(projectName: string): void {
  const key = String(projectName || '').trim();
  if (!key) return;
  const map = readUncertainSavesMap();
  if (key in map) {
    delete map[key];
    writeUncertainSavesMap(map);
  }
}

export function clearAllUncertainSelfSaves(): void {
  try {
    localStorage.removeItem(STORAGE_UNCERTAIN_SAVES);
  } catch {
    // ignore
  }
}

export function isLikelyOwnUncertainSave(
  projectName: string,
  cloudUpdatedAt: string,
  cloudSource: string
): boolean {
  const key = String(projectName || '').trim();
  if (!key) return false;
  const map = readUncertainSavesMap();
  const rec = map[key];
  if (!rec) return false;
  if (Date.now() - rec.startedAtMs > UNCERTAIN_SAVE_TTL_MS) {
    delete map[key];
    writeUncertainSavesMap(map);
    return false;
  }
  const currentDevice = getDeviceIdentity();
  if (rec.deviceId !== currentDevice.deviceId) return false;
  if (String(cloudSource || '').trim() !== String(rec.sourceLabel || '').trim()) return false;
  const cloudMs = parseTimestampMs(cloudUpdatedAt);
  if (cloudMs === null) return false;
  return cloudMs >= rec.startedAtMs - 15_000 && cloudMs <= Date.now() + 120_000;
}
