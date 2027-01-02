import {
  DEFAULT_WORKFLOW_PROGRESS,
  type CadLayer,
  type CadLineTuple,
  type FloorPlanData,
  type QuoteAllocation,
  type WorkflowProgress,
  type WorkflowStepKey,
  type WorkspaceState,
} from '../types/project';

export const EMPTY_STD_FLOOR_ID = '__empty_std__';

export function makeEmptyDisabledStandardFloor(): FloorPlanData {
  return {
    id: EMPTY_STD_FLOOR_ID,
    name: '無標準層',
    is_standard: true,
    enabled: false,
    multiplier: 0,
    bounds: { minX: 0, minY: 0, maxX: 1000, maxY: 620 },
    walls: [],
    spaces: [],
    markers: [],
    bathrooms: [],
    zones: [],
  };
}

export function getStandardFloors(
  state: Pick<WorkspaceState, 'standard_floor' | 'standard_floors'>
): FloorPlanData[] {
  if (Array.isArray(state.standard_floors)) {
    return state.standard_floors;
  }
  if (state.standard_floor && state.standard_floor.id !== EMPTY_STD_FLOOR_ID) {
    return [state.standard_floor];
  }
  return [];
}

export function getAllWorkspaceFloors(
  state: Pick<WorkspaceState, 'standard_floor' | 'standard_floors' | 'non_standard_floors' | 'floor_order'>
): FloorPlanData[] {
  const seen = new Set<string>();
  const combined: FloorPlanData[] = [];
  for (const fl of [...getStandardFloors(state), ...state.non_standard_floors]) {
    if (!fl || seen.has(fl.id)) continue;
    seen.add(fl.id);
    combined.push(fl);
  }
  if (!Array.isArray(state.floor_order) || state.floor_order.length === 0) {
    return combined;
  }
  const byId = new Map(combined.map((fl) => [fl.id, fl]));
  const ordered: FloorPlanData[] = [];
  for (const id of state.floor_order) {
    const fl = byId.get(id);
    if (fl) {
      ordered.push(fl);
      byId.delete(id);
    }
  }
  for (const remaining of byId.values()) {
    ordered.push(remaining);
  }
  return ordered;
}

export function withSyncedFloors(
  state: WorkspaceState,
  nextStandardFloors: FloorPlanData[],
  nextNonStandardFloors: FloorPlanData[]
): WorkspaceState {
  const normalizedStd = nextStandardFloors.map((fl) => ({
    ...fl,
    is_standard: true,
  }));
  const normalizedNonStd = nextNonStandardFloors.map((fl) => ({
    ...fl,
    is_standard: false,
  }));
  return {
    ...state,
    standard_floors: normalizedStd,
    standard_floor: normalizedStd[0] ?? makeEmptyDisabledStandardFloor(),
    non_standard_floors: normalizedNonStd,
  };
}

const WORKFLOW_KEYS: WorkflowStepKey[] = [
  'step1_floors',
  'step2_standard',
  'step3_non_standard',
  'step4_schedule',
  'step5_equipment',
  'step6_billing',
];

export function normalizeWorkflowProgress(raw: unknown): WorkflowProgress {
  const out: WorkflowProgress = { ...DEFAULT_WORKFLOW_PROGRESS };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return out;
  }
  const obj = raw as Record<string, unknown>;
  for (const key of WORKFLOW_KEYS) {
    if (typeof obj[key] === 'boolean') {
      out[key] = obj[key] as boolean;
    }
  }
  return out;
}

export function countCompletedWorkflowSteps(progress?: WorkflowProgress | null): number {
  if (!progress) return 0;
  let count = 0;
  for (const key of WORKFLOW_KEYS) {
    if (progress[key]) count += 1;
  }
  return count;
}

function makeUniqueClonedName(baseName: string, existingNames: Set<string>): string {
  const clean = (baseName || '未命名樓層').trim();
  const firstCandidate = `${clean} (複製)`;
  if (!existingNames.has(firstCandidate)) return firstCandidate;
  let seq = 2;
  while (existingNames.has(`${clean} (複製 ${seq})`)) {
    seq += 1;
  }
  return `${clean} (複製 ${seq})`;
}

export function cloneFloorPlan(
  source: FloorPlanData,
  existingNames: Iterable<string>
): FloorPlanData {
  const nameSet = new Set(Array.from(existingNames).map((n) => n.trim()));
  const newId = `${source.id}_copy_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const newName = makeUniqueClonedName(source.name, nameSet);

  const clonedCadLayers: CadLayer[] | undefined = source.cadLayers
    ? source.cadLayers.map((layer) => ({
        ...layer,
        lines: layer.lines.map((ln): CadLineTuple => [ln[0], ln[1], ln[2], ln[3]]),
      }))
    : undefined;

  const clonedZones = source.zones.map((z, zi) => ({
    ...z,
    id: `${newId}_z_${zi}`,
    points: z.points.map((p) => ({ x: p.x, y: p.y })),
  }));

  const clonedBathrooms = source.bathrooms.map((b, bi) => ({
    ...b,
    id: `${newId}_b_${bi}`,
  }));

  const clonedMarkers = source.markers.map((m, mi) => {
    const clonedAllocs: QuoteAllocation[] | undefined = Array.isArray(
      m.override_quote_allocations
    )
      ? m.override_quote_allocations.map((a, ai) => ({
          ...a,
          // Preserve `wet_` prefix so auto-wet cleanup continues to recognize cloned auto overrides
          id:
            typeof a.id === 'string' && a.id.startsWith('wet_')
              ? `wet_${newId}_m_${mi}_a_${ai}`
              : `${newId}_m_${mi}_a_${ai}_${Date.now().toString(36)}`,
        }))
      : undefined;
    return {
      ...m,
      id: `${newId}_m_${mi}`,
      ...(clonedAllocs ? { override_quote_allocations: clonedAllocs } : {}),
    };
  });

  const clonedUnderlay = source.pdf_underlay
    ? {
        ...source.pdf_underlay,
        ...(source.pdf_underlay.hiddenLayers
          ? { hiddenLayers: [...source.pdf_underlay.hiddenLayers] }
          : {}),
      }
    : source.pdf_underlay;

  return {
    ...source,
    id: newId,
    name: newName,
    is_standard: source.is_standard,
    enabled: source.enabled,
    multiplier: 1,
    is_completed: false,
    is_duplicate_standard: false,
    bounds: { ...source.bounds },
    walls: source.walls.map((w) => ({ ...w })),
    ...(clonedCadLayers ? { cadLayers: clonedCadLayers } : {}),
    ...(source.hiddenLayers ? { hiddenLayers: [...source.hiddenLayers] } : {}),
    ...(source.spaces ? { spaces: source.spaces.map((s) => ({ ...s })) } : {}),
    ...(source.unit_markers
      ? { unit_markers: source.unit_markers.map((u) => ({ ...u })) }
      : {}),
    ...(source.bath_unit_overrides
      ? { bath_unit_overrides: { ...source.bath_unit_overrides } }
      : {}),
    ...(source.deleted_marker_keys
      ? { deleted_marker_keys: [...source.deleted_marker_keys] }
      : {}),
    ...(clonedUnderlay !== undefined ? { pdf_underlay: clonedUnderlay } : {}),
    zones: clonedZones,
    bathrooms: clonedBathrooms,
    markers: clonedMarkers,
  };
}
