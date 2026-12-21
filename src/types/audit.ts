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
