export type AuditCheckType =
  | 'category_mismatch'
  | 'dimension_conflict'
  | 'missing_mark'
  | (string & {});

export type AuditSeverity = 'red' | 'yellow';

export type AuditIssueStatus = 'open' | 'applied' | 'ignored';

export type AuditBBox =
  | [number, number, number, number]
  | { minX: number; minY: number; maxX: number; maxY: number }
  | { x: number; y: number };

export interface SuggestedAction {
  type: 'update_category' | (string & {});
  from?: string;
  to?: string;
  [key: string]: unknown;
}

export interface AuditIssue {
  issue_id: string;
  check_type: AuditCheckType;
  severity: AuditSeverity;
  unit_id: string;
  target_id: string;
  code: string;
  layer?: string;
  current_category?: string;
  bbox?: AuditBBox | null;
  title: string;
  reason: string;
  suggested_action?: SuggestedAction | null;
  status: AuditIssueStatus;
  whitelisted?: boolean;
}

export interface CategoryAuditItemInput {
  target_id: string;
  unit_id: string;
  code: string;
  layer: string;
  current_category: string;
  nearby_texts: string[];
  bbox: [number, number, number, number];
}

export interface CategoryCheckRequest {
  items: CategoryAuditItemInput[];
  project_name?: string;
  floor_name?: string;
}

export interface AuditSummary {
  red: number;
  yellow: number;
  checked_items: number;
  cache_hit: number;
}

export interface CategoryCheckResponse {
  audit_id: string;
  summary: AuditSummary;
  issues: AuditIssue[];
}

export interface AuditWhitelistEntry {
  key: string;
  code: string;
  layer: string;
  current_category: string;
  createdAt: string;
}

// ============================================================
// Door/Window Schedule PDF Assets & Dimension Audit Types
// ============================================================

export interface DoorWindowPdfStatus {
  has_pdf_file: boolean;
  file_names: string[];
  total_pages: number;
  pdf_size_kb: number;
  pdf_sha256: string;
  uploaded_at: string | null;
  has_cached_dimensions: boolean;
  cached_code_count: number;
  cached_at: string | null;
}

export interface DimensionAuditItemInput {
  target_id?: string;
  code: string;
  width_m: number;
  height_m: number;
  category?: string;
  unit_count?: number;
}

export interface DimensionCheckRequest {
  project_name: string;
  items: DimensionAuditItemInput[];
  force_refresh?: boolean;
  delete_pdf_after_audit?: boolean;
}

export interface DimensionSuggestedAction {
  type: 'update_dimension' | string;
  from_width_m: number;
  from_height_m: number;
  to_width_m: number;
  to_height_m: number;
}

export interface DimensionPdfCandidate {
  width_m: number;
  height_m: number;
  confidence: string;
  page: number;
  tile: string;
}

export interface DimensionExtractedEntry {
  code: string;
  raw_code?: string;
  width_raw?: string | null;
  height_raw?: string | null;
  unit_detected?: string;
  width_m: number | null;
  height_m: number | null;
  confidence: 'high' | 'medium' | 'low' | 'unreadable' | string;
  page?: number;
  tile?: string;
  note?: string;
  conflict?: boolean;
  candidates?: DimensionPdfCandidate[];
  crop_image_url?: string | null;
  crop_url?: string | null;
  crop_base64?: string | null;
  crop_image?: string | null;
  tile_image_url?: string | null;
}

export interface DimensionAuditIssue {
  issue_id: string;
  check_type: 'dimension_conflict' | string;
  severity: 'red' | 'yellow';
  target_id: string;
  code: string;
  normalized_code: string;
  title: string;
  reason: string;
  pdf_candidates?: DimensionPdfCandidate[];
  suggested_action: DimensionSuggestedAction | null;
  status: 'open' | 'applied' | 'ignored';
  crop_image_url?: string | null;
  crop_url?: string | null;
  crop_base64?: string | null;
  crop_image?: string | null;
  tile_image_url?: string | null;
}

export interface DimensionMissingInSystem {
  code: string;
  normalized_code: string;
  width_m: number;
  height_m: number;
  confidence: string;
  page: number;
}

export interface DimensionNotFoundInPdf {
  target_id: string;
  code: string;
  normalized_code: string;
  width_m: number;
  height_m: number;
}

export interface DimensionCheckSummary {
  matched_count: number;
  mismatch_red: number;
  warning_yellow: number;
  unreadable_count: number;
  conflict_count: number;
  missing_in_system_count: number;
  not_found_in_pdf_count: number;
  cache_hit: boolean;
  pdf_tile_count: number;
  unreadable_warning: boolean;
  raw_pdf_retained: boolean;
  extracted_at: string;
}

export interface DimensionCheckResponse {
  audit_id: string;
  summary: DimensionCheckSummary;
  issues: DimensionAuditIssue[];
  missing_in_system: DimensionMissingInSystem[];
  not_found_in_pdf: DimensionNotFoundInPdf[];
  extracted_table_preview?: DimensionExtractedEntry[];
}

export interface DimensionAuditJobStatus {
  job_id: string;
  status: 'running' | 'completed' | 'failed';
  progress_done: number;
  progress_total: number;
  extracted_count_so_far: number;
  current_stage: string;
  error?: string | null;
  result?: DimensionCheckResponse | null;
}
