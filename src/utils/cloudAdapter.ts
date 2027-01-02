import type {
  AiAuditActionStatus,
  AiAuditDecision,
  BathroomMarker,
  BillingItemConfig,
  BlockLinkMode,
  CadLayer,
  CadLayerRole,
  CadLineTuple,
  ComputedProjectResult,
  DoorCategory,
  FloorMarker,
  FloorPdfUnderlayRef,
  FloorPlanData,
  PerimeterMode,
  Point2D,
  QuoteAllocation,
  ResponsibilityStatus,
  SanitaryMode,
  ScheduleEntry,
  ScheduleFloorGroup,
  SpaceLabel,
  UnitMarkerLabel,
  WallSegment,
  WorkspaceState,
  ZoneShape,
} from '../types/project';
import {
  getEffectiveBathroomUnit,
  getEffectiveMarkerSchedule,
  getEffectiveMarkerUnit,
  roundTo,
} from './calcEngine';
import {
  collectCustomCategories,
  isDefaultCategory,
  migrateLegacyCategoryName,
  syncCustomCategoriesAndBilling,
} from './categories';
import { isPublicUnit } from './geometry';
import { findScheduleEntry, normalizeCode } from './codeUtils';
import {
  getAllWorkspaceFloors,
  getStandardFloors,
  makeEmptyDisabledStandardFloor,
  normalizeWorkflowProgress,
} from './floorHelpers';
import {
  applyDefaultAllocationsToWorkspace,
  stripAutoWetSpaceOverrides,
} from './quoteAllocations';
import { getDeviceIdentity } from './syncUtils';

// =========================================================================
// Category mapping between desktop cad-silicone-calc (English roles) & viewer (Chinese DoorCategory)
// =========================================================================

const DESKTOP_CAT_TO_VIEWER: Record<string, DoorCategory> = {
  aluminum_window: '落地窗、房間窗',
  exterior_window: '落地窗、房間窗',
  '落地窗、房間窗': '落地窗、房間窗',
  three_in_one_door: '工作陽台三合一門',
  三合一門: '工作陽台三合一門',
  工作陽台三合一門: '工作陽台三合一門',
  工作陽台二次窗: '工作陽台二次窗',
  廁所窗: '廁所窗',
  bath_door: '廁所木門',
  廁所門: '廁所木門',
  廁所木門: '廁所木門',
  room_door: '房間木門',
  房間門: '房間木門',
  房間木門: '房間木門',
  kitchen_door: '廚房木門',
  廚房門: '廚房木門',
  廚房木門: '廚房木門',
  entrance_door: '玄關門',
  玄關門: '玄關門',
  玄關大門: '玄關門',
  fire_door_double: '梯廳防火門',
  fire_door_single: '梯廳防火門',
  fire_door: '梯廳防火門',
  排煙防火門: '梯廳防火門',
  安全梯防火門: '梯廳防火門',
  防火門: '梯廳防火門',
  梯廳防火門: '梯廳防火門',
  梯廳排煙窗: '梯廳排煙窗',
  電梯門: '電梯門',
  metal_frame: '鐵製門窗',
  metal_door: '鐵製門窗',
  金屬門框: '鐵製門窗',
  金屬門: '鐵製門窗',
  鐵製門窗: '鐵製門窗',
  shower_door: '鐵製門窗',
  淋浴拉門: '鐵製門窗',
  其他: '鐵製門窗',
};

const VIEWER_CAT_TO_DESKTOP: Record<string, string> = {
  '落地窗、房間窗': 'aluminum_window',
  工作陽台三合一門: 'three_in_one_door',
  工作陽台二次窗: 'aluminum_window',
  廁所窗: 'aluminum_window',
  廁所木門: 'bath_door',
  房間木門: 'room_door',
  廚房木門: 'kitchen_door',
  玄關門: 'entrance_door',
  梯廳防火門: 'fire_door_double',
  梯廳排煙窗: 'aluminum_window',
  電梯門: 'metal_frame',
  鐵製門窗: 'metal_frame',
};

function mapDesktopCategory(
  rawCat: unknown,
  rawLabel?: unknown,
  customCategories?: Set<string>,
  rawNote?: unknown
): DoorCategory {
  const labelStr = typeof rawLabel === 'string' ? rawLabel.trim() : '';
  const noteStr = typeof rawNote === 'string' ? rawNote.trim() : '';
  const catStr = typeof rawCat === 'string' ? rawCat.trim() : '';

  // 1. Respect explicit user-defined custom categories first
  if (customCategories && customCategories.size > 0) {
    if (labelStr && customCategories.has(labelStr)) return labelStr;
    if (catStr && customCategories.has(catStr)) return catStr;
  }

  // 2. Smooth migration of all legacy / desktop categories into the 12 standard physical categories
  if (catStr) {
    if (catStr === '鋁門窗' || catStr === 'aluminum_window' || catStr === 'exterior_window') {
      return migrateLegacyCategoryName(catStr, labelStr, noteStr);
    }
    if (DESKTOP_CAT_TO_VIEWER[catStr]) {
      return DESKTOP_CAT_TO_VIEWER[catStr];
    }
    return migrateLegacyCategoryName(catStr, labelStr, noteStr);
  }

  if (labelStr) {
    return migrateLegacyCategoryName(labelStr, labelStr, noteStr);
  }
  return '鐵製門窗';
}

function mapResponsibility(val: unknown): ResponsibilityStatus {
  if (val === 'self' || val === 'other' || val === 'pending') return val;
  if (val === '本包施作') return 'self';
  if (val === '他包收尾') return 'other';
  if (val === '介面待確認') return 'pending';
  return 'self';
}

function mapSanitaryModeInbound(val: unknown): SanitaryMode {
  if (val === 'all_dry' || val === 'all_bath' || val === 'all_baths') return 'all_dry';
  if (val === 'master_only') return 'master_only';
  if (val === 'per_unit' || val === 'custom_by_unit') return 'per_unit';
  if (val === 'manual' || val === 'manual_total') return 'manual';
  return 'all_dry';
}

function mapSanitaryModeOutbound(mode: SanitaryMode): string {
  if (mode === 'all_dry') return 'all_bath';
  if (mode === 'master_only') return 'master_only';
  if (mode === 'per_unit') return 'custom_by_unit';
  return 'manual_total';
}

function mapBaseMetricToLinkMode(calcMode?: unknown, baseMetric?: unknown): BlockLinkMode {
  if (calcMode === 'manual') return 'manual';
  if (calcMode === 'dim_formula') return 'manual';
  if (calcMode === 'space_base') {
    if (baseMetric === 'baths') return 'per_bath';
    if (baseMetric === 'kitchens') return 'per_kitchen';
    if (baseMetric === 'floors') return 'per_floor';
    return 'per_unit';
  }
  return 'manual';
}

function asObj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

function num(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function naturalSortUnits(units: Iterable<string>): string[] {
  return Array.from(new Set(units))
    .filter((u) => typeof u === 'string' && u.trim() !== '')
    .sort((a, b) => {
      const pubA = isPublicUnit(a) ? 1 : 0;
      const pubB = isPublicUnit(b) ? 1 : 0;
      if (pubA !== pubB) return pubA - pubB;
      return a.localeCompare(b, 'zh-Hant', { numeric: true });
    });
}

function normalizeWallLayerType(raw: unknown): WallSegment['layerType'] {
  if (typeof raw !== 'string') return undefined;
  const s = raw.trim().toLowerCase();
  if (s === 'wall' || s === 'structural' || s === 'column') return 'wall';
  if (s === 'detail' || s === 'thin' || s === 'arc' || s === 'balcony' || s === 'door_arc') {
    return 'detail';
  }
  return undefined;
}

function normalizeCadLayerRole(raw: unknown, layerName?: string, isDashed?: boolean): CadLayerRole {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (s === 'wall' || s === 'structural' || s === 'column') return 'wall';
  if (s === 'detail' || s === 'thin' || s === 'balcony' || s === 'door_arc' || s === 'partition') {
    return 'detail';
  }
  if (s === 'beam' || s === 'girder' || s === 'dashed') return 'beam';
  if (s === 'other' || s === 'misc' || s === 'furn') return 'other';
  const nameUpper = String(layerName || '').toUpperCase();
  if (/BEAM|GIRDER|梁|S-BM/.test(nameUpper) || isDashed) return 'beam';
  if (/WALL|COL|柱|牆|CORE/.test(nameUpper)) return 'wall';
  return 'other';
}

function parseCadLines(rawLines: unknown): CadLineTuple[] {
  if (!Array.isArray(rawLines)) return [];
  const out: CadLineTuple[] = [];
  for (const item of rawLines) {
    if (Array.isArray(item) && item.length >= 4) {
      out.push([num(item[0]), num(item[1]), num(item[2]), num(item[3])]);
      continue;
    }
    const o = asObj(item);
    if (o && o.x1 !== undefined && o.y1 !== undefined && o.x2 !== undefined && o.y2 !== undefined) {
      out.push([num(o.x1), num(o.y1), num(o.x2), num(o.y2)]);
    }
  }
  return out;
}

function parseCadLayers(raw: unknown): CadLayer[] | undefined {
  if (!raw) return undefined;
  const layers: CadLayer[] = [];

  if (Array.isArray(raw)) {
    for (let i = 0; i < raw.length; i++) {
      const o = asObj(raw[i]);
      if (!o) continue;
      const name = String(o.name ?? o.layer ?? o.id ?? `LAYER_${i + 1}`).trim();
      if (!name) continue;
      const isDashed = Boolean(o.isDashed ?? o.is_dashed ?? o.dashed);
      const role = normalizeCadLayerRole(o.role ?? o.layerType ?? o.type, name, isDashed);
      const rawDefVis = o.defaultVisible ?? o.default_visible;
      const defaultVisible =
        typeof rawDefVis === 'boolean' ? rawDefVis : !(role === 'beam' || isDashed);
      const lines = parseCadLines(o.lines ?? o.segments);
      if (lines.length === 0) continue;
      layers.push({
        name,
        role,
        ...(isDashed ? { isDashed: true } : {}),
        ...(typeof o.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(o.color)
          ? { color: o.color }
          : {}),
        defaultVisible,
        lines,
      });
    }
  } else {
    const rec = asObj(raw);
    if (rec) {
      for (const [key, val] of Object.entries(rec)) {
        const o = asObj(val);
        if (!o) continue;
        const name = String(o.name ?? key).trim();
        if (!name) continue;
        const isDashed = Boolean(o.isDashed ?? o.is_dashed ?? o.dashed);
        const role = normalizeCadLayerRole(o.role ?? o.layerType ?? o.type, name, isDashed);
        const rawDefVis = o.defaultVisible ?? o.default_visible;
        const defaultVisible =
          typeof rawDefVis === 'boolean' ? rawDefVis : !(role === 'beam' || isDashed);
        const lines = parseCadLines(o.lines ?? o.segments);
        if (lines.length === 0) continue;
        layers.push({
          name,
          role,
          ...(isDashed ? { isDashed: true } : {}),
          ...(typeof o.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(o.color)
            ? { color: o.color }
            : {}),
          defaultVisible,
          lines,
        });
      }
    }
  }

  return layers.length > 0 ? layers : undefined;
}

function parseWall(w: unknown): WallSegment | null {
  if (Array.isArray(w) && w.length >= 4) {
    const layerType = w.length >= 5 ? normalizeWallLayerType(w[4]) : undefined;
    return {
      x1: num(w[0]),
      y1: num(w[1]),
      x2: num(w[2]),
      y2: num(w[3]),
      ...(layerType ? { layerType } : {}),
    };
  }
  const o = asObj(w);
  if (o) {
    const kind = o.layer ?? o.kind;
    const layer: WallSegment['layer'] =
      kind === 'balcony' || kind === 'core' || kind === 'partition' || kind === 'wall'
        ? kind
        : kind === 'outer'
          ? 'wall'
          : undefined;
    const layerType = normalizeWallLayerType(o.layerType ?? o.layer_type ?? o.type);
    return {
      x1: num(o.x1),
      y1: num(o.y1),
      x2: num(o.x2),
      y2: num(o.y2),
      ...(layerType ? { layerType } : {}),
      ...(layer ? { layer } : {}),
    };
  }
  return null;
}

function parseQuoteAllocations(raw: unknown): QuoteAllocation[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const parsed: QuoteAllocation[] = [];
  for (let i = 0; i < raw.length; i++) {
    const o = asObj(raw[i]);
    if (!o) continue;
    const quoteItemId = String(o.quoteItemId ?? '').trim();
    const quoteItemName = String(o.quoteItemName ?? '').trim();
    if (!quoteItemId && !quoteItemName) continue;
    const rawMode = String(o.perimeterMode ?? 'four_sides');
    const perimeterMode: PerimeterMode =
      rawMode === 'four_sides' ||
      rawMode === 'three_sides' ||
      rawMode === 'area_cai' ||
      rawMode === 'count'
        ? rawMode
        : 'four_sides';
    parsed.push({
      id: String(o.id ?? `alloc_${i + 1}`),
      quoteItemId,
      quoteItemName,
      perimeterMode,
      multiplier: Math.max(0, num(o.multiplier, 1)),
    });
  }
  return parsed;
}

function parseScheduleFloorGroups(
  raw: unknown,
  customCategories?: Set<string>
): ScheduleFloorGroup[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: ScheduleFloorGroup[] = [];
  for (let i = 0; i < raw.length; i++) {
    const o = asObj(raw[i]);
    if (!o) continue;
    const floorIds = Array.isArray(o.floorIds)
      ? o.floorIds.map((x) => String(x || '').trim()).filter(Boolean)
      : [];
    const label = String(o.label ?? '').trim() || `分組 ${i + 1}`;
    const id = String(o.id ?? `grp_${i + 1}`).trim() || `grp_${i + 1}`;
    const category = mapDesktopCategory(o.category, o.category_label, customCategories);
    const quoteAllocations = parseQuoteAllocations(o.quoteAllocations) ?? [];
    const reviewed = o.reviewed === true;
    const editedAt = typeof o.edited_at === 'string' && o.edited_at.trim() ? o.edited_at.trim() : undefined;
    out.push({
      id,
      label,
      floorIds,
      category,
      quoteAllocations,
      ...(reviewed ? { reviewed: true } : {}),
      ...(editedAt ? { edited_at: editedAt } : {}),
    });
  }
  return out.length > 0 ? out : undefined;
}

function parsePoint(p: unknown): Point2D | null {
  if (Array.isArray(p) && p.length >= 2) {
    return { x: num(p[0]), y: num(p[1]) };
  }
  const o = asObj(p);
  if (o && o.x !== undefined && o.y !== undefined) {
    return { x: num(o.x), y: num(o.y) };
  }
  return null;
}

function cleanRawFloorName(rawName: unknown, fallback: string): string {
  const s = String(rawName ?? '')
    .trim()
    .replace(/\.(dwg|dxf)$/i, '')
    .trim();
  return s || fallback;
}

function parseFloor(
  raw: Record<string, unknown>,
  index: number,
  standardFloorId: string,
  isDesktopV2: boolean,
  customCategories?: Set<string>
): FloorPlanData {
  const id = String(raw.id ?? raw.frame_id ?? `floor_${index + 1}`);
  const name = cleanRawFloorName(
    raw.frame_title ?? raw.floor_label ?? raw.name ?? raw.title,
    `未命名樓層 #${index + 1}`
  );
  const is_standard =
    Boolean(raw.is_standard) ||
    Boolean(raw.is_standard_floor) ||
    (standardFloorId !== '' && id === standardFloorId);
  const is_sub_standard = Boolean(raw.is_sub_standard);

  const enabled =
    raw.enabled !== undefined
      ? Boolean(raw.enabled)
      : raw.included !== undefined
        ? Boolean(raw.included)
        : raw.selected !== undefined
          ? Boolean(raw.selected)
          : !Boolean(raw.is_duplicate_of_standard ?? raw.is_duplicate_standard);

  const multiplier = Math.max(
    1,
    num(raw.multiplier ?? raw.floor_count ?? raw.floors, 1)
  );

  const is_duplicate_standard = Boolean(
    raw.is_duplicate_standard ?? raw.is_duplicate_of_standard ?? raw.is_covered_by_standard
  );

  // Modern multi-layer CAD geometry + per-floor hiddenLayers (backward-compatible with legacy cloud saves)
  const cadLayers = parseCadLayers(raw.cadLayers ?? raw.cad_layers);
  const rawHidden = raw.hiddenLayers ?? raw.hidden_layers;
  let hiddenLayers: string[] | undefined;
  if (Array.isArray(rawHidden)) {
    hiddenLayers = Array.from(
      new Set(rawHidden.map((x) => String(x || '').trim()).filter(Boolean))
    );
  } else if (cadLayers && cadLayers.length > 0) {
    // First load of a modern CAD floor: auto-hide layers with defaultVisible === false (e.g. beams & dashed lines)
    hiddenLayers = cadLayers
      .filter((l) => !l.defaultVisible)
      .map((l) => l.name);
  }

  // Walls: strip redundant duplicate wall array whenever modern cadLayers is present
  const walls: WallSegment[] = [];
  if (!cadLayers || cadLayers.length === 0) {
    const rawWalls = Array.isArray(raw.walls)
      ? raw.walls
      : Array.isArray(raw.wall_segments)
        ? raw.wall_segments
        : [];
    for (const w of rawWalls) {
      const parsed = parseWall(w);
      if (parsed) walls.push(parsed);
    }
  }

  // Spaces
  const rawSpaces = Array.isArray(raw.spaces) ? raw.spaces : [];
  const spaces: SpaceLabel[] = rawSpaces
    .map((sp) => {
      const o = asObj(sp);
      if (!o) return null;
      return {
        name: String(o.name ?? o.text ?? ''),
        x: num(o.x),
        y: num(o.y),
      };
    })
    .filter((s): s is SpaceLabel => s !== null && s.name !== '');

  // Unit markers (optional in older cloud saves; viewer auto-computes fallback centroids if absent)
  const rawUnitMarkers = Array.isArray(raw.unit_markers) ? raw.unit_markers : [];
  const unit_markers: UnitMarkerLabel[] = rawUnitMarkers
    .map((um) => {
      const o = asObj(um);
      if (!o) return null;
      const unit = String(o.unit ?? o.name ?? o.label ?? '').trim();
      if (!unit) return null;
      return {
        unit,
        x: num(o.x),
        y: num(o.y),
        ...(o.manual ? { manual: true } : {}),
      };
    })
    .filter((u): u is UnitMarkerLabel => u !== null);

  // Markers
  const rawMarkers = Array.isArray(raw.markers) ? raw.markers : [];
  const markers: FloorMarker[] = rawMarkers
    .map((m, mIdx): FloorMarker | null => {
      const o = asObj(m);
      if (!o) return null;
      const code = normalizeCode(String(o.code ?? ''));
      if (!code) return null;
      const manualUnit =
        typeof o.override_unit === 'string' && o.override_unit.trim()
          ? o.override_unit.trim()
          : typeof o.manual_unit === 'string' && o.manual_unit.trim()
            ? o.manual_unit.trim()
            : undefined;
      const rawCat = typeof o.category === 'string' ? o.category : undefined;
      const overrideCat =
        typeof o.override_category === 'string' && o.override_category.trim()
          ? mapDesktopCategory(o.override_category, undefined, customCategories)
          : undefined;
      return {
        id: String(o.id ?? `${id}_m_${mIdx}`),
        code,
        x: num(o.x),
        y: num(o.y),
        unit: String(o.unit ?? o.unit_name ?? '公設/梯廳'),
        override_unit: manualUnit,
        override_category: overrideCat,
        override_interior_caulk:
          o.override_interior_caulk !== undefined
            ? Boolean(o.override_interior_caulk)
            : o.need_interior_caulk !== undefined
              ? Boolean(o.need_interior_caulk)
              : undefined,
        override_quote_allocations: parseQuoteAllocations(o.override_quote_allocations),
        ignored: Boolean(o.ignored),
        note: typeof o.note === 'string' ? o.note : undefined,
        width_m: o.width_m !== undefined ? num(o.width_m) : undefined,
        height_m: o.height_m !== undefined ? num(o.height_m) : undefined,
        raw_category: rawCat,
        ...(o.aligned_to_standard ? { aligned_to_standard: true } : {}),
        ...(typeof o.isInheritedFromStandard === 'boolean'
          ? { isInheritedFromStandard: o.isInheritedFromStandard }
          : o.aligned_to_standard
            ? { isInheritedFromStandard: true }
            : {}),
        ...(typeof o.inheritedFromStandardMarkerId === 'string' && o.inheritedFromStandardMarkerId
          ? { inheritedFromStandardMarkerId: o.inheritedFromStandardMarkerId }
          : {}),
      };
    })
    .filter((m): m is FloorMarker => m !== null);

  // Bathrooms ('bathrooms' OR desktop 'baths' OR 'bath_clusters')
  const rawBaths = Array.isArray(raw.bathrooms)
    ? raw.bathrooms
    : Array.isArray(raw.baths)
      ? raw.baths
      : Array.isArray(raw.bath_clusters)
        ? raw.bath_clusters
        : [];
  const bathrooms: BathroomMarker[] = rawBaths
    .map((b, bIdx): BathroomMarker | null => {
      const o = asObj(b);
      if (!o) return null;
      return {
        id: String(o.id ?? `${id}_bath_${bIdx + 1}`),
        label: String(o.label ?? `浴${bIdx + 1}`),
        x: num(o.x),
        y: num(o.y),
        unit: String(o.unit ?? o.unit_name ?? '公設/梯廳'),
        override_unit:
          typeof o.override_unit === 'string' && o.override_unit.trim()
            ? o.override_unit.trim()
            : undefined,
        detection_basis: String(o.detection_basis ?? o.reason ?? o.basis ?? '自動偵測浴廁空間'),
        deleted: Boolean(o.deleted),
      };
    })
    .filter((b): b is BathroomMarker => b !== null);

  // Zones (points as [x,y][] OR {x,y}[])
  const rawZones = Array.isArray(raw.zones) ? raw.zones : [];
  const zones: ZoneShape[] = rawZones
    .map((z, zIdx): ZoneShape | null => {
      const o = asObj(z);
      if (!o) return null;
      const rawPts = Array.isArray(o.points) ? o.points : [];
      const points = rawPts
        .map(parsePoint)
        .filter((p): p is Point2D => p !== null);
      if (points.length < 3) return null;
      return {
        id: String(o.id ?? `${id}_zone_${zIdx}`),
        unit: String(o.unit ?? o.unit_name ?? 'A1'),
        type: o.type === 'rect' || points.length === 4 ? 'rect' : 'polygon',
        points,
      };
    })
    .filter((z): z is ZoneShape => z !== null);

  // Bounds (use provided bounds if valid, otherwise compute tightly from geometry)
  const rawBounds = asObj(raw.bounds);
  let minX = rawBounds ? num(rawBounds.minX, NaN) : NaN;
  let minY = rawBounds ? num(rawBounds.minY, NaN) : NaN;
  let maxX = rawBounds ? num(rawBounds.maxX, NaN) : NaN;
  let maxY = rawBounds ? num(rawBounds.maxY, NaN) : NaN;

  if (
    !Number.isFinite(minX) ||
    !Number.isFinite(minY) ||
    !Number.isFinite(maxX) ||
    !Number.isFinite(maxY) ||
    maxX - minX <= 0 ||
    maxY - minY <= 0
  ) {
    const xs: number[] = [];
    const ys: number[] = [];
    for (const layer of cadLayers || []) {
      for (const [x1, y1, x2, y2] of layer.lines) {
        xs.push(x1, x2);
        ys.push(y1, y2);
      }
    }
    for (const w of walls) {
      xs.push(w.x1, w.x2);
      ys.push(w.y1, w.y2);
    }
    for (const m of markers) {
      xs.push(m.x);
      ys.push(m.y);
    }
    for (const b of bathrooms) {
      xs.push(b.x);
      ys.push(b.y);
    }
    for (const sp of spaces) {
      xs.push(sp.x);
      ys.push(sp.y);
    }
    if (xs.length > 0 && ys.length > 0) {
      minX = Math.min(...xs);
      maxX = Math.max(...xs);
      minY = Math.min(...ys);
      maxY = Math.max(...ys);
    } else {
      minX = 0;
      minY = 0;
      maxX = 1000;
      maxY = 620;
    }
  }

  const rawDeletedMarkerKeys = Array.isArray(raw.deleted_marker_keys)
    ? Array.from(
        new Set(
          raw.deleted_marker_keys.map((x) => String(x || '').trim()).filter(Boolean)
        )
      )
    : undefined;

  return {
    id,
    name,
    is_standard,
    ...(is_sub_standard ? { is_sub_standard: true } : {}),
    ...(raw.standard_updated_at !== undefined && Number.isFinite(Number(raw.standard_updated_at))
      ? { standard_updated_at: Number(raw.standard_updated_at) }
      : {}),
    ...(raw.last_synced_standard_version !== undefined &&
    Number.isFinite(Number(raw.last_synced_standard_version))
      ? { last_synced_standard_version: Number(raw.last_synced_standard_version) }
      : {}),
    enabled,
    ...(raw.is_completed ? { is_completed: true } : {}),
    ...(asObj(raw.checklist_progress)
      ? {
          checklist_progress: {
            ...(asObj(raw.checklist_progress)?.unit_assigned ? { unit_assigned: true } : {}),
            ...(asObj(raw.checklist_progress)?.category_checked ? { category_checked: true } : {}),
            ...(asObj(raw.checklist_progress)?.calc_checked ? { calc_checked: true } : {}),
          },
        }
      : {}),
    multiplier,
    is_duplicate_standard,
    hint:
      typeof raw.hint === 'string'
        ? raw.hint
        : is_duplicate_standard
          ? '與標準層圖面重複，預設關閉以避免重複算量'
          : undefined,
    y_up: raw.y_up !== undefined ? Boolean(raw.y_up) : isDesktopV2,
    bath_count_override:
      raw.bath_count_override != null && Number.isFinite(Number(raw.bath_count_override))
        ? Number(raw.bath_count_override)
        : null,
    bath_unit_overrides: asObj(raw.bath_unit_overrides)
      ? Object.fromEntries(
          Object.entries(asObj(raw.bath_unit_overrides)!).map(([k, v]) => [k, num(v, 0)])
        )
      : undefined,
    bounds: { minX, minY, maxX, maxY },
    walls,
    ...(cadLayers ? { cadLayers } : {}),
    ...(hiddenLayers !== undefined ? { hiddenLayers } : {}),
    ...(rawDeletedMarkerKeys && rawDeletedMarkerKeys.length > 0
      ? { deleted_marker_keys: rawDeletedMarkerKeys }
      : {}),
    spaces,
    ...(unit_markers.length > 0 ? { unit_markers } : {}),
    ...(asObj(raw.pdf_underlay)
      ? (() => {
          const u = asObj(raw.pdf_underlay)!;
          const ref: FloorPdfUnderlayRef = {
            assetKey: String(u.assetKey || ''),
            driveFileId: String(u.driveFileId || ''),
            ...(typeof u.layersDriveFileId === 'string' && u.layersDriveFileId
              ? { layersDriveFileId: u.layersDriveFileId }
              : {}),
            fileName: String(u.fileName || '底圖.pdf'),
            page: Math.max(1, num(u.page, 1)),
            offsetX: num(u.offsetX, 0),
            offsetY: num(u.offsetY, 0),
            scale: num(u.scale, 1) > 0 ? num(u.scale, 1) : 1,
            rotation: num(u.rotation, 0),
            opacity: Math.min(1, Math.max(0.15, num(u.opacity, 0.9))),
            visible: u.visible !== undefined ? Boolean(u.visible) : true,
            ...(Array.isArray(u.hiddenLayers)
              ? { hiddenLayers: u.hiddenLayers.map((x) => String(x || '')).filter(Boolean) }
              : {}),
            updatedAt: String(u.updatedAt || ''),
          };
          return { pdf_underlay: ref };
        })()
      : {}),
    markers,
    bathrooms,
    zones,
  };
}

function parseScheduleDict(
  rawSchedule: unknown,
  allFloors: FloorPlanData[],
  customCategories?: Set<string>
): Record<string, ScheduleEntry> {
  const dict: Record<string, ScheduleEntry> = {};

  if (Array.isArray(rawSchedule)) {
    for (const item of rawSchedule) {
      const o = asObj(item);
      if (!o) continue;
      const code = normalizeCode(String(o.code ?? ''));
      if (!code) continue;
      const cat = mapDesktopCategory(
        o.category,
        o.category_label ?? o.label ?? o.description,
        customCategories,
        o.note ?? o.source_note
      );
      const rawH = o.height ?? o.height_m;
      dict[code] = {
        code,
        label: String(o.label ?? o.description ?? o.category_label ?? ''),
        width: Math.max(0.05, num(o.width ?? o.width_m, 1.0)),
        height: rawH === 0 ? 0 : Math.max(0, num(rawH, 0)),
        category: cat,
        need_interior_caulk: Boolean(o.need_interior_caulk),
        quoteAllocations: parseQuoteAllocations(o.quoteAllocations),
        ...(parseScheduleFloorGroups(o.floorGroups, customCategories)
          ? { floorGroups: parseScheduleFloorGroups(o.floorGroups, customCategories) }
          : {}),
        ...(o.reviewed === true ? { reviewed: true } : {}),
        ...(typeof o.edited_at === 'string' && o.edited_at.trim()
          ? { edited_at: o.edited_at.trim() }
          : {}),
        note: typeof o.note === 'string' ? o.note : typeof o.source_note === 'string' ? o.source_note : undefined,
        needs_review: Boolean(o.needs_review),
        review_reasons: Array.isArray(o.review_reasons) ? o.review_reasons.map(String) : undefined,
        raw_category:
          isDefaultCategory(cat) && typeof o.category === 'string' ? o.category : undefined,
      };
    }
  } else {
    const obj = asObj(rawSchedule);
    if (obj) {
      for (const [key, val] of Object.entries(obj)) {
        const o = asObj(val);
        if (!o) continue;
        const code = normalizeCode(String(o.code ?? key));
        if (!code) continue;
        const cat = mapDesktopCategory(
        o.category,
        o.category_label ?? o.label ?? o.description,
        customCategories,
        o.note ?? o.source_note
      );
        const rawH = o.height ?? o.height_m;
        dict[code] = {
          code,
          label: String(o.label ?? o.description ?? o.category_label ?? ''),
          width: Math.max(0.05, num(o.width ?? o.width_m, 1.0)),
          height: rawH === 0 ? 0 : Math.max(0, num(rawH, 0)),
          category: cat,
          need_interior_caulk: Boolean(o.need_interior_caulk),
          quoteAllocations: parseQuoteAllocations(o.quoteAllocations),
          ...(parseScheduleFloorGroups(o.floorGroups, customCategories)
            ? { floorGroups: parseScheduleFloorGroups(o.floorGroups, customCategories) }
            : {}),
          ...(o.reviewed === true ? { reviewed: true } : {}),
          ...(typeof o.edited_at === 'string' && o.edited_at.trim()
            ? { edited_at: o.edited_at.trim() }
            : {}),
          note: typeof o.note === 'string' ? o.note : typeof o.source_note === 'string' ? o.source_note : undefined,
          needs_review: Boolean(o.needs_review),
          review_reasons: Array.isArray(o.review_reasons) ? o.review_reasons.map(String) : undefined,
          raw_category:
            isDefaultCategory(cat) && typeof o.category === 'string' ? o.category : undefined,
        };
      }
    }
  }

  // Synthesize missing dictionary entries from floor markers so no code is ever orphaned
  for (const fl of allFloors) {
    for (const m of fl.markers) {
      if (!findScheduleEntry(dict, m.code)) {
        const normCode = normalizeCode(m.code);
        const cat = mapDesktopCategory(
          m.raw_category ?? m.override_category,
          undefined,
          customCategories
        );
        dict[normCode] = {
          code: normCode,
          label: cat,
          width: Math.max(0.05, num(m.width_m, 1.0)),
          height: Math.max(0.05, num(m.height_m, 2.1)),
          category: cat,
          need_interior_caulk: Boolean(m.override_interior_caulk),
          raw_category: isDefaultCategory(cat) ? m.raw_category : undefined,
        };
      }
    }
  }

  return dict;
}

function buildBillingItemsFromDesktopConfig(
  billingConfig: Record<string, unknown>,
  rawBillingItems: unknown
): BillingItemConfig[] {
  const items: BillingItemConfig[] = [];
  const coreMeta = asObj(billingConfig.core_items_meta) ?? {};

  // Map raw billing_items by id for extra labels / fallback prices
  const rawItemById = new Map<string, Record<string, unknown>>();
  if (Array.isArray(rawBillingItems)) {
    for (const bi of rawBillingItems) {
      const o = asObj(bi);
      if (o && typeof o.id === 'string') rawItemById.set(o.id, o);
    }
  }

  const coreDefs: Array<{
    id: string;
    kind: BillingItemConfig['kind'];
    defaultName: string;
    viewerFormula: string;
    defaultDesktopFormula: string;
    defaultUnit: string;
    defaultPrice: number;
  }> = [
    {
      id: 'win_exterior',
      kind: 'cad_alum_silicone',
      defaultName: '鋁門窗矽膠（外牆）',
      viewerFormula: 'alum_exterior_m',
      defaultDesktopFormula: '(H + W) * 2',
      defaultUnit: '米',
      defaultPrice: 66,
    },
    {
      id: 'win_peel',
      kind: 'cad_alum_peel',
      defaultName: '鋁窗拆紙工程',
      viewerFormula: 'alum_cai',
      defaultDesktopFormula: 'H * W * 10.89',
      defaultUnit: '才',
      defaultPrice: 3,
    },
    {
      id: 'interior_wet_door_win',
      kind: 'cad_bath_kitchen',
      defaultName: '浴廚室內門窗矽膠',
      viewerFormula: 'bath_kitchen_m + alum_interior_m',
      defaultDesktopFormula: '(H * 2 + W) * 2',
      defaultUnit: '米',
      defaultPrice: 50,
    },
    {
      id: 'entrance_door',
      kind: 'cad_entry_door',
      defaultName: '玄關門外框矽膠',
      viewerFormula: 'entry_door_m',
      defaultDesktopFormula: 'H * 2 + W',
      defaultUnit: '米',
      defaultPrice: 50,
    },
    {
      id: 'fire_door',
      kind: 'cad_fire_door',
      defaultName: '防火門矽膠',
      viewerFormula: 'fire_door_m',
      defaultDesktopFormula: '(H * 2 + W) * 2',
      defaultUnit: '米',
      defaultPrice: 50,
    },
    {
      id: 'wood_door_base',
      kind: 'cad_wood_door_base',
      defaultName: '木門框底座矽膠',
      viewerFormula: 'wood_door_cnt',
      defaultDesktopFormula: '1',
      defaultUnit: '個',
      defaultPrice: 70,
    },
  ];

  for (const def of coreDefs) {
    const meta = asObj(coreMeta[def.id]);
    const rawBi = rawItemById.get(def.id);
    items.push({
      id: def.id,
      name: String(rawBi?.name ?? def.defaultName),
      category_group: 'CAD主體工程',
      kind: def.kind,
      unit: String(meta?.unit ?? rawBi?.unit ?? def.defaultUnit),
      formula: def.viewerFormula,
      desktop_formula: String(meta?.formula ?? def.defaultDesktopFormula),
      unit_price: num(meta?.unit_price ?? rawBi?.unit_price, def.defaultPrice),
      loss_factor: num(meta?.loss_factor ?? rawBi?.loss_factor, 1.0),
      responsibility: 'self',
      note: String(meta?.interface_remark ?? rawBi?.interface_remark ?? ''),
      enabled: meta?.enabled !== undefined ? Boolean(meta.enabled) : true,
      ...(Array.isArray(meta?.source_keys)
        ? { source_keys: meta!.source_keys.filter((k): k is string => typeof k === 'string') }
        : {}),
      ...(meta?.manual_qty_override != null && Number.isFinite(Number(meta.manual_qty_override))
        ? { manual_qty_override: Number(meta.manual_qty_override) }
        : {}),
    });
  }

  // Custom category CAD billing items persisted by viewer
  const rawCustomCatItems = Array.isArray(billingConfig.custom_category_items)
    ? billingConfig.custom_category_items
    : [];
  for (const cci of rawCustomCatItems) {
    const o = asObj(cci);
    if (!o || typeof o.custom_category_name !== 'string' || !o.custom_category_name.trim()) {
      continue;
    }
    const catName = o.custom_category_name.trim();
    const id = String(o.id ?? `bill_custom_cat_${catName}`);
    const rawBi = rawItemById.get(id);
    items.push({
      id,
      name: String(o.name ?? rawBi?.name ?? `${catName}矽利康`),
      category_group: 'CAD主體工程',
      kind: 'cad_custom_category',
      custom_category_name: catName,
      unit: String(o.unit ?? rawBi?.unit ?? 'M'),
      formula: typeof o.formula === 'string' && o.formula.trim() ? o.formula : 'cat_m',
      unit_price: num(o.unit_price ?? rawBi?.unit_price, 50),
      loss_factor: num(o.loss_factor ?? rawBi?.loss_factor, 1.0),
      responsibility: 'self',
      note: String(o.note ?? o.interface_remark ?? rawBi?.interface_remark ?? ''),
      enabled: o.enabled !== undefined ? Boolean(o.enabled) : true,
      ...(Array.isArray(o.source_keys)
        ? { source_keys: o.source_keys.filter((k): k is string => typeof k === 'string') }
        : {}),
      ...(o.manual_qty_override != null && Number.isFinite(Number(o.manual_qty_override))
        ? { manual_qty_override: Number(o.manual_qty_override) }
        : {}),
    });
  }

  // Hood config
  const hoodCfg = asObj(billingConfig.hood_config);
  const rawHood = rawItemById.get('exhaust_hood');
  if (hoodCfg || rawHood) {
    const customMap: Record<string, number> = {};
    const rawCustom = asObj(hoodCfg?.custom_by_unit);
    if (rawCustom) {
      for (const [k, v] of Object.entries(rawCustom)) {
        customMap[k] = num(v, 0);
      }
    }
    items.push({
      id: 'exhaust_hood',
      name: String(rawHood?.name ?? '外牆排煙罩（衛浴/抽油煙/強排）'),
      category_group: '設備與衛浴',
      kind: 'exhaust_hood',
      unit: String(rawHood?.unit ?? '處'),
      formula: 'total_baths + total_kitchens + total_units',
      unit_price: num(hoodCfg?.unit_price ?? rawHood?.unit_price, 120),
      loss_factor: num(rawHood?.loss_factor, 1.0),
      responsibility: mapResponsibility(
        hoodCfg?.responsibility_status ?? rawHood?.responsibility_status
      ),
      note: String(hoodCfg?.interface_remark ?? rawHood?.interface_remark ?? ''),
      enabled: hoodCfg?.enabled !== undefined ? Boolean(hoodCfg.enabled) : true,
      exhaust_config: {
        toilet_exhaust: hoodCfg?.use_bath !== undefined ? Boolean(hoodCfg.use_bath) : true,
        range_hood: hoodCfg?.use_kitchen !== undefined ? Boolean(hoodCfg.use_kitchen) : true,
        water_heater: hoodCfg?.use_unit !== undefined ? Boolean(hoodCfg.use_unit) : true,
        floor1_extra: num(hoodCfg?.extra_qty, 0),
        per_unit_adjust: customMap,
      },
    });
  }

  // Toilet base config
  const toiCfg = asObj(billingConfig.toilet_config);
  const rawToi = rawItemById.get('toilet_base');
  if (toiCfg || rawToi) {
    const customMap: Record<string, number> = {};
    const rawCustom = asObj(toiCfg?.custom_by_unit);
    if (rawCustom) {
      for (const [k, v] of Object.entries(rawCustom)) {
        customMap[k] = num(v, 0);
      }
    }
    items.push({
      id: 'toilet_base',
      name: String(rawToi?.name ?? '馬桶底座矽膠'),
      category_group: '設備與衛浴',
      kind: 'toilet_base',
      unit: String(rawToi?.unit ?? '個'),
      formula: 'total_baths',
      unit_price: num(toiCfg?.unit_price ?? rawToi?.unit_price, 115),
      loss_factor: num(rawToi?.loss_factor, 1.0),
      responsibility: mapResponsibility(
        toiCfg?.responsibility_status ?? rawToi?.responsibility_status
      ),
      note: String(toiCfg?.interface_remark ?? rawToi?.interface_remark ?? ''),
      enabled: toiCfg?.enabled !== undefined ? Boolean(toiCfg.enabled) : true,
      sanitary_config: {
        mode: mapSanitaryModeInbound(toiCfg?.mode),
        floor1_delta: num(toiCfg?.extra_qty, 0),
        per_unit_counts: customMap,
        manual_qty: num(toiCfg?.manual_qty ?? rawToi?.quantity, 0),
      },
    });
  }

  // Basin base config
  const basCfg = asObj(billingConfig.basin_config);
  const rawBas = rawItemById.get('basin_base');
  if (basCfg || rawBas) {
    const customMap: Record<string, number> = {};
    const rawCustom = asObj(basCfg?.custom_by_unit);
    if (rawCustom) {
      for (const [k, v] of Object.entries(rawCustom)) {
        customMap[k] = num(v, 0);
      }
    }
    items.push({
      id: 'basin_base',
      name: String(rawBas?.name ?? '下崁臉盆矽膠'),
      category_group: '設備與衛浴',
      kind: 'undermount_basin',
      unit: String(rawBas?.unit ?? '個'),
      formula: 'total_baths',
      unit_price: num(basCfg?.unit_price ?? rawBas?.unit_price, 90),
      loss_factor: num(rawBas?.loss_factor, 1.0),
      responsibility: mapResponsibility(
        basCfg?.responsibility_status ?? rawBas?.responsibility_status
      ),
      note: String(basCfg?.interface_remark ?? rawBas?.interface_remark ?? ''),
      enabled: basCfg?.enabled !== undefined ? Boolean(basCfg.enabled) : true,
      sanitary_config: {
        mode: mapSanitaryModeInbound(basCfg?.mode),
        floor1_delta: num(basCfg?.extra_qty, 0),
        per_unit_counts: customMap,
        manual_qty: num(basCfg?.manual_qty ?? rawBas?.quantity, 0),
      },
    });
  }

  // Active modular blocks
  const activeBlocks = Array.isArray(billingConfig.active_blocks)
    ? billingConfig.active_blocks
    : [];
  for (const blk of activeBlocks) {
    const o = asObj(blk);
    if (!o) continue;
    const id = String(o.id ?? `blk_${Date.now()}`);
    const rawBi = rawItemById.get(id);
    const linkMode = mapBaseMetricToLinkMode(o.calc_mode, o.base_metric);
    const mult = num(o.per_unit_factor, 1);
    const manualQty =
      linkMode === 'manual' ? num(rawBi?.quantity ?? o.manual_qty, 1) : num(o.manual_qty, 0);

    items.push({
      id,
      name: String(o.name ?? rawBi?.name ?? '自訂工項積木'),
      category_group: '工項積木',
      kind: 'block',
      unit: String(o.unit ?? rawBi?.unit ?? '式'),
      formula:
        typeof o.formula === 'string' && o.formula.trim()
          ? o.formula
          : String(manualQty),
      unit_price: num(o.unit_price ?? rawBi?.unit_price, 0),
      loss_factor: num(o.loss_factor ?? rawBi?.loss_factor, 1.0),
      responsibility: 'self',
      note: String(o.interface_remark ?? rawBi?.interface_remark ?? ''),
      enabled: o.enabled !== undefined ? Boolean(o.enabled) : true,
      link_mode: linkMode,
      base_multiplier: mult,
      manual_qty: manualQty,
      ...(Array.isArray(o.source_keys)
        ? { source_keys: o.source_keys.filter((k): k is string => typeof k === 'string') }
        : {}),
      ...(o.manual_qty_override != null && Number.isFinite(Number(o.manual_qty_override))
        ? { manual_qty_override: Number(o.manual_qty_override) }
        : {}),
      desktop_library_id: typeof o.library_id === 'string' ? o.library_id : undefined,
      desktop_spec: typeof o.spec === 'string' ? o.spec : undefined,
      desktop_calc_mode: typeof o.calc_mode === 'string' ? o.calc_mode : undefined,
      desktop_extra_qty: num(o.extra_qty, 0),
      desktop_dim_rows: Array.isArray(o.dim_rows)
        ? (o.dim_rows as BillingItemConfig['desktop_dim_rows'])
        : undefined,
    });
  }

  return items;
}

function buildFallbackBillingItemsFromRaw(rawBillingItems: unknown): BillingItemConfig[] {
  if (!Array.isArray(rawBillingItems) || rawBillingItems.length === 0) {
    return buildBillingItemsFromDesktopConfig({}, []);
  }

  return rawBillingItems
    .map((bi, idx): BillingItemConfig | null => {
      const o = asObj(bi);
      if (!o) return null;
      const id = String(o.id ?? `item_${idx + 1}`);
      const kind: BillingItemConfig['kind'] =
        id === 'win_exterior' || id === 'bill_alum_silicone'
          ? 'cad_alum_silicone'
          : id === 'win_peel' || id === 'bill_alum_peel'
            ? 'cad_alum_peel'
            : id === 'interior_wet_door_win' || id === 'bill_bath_kitchen'
              ? 'cad_bath_kitchen'
              : id === 'entrance_door' || id === 'bill_entry_door'
                ? 'cad_entry_door'
                : id === 'fire_door' || id === 'bill_fire_door'
                  ? 'cad_fire_door'
                  : id === 'wood_door_base' || id === 'bill_wood_base'
                    ? 'cad_wood_door_base'
                    : id === 'exhaust_hood' || id === 'bill_exhaust_hood'
                      ? 'exhaust_hood'
                      : id === 'toilet_base' || id === 'bill_toilet_base'
                        ? 'toilet_base'
                        : id === 'basin_base' || id === 'bill_undermount_basin'
                          ? 'undermount_basin'
                          : 'block';

      const defaultFormula =
        kind === 'cad_alum_silicone'
          ? 'alum_exterior_m'
          : kind === 'cad_alum_peel'
            ? 'alum_cai'
            : kind === 'cad_bath_kitchen'
              ? 'bath_kitchen_m + alum_interior_m'
              : kind === 'cad_entry_door'
                ? 'entry_door_m'
                : kind === 'cad_fire_door'
                  ? 'fire_door_m'
                  : kind === 'cad_wood_door_base'
                    ? 'wood_door_cnt'
                    : String(num(o.quantity, 0));

      return {
        id,
        name: String(o.name ?? `工項 ${idx + 1}`),
        category_group:
          kind.startsWith('cad_')
            ? 'CAD主體工程'
            : kind === 'block'
              ? '工項積木'
              : '設備與衛浴',
        kind,
        unit: String(o.unit ?? '式'),
        formula: typeof o.formula === 'string' && o.formula.trim() ? o.formula : defaultFormula,
        unit_price: num(o.unit_price, 0),
        loss_factor: num(o.loss_factor, 1.0),
        responsibility: mapResponsibility(o.responsibility ?? o.responsibility_status),
        note: String(o.note ?? o.interface_remark ?? ''),
        enabled: o.enabled !== undefined ? Boolean(o.enabled) : true,
        link_mode: kind === 'block' ? 'manual' : undefined,
        manual_qty: kind === 'block' ? num(o.quantity ?? o.manual_qty, 0) : undefined,
        ...(kind === 'exhaust_hood'
          ? {
              exhaust_config: {
                toilet_exhaust: true,
                range_hood: true,
                water_heater: true,
                floor1_extra: 0,
                per_unit_adjust: {},
              },
            }
          : {}),
        ...(kind === 'toilet_base' || kind === 'undermount_basin'
          ? {
              sanitary_config: {
                mode: 'all_dry' as SanitaryMode,
                floor1_delta: 0,
                per_unit_counts: {},
                manual_qty: num(o.quantity, 0),
              },
            }
          : {}),
      };
    })
    .filter((i): i is BillingItemConfig => i !== null);
}

/**
 * Inbound Adapter:
 * Converts GAS `data` payload (either Desktop v2.0 `GasSyncPayload` or Viewer legacy `WorkspaceState`)
 * into a fully normalized `WorkspaceState`.
 */
export function adaptCloudPayloadToWorkspace(
  rawData: unknown,
  fallbackProjectName: string
): WorkspaceState {
  const payload = asObj(rawData);
  if (!payload) {
    throw new Error(
      `雲端回傳案場資料不是有效的 JSON 物件（實際型別：${typeof rawData}）`
    );
  }

  const topKeys = Object.keys(payload);
  const ws = asObj(payload.workspace_state) ?? payload;
  const wsKeys = Object.keys(ws);

  const isDesktopV2 =
    ws.schema_version === '2.0' ||
    Array.isArray(ws.floors) ||
    Array.isArray(ws.schedule_dict) ||
    Boolean(ws.billing_config);

  const explicitCustomCategories: string[] = Array.isArray(ws.custom_categories)
    ? ws.custom_categories
        .filter((c): c is string => typeof c === 'string' && c.trim() !== '')
        .map((c) => c.trim())
        .filter((c) => !isDefaultCategory(c))
    : [];
  const customCategoriesSet = new Set<string>(explicitCustomCategories);

  // 1. Parse floors (supports multi-standard-floor saves, legacy single-standard saves, and Desktop `ws.floors[]`)
  let standardFloors: FloorPlanData[] = [];
  let nonStandardFloors: FloorPlanData[] = [];
  const rawStdFloorId = String(ws.standard_floor_id ?? '');
  const isMultiStdPayload =
    ws.multi_standard_floors === true || Array.isArray(ws.standard_floor_ids);
  const explicitStdIdSet = new Set<string>(
    Array.isArray(ws.standard_floor_ids)
      ? ws.standard_floor_ids.map((x) => String(x || '').trim()).filter(Boolean)
      : []
  );

  if (Array.isArray(ws.floors) && ws.floors.length > 0) {
    const parsedFloors = ws.floors
      .map((f, idx) => {
        const fo = asObj(f);
        return fo ? parseFloor(fo, idx, rawStdFloorId, isDesktopV2, customCategoriesSet) : null;
      })
      .filter((f): f is FloorPlanData => f !== null);

    if (parsedFloors.length > 0) {
      const seenNames = new Set<string>();
      const dedupedFloors = parsedFloors.map((fl, idx) => {
        const clean = fl.name.trim();
        if (clean && !seenNames.has(clean)) {
          seenNames.add(clean);
          return fl;
        }
        const hintClean = fl.hint
          ? fl.hint
              .replace(/^追加圖檔[：:]\s*/i, '')
              .replace(/\.(dwg|dxf)$/i, '')
              .trim()
          : '';
        if (hintClean && !seenNames.has(hintClean)) {
          seenNames.add(hintClean);
          return { ...fl, name: hintClean };
        }
        let seq = idx + 1;
        let candidate = `未命名樓層 #${seq}`;
        while (seenNames.has(candidate)) {
          seq += 1;
          candidate = `未命名樓層 #${seq}`;
        }
        seenNames.add(candidate);
        return { ...fl, name: candidate };
      });

      if (isMultiStdPayload) {
        for (const fl of dedupedFloors) {
          const isStd =
            explicitStdIdSet.size > 0 ? explicitStdIdSet.has(fl.id) : fl.is_standard;
          if (isStd) {
            standardFloors.push({
              ...fl,
              is_standard: true,
              multiplier: Math.max(1, fl.multiplier || 1),
            });
          } else {
            nonStandardFloors.push({
              ...fl,
              is_standard: false,
            });
          }
        }
      } else {
        let stdIdx = -1;
        if (rawStdFloorId) {
          stdIdx = dedupedFloors.findIndex((f) => f.id === rawStdFloorId);
        }
        if (stdIdx < 0) {
          stdIdx = dedupedFloors.findIndex((f) => f.is_standard);
        }
        if (stdIdx < 0) {
          stdIdx = dedupedFloors.findIndex((f) => f.enabled);
        }
        if (stdIdx < 0) stdIdx = 0;

        standardFloors = [
          {
            ...dedupedFloors[stdIdx],
            is_standard: true,
            multiplier: Math.max(
              1,
              num(ws.standard_floors_count ?? dedupedFloors[stdIdx].multiplier, 1)
            ),
          },
        ];
        nonStandardFloors = dedupedFloors
          .filter((_, idx) => idx !== stdIdx)
          .map((f) => ({ ...f, is_standard: false }));
      }
    }
  } else if (Array.isArray(ws.standard_floors)) {
    standardFloors = ws.standard_floors
      .map((f, idx) => {
        const fo = asObj(f);
        return fo ? parseFloor(fo, idx, '', false, customCategoriesSet) : null;
      })
      .filter((f): f is FloorPlanData => f !== null)
      .map((f) => ({ ...f, is_standard: true }));
    const rawNonStd = Array.isArray(ws.non_standard_floors) ? ws.non_standard_floors : [];
    nonStandardFloors = rawNonStd
      .map((f, idx) => {
        const fo = asObj(f);
        return fo ? parseFloor(fo, idx + 1, '', false, customCategoriesSet) : null;
      })
      .filter((f): f is FloorPlanData => f !== null)
      .map((f) => ({ ...f, is_standard: false }));
  } else if (asObj(ws.standard_floor)) {
    const parsedStd = parseFloor(asObj(ws.standard_floor)!, 0, '', false, customCategoriesSet);
    parsedStd.is_standard = true;
    standardFloors = [parsedStd];
    const rawNonStd = Array.isArray(ws.non_standard_floors) ? ws.non_standard_floors : [];
    nonStandardFloors = rawNonStd
      .map((f, idx) => {
        const fo = asObj(f);
        return fo ? parseFloor(fo, idx + 1, '', false, customCategoriesSet) : null;
      })
      .filter((f): f is FloorPlanData => f !== null)
      .map((f) => ({ ...f, is_standard: false }));
  }

  // If payload has NO floors AND NO schedule_dict AND NO billing items -> genuinely malformed
  const hasSchedule =
    (Array.isArray(ws.schedule_dict) && ws.schedule_dict.length > 0) ||
    (asObj(ws.schedule_dict) !== null && Object.keys(asObj(ws.schedule_dict)!).length > 0);
  const hasBilling =
    Boolean(ws.billing_config) ||
    (Array.isArray(ws.billing_items) && ws.billing_items.length > 0) ||
    (Array.isArray(payload.billing_items) && payload.billing_items.length > 0);

  if (standardFloors.length === 0 && nonStandardFloors.length === 0 && !hasSchedule && !hasBilling) {
    throw new Error(
      `雲端案場資料缺少樓層、門窗字典與報價內容。最外層 keys: [${topKeys.join(', ')}]；workspace_state keys: [${wsKeys.join(', ')}]`
    );
  }

  // Safe empty default standard floor if schedule/billing exists without 2D floor frames
  if (standardFloors.length === 0 && nonStandardFloors.length === 0) {
    const sb = asObj(payload.space_bases);
    standardFloors = [
      {
        id: rawStdFloorId || 'fl_std',
        name: '標準層',
        is_standard: true,
        enabled: true,
        multiplier: Math.max(1, num(ws.standard_floors_count ?? sb?.standard_floors, 1)),
        y_up: isDesktopV2,
        bounds: { minX: 0, minY: 0, maxX: 1000, maxY: 620 },
        walls: [],
        spaces: [],
        markers: [],
        bathrooms: [],
        zones: [],
      },
    ];
  }

  const standardFloor = standardFloors[0] ?? makeEmptyDisabledStandardFloor();
  const allFloors = [...standardFloors, ...nonStandardFloors];

  // 2. Parse schedule_dict (array or object, plus auto-synthesize from markers)
  const schedule_dict = parseScheduleDict(ws.schedule_dict, allFloors, customCategoriesSet);

  // 3. Collect unified units_list while STRICTLY excluding deletedUnits blacklist!
  const rawDeleted = Array.isArray(ws.deletedUnits)
    ? ws.deletedUnits
    : Array.isArray(ws.deleted_units)
      ? ws.deleted_units
      : [];
  const deletedUnits: string[] = Array.from(
    new Set(
      rawDeleted
        .filter((u): u is string => typeof u === 'string' && u.trim() !== '')
        .map((u) => u.trim())
        .filter((u) => !isPublicUnit(u))
    )
  );
  const deletedSet = new Set<string>(deletedUnits);

  // Clean deleted units out of all floors' unit_markers, zones, markers & bathrooms
  const publicFallback = '公設/梯廳';
  if (deletedSet.size > 0) {
    for (const fl of allFloors) {
      if (fl.unit_markers) {
        fl.unit_markers = fl.unit_markers.filter((u) => !deletedSet.has(u.unit));
      }
      fl.zones = fl.zones.filter((z) => !deletedSet.has(z.unit));
      fl.markers = fl.markers.map((m) => {
        const nextM = { ...m };
        if (deletedSet.has(nextM.unit)) nextM.unit = publicFallback;
        if (nextM.override_unit && deletedSet.has(nextM.override_unit)) {
          nextM.override_unit = publicFallback;
        }
        return nextM;
      });
      fl.bathrooms = fl.bathrooms.map((b) => {
        const nextB = { ...b };
        if (deletedSet.has(nextB.unit)) nextB.unit = publicFallback;
        if (nextB.override_unit && deletedSet.has(nextB.override_unit)) {
          nextB.override_unit = publicFallback;
        }
        return nextB;
      });
    }
  }

  const unitSet = new Set<string>();
  const hasExplicitUnitsList = Array.isArray(ws.units_list) && ws.units_list.length > 0;
  const rawUnitsList = hasExplicitUnitsList
    ? (ws.units_list as unknown[])
    : Array.isArray(asObj(payload.space_bases)?.units)
      ? (asObj(payload.space_bases)!.units as unknown[])
      : [];
  for (const u of rawUnitsList) {
    if (typeof u === 'string' && u.trim() && !deletedSet.has(u.trim())) {
      unitSet.add(u.trim());
    }
  }
  // Only infer units from floor markers/baths/zones if ws.units_list wasn't explicitly curated
  if (!hasExplicitUnitsList) {
    for (const fl of allFloors) {
      for (const m of fl.markers) {
        if (m.unit && !deletedSet.has(m.unit)) unitSet.add(m.unit);
        if (m.override_unit && !deletedSet.has(m.override_unit)) unitSet.add(m.override_unit);
      }
      for (const b of fl.bathrooms) {
        if (b.unit && !deletedSet.has(b.unit)) unitSet.add(b.unit);
      }
      for (const z of fl.zones) {
        if (z.unit && !deletedSet.has(z.unit)) unitSet.add(z.unit);
      }
    }
  }
  if (!Array.from(unitSet).some((u) => isPublicUnit(u))) {
    unitSet.add(publicFallback);
  }
  const units_list = naturalSortUnits(unitSet);

  // 4. Parse billing_items (prefer lossless viewer_billing_items when saved from viewer quote templates)
  let billing_items: BillingItemConfig[];
  const billingConfig = asObj(ws.billing_config);
  if (Array.isArray(ws.viewer_billing_items) && ws.viewer_billing_items.length > 0) {
    billing_items = ws.viewer_billing_items as BillingItemConfig[];
  } else if (billingConfig) {
    billing_items = buildBillingItemsFromDesktopConfig(billingConfig, payload.billing_items);
  } else if (Array.isArray(ws.billing_items) && ws.billing_items.length > 0) {
    // Check if already viewer BillingItemConfig shape
    const first = asObj(ws.billing_items[0]);
    if (first && typeof first.kind === 'string' && typeof first.formula === 'string') {
      billing_items = ws.billing_items as BillingItemConfig[];
    } else {
      billing_items = buildFallbackBillingItemsFromRaw(ws.billing_items);
    }
  } else {
    billing_items = buildFallbackBillingItemsFromRaw(payload.billing_items);
  }

  const projectName = String(
    payload.project_name ?? ws.project_name ?? fallbackProjectName ?? '未命名案場'
  ).trim();

  const mergedCustomCategories = collectCustomCategories(
    explicitCustomCategories,
    schedule_dict,
    allFloors
  );

  const rawAiDecisions = asObj(ws.ai_audit_decisions);
  let ai_audit_decisions: Record<string, AiAuditDecision> | undefined;
  if (rawAiDecisions) {
    const parsedDecisions: Record<string, AiAuditDecision> = {};
    for (const [k, v] of Object.entries(rawAiDecisions)) {
      const obj = asObj(v);
      const normKey = normalizeCode(k);
      if (!obj || !normKey) continue;
      const rawStatus = String(obj.status || 'pending');
      const status: AiAuditActionStatus =
        rawStatus === 'applied' || rawStatus === 'skipped' ? rawStatus : 'pending';
      parsedDecisions[normKey] = {
        status,
        aiWidthM: typeof obj.aiWidthM === 'number' ? obj.aiWidthM : null,
        aiHeightM: typeof obj.aiHeightM === 'number' ? obj.aiHeightM : null,
        appliedWidthM: typeof obj.appliedWidthM === 'number' ? obj.appliedWidthM : null,
        appliedHeightM: typeof obj.appliedHeightM === 'number' ? obj.appliedHeightM : null,
        updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : undefined,
      };
    }
    if (Object.keys(parsedDecisions).length > 0) {
      ai_audit_decisions = parsedDecisions;
    }
  }

  const rawHiddenCodes = Array.isArray(ws.hidden_schedule_codes)
    ? Array.from(
        new Set(
          ws.hidden_schedule_codes.map((c) => normalizeCode(String(c || ''))).filter(Boolean)
        )
      )
    : undefined;

  const workflowProgress = normalizeWorkflowProgress(
    ws.workflow_progress ??
      ws.workflowProgress ??
      payload.workflow_progress ??
      payload.workflowProgress
  );

  const rawFloorOrder = Array.isArray(ws.floor_order)
    ? ws.floor_order.map((x) => String(x || '').trim()).filter(Boolean)
    : undefined;

  const rawPreReview = asObj(ws.ai_pre_review_report ?? payload.ai_pre_review_report);
  const ai_pre_review_report = rawPreReview
    ? ({
        status: rawPreReview.status === 'reviewed' ? 'reviewed' : 'ready',
        generated_at: String(rawPreReview.generated_at ?? ''),
        ...(rawPreReview.applied_at ? { applied_at: String(rawPreReview.applied_at) } : {}),
        ...(rawPreReview.adjustments_hash
          ? { adjustments_hash: String(rawPreReview.adjustments_hash) }
          : {}),
        summary_note: String(rawPreReview.summary_note ?? ''),
        applied_changes: Array.isArray(rawPreReview.applied_changes)
          ? rawPreReview.applied_changes
          : [],
        pending_items: Array.isArray(rawPreReview.pending_items)
          ? rawPreReview.pending_items
          : [],
      } as WorkspaceState['ai_pre_review_report'])
    : undefined;

  const synced = syncCustomCategoriesAndBilling({
    project_id: String(ws.project_id ?? payload.project_id ?? projectName),
    project_name: projectName,
    updated_at: String(payload.updated_at ?? ws.updated_at ?? new Date().toISOString()),
    unit_divisor: num(ws.unit_divisor, 100),
    include_pending_in_total: Boolean(billingConfig?.include_pending_in_total),
    custom_categories: mergedCustomCategories,
    active_quote_template_id:
      typeof ws.active_quote_template_id === 'string' && ws.active_quote_template_id.trim()
        ? ws.active_quote_template_id.trim()
        : null,
    deletedUnits,
    ...(ai_audit_decisions ? { ai_audit_decisions } : {}),
    ...(ai_pre_review_report ? { ai_pre_review_report } : {}),
    ...(rawHiddenCodes && rawHiddenCodes.length > 0
      ? { hidden_schedule_codes: rawHiddenCodes }
      : {}),
    ...(typeof ws.last_edited_schedule_row === 'string' && ws.last_edited_schedule_row.trim()
      ? { last_edited_schedule_row: ws.last_edited_schedule_row.trim() }
      : {}),
    ...(typeof ws.last_edited_equipment_id === 'string' && ws.last_edited_equipment_id.trim()
      ? { last_edited_equipment_id: ws.last_edited_equipment_id.trim() }
      : {}),
    ...(() => {
      const rawSorts = asObj(ws.table_sorts);
      if (!rawSorts) return {};
      const sanitizePref = (v: unknown): { col: string; dir: 'asc' | 'desc' } | undefined => {
        const o = asObj(v);
        if (!o) return undefined;
        const col = typeof o.col === 'string' ? o.col.trim() : '';
        const dir = o.dir === 'asc' || o.dir === 'desc' ? o.dir : undefined;
        if (!col || !dir) return undefined;
        return { col, dir };
      };
      const schedule = sanitizePref(rawSorts.schedule);
      const billing_detail = sanitizePref(rawSorts.billing_detail);
      if (!schedule && !billing_detail) return {};
      return {
        table_sorts: {
          ...(schedule ? { schedule } : {}),
          ...(billing_detail ? { billing_detail } : {}),
        },
      };
    })(),
    units_list,
    schedule_dict,
    standard_floor: standardFloor,
    standard_floors: standardFloors,
    non_standard_floors: nonStandardFloors,
    ...(rawFloorOrder && rawFloorOrder.length > 0 ? { floor_order: rawFloorOrder } : {}),
    space_base_overrides: (asObj(ws.space_base_overrides) as WorkspaceState['space_base_overrides']) ?? {},
    billing_items,
    workflowProgress,
  });

  // [R1] Upgrade untouched legacy Baojia `電梯門矽膠` manual-zero blocks to CAD items
  const upgradedBilling = synced.billing_items.map((b) => {
    const normName = (b.name || '').replace(/\s+/g, '');
    if (
      b.kind === 'block' &&
      b.link_mode === 'manual' &&
      (b.manual_qty ?? 0) === 0 &&
      b.manual_qty_override == null &&
      normName.includes('電梯門') &&
      (b.quote_template_item_id === 'bj_orig_10' ||
        b.quote_template_item_id === 'bj_tc_16' ||
        b.id.includes('bj_orig_10') ||
        b.id.includes('bj_tc_16'))
    ) {
      return {
        ...b,
        kind: 'cad_quote_item' as const,
        category_group: 'CAD主體工程' as const,
        source_keys: ['elevator_door_m'],
        formula: 'elevator_door_m',
      };
    }
    return b;
  });
  const upgradedWs =
    upgradedBilling.some((b, i) => b !== synced.billing_items[i])
      ? { ...synced, billing_items: upgradedBilling }
      : synced;

  // [Y2] Strip auto wet overrides & dead legacy billing item IDs (preserving disabled items per [R2])
  const { workspace: cleaned } = stripAutoWetSpaceOverrides(upgradedWs);

  // Auto-populate default quoteAllocations for legacy / freshly imported CAD projects
  return applyDefaultAllocationsToWorkspace(cleaned, { overwriteExisting: false });
}

/**
 * Outbound Adapter:
 * Serializes `WorkspaceState` + `ComputedProjectResult` into the exact Desktop v2.0 `GasSyncPayload`
 * schema expected by Google Apps Script (`action: "save_project"`) and desktop `cad-silicone-calc`.
 */
export function buildGasSavePayload(
  state: WorkspaceState,
  computed: ComputedProjectResult
): Record<string, unknown> {
  const { space_bases, billing_items, item_sheets, matrix_rows, summary } = computed;
  const residentialUnits = state.units_list.filter((u) => !isPublicUnit(u));

  // 1. Desktop-compatible space_bases
  const gasSpaceBases = {
    standard_floors: space_bases.standard_floors,
    units: residentialUnits,
    unit_count: space_bases.units_per_floor,
    bath_count: space_bases.baths_per_floor,
    kitchen_count: space_bases.units_per_floor,
    bath_by_unit: { ...space_bases.unit_bath_distribution },
    // Extra helpful totals
    total_units: space_bases.total_units,
    total_baths: space_bases.total_baths,
    total_kitchens: space_bases.total_kitchens,
  };

  // 2. Desktop-compatible billing_items (human-readable sheet 1)
  const gasBillingItems = billing_items.map((row) => ({
    id: row.id,
    name: row.name,
    responsibility_status: 'self',
    quantity: row.raw_qty,
    unit: row.unit,
    loss_factor: row.loss_factor,
    unit_price: row.unit_price,
    amount: row.amount,
    interface_remark: row.note,
    detail_note: row.formula,
  }));

  // 3. [R4] Sheet 3 (`3_標準層戶別明細`): expand directly from computed.item_sheets cadRows
  //    so Sheet 3 totals match Step 6 / Sheet 2 CAD totals exactly (0 M / $0 diff).
  //    Falls back to legacy matrix_rows ONLY when no quoteAllocations produced cadRows.
  const formatFormula = (mode: PerimeterMode, mult: number): string => {
    switch (mode) {
      case 'four_sides':
        return mult === 1 ? '(H + W) * 2' : `(H + W) * 2 * ${mult}`;
      case 'three_sides':
        return mult === 1 ? 'H * 2 + W' : `(H * 2 + W) * ${mult}`;
      case 'area_cai':
        return mult === 1 ? 'H * W * 10.89' : `H * W * 10.89 * ${mult}`;
      case 'count':
        return mult === 1 ? '1 樘' : `1 樘 * ${mult}`;
      default:
        return `(H + W) * 2 * ${mult}`;
    }
  };

  const gasMatrixRows: Array<Record<string, unknown>> = [];
  for (const bRow of billing_items) {
    const sheet = item_sheets[bRow.id];
    if (!sheet || sheet.isEquipment) continue;
    for (const r of sheet.cadRows) {
      const entry = findScheduleEntry(state.schedule_dict, r.code)?.entry;
      const breakdownParts: string[] = [];
      for (const [u, c] of Object.entries(r.unitCounts)) {
        if (c > 0) breakdownParts.push(`${u}:${c}`);
      }
      if (r.publicCount > 0) breakdownParts.push(`公設:${r.publicCount}`);
      if (r.nonStandardCount > 0) breakdownParts.push(`非標準層:${r.nonStandardCount}`);

      gasMatrixRows.push({
        floor_name:
          r.floorGroupLabel ||
          (r.isPerMarkerOverride
            ? '局部客製'
            : r.floorNames && r.floorNames.length > 0
              ? r.floorNames.join('/')
              : r.floors > 0
                ? '標準層'
                : '非標準層'),
        category: `${sheet.itemName}｜${r.category}`,
        code: r.code,
        description:
          entry?.label ||
          `${r.category} ${Math.round(r.width * 100)}*${Math.round(r.height * 100)}`,
        height_m: r.height,
        width_m: r.width,
        formula: formatFormula(r.perimeterMode, r.multiplier),
        unit_size: roundTo(r.singleSize * r.multiplier, 2),
        unit_breakdown_text: breakdownParts.join(', '),
        per_floor_qty: r.perFloorCount,
        floors: r.floors,
        total_qty: r.totalQty,
        total_measure: r.totalMeasure,
      });
    }
  }

  const hasAnyAllocations =
    Object.values(state.schedule_dict).some(
      (e) =>
        (Array.isArray(e.quoteAllocations) && e.quoteAllocations.length > 0) ||
        (Array.isArray(e.floorGroups) && e.floorGroups.length > 0)
    ) ||
    [...getStandardFloors(state), ...state.non_standard_floors].some((fl) =>
      fl.markers.some((m) => Array.isArray(m.override_quote_allocations))
    );

  if (!hasAnyAllocations && gasMatrixRows.length === 0 && matrix_rows.length > 0) {
    const groupedLegacy = new Map<
      string,
      {
        floor_name: string;
        category: string;
        code: string;
        description: string;
        height_m: number;
        width_m: number;
        formula: string;
        unit_size: number;
        unit_counts: Record<string, number>;
        per_floor_qty: number;
        floors: number;
        total_qty: number;
        total_measure: number;
      }
    >();
    for (const r of matrix_rows) {
      const key = `${r.floor_name}||${r.category}||${r.code}||${r.width}||${r.height}||${r.need_interior_caulk ? 1 : 0}`;
      const entry = findScheduleEntry(state.schedule_dict, r.code)?.entry;
      const singleMeasure =
        r.total_qty > 0 ? roundTo(r.total_m / r.total_qty, 2) : roundTo(2 * (r.width + r.height), 2);
      const existing = groupedLegacy.get(key);
      if (!existing) {
        groupedLegacy.set(key, {
          floor_name: r.floor_name,
          category: r.category,
          code: r.code,
          description:
            entry?.label || `${r.category} ${Math.round(r.width * 100)}*${Math.round(r.height * 100)}`,
          height_m: r.height,
          width_m: r.width,
          formula:
            r.category === '落地窗、房間窗' ||
            r.category === '工作陽台二次窗' ||
            r.category === '廁所窗' ||
            r.category === '梯廳排煙窗'
              ? r.need_interior_caulk || r.category === '廁所窗'
                ? '(H + W) * 2 * 2'
                : '(H + W) * 2'
              : r.category === '廁所木門' ||
                  r.category === '房間木門' ||
                  r.category === '廚房木門' ||
                  r.category === '工作陽台三合一門'
                ? '(H * 2 + W) * 2'
                : r.need_interior_caulk
                  ? '(H * 2 + W) * 2'
                  : 'H * 2 + W',
          unit_size: singleMeasure,
          unit_counts: { [r.unit]: r.qty_per_floor },
          per_floor_qty: r.qty_per_floor,
          floors: r.floor_multiplier,
          total_qty: r.total_qty,
          total_measure: r.total_m,
        });
      } else {
        existing.unit_counts[r.unit] = (existing.unit_counts[r.unit] || 0) + r.qty_per_floor;
        existing.per_floor_qty += r.qty_per_floor;
        existing.total_qty += r.total_qty;
        existing.total_measure = roundTo(existing.total_measure + r.total_m, 2);
      }
    }
    for (const m of groupedLegacy.values()) {
      gasMatrixRows.push({
        ...m,
        unit_breakdown_text: Object.entries(m.unit_counts)
          .map(([u, c]) => `${u}:${c}`)
          .join(', '),
      });
    }
  }

  // 4. Desktop v2.0 workspace_state
  const scheduleDictArray = Object.values(state.schedule_dict).map((d) => {
    const isCustom = !isDefaultCategory(d.category);
    return {
      code: d.code,
      category: isCustom
        ? d.category
        : d.raw_category || VIEWER_CAT_TO_DESKTOP[d.category] || 'aluminum_window',
      category_label: d.category,
      description: d.label || d.category,
      width_m: roundTo(d.width, 3),
      height_m: roundTo(d.height, 3),
      need_interior_caulk: Boolean(d.need_interior_caulk),
      ...(Array.isArray(d.quoteAllocations) ? { quoteAllocations: d.quoteAllocations } : {}),
      ...(Array.isArray(d.floorGroups) && d.floorGroups.length > 0
        ? { floorGroups: d.floorGroups }
        : {}),
      ...(d.reviewed === true ? { reviewed: true } : {}),
      ...(d.edited_at ? { edited_at: d.edited_at } : {}),
      source_note: d.note || '',
    };
  });

  const stdFloors = getStandardFloors(state);
  const enabledStdCount = stdFloors.filter((f) => f.enabled && f.multiplier > 0).length;

  const serializeFloor = (fl: FloorPlanData) => ({
    id: fl.id,
    name: fl.name,
    is_standard: fl.is_standard,
    ...(fl.is_sub_standard ? { is_sub_standard: true } : {}),
    ...(fl.standard_updated_at !== undefined ? { standard_updated_at: fl.standard_updated_at } : {}),
    ...(fl.last_synced_standard_version !== undefined
      ? { last_synced_standard_version: fl.last_synced_standard_version }
      : {}),
    ...(fl.pdf_underlay
      ? {
          pdf_underlay: {
            assetKey: fl.pdf_underlay.assetKey,
            driveFileId: fl.pdf_underlay.driveFileId,
            ...(fl.pdf_underlay.layersDriveFileId
              ? { layersDriveFileId: fl.pdf_underlay.layersDriveFileId }
              : {}),
            fileName: fl.pdf_underlay.fileName,
            page: fl.pdf_underlay.page,
            offsetX: fl.pdf_underlay.offsetX,
            offsetY: fl.pdf_underlay.offsetY,
            scale: fl.pdf_underlay.scale,
            rotation: fl.pdf_underlay.rotation,
            opacity: fl.pdf_underlay.opacity,
            visible: fl.pdf_underlay.visible,
            ...(fl.pdf_underlay.hiddenLayers && fl.pdf_underlay.hiddenLayers.length > 0
              ? { hiddenLayers: fl.pdf_underlay.hiddenLayers }
              : {}),
            updatedAt: fl.pdf_underlay.updatedAt,
          },
        }
      : {}),
    is_duplicate_of_standard: Boolean(fl.is_duplicate_standard),
    included: fl.enabled,
    ...(fl.is_completed ? { is_completed: true } : {}),
    ...(fl.checklist_progress &&
    (fl.checklist_progress.unit_assigned ||
      fl.checklist_progress.category_checked ||
      fl.checklist_progress.calc_checked)
      ? { checklist_progress: fl.checklist_progress }
      : {}),
    floor_count:
      fl.is_standard && enabledStdCount === 1 ? space_bases.standard_floors : fl.multiplier,
    y_up: Boolean(fl.y_up),
    ...(fl.bath_count_override != null ? { bath_count_override: fl.bath_count_override } : {}),
    ...(fl.bath_unit_overrides && Object.keys(fl.bath_unit_overrides).length > 0
      ? { bath_unit_overrides: fl.bath_unit_overrides }
      : {}),
    units: state.units_list,
    bounds: fl.bounds,
    walls:
      fl.cadLayers && fl.cadLayers.length > 0
        ? []
        : fl.walls.map((w) =>
            w.layerType
              ? ([
                  roundTo(w.x1, 1),
                  roundTo(w.y1, 1),
                  roundTo(w.x2, 1),
                  roundTo(w.y2, 1),
                  w.layerType,
                ] as [number, number, number, number, 'wall' | 'detail'])
              : ([
                  roundTo(w.x1, 1),
                  roundTo(w.y1, 1),
                  roundTo(w.x2, 1),
                  roundTo(w.y2, 1),
                ] as [number, number, number, number])
          ),
    ...(fl.cadLayers && fl.cadLayers.length > 0
      ? {
          cadLayers: fl.cadLayers.map((layer) => ({
            name: layer.name,
            role: layer.role,
            ...(layer.isDashed ? { isDashed: true } : {}),
            ...(layer.color ? { color: layer.color } : {}),
            defaultVisible: layer.defaultVisible,
            lines: layer.lines.map(
              (ln): CadLineTuple => [
                roundTo(ln[0], 1),
                roundTo(ln[1], 1),
                roundTo(ln[2], 1),
                roundTo(ln[3], 1),
              ]
            ),
          })),
        }
      : {}),
    ...(fl.hiddenLayers !== undefined ? { hiddenLayers: fl.hiddenLayers } : {}),
    ...(fl.deleted_marker_keys && fl.deleted_marker_keys.length > 0
      ? { deleted_marker_keys: fl.deleted_marker_keys }
      : {}),
    spaces: (fl.spaces || []).map((s) => ({
      name: s.name,
      x: roundTo(s.x, 1),
      y: roundTo(s.y, 1),
    })),
    ...(fl.unit_markers && fl.unit_markers.length > 0
      ? {
          unit_markers: fl.unit_markers.map((u) => ({
            unit: u.unit,
            x: roundTo(u.x, 1),
            y: roundTo(u.y, 1),
            ...(u.manual ? { manual: true } : {}),
          })),
        }
      : {}),
    markers: fl.markers.map((m) => {
      const effUnit = getEffectiveMarkerUnit(m, fl.zones);
      const spec = getEffectiveMarkerSchedule(m, state.schedule_dict, fl.id);
      return {
        id: m.id,
        code: m.code,
        category: m.override_category
          ? VIEWER_CAT_TO_DESKTOP[m.override_category] || m.override_category
          : isDefaultCategory(spec.category)
            ? VIEWER_CAT_TO_DESKTOP[spec.category] || m.raw_category || 'aluminum_window'
            : spec.category,
        ...(m.override_category ? { override_category: m.override_category } : {}),
        unit: effUnit,
        manual_unit: m.override_unit ?? null,
        need_interior_caulk: spec.need_interior_caulk,
        ...(Array.isArray(m.override_quote_allocations)
          ? { override_quote_allocations: m.override_quote_allocations }
          : {}),
        x: roundTo(m.x, 1),
        y: roundTo(m.y, 1),
        width_m: roundTo(spec.width, 3),
        height_m: roundTo(spec.height, 3),
        ignored: Boolean(m.ignored),
        ...(m.aligned_to_standard ? { aligned_to_standard: true } : {}),
        ...(typeof m.isInheritedFromStandard === 'boolean'
          ? { isInheritedFromStandard: m.isInheritedFromStandard }
          : {}),
        ...(m.inheritedFromStandardMarkerId
          ? { inheritedFromStandardMarkerId: m.inheritedFromStandardMarkerId }
          : {}),
      };
    }),
    baths: fl.bathrooms.map((b) => ({
      id: b.id,
      label: b.label,
      x: roundTo(b.x, 1),
      y: roundTo(b.y, 1),
      unit: getEffectiveBathroomUnit(b, fl.zones),
      reason: b.detection_basis,
      deleted: Boolean(b.deleted),
    })),
    zones: fl.zones.map((z) => ({
      id: z.id,
      unit: z.unit,
      points: z.points.map((p): [number, number] => [roundTo(p.x, 1), roundTo(p.y, 1)]),
    })),
  });

  // Reconstruct billing_config in exact desktop v2.0 format
  const findByKind = (k: BillingItemConfig['kind']) =>
    state.billing_items.find((i) => i.kind === k);

  const hoodItem = findByKind('exhaust_hood');
  const toiletItem = findByKind('toilet_base');
  const basinItem = findByKind('undermount_basin');

  const coreKindToDesktopId: Array<[BillingItemConfig['kind'], string, string]> = [
    ['cad_alum_silicone', 'win_exterior', '(H + W) * 2'],
    ['cad_alum_peel', 'win_peel', 'H * W * 10.89'],
    ['cad_bath_kitchen', 'interior_wet_door_win', '(H * 2 + W) * 2'],
    ['cad_entry_door', 'entrance_door', 'H * 2 + W'],
    ['cad_fire_door', 'fire_door', '(H * 2 + W) * 2'],
    ['cad_wood_door_base', 'wood_door_base', '1'],
  ];

  const core_items_meta: Record<string, unknown> = {};
  for (const [kind, desktopId, fallbackFormula] of coreKindToDesktopId) {
    const it = findByKind(kind);
    if (it) {
      core_items_meta[desktopId] = {
        formula: it.desktop_formula || fallbackFormula,
        unit: it.unit,
        loss_factor: it.loss_factor,
        unit_price: it.unit_price,
        responsibility_status: 'self',
        interface_remark: it.note,
        enabled: it.enabled,
        ...(Array.isArray(it.source_keys) ? { source_keys: it.source_keys } : {}),
        ...(it.manual_qty_override != null ? { manual_qty_override: it.manual_qty_override } : {}),
      };
    }
  }

  const active_blocks = state.billing_items
    .filter((i) => i.kind === 'block')
    .map((b) => ({
      id: b.id,
      library_id: b.desktop_library_id || b.id,
      name: b.name,
      spec: b.desktop_spec || '',
      calc_mode:
        b.desktop_calc_mode ||
        (b.link_mode === 'manual' || !b.link_mode ? 'manual' : 'space_base'),
      unit: b.unit,
      loss_factor: b.loss_factor,
      unit_price: b.unit_price,
      responsibility_status: 'self',
      interface_remark: b.note,
      enabled: b.enabled,
      ...(Array.isArray(b.source_keys) ? { source_keys: b.source_keys } : {}),
      ...(b.manual_qty_override != null ? { manual_qty_override: b.manual_qty_override } : {}),
      base_metric:
        b.link_mode === 'per_bath'
          ? 'baths'
          : b.link_mode === 'per_kitchen'
            ? 'kitchens'
            : b.link_mode === 'per_unit'
              ? 'units'
              : undefined,
      per_unit_factor: b.base_multiplier ?? 1,
      formula: b.formula,
      extra_qty: b.desktop_extra_qty ?? 0,
      dim_rows: b.desktop_dim_rows,
      manual_qty: b.manual_qty ?? 0,
    }));

  const custom_category_items = state.billing_items
    .filter((i) => i.kind === 'cad_custom_category' && i.custom_category_name)
    .map((c) => ({
      id: c.id,
      name: c.name,
      custom_category_name: c.custom_category_name,
      unit: c.unit,
      formula: c.formula,
      loss_factor: c.loss_factor,
      unit_price: c.unit_price,
      responsibility_status: 'self',
      interface_remark: c.note,
      enabled: c.enabled,
      ...(Array.isArray(c.source_keys) ? { source_keys: c.source_keys } : {}),
      ...(c.manual_qty_override != null ? { manual_qty_override: c.manual_qty_override } : {}),
    }));

  const workspace_state = {
    schema_version: '2.0',
    project_id: state.project_id,
    unit_divisor: state.unit_divisor ?? 100,
    custom_categories: collectCustomCategories(
      state.custom_categories || [],
      state.schedule_dict,
      getAllWorkspaceFloors(state)
    ),
    ...(state.active_quote_template_id
      ? { active_quote_template_id: state.active_quote_template_id }
      : {}),
    viewer_billing_items: state.billing_items,
    schedule_dict: scheduleDictArray,
    multi_standard_floors: true,
    standard_floor_ids: stdFloors.map((f) => f.id),
    standard_floor_id: stdFloors[0]?.id || '',
    standard_floors_count: space_bases.standard_floors,
    workflow_progress: normalizeWorkflowProgress(state.workflowProgress),
    units_list: state.units_list,
    deletedUnits: state.deletedUnits || [],
    ...(state.ai_audit_decisions && Object.keys(state.ai_audit_decisions).length > 0
      ? { ai_audit_decisions: state.ai_audit_decisions }
      : {}),
    ...(state.ai_pre_review_report ? { ai_pre_review_report: state.ai_pre_review_report } : {}),
    ...(state.hidden_schedule_codes && state.hidden_schedule_codes.length > 0
      ? { hidden_schedule_codes: state.hidden_schedule_codes }
      : {}),
    ...(state.last_edited_schedule_row
      ? { last_edited_schedule_row: state.last_edited_schedule_row }
      : {}),
    ...(state.last_edited_equipment_id
      ? { last_edited_equipment_id: state.last_edited_equipment_id }
      : {}),
    ...(state.table_sorts && (state.table_sorts.schedule || state.table_sorts.billing_detail)
      ? { table_sorts: state.table_sorts }
      : {}),
    ...(state.floor_order && state.floor_order.length > 0
      ? { floor_order: state.floor_order }
      : {}),
    space_base_overrides: state.space_base_overrides,
    floors: [
      ...stdFloors.map(serializeFloor),
      ...state.non_standard_floors.map(serializeFloor),
    ],
    billing_config: {
      include_pending_in_total: Boolean(state.include_pending_in_total),
      hood_config: {
        enabled: Boolean(hoodItem?.enabled),
        use_bath: hoodItem?.exhaust_config?.toilet_exhaust ?? true,
        use_kitchen: hoodItem?.exhaust_config?.range_hood ?? true,
        use_unit: hoodItem?.exhaust_config?.water_heater ?? true,
        extra_qty: hoodItem?.exhaust_config?.floor1_extra ?? 0,
        custom_by_unit: hoodItem?.exhaust_config?.per_unit_adjust ?? {},
        unit_price: hoodItem?.unit_price ?? 120,
        responsibility_status: hoodItem?.responsibility ?? 'self',
        interface_remark: hoodItem?.note ?? '',
      },
      toilet_config: {
        enabled: Boolean(toiletItem?.enabled ?? true),
        mode: mapSanitaryModeOutbound(toiletItem?.sanitary_config?.mode ?? 'all_dry'),
        extra_qty: toiletItem?.sanitary_config?.floor1_delta ?? 0,
        manual_qty: toiletItem?.sanitary_config?.manual_qty ?? 0,
        custom_by_unit: toiletItem?.sanitary_config?.per_unit_counts ?? {},
        unit_price: toiletItem?.unit_price ?? 115,
        responsibility_status: toiletItem?.responsibility ?? 'self',
        interface_remark: toiletItem?.note ?? '',
      },
      basin_config: {
        enabled: Boolean(basinItem?.enabled ?? true),
        mode: mapSanitaryModeOutbound(basinItem?.sanitary_config?.mode ?? 'all_dry'),
        extra_qty: basinItem?.sanitary_config?.floor1_delta ?? 0,
        manual_qty: basinItem?.sanitary_config?.manual_qty ?? 0,
        custom_by_unit: basinItem?.sanitary_config?.per_unit_counts ?? {},
        unit_price: basinItem?.unit_price ?? 90,
        responsibility_status: basinItem?.responsibility ?? 'self',
        interface_remark: basinItem?.note ?? '',
      },
      core_items_meta,
      custom_category_items,
      active_blocks,
    },
  };

  const device = getDeviceIdentity();

  return {
    project_id: state.project_id,
    project_name: state.project_name,
    source: device.label,
    device_id: device.deviceId,
    updated_at: new Date().toISOString(),
    summary: {
      ...summary,
      confirmed_total: summary.self_total,
    },
    space_bases: gasSpaceBases,
    billing_items: gasBillingItems,
    matrix_rows: gasMatrixRows,
    workspace_state,
  };
}
