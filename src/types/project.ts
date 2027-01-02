export const DEFAULT_DOOR_CATEGORIES = [
  '落地窗、房間窗',
  '工作陽台三合一門',
  '工作陽台二次窗',
  '廁所窗',
  '廁所木門',
  '房間木門',
  '廚房木門',
  '玄關門',
  '梯廳防火門',
  '梯廳排煙窗',
  '電梯門',
  '鐵製門窗',
] as const;

export type DefaultDoorCategory = (typeof DEFAULT_DOOR_CATEGORIES)[number];
export type DoorCategory = DefaultDoorCategory | (string & {});

export const DOOR_CATEGORIES: DefaultDoorCategory[] = [...DEFAULT_DOOR_CATEGORIES];

export type PerimeterMode = 'four_sides' | 'three_sides' | 'area_cai' | 'count';

export interface QuoteAllocation {
  id: string;
  quoteItemId: string;
  quoteItemName: string;
  perimeterMode: PerimeterMode;
  multiplier: number; // 1 (單面), 2 (雙面), or custom
}

export interface ScheduleFloorGroup {
  id: string;
  label: string;
  floorIds: string[];
  category: DoorCategory;
  quoteAllocations: QuoteAllocation[];
  reviewed?: boolean;
  edited_at?: string;
}

export interface ScheduleEntry {
  code: string;
  label?: string;
  width: number; // meters
  height: number; // meters
  category: DoorCategory;
  need_interior_caulk: boolean;
  quoteAllocations?: QuoteAllocation[];
  floorGroups?: ScheduleFloorGroup[];
  reviewed?: boolean;
  edited_at?: string;
  note?: string;
  needs_review?: boolean;
  review_reasons?: string[];
  raw_category?: string; // preserve desktop category code e.g. 'aluminum_window'
}

export interface Point2D {
  x: number;
  y: number;
}

export type WallLayerType = 'wall' | 'detail';

export type CadLayerRole = 'wall' | 'detail' | 'beam' | 'other';

export type CadLineTuple = [number, number, number, number];

export interface CadLayer {
  name: string;
  role: CadLayerRole;
  isDashed?: boolean;
  /** Optional display colour (e.g. imported from a vector PDF); undefined => role-based default grey */
  color?: string;
  defaultVisible: boolean;
  lines: CadLineTuple[];
}

export interface WallSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** Architectural hierarchy from CAD backend: 'wall' (structural walls/columns) vs 'detail' (balconies/door arcs/fine lines); undefined for legacy cloud saves */
  layerType?: WallLayerType;
  layer?: 'wall' | 'balcony' | 'core' | 'partition';
}

export interface SpaceLabel {
  name: string;
  x: number;
  y: number;
}

export interface UnitMarkerLabel {
  unit: string;
  x: number;
  y: number;
  manual?: boolean;
}

export interface FloorMarker {
  id: string;
  code: string;
  x: number;
  y: number;
  unit: string; // e.g. 'A1'..'A7', '公設', '公設/梯廳'
  override_unit?: string;
  override_category?: DoorCategory;
  override_interior_caulk?: boolean;
  override_quote_allocations?: QuoteAllocation[];
  ignored?: boolean;
  note?: string;
  width_m?: number;
  height_m?: number;
  raw_category?: string;
  aligned_to_standard?: boolean;
  isInheritedFromStandard?: boolean;
  inheritedFromStandardMarkerId?: string;
}

export interface BathroomMarker {
  id: string;
  label: string; // e.g. '浴1'..'浴13'
  x: number;
  y: number;
  unit: string;
  override_unit?: string;
  detection_basis: string;
  deleted?: boolean;
}

export interface ZoneShape {
  id: string;
  unit: string;
  type: 'rect' | 'polygon';
  points: Point2D[]; // 4 corners for rect, N vertices for polygon
}

export type AiAuditActionStatus = 'pending' | 'applied' | 'skipped';

export interface AiAuditDecision {
  status: AiAuditActionStatus;
  aiWidthM?: number | null;
  aiHeightM?: number | null;
  appliedWidthM?: number | null;
  appliedHeightM?: number | null;
  updatedAt?: string;
}

export interface FloorPdfUnderlayRef {
  assetKey: string;
  driveFileId: string;
  layersDriveFileId?: string;
  fileName: string;
  page: number;
  offsetX: number;
  offsetY: number;
  scale: number;
  rotation: number;
  opacity: number;
  visible: boolean;
  hiddenLayers?: string[];
  updatedAt: string;
}

export interface FloorPlanData {
  id: string;
  name: string;
  is_standard: boolean;
  is_sub_standard?: boolean;
  standard_updated_at?: number;
  last_synced_standard_version?: number;
  pdf_underlay?: FloorPdfUnderlayRef | null;
  enabled: boolean;
  is_completed?: boolean;
  checklist_progress?: {
    unit_assigned?: boolean;
    category_checked?: boolean;
    calc_checked?: boolean;
  };
  multiplier: number;
  is_duplicate_standard?: boolean;
  hint?: string;
  y_up?: boolean; // true for CAD coordinates (Y increases upward), false for SVG screen coords
  bath_count_override?: number | null; // optional manual total bath count for this floor
  bath_unit_overrides?: Record<string, number>; // optional per-unit bath counts override for this floor
  bounds: {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
  };
  walls: WallSegment[];
  /** Modern multi-layer CAD geometry (undefined for legacy cloud saves) */
  cadLayers?: CadLayer[];
  /** Per-floor hidden CAD layer names persisted to cloud & IndexedDB */
  hiddenLayers?: string[];
  spaces?: SpaceLabel[];
  unit_markers?: UnitMarkerLabel[];
  markers: FloorMarker[];
  bathrooms: BathroomMarker[];
  zones: ZoneShape[];
  deleted_marker_keys?: string[];
}

export type ResponsibilityStatus = 'self' | 'other' | 'pending';

export const QUICK_RESPONSIBILITY_REASONS = [
  '裝潢工班收尾',
  '油漆工班收尾',
  '濕式馬桶免打',
  '廚具廠商收尾',
  '本案未承攬',
  '鋁窗廠自理',
] as const;

export type BillingItemKind =
  | 'cad_alum_silicone'
  | 'cad_alum_peel'
  | 'cad_bath_kitchen'
  | 'cad_entry_door'
  | 'cad_fire_door'
  | 'cad_wood_door_base'
  | 'cad_custom_category'
  | 'cad_quote_item'
  | 'exhaust_hood'
  | 'toilet_base'
  | 'undermount_basin'
  | 'block';

export interface ExhaustHoodConfig {
  toilet_exhaust: boolean;
  range_hood: boolean;
  water_heater: boolean;
  floor1_extra: number;
  per_unit_adjust: Record<string, number>; // per standard floor per unit delta
}

export type SanitaryMode = 'all_dry' | 'master_only' | 'per_unit' | 'manual';

export interface SanitaryConfig {
  mode: SanitaryMode;
  floor1_delta: number;
  per_unit_counts: Record<string, number>;
  manual_qty: number;
}

export type BlockLinkMode =
  | 'manual'
  | 'per_unit'
  | 'per_bath'
  | 'per_kitchen'
  | 'per_floor'
  | 'per_all_floors'
  | 'per_std_floors'
  | 'by_door_code'
  | 'by_door_category'
  | 'formula';

export interface BillingItemConfig {
  id: string;
  name: string;
  category_group: 'CAD主體工程' | '設備與衛浴' | '工項積木';
  kind: BillingItemKind;
  unit: string; // M, 才, 式, 處, 座, 組, 樘, 工
  formula: string; // mathjs expression
  unit_price: number;
  loss_factor: number; // e.g. 1.0, 1.05, 1.1
  responsibility: ResponsibilityStatus;
  note: string;
  enabled: boolean;
  // Special configurators
  exhaust_config?: ExhaustHoodConfig;
  sanitary_config?: SanitaryConfig;
  // Block / Equipment settings
  equipment_mode?: 'merge' | 'standalone';
  target_billing_item_ids?: string[];
  link_mode?: BlockLinkMode;
  base_delta?: number;
  base_multiplier?: number;
  manual_qty?: number;
  manual_formula?: string;
  link_door_code?: string;
  link_door_category?: DoorCategory;
  link_door_metric?: 'count' | 'width';
  door_extra_depth?: number;
  reviewed?: boolean;
  edited_at?: string;
  // Custom category CAD billing linkage
  custom_category_name?: string;
  /** True when user manually added this billing item in Step 6 */
  is_manual_billing_item?: boolean;
  // Chinese source checkboxes & optional manual override (replaces raw mathjs input)
  source_keys?: string[];
  manual_qty_override?: number | null;
  // Link back to the builder quote template item (for 1-click price sync-back)
  quote_template_item_id?: string;
  // Preserved desktop metadata for lossless round-trip
  desktop_formula?: string;
  desktop_library_id?: string;
  desktop_spec?: string;
  desktop_calc_mode?: string;
  desktop_extra_qty?: number;
  desktop_dim_rows?: Array<{
    id: string;
    label: string;
    height_m: number;
    width_m: number;
    count: number;
    floors: number;
  }>;
}

export interface SpaceBaseOverrides {
  standard_floors?: number | null;
  units_per_floor?: number | null;
  total_units?: number | null;
  total_baths?: number | null;
  total_kitchens?: number | null;
}

export type WorkflowStepKey =
  | 'step1_floors'
  | 'step2_standard'
  | 'step3_non_standard'
  | 'step4_schedule'
  | 'step5_equipment'
  | 'step6_billing';

export type WorkflowProgress = Record<WorkflowStepKey, boolean>;

export const DEFAULT_WORKFLOW_PROGRESS: WorkflowProgress = {
  step1_floors: false,
  step2_standard: false,
  step3_non_standard: false,
  step4_schedule: false,
  step5_equipment: false,
  step6_billing: false,
};

export interface AiPreReviewAppliedChange {
  id: string;
  scope:
    | 'floor'
    | 'project'
    | 'marker'
    | 'marker_addition'
    | 'schedule'
    | 'unit_zones'
    | 'bathrooms'
    | 'equipment'
    | 'billing'
    | 'general'
    | string;
  floor_id?: string;
  target_id?: string;
  target_label: string;
  field: string;
  previous_value: unknown;
  new_value: unknown;
  reason: string;
  confidence: string;
  reverted?: boolean;
  group_key?: string;
  group_label?: string;
  needs_allocation_resync?: boolean;
  previous_quote_allocations?: QuoteAllocation[];
  extra_meta?: Record<string, unknown>;
}

export interface AiPreReviewCandidateOption {
  label: string;
  value: unknown;
  field?: string;
  description?: string;
}

export interface AiPreReviewPendingItem {
  id: string;
  scope:
    | 'floor'
    | 'project'
    | 'marker'
    | 'marker_addition'
    | 'schedule'
    | 'unit_zones'
    | 'bathrooms'
    | 'equipment'
    | 'billing'
    | 'general'
    | string;
  floor_id?: string;
  target_id?: string;
  target_label: string;
  field: string;
  current_value: unknown;
  suggested_value: unknown;
  reason: string;
  confidence: string;
  conflict_with_human?: boolean;
  status: 'pending' | 'applied' | 'dismissed' | 'acknowledged';
  acknowledged_note?: string;
  resolved_value_label?: string;
  candidate_options?: AiPreReviewCandidateOption[];
  group_key?: string;
  group_label?: string;
  needs_allocation_resync?: boolean;
  previous_quote_allocations?: QuoteAllocation[];
  extra_meta?: Record<string, unknown>;
}

export interface AiPreReviewReport {
  status: 'ready' | 'reviewed';
  generated_at: string;
  applied_at?: string;
  adjustments_hash?: string;
  summary_note: string;
  applied_changes: AiPreReviewAppliedChange[];
  pending_items: AiPreReviewPendingItem[];
}

export interface TableSortPref {
  col: string;
  dir: 'asc' | 'desc';
}

export interface WorkspaceTableSorts {
  schedule?: TableSortPref;
  billing_detail?: TableSortPref;
}

export interface WorkspaceState {
  project_id: string;
  project_name: string;
  updated_at: string;
  unit_divisor?: number;
  include_pending_in_total?: boolean;
  custom_categories?: string[];
  active_quote_template_id?: string | null;
  deletedUnits?: string[];
  ai_audit_decisions?: Record<string, AiAuditDecision>;
  ai_pre_review_report?: AiPreReviewReport;
  hidden_schedule_codes?: string[];
  last_edited_schedule_row?: string;
  last_edited_equipment_id?: string;
  table_sorts?: WorkspaceTableSorts;
  units_list: string[]; // e.g. ['A1', 'A2', ..., 'A7', '公設']
  schedule_dict: Record<string, ScheduleEntry>;
  standard_floor: FloorPlanData;
  standard_floors?: FloorPlanData[];
  non_standard_floors: FloorPlanData[];
  floor_order?: string[];
  space_base_overrides: SpaceBaseOverrides;
  billing_items: BillingItemConfig[];
  workflowProgress?: WorkflowProgress;
}

export interface ComputedSpaceBases {
  standard_floors: number;
  units_per_floor: number;
  baths_per_floor: number;
  total_units: number;
  total_baths: number;
  total_kitchens: number;
  toilet_doors_per_std_floor: number;
  unit_bath_distribution: Record<string, number>;
  auto_values: {
    standard_floors: number;
    units_per_floor: number;
    total_units: number;
    total_baths: number;
    total_kitchens: number;
  };
}

export interface CustomCategoryMetric {
  qty: number;
  exterior_m: number;
  interior_m: number;
  total_m: number;
  width_m: number;
  area_m2: number;
  cai: number;
}

export interface ComputedCadMetrics {
  alum_exterior_m: number;
  alum_interior_m: number;
  alum_total_m: number;
  alum_area_m2: number;
  alum_cai: number;
  // Granular per-category metrics for multi-builder dry/wet quote routing
  room_win_ext_m: number;
  room_win_int_m: number;
  balcony_win_ext_m: number;
  balcony_win_int_m: number;
  smoke_win_ext_m: number;
  smoke_win_int_m: number;
  toilet_win_ext_m: number;
  toilet_win_int_m: number;
  balcony_door_ext_m: number;
  elevator_door_m: number;
  elevator_door_cnt: number;
  bath_kitchen_m: number;
  toilet_door_m: number;
  balcony_door_int_m: number;
  room_door_m: number;
  entry_door_m: number;
  entry_door_cnt: number;
  fire_door_m: number;
  fire_door_cnt: number;
  metal_frame_m: number;
  metal_frame_cnt: number;
  kitchen_door_m: number;
  kitchen_door_cnt: number;
  wood_door_cnt: number;
  wood_door_base_m: number;
  toilet_door_cnt: number;
  room_door_cnt: number;
  balcony_door_cnt: number;
  custom_categories_total_m: number;
  custom_categories_total_cnt: number;
  custom_category_metrics: Record<string, CustomCategoryMetric>;
  active_floors_total_mult: number;
}

export interface ComputedBillingRow {
  id: string;
  name: string;
  category_group: BillingItemConfig['category_group'];
  kind: BillingItemKind;
  unit: string;
  formula: string;
  raw_qty: number;
  loss_factor: number;
  effective_qty: number;
  unit_price: number;
  amount: number;
  responsibility: ResponsibilityStatus;
  note: string;
  formula_error?: string;
}

export interface MatrixRow {
  floor_id: string;
  floor_name: string;
  floor_multiplier: number;
  unit: string;
  code: string;
  category: DoorCategory;
  width: number;
  height: number;
  need_interior_caulk: boolean;
  qty_per_floor: number;
  total_qty: number;
  exterior_m: number;
  interior_m: number;
  total_m: number;
  area_m2: number;
  cai: number;
}

export interface ComputedSummary {
  self_total: number;
  self_count: number;
  pending_total: number;
  pending_count: number;
  other_total: number;
  other_count: number;
  grand_total: number;
  self_tax_5pct: number;
  self_total_with_tax: number;
}

export interface AllocationMatrixRow {
  key: string;
  code: string;
  label: string;
  category: DoorCategory;
  height: number;
  width: number;
  perimeterMode: PerimeterMode;
  singleSize: number;
  multiplier: number;
  unitCounts: Record<string, number>;
  publicCount: number;
  nonStandardCount: number;
  perFloorCount: number;
  floors: number;
  totalQty: number;
  totalMeasure: number;
  isPerMarkerOverride?: boolean;
  overrideMarkerIds?: string[];
  floorGroupId?: string;
  floorGroupLabel?: string;
  floorIds?: string[];
  floorNames?: string[];
  isMultiFloorSplit?: boolean;
}

export interface EquipmentMatrixRow {
  name: string;
  description: string;
  unitCounts: Record<string, number>;
  publicCount: number;
  nonStandardCount: number;
  perFloorCount: number;
  floors: number;
  totalQty: number;
  unit: string;
}

export interface MergedEquipmentRow {
  id: string;
  name: string;
  formulaLabel: string;
  totalQty: number;
  unit: string;
  unitMismatch?: boolean;
  targetUnit?: string;
}

export interface BillingItemSheetData {
  itemId: string;
  itemName: string;
  unit: string;
  isEquipment: boolean;
  residentialUnits: string[];
  cadRows: AllocationMatrixRow[];
  equipmentRow?: EquipmentMatrixRow;
  mergedEquipmentRows?: MergedEquipmentRow[];
  totalQty: number;
  totalMeasure: number;
  lossFactor: number;
  effectiveQty: number;
  unitPrice: number;
  amount: number;
}

export interface CadUnitMismatchWarning {
  code: string;
  itemId: string;
  itemName: string;
  perimeterMode: PerimeterMode;
  targetUnit: string;
}

export interface CadNonCadTargetWarning {
  code: string;
  itemId: string;
  itemName: string;
}

export interface MultiTargetMergeWarning {
  equipmentId: string;
  equipmentName: string;
  targetIds: string[];
  targetNames: string[];
}

export interface UnmountedEquipmentWarning {
  equipmentId: string;
  equipmentName: string;
  qty: number;
  unit: string;
}

export interface UnmountedCadCodeWarning {
  code: string;
  category: DoorCategory;
  activeQty: number;
  reason: 'no_allocations' | 'disabled_only' | 'overridden_empty';
}

export interface ComputedProjectResult {
  space_bases: ComputedSpaceBases;
  cad_metrics: ComputedCadMetrics;
  billing_items: ComputedBillingRow[];
  matrix_rows: MatrixRow[];
  item_sheets: Record<string, BillingItemSheetData>;
  summary: ComputedSummary;
  formula_scope: Record<string, number>;
  cad_unit_mismatches?: CadUnitMismatchWarning[];
  cad_non_cad_target_warnings?: CadNonCadTargetWarning[];
  multi_target_merge_warnings?: MultiTargetMergeWarning[];
  unmounted_equipment_warnings?: UnmountedEquipmentWarning[];
  unmounted_cad_codes?: UnmountedCadCodeWarning[];
}

export interface BlockDefinition {
  id: string;
  name: string;
  unit: string;
  default_price: number;
  default_loss_factor: number;
  link_mode: BlockLinkMode;
  base_multiplier: number;
  manual_qty?: number;
  default_responsibility: ResponsibilityStatus;
  default_note: string;
  kind?: BillingItemKind;
  is_custom?: boolean;
}

export type QuoteItemSourceMode = 'cad_sources' | 'equipment';

export type QuoteEquipmentLink =
  | 'manual_zero'
  | 'per_bath'
  | 'per_kitchen'
  | 'per_unit'
  | 'per_floor';

export interface QuoteTemplateItem {
  id: string;
  name: string;
  unit: string;
  unit_price: number;
  loss_factor?: number;
  source_mode: QuoteItemSourceMode;
  source_keys: string[];
  equipment_link?: QuoteEquipmentLink;
  default_manual_qty?: number;
  note?: string;
}

export interface QuoteTemplate {
  id: string;
  name: string;
  builder_name?: string;
  description?: string;
  updated_at: string;
  is_builtin?: boolean;
  items: QuoteTemplateItem[];
}

export interface BuilderTemplate {
  id: string;
  name: string;
  description: string;
  updated_at: string;
  item_overrides: Record<
    string,
    {
      enabled?: boolean;
      unit_price?: number;
      loss_factor?: number;
      formula?: string;
      responsibility?: ResponsibilityStatus;
      note?: string;
      exhaust_config?: ExhaustHoodConfig;
      sanitary_config?: SanitaryConfig;
    }
  >;
  included_block_ids?: string[];
  extra_items?: BillingItemConfig[];
}

export interface ProjectListItem {
  project_name: string;
  updated_at?: string;
  source?: string;
  confirmed_total?: number;
  pending_total?: number;
  pending_count?: number;
  standard_floors?: number;
  unit_count?: number;
  bath_count?: number;
  workflow_completed_count?: number;
}

export interface GasConfig {
  url: string;
  secret: string;
  engineUrl?: string;
}

export interface SaveProjectPayload {
  project_id: string;
  project_name: string;
  updated_at: string;
  source?: string;
  space_bases: ComputedSpaceBases;
  billing_items: ComputedBillingRow[];
  matrix_rows: MatrixRow[];
  summary: ComputedSummary & {
    confirmed_total?: number;
  };
  workspace_state: WorkspaceState;
}
