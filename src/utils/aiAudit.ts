import {
  DEFAULT_DOOR_CATEGORIES,
  type DoorCategory,
  type FloorPlanData,
  type ScheduleEntry,
} from '../types/project';
import type {
  AuditIssue,
  AuditWhitelistEntry,
  CategoryAuditItemInput,
} from '../types/audit';
import { getEffectiveMarkerSchedule } from './calcEngine';
import { normalizeCode } from './codeUtils';
import { getEffectiveMarkerUnit } from './calcEngine';

const WHITELIST_STORAGE_PREFIX = 'cad_silicone_audit_whitelist_v1::';

export function isValidPhysicalCategory(cat: string): cat is DoorCategory {
  return (DEFAULT_DOOR_CATEGORIES as readonly string[]).includes(cat);
}

export function sortAuditIssues(issues: AuditIssue[]): AuditIssue[] {
  const rank = (sev: AuditIssue['severity']) => (sev === 'red' ? 0 : 1);
  return [...issues].sort((a, b) => rank(a.severity) - rank(b.severity));
}

export function buildWhitelistKey(
  code: string,
  layer: string,
  currentCategory: string
): string {
  const normCode = normalizeCode(code) || code.trim();
  return `${normCode}||${(layer || '').trim()}||${(currentCategory || '').trim()}`;
}

function getWhitelistStorageKey(projectName?: string): string {
  const safeName = (projectName || 'default').trim() || 'default';
  return `${WHITELIST_STORAGE_PREFIX}${safeName}`;
}

export function loadAuditWhitelist(projectName?: string): AuditWhitelistEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(getWhitelistStorageKey(projectName));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (x): x is AuditWhitelistEntry =>
        Boolean(x && typeof x.key === 'string' && typeof x.code === 'string')
    );
  } catch {
    return [];
  }
}

function saveAuditWhitelist(
  projectName: string | undefined,
  entries: AuditWhitelistEntry[]
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      getWhitelistStorageKey(projectName),
      JSON.stringify(entries)
    );
  } catch {
    // ignore quota / privacy mode errors
  }
}

export function addAuditWhitelistEntry(
  projectName: string | undefined,
  params: { code: string; layer: string; current_category: string }
): AuditWhitelistEntry[] {
  const existing = loadAuditWhitelist(projectName);
  const key = buildWhitelistKey(
    params.code,
    params.layer,
    params.current_category
  );
  if (existing.some((e) => e.key === key)) {
    return existing;
  }
  const next: AuditWhitelistEntry[] = [
    {
      key,
      code: params.code,
      layer: params.layer,
      current_category: params.current_category,
      createdAt: new Date().toISOString(),
    },
    ...existing,
  ];
  saveAuditWhitelist(projectName, next);
  return next;
}

export function removeAuditWhitelistEntry(
  projectName: string | undefined,
  key: string
): AuditWhitelistEntry[] {
  const next = loadAuditWhitelist(projectName).filter((e) => e.key !== key);
  saveAuditWhitelist(projectName, next);
  return next;
}

export function filterIssuesByWhitelist(
  issues: AuditIssue[],
  whitelist: AuditWhitelistEntry[],
  itemMetaByTargetId: Record<string, { layer: string; current_category: string }>
): { visibleIssues: AuditIssue[]; filteredCount: number } {
  const wlKeys = new Set(whitelist.map((w) => w.key));
  const visibleIssues: AuditIssue[] = [];
  let filteredCount = 0;

  for (const rawIssue of issues) {
    const meta = itemMetaByTargetId[rawIssue.target_id];
    const layer = rawIssue.layer ?? meta?.layer ?? '';
    const currentCategory =
      rawIssue.current_category ??
      meta?.current_category ??
      rawIssue.suggested_action?.from ??
      '';
    const key = buildWhitelistKey(rawIssue.code, layer, currentCategory);
    if (wlKeys.has(key)) {
      filteredCount += 1;
      continue;
    }
    visibleIssues.push({
      ...rawIssue,
      layer,
      current_category: currentCategory,
      status: rawIssue.status || 'open',
    });
  }

  return {
    visibleIssues: sortAuditIssues(visibleIssues),
    filteredCount,
  };
}

export interface BuildCategoryAuditResult {
  items: CategoryAuditItemInput[];
  allMissingNearbyTexts: boolean;
  itemMetaByTargetId: Record<string, { layer: string; current_category: string }>;
}

/**
 * Assemble CategoryAuditItemInput[] for the current floor or selected unit.
 * Safely defaults missing `nearby_texts` on legacy markers to `[]`.
 */
export function buildCategoryAuditItems(params: {
  floor: FloorPlanData;
  scheduleDict: Record<string, ScheduleEntry>;
  scopeUnit: 'ALL' | string;
}): BuildCategoryAuditResult {
  const { floor, scheduleDict, scopeUnit } = params;
  const spanX = Math.max(
    10,
    (floor.bounds?.maxX ?? 1000) - (floor.bounds?.minX ?? 0)
  );
  const spanY = Math.max(
    10,
    (floor.bounds?.maxY ?? 1000) - (floor.bounds?.minY ?? 0)
  );
  const maxSpan = Math.max(spanX, spanY);
  const boxR = Math.max(10, maxSpan * 0.015);
  const searchRadius = Math.max(50, maxSpan * 0.14);

  const textCandidates: Array<{ text: string; x: number; y: number }> = [];
  for (const sp of floor.spaces || []) {
    const nm = (sp.name || '').trim();
    if (nm) textCandidates.push({ text: nm, x: sp.x, y: sp.y });
  }
  for (const b of floor.bathrooms || []) {
    if (b.deleted) continue;
    const lbl = (b.label || '').trim();
    if (lbl) textCandidates.push({ text: lbl, x: b.x, y: b.y });
  }

  const items: CategoryAuditItemInput[] = [];
  const itemMetaByTargetId: Record<
    string,
    { layer: string; current_category: string }
  > = {};

  for (const m of floor.markers || []) {
    if (m.ignored) continue;
    const unitId = getEffectiveMarkerUnit(m, floor.zones || []);
    if (scopeUnit !== 'ALL' && unitId !== scopeUnit) continue;

    const spec = getEffectiveMarkerSchedule(m, scheduleDict, floor.id);
    const currentCategory = spec.category;
    const rawLayer = (m as unknown as { layer?: unknown }).layer;
    const layer =
      typeof rawLayer === 'string' && rawLayer.trim()
        ? rawLayer.trim()
        : (m.raw_category || '').trim();

    const rawNearby = (m as unknown as { nearby_texts?: unknown }).nearby_texts;
    const nearbySet = new Set<string>();

    if (Array.isArray(rawNearby)) {
      for (const entry of rawNearby) {
        if (typeof entry === 'string' && entry.trim()) {
          nearbySet.add(entry.trim());
        }
      }
    }

    if (m.note && m.note.trim()) {
      nearbySet.add(m.note.trim());
    }

    const nearWithDist: Array<{ text: string; d: number }> = [];
    for (const cand of textCandidates) {
      const d = Math.hypot(cand.x - m.x, cand.y - m.y);
      if (d <= searchRadius) {
        nearWithDist.push({ text: cand.text, d });
      }
    }
    nearWithDist.sort((a, b) => a.d - b.d);
    for (const cand of nearWithDist) {
      if (nearbySet.size >= 8) break;
      nearbySet.add(cand.text);
    }

    const nearby_texts = Array.from(nearbySet);
    const bbox: [number, number, number, number] = [
      m.x - boxR,
      m.y - boxR,
      m.x + boxR,
      m.y + boxR,
    ];

    items.push({
      target_id: m.id,
      unit_id: unitId,
      code: m.code,
      layer,
      current_category: currentCategory,
      nearby_texts,
      bbox,
    });
    itemMetaByTargetId[m.id] = {
      layer,
      current_category: currentCategory,
    };
  }

  const allMissingNearbyTexts =
    items.length > 0 && items.every((it) => it.nearby_texts.length === 0);

  return {
    items,
    allMissingNearbyTexts,
    itemMetaByTargetId,
  };
}
