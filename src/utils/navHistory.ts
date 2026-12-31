import type { WorkspaceTabId } from '../components/WorkflowStepperBar';

export type AppModalKey =
  | 'settings'
  | 'project_assets'
  | 'dwg_import'
  | 'audit_center'
  | 'pdf_basemap'
  | 'quote_manager'
  | 'append_conflict'
  | 'save_conflict'
  | 'rename_project'
  | 'delete_project';

export interface AppHistoryState {
  __cadNav: 1;
  kind: 'exit_guard' | 'lobby' | 'workspace';
  seq: number;
  workspaceDepth: number;
  projectId: string | null;
  step: WorkspaceTabId;
  floorId: string | null;
  inspectFloorId: string | null;
  modal: AppModalKey | null;
  preReview?: boolean;
}

export const VALID_WORKSPACE_TABS: ReadonlySet<WorkspaceTabId> = new Set<WorkspaceTabId>([
  'floor_setup',
  'map',
  'floors',
  'schedule',
  'equipment',
  'billing',
]);

export function sanitizeWorkspaceTab(tab: unknown): WorkspaceTabId {
  if (typeof tab === 'string' && VALID_WORKSPACE_TABS.has(tab as WorkspaceTabId)) {
    return tab as WorkspaceTabId;
  }
  return 'floor_setup';
}

export function isAppHistoryState(raw: unknown): raw is AppHistoryState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const obj = raw as Record<string, unknown>;
  return (
    obj.__cadNav === 1 &&
    (obj.kind === 'exit_guard' || obj.kind === 'lobby' || obj.kind === 'workspace') &&
    typeof obj.seq === 'number' &&
    typeof obj.workspaceDepth === 'number'
  );
}

export function makeExitGuardState(): AppHistoryState {
  return {
    __cadNav: 1,
    kind: 'exit_guard',
    seq: 0,
    workspaceDepth: 0,
    projectId: null,
    step: 'floor_setup',
    floorId: null,
    inspectFloorId: null,
    modal: null,
    preReview: false,
  };
}

export function makeLobbyState(modal: AppModalKey | null = null, seq = 1): AppHistoryState {
  return {
    __cadNav: 1,
    kind: 'lobby',
    seq,
    workspaceDepth: 0,
    projectId: null,
    step: 'floor_setup',
    floorId: null,
    inspectFloorId: null,
    modal,
    preReview: false,
  };
}

export function areNavStatesEqual(
  a: AppHistoryState | null,
  b: AppHistoryState | null
): boolean {
  if (!a || !b) return false;
  return (
    a.kind === b.kind &&
    a.projectId === b.projectId &&
    a.step === b.step &&
    a.floorId === b.floorId &&
    a.inspectFloorId === b.inspectFloorId &&
    a.modal === b.modal &&
    Boolean(a.preReview) === Boolean(b.preReview)
  );
}

export function buildNextHistoryState(
  current: AppHistoryState,
  patch: Partial<Omit<AppHistoryState, '__cadNav' | 'seq' | 'workspaceDepth'>>,
  mode: 'push' | 'replace'
): AppHistoryState {
  const nextKind = patch.kind ?? current.kind;
  const nextStep = sanitizeWorkspaceTab(patch.step ?? current.step);

  let workspaceDepth = 0;
  if (nextKind === 'workspace') {
    if (mode === 'push') {
      workspaceDepth = (current.kind === 'workspace' ? current.workspaceDepth : 0) + 1;
    } else {
      workspaceDepth = current.kind === 'workspace' ? Math.max(1, current.workspaceDepth) : 1;
    }
  }

  return {
    __cadNav: 1,
    kind: nextKind,
    seq: mode === 'push' ? current.seq + 1 : current.seq,
    workspaceDepth,
    projectId: patch.projectId !== undefined ? patch.projectId : current.projectId,
    step: nextStep,
    floorId: patch.floorId !== undefined ? patch.floorId : current.floorId,
    inspectFloorId:
      patch.inspectFloorId !== undefined ? patch.inspectFloorId : current.inspectFloorId,
    modal: patch.modal !== undefined ? patch.modal : current.modal,
    preReview: patch.preReview !== undefined ? patch.preReview : Boolean(current.preReview),
  };
}
