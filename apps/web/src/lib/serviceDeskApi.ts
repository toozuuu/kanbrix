import { ApiError } from "./api";

const API_BASE = "/api/v1";

async function sdRequest<T>(path: string, init: RequestInit = {}, portalToken?: string): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (portalToken) {
    headers.set("Authorization", `Bearer ${portalToken}`);
  }
  const resp = await fetch(`${API_BASE}${path}`, {
    ...init,
    credentials: portalToken ? "omit" : "include",
    headers,
  });
  if (resp.status === 204) {
    return undefined as T;
  }
  const text = await resp.text();
  const data = text ? JSON.parse(text) : undefined;
  if (!resp.ok) {
    const msg = data?.error?.message || data?.message || `Request failed (${resp.status})`;
    throw new ApiError(resp.status, data?.error?.code || "REQUEST_FAILED", msg);
  }
  return data as T;
}

export interface CustomerOrganization {
  id: string;
  workspace_id: string;
  name: string;
  domains: string[];
  sla_tier: string;
  notes?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ServicePortalConfig {
  project_id: string;
  slug: string;
  title: string;
  welcome_message?: string | null;
  logo_url?: string | null;
  accent_color?: string | null;
  enabled: boolean;
  allow_signup: boolean;
  kb_enabled: boolean;
  virtual_agent_enabled: boolean;
  updated_at: string;
}

export interface DynamicFormField {
  key: string;
  label: string;
  type: "text" | "textarea" | "select" | "checkbox" | "number" | "date" | "url";
  required?: boolean;
  options?: string[];
  placeholder?: string;
  show_when?: { field: string; equals: string | boolean };
}

export interface ServiceRequestType {
  id: string;
  project_id: string;
  category: string;
  name: string;
  description?: string | null;
  icon: string;
  default_issue_type: string;
  default_priority: string;
  default_status_id?: string | null;
  fields_schema: DynamicFormField[];
  enabled: boolean;
  position: number;
}

export interface SlaCalendar {
  id: string;
  project_id: string;
  name: string;
  timezone: string;
  work_days: number[];
  start_hour: number;
  end_hour: number;
  holidays: string[];
  is_default: boolean;
}

export interface SlaRule {
  id: string;
  project_id: string;
  name: string;
  calendar_id?: string | null;
  match_priority?: string | null;
  match_request_type_id?: string | null;
  match_sla_tier?: string | null;
  first_response_minutes: number;
  resolution_minutes: number;
  pause_status_names: string[];
  stop_categories: string[];
  escalation_percent: number;
  enabled: boolean;
}

export interface EvaluatedSlaResponse {
  total_tracked: number;
  on_track: number;
  at_risk: number;
  paused: number;
  breached: number;
  compliance_percent: number;
  items: Array<{
    issue_id: string;
    identifier: string;
    title: string;
    priority: string;
    status_name: string;
    rule_name: string;
    paused: boolean;
    first_response_met: boolean;
    elapsed_minutes: number;
    target_minutes: number;
    remaining_minutes: number;
    state: "on_track" | "at_risk" | "paused" | "breached";
  }>;
}

export interface ServiceQueue {
  id: string;
  project_id: string;
  name: string;
  description?: string | null;
  filter_json: Record<string, unknown>;
  sort_by: string;
  auto_assign_mode: string;
  assignee_pool: string[];
  position: number;
}

export interface QueueIssueItem {
  id: string;
  identifier: string;
  title: string;
  priority: string;
  status_name: string;
  status_category: string;
  assignee_id?: string | null;
  assignee_name?: string | null;
  reporter_email?: string | null;
  customer_org_name?: string | null;
  created_at: string;
  updated_at: string;
}

export interface CannedResponse {
  id: string;
  project_id: string;
  title: string;
  shortcut?: string | null;
  body: string;
  category: string;
}

export interface CsatSummaryResponse {
  total_sent: number;
  total_responses: number;
  average_rating: number;
  positive_percent: number;
  distribution: [number, number, number, number, number];
  recent: Array<{
    id: string;
    issue_id: string;
    token: string;
    customer_email?: string | null;
    rating?: number | null;
    feedback?: string | null;
    submitted_at?: string | null;
  }>;
}

export interface KbAnalyticsResponse {
  total_queries: number;
  total_deflected: number;
  deflection_rate_percent: number;
}

export interface IssueApproval {
  id: string;
  issue_id: string;
  project_id: string;
  title: string;
  required_approvals: number;
  status: string;
  reviewed_commit_sha?: string | null;
  expires_at?: string | null;
  created_at: string;
  decided_at?: string | null;
  votes: Array<{
    id: string;
    approver_email: string;
    decision: string;
    comment?: string | null;
    decided_at?: string | null;
  }>;
}

export interface ChangeRequestItem {
  issue_id: string;
  identifier: string;
  title: string;
  status_name: string;
  change_type: string;
  risk_level: string;
  impact: string;
  planned_start?: string | null;
  planned_end?: string | null;
  backout_plan?: string | null;
  implementation_plan?: string | null;
  cab_approved: boolean;
  repository_id?: string | null;
  commit_sha?: string | null;
  artifact_version_id?: string | null;
  target_environment?: string | null;
  approved_commit_sha?: string | null;
  updated_at: string;
}

export interface DeploymentEnvironment {
  id: string;
  project_id: string;
  name: string;
  slug: string;
  is_protected: boolean;
  require_change_request: boolean;
  require_approval: boolean;
  require_checks: boolean;
  enforce_freezes: boolean;
  required_check_contexts: string[];
  created_at: string;
  updated_at: string;
}

export interface ProjectDeploymentJob {
  job_id: string;
  run_id: string;
  repository_id: string;
  repository_name: string;
  run_number: number;
  workflow_name: string;
  job_name: string;
  job_kind: string;
  target_environment?: string | null;
  change_request_issue_id?: string | null;
  change_identifier?: string | null;
  commit_sha?: string | null;
  artifact_version_id?: string | null;
  status: string;
  gate_status: string;
  blocked_reason?: string | null;
  blocked_next_action?: string | null;
  runner_id?: string | null;
  last_gate_evaluated_at?: string | null;
  started_at?: string | null;
  completed_at?: string | null;
  created_at: string;
}

export interface DeploymentGateDecision {
  id: string;
  workspace_id: string;
  project_id: string;
  job_id?: string | null;
  issue_id?: string | null;
  environment_slug?: string | null;
  commit_sha?: string | null;
  decision: string;
  reasons: string[];
  next_action?: string | null;
  actor_id?: string | null;
  runner_id?: string | null;
  correlation_id: string;
  created_at: string;
}

export interface ChangeFreezeWindow {
  id: string;
  project_id: string;
  name: string;
  window_type: string;
  starts_at: string;
  ends_at: string;
  reason?: string | null;
}

export interface AlertIntegration {
  id: string;
  project_id: string;
  name: string;
  provider: string;
  token: string;
  auto_create_incident: boolean;
  default_priority: string;
  enabled: boolean;
}

export interface ServiceAlert {
  id: string;
  fingerprint: string;
  title: string;
  message?: string | null;
  severity: string;
  status: string;
  source: string;
  occurrence_count: number;
  linked_issue_id?: string | null;
  first_seen_at: string;
  last_seen_at: string;
}

export interface OncallScheduleWithActive {
  schedule: {
    id: string;
    name: string;
    timezone: string;
    rotation_interval_hours: number;
    members: string[];
    escalation_minutes: number;
    starts_at: string;
    enabled: boolean;
  };
  current_oncall_user_id?: string | null;
}

export interface StatuspageComponent {
  id: string;
  project_id: string;
  name: string;
  description?: string | null;
  status: string;
  position: number;
  updated_at: string;
}

export interface IncidentUpdate {
  id: string;
  issue_id: string;
  project_id: string;
  update_type: string;
  status_label: string;
  title: string;
  body: string;
  is_public: boolean;
  created_at: string;
}

export interface ProblemRecordItem {
  issue_id: string;
  identifier: string;
  title: string;
  status_name: string;
  root_cause?: string | null;
  workaround?: string | null;
  known_error: boolean;
  linked_incident_count: number;
  updated_at: string;
}

export interface AssetSchema {
  id: string;
  workspace_id: string;
  name: string;
  icon: string;
  description?: string | null;
  attributes_schema: Array<{ key: string; label: string; type?: string }>;
}

export interface AssetItem {
  id: string;
  workspace_id: string;
  schema_id: string;
  schema_name: string;
  asset_key: string;
  name: string;
  status: string;
  owner_user_id?: string | null;
  owner_name?: string | null;
  attributes: Record<string, unknown>;
  updated_at: string;
}

export interface AssetRelation {
  id: string;
  source_asset_id: string;
  source_key: string;
  source_name: string;
  target_asset_id: string;
  target_key: string;
  target_name: string;
  relation_type: string;
}

export interface PortalCustomerProfile {
  id: string;
  workspace_id: string;
  email: string;
  name: string;
  customer_org_id?: string | null;
  customer_org_name?: string | null;
  sla_tier?: string | null;
}

export interface PublicPortalInfo {
  slug: string;
  title: string;
  welcome_message?: string | null;
  logo_url?: string | null;
  accent_color?: string | null;
  allow_signup: boolean;
  kb_enabled: boolean;
  virtual_agent_enabled: boolean;
  request_types: ServiceRequestType[];
}

export interface PortalRequestSummary {
  id: string;
  identifier: string;
  title: string;
  priority: string;
  status_name: string;
  status_category: string;
  reporter_email?: string | null;
  reporter_name?: string | null;
  request_type_name?: string | null;
  csat_token?: string | null;
  created_at: string;
  updated_at: string;
}

export interface PortalAttachment {
  id: string;
  filename: string;
  size: number;
  content_type?: string | null;
}

export interface PortalRequestDetail {
  installation_updates?: {product:string; line:string; status:string; observed_at:string}[];
  delivery_confirmations?: {id:string; status:string; label:string; actor?:string | null; occurred_at:string}[];
  id: string;
  identifier: string;
  title: string;
  description?: string | null;
  priority: string;
  status_name: string;
  status_category: string;
  is_assigned: boolean;
  can_edit: boolean;
  edit_lock_reason?: string | null;
  reporter_email?: string | null;
  reporter_name?: string | null;
  form_answers: Record<string, unknown>;
  csat_token?: string | null;
  attachments: PortalAttachment[];
  comments: Array<{
    id: string;
    author_name: string;
    is_customer: boolean;
    can_edit?: boolean;
    body: string;
    created_at: string;
  }>;
  created_at: string;
  updated_at: string;
}

export interface KbArticleSuggestion {
  id: string;
  title: string;
  excerpt: string;
  share_token?: string | null;
  updated_at: string;
}

export const serviceDeskApi = {
  // Workspace: Customer Organizations
  customerOrgs: {
    list: (wsId: string) => sdRequest<CustomerOrganization[]>(`/workspaces/${wsId}/customer-orgs`),
    create: (wsId: string, body: { name: string; domains: string[]; sla_tier?: string; notes?: string }) =>
      sdRequest<CustomerOrganization>(`/workspaces/${wsId}/customer-orgs`, { method: "POST", body: JSON.stringify(body) }),
    delete: (wsId: string, orgId: string) =>
      sdRequest<void>(`/workspaces/${wsId}/customer-orgs/${orgId}`, { method: "DELETE" }),
  },

  // Project: Portal & Request Types
  portalConfig: {
    get: (projectId: string) => sdRequest<ServicePortalConfig>(`/projects/${projectId}/portal`),
    save: (projectId: string, body: Partial<ServicePortalConfig> & { title: string }) =>
      sdRequest<ServicePortalConfig>(`/projects/${projectId}/portal`, { method: "PUT", body: JSON.stringify(body) }),
    setStatusCustomerLabel: (projectId: string, statusId: string, customer_label: string | null) =>
      sdRequest<{ id: string; customer_label: string | null }>(`/projects/${projectId}/statuses/${statusId}/customer-label`, {
        method: "PUT",
        body: JSON.stringify({ customer_label }),
      }),
  },

  requestTypes: {
    list: (projectId: string) => sdRequest<ServiceRequestType[]>(`/projects/${projectId}/request-types`),
    create: (projectId: string, body: Partial<ServiceRequestType> & { name: string }) =>
      sdRequest<ServiceRequestType>(`/projects/${projectId}/request-types`, { method: "POST", body: JSON.stringify(body) }),
    delete: (projectId: string, rtId: string) =>
      sdRequest<void>(`/projects/${projectId}/request-types/${rtId}`, { method: "DELETE" }),
  },

  // Tier 2: SLA Calendars & Rules, Queues, Canned Responses, CSAT, KB Analytics
  slaCalendars: {
    list: (projectId: string) => sdRequest<SlaCalendar[]>(`/projects/${projectId}/sla-calendars`),
    create: (projectId: string, body: { name: string; timezone?: string; work_days?: number[]; start_hour?: number; end_hour?: number; holidays?: string[]; is_default?: boolean }) =>
      sdRequest<SlaCalendar>(`/projects/${projectId}/sla-calendars`, { method: "POST", body: JSON.stringify(body) }),
    delete: (projectId: string, calId: string) =>
      sdRequest<void>(`/projects/${projectId}/sla-calendars/${calId}`, { method: "DELETE" }),
  },

  slaRules: {
    list: (projectId: string) => sdRequest<SlaRule[]>(`/projects/${projectId}/sla-rules`),
    create: (projectId: string, body: { name: string; calendar_id?: string | null; match_priority?: string; match_sla_tier?: string; first_response_minutes: number; resolution_minutes: number; pause_status_names?: string[]; escalation_percent?: number }) =>
      sdRequest<SlaRule>(`/projects/${projectId}/sla-rules`, { method: "POST", body: JSON.stringify(body) }),
    delete: (projectId: string, ruleId: string) =>
      sdRequest<void>(`/projects/${projectId}/sla-rules/${ruleId}`, { method: "DELETE" }),
    evaluate: (projectId: string) => sdRequest<EvaluatedSlaResponse>(`/projects/${projectId}/sla-engine/evaluate`),
    togglePause: (projectId: string, issueId: string, paused: boolean) =>
      sdRequest<{ issue_id: string; paused: boolean }>(`/projects/${projectId}/issues/${issueId}/sla-pause`, {
        method: "POST",
        body: JSON.stringify({ paused }),
      }),
  },

  queues: {
    list: (projectId: string) => sdRequest<ServiceQueue[]>(`/projects/${projectId}/queues`),
    create: (projectId: string, body: { name: string; description?: string; filter_json?: Record<string, unknown>; auto_assign_mode?: string; assignee_pool?: string[] }) =>
      sdRequest<ServiceQueue>(`/projects/${projectId}/queues`, { method: "POST", body: JSON.stringify(body) }),
    delete: (projectId: string, queueId: string) =>
      sdRequest<void>(`/projects/${projectId}/queues/${queueId}`, { method: "DELETE" }),
    listIssues: (projectId: string, params: { preset?: string; queue_id?: string }) => {
      const qs = new URLSearchParams();
      if (params.preset) qs.set("preset", params.preset);
      if (params.queue_id) qs.set("queue_id", params.queue_id);
      return sdRequest<QueueIssueItem[]>(`/projects/${projectId}/queue-issues?${qs.toString()}`);
    },
  },

  cannedResponses: {
    list: (projectId: string) => sdRequest<CannedResponse[]>(`/projects/${projectId}/canned-responses`),
    create: (projectId: string, body: { title: string; shortcut?: string; body: string; category?: string }) =>
      sdRequest<CannedResponse>(`/projects/${projectId}/canned-responses`, { method: "POST", body: JSON.stringify(body) }),
    delete: (projectId: string, id: string) =>
      sdRequest<void>(`/projects/${projectId}/canned-responses/${id}`, { method: "DELETE" }),
  },

  csat: {
    createForIssue: (projectId: string, issueId: string) =>
      sdRequest<{ token: string }>(`/projects/${projectId}/issues/${issueId}/csat`, { method: "POST" }),
    summary: (projectId: string) => sdRequest<CsatSummaryResponse>(`/projects/${projectId}/csat/summary`),
    getPublic: (token: string) =>
      sdRequest<{ token: string; identifier: string; title: string; project_name: string; rating?: number | null; feedback?: string | null; submitted_at?: string | null }>(`/public/csat/${encodeURIComponent(token)}`),
    submitPublic: (token: string, body: { rating: number; feedback?: string }) =>
      sdRequest<{ ok: boolean; rating: number }>(`/public/csat/${encodeURIComponent(token)}`, {
        method: "POST",
        body: JSON.stringify(body),
      }),
  },

  kbAnalytics: (projectId: string) => sdRequest<KbAnalyticsResponse>(`/projects/${projectId}/kb/analytics`),

  // Tier 3: Approvals, Changes, Alerts, On-Call, Statuspage, Problems, CMDB
  approvals: {
    listProject: (projectId: string) => sdRequest<IssueApproval[]>(`/projects/${projectId}/approvals`),
    create: (projectId: string, issueId: string, body: { title: string; required_approvals?: number; approver_emails: string[]; target_status_id?: string | null; decline_status_id?: string | null; reviewed_commit_sha?: string; expires_at?: string | null }) =>
      sdRequest<IssueApproval>(`/projects/${projectId}/issues/${issueId}/approvals`, { method: "POST", body: JSON.stringify(body) }),
    decide: (projectId: string, approvalId: string, body: { decision: "approved" | "declined"; comment?: string }) =>
      sdRequest<{ approval_id: string; status: string }>(`/projects/${projectId}/approvals/${approvalId}/decide`, { method: "POST", body: JSON.stringify(body) }),
  },

  changes: {
    list: (projectId: string) => sdRequest<ChangeRequestItem[]>(`/projects/${projectId}/changes`),
    upsert: (projectId: string, issueId: string, body: { change_type: string; risk_level: string; impact: string; planned_start?: string | null; planned_end?: string | null; backout_plan?: string; implementation_plan?: string; cab_approved?: boolean; repository_id?: string | null; commit_sha?: string | null; target_environment?: string | null }) =>
      sdRequest<Record<string, unknown>>(`/projects/${projectId}/issues/${issueId}/change`, { method: "PUT", body: JSON.stringify(body) }),
    deploymentGate: (projectId: string, issueId: string) =>
      sdRequest<{ allowed: boolean; reasons: string[]; active_freezes: string[]; next_action?: string | null; target_environment?: string | null; commit_sha?: string | null }>(`/projects/${projectId}/issues/${issueId}/deployment-gate`),
    listFreezes: (projectId: string) => sdRequest<ChangeFreezeWindow[]>(`/projects/${projectId}/change-freezes`),
    createFreeze: (projectId: string, body: { name: string; window_type: string; starts_at: string; ends_at: string; reason?: string }) =>
      sdRequest<ChangeFreezeWindow>(`/projects/${projectId}/change-freezes`, { method: "POST", body: JSON.stringify(body) }),
    deleteFreeze: (projectId: string, winId: string) =>
      sdRequest<void>(`/projects/${projectId}/change-freezes/${winId}`, { method: "DELETE" }),
    listEnvironments: (projectId: string) =>
      sdRequest<DeploymentEnvironment[]>(`/projects/${projectId}/deployment-environments`),
    upsertEnvironment: (projectId: string, body: { name: string; slug?: string; is_protected: boolean; require_change_request: boolean; require_approval: boolean; require_checks: boolean; enforce_freezes: boolean; required_check_contexts: string[] }) =>
      sdRequest<DeploymentEnvironment>(`/projects/${projectId}/deployment-environments`, { method: "POST", body: JSON.stringify(body) }),
    deleteEnvironment: (projectId: string, envId: string) =>
      sdRequest<void>(`/projects/${projectId}/deployment-environments/${envId}`, { method: "DELETE" }),
    listDeploymentJobs: (projectId: string) =>
      sdRequest<ProjectDeploymentJob[]>(`/projects/${projectId}/deployment-jobs`),
    listDeploymentDecisions: (projectId: string) =>
      sdRequest<DeploymentGateDecision[]>(`/projects/${projectId}/deployment-decisions`),
    reevaluateRun: (repoId: string, runId: string) =>
      sdRequest<Record<string, unknown>>(`/repositories/${repoId}/runs/${runId}/reevaluate`, { method: "POST" }),
    cancelRun: (repoId: string, runId: string) =>
      sdRequest<Record<string, unknown>>(`/repositories/${repoId}/runs/${runId}/cancel`, { method: "POST" }),
  },

  incidents: {
    listIntegrations: (projectId: string) => sdRequest<AlertIntegration[]>(`/projects/${projectId}/alert-integrations`),
    createIntegration: (projectId: string, body: { name: string; provider: string; auto_create_incident?: boolean; default_priority?: string }) =>
      sdRequest<AlertIntegration>(`/projects/${projectId}/alert-integrations`, { method: "POST", body: JSON.stringify(body) }),
    deleteIntegration: (projectId: string, id: string) =>
      sdRequest<void>(`/projects/${projectId}/alert-integrations/${id}`, { method: "DELETE" }),
    listAlerts: (projectId: string) => sdRequest<ServiceAlert[]>(`/projects/${projectId}/alerts`),
    ackAlert: (projectId: string, id: string) =>
      sdRequest<{ status: string }>(`/projects/${projectId}/alerts/${id}/ack`, { method: "POST" }),
    resolveAlert: (projectId: string, id: string) =>
      sdRequest<{ status: string }>(`/projects/${projectId}/alerts/${id}/resolve`, { method: "POST" }),
    listOncall: (projectId: string) => sdRequest<OncallScheduleWithActive[]>(`/projects/${projectId}/oncall-schedules`),
    createOncall: (projectId: string, body: { name: string; timezone?: string; rotation_interval_hours?: number; members: string[]; escalation_minutes?: number }) =>
      sdRequest<Record<string, unknown>>(`/projects/${projectId}/oncall-schedules`, { method: "POST", body: JSON.stringify(body) }),
    deleteOncall: (projectId: string, id: string) =>
      sdRequest<void>(`/projects/${projectId}/oncall-schedules/${id}`, { method: "DELETE" }),
    listComponents: (projectId: string) => sdRequest<StatuspageComponent[]>(`/projects/${projectId}/statuspage/components`),
    createComponent: (projectId: string, body: { name: string; description?: string; status?: string }) =>
      sdRequest<StatuspageComponent>(`/projects/${projectId}/statuspage/components`, { method: "POST", body: JSON.stringify(body) }),
    updateComponent: (projectId: string, id: string, body: { name: string; description?: string; status: string }) =>
      sdRequest<StatuspageComponent>(`/projects/${projectId}/statuspage/components/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
    deleteComponent: (projectId: string, id: string) =>
      sdRequest<void>(`/projects/${projectId}/statuspage/components/${id}`, { method: "DELETE" }),
    getPublicStatuspage: (slug: string) =>
      sdRequest<{ slug: string; title: string; overall_status: string; components: StatuspageComponent[]; updates: IncidentUpdate[] }>(`/public/status/${encodeURIComponent(slug)}`),
  },

  problems: {
    list: (projectId: string) => sdRequest<ProblemRecordItem[]>(`/projects/${projectId}/problems`),
    upsert: (projectId: string, issueId: string, body: { root_cause?: string; workaround?: string; known_error?: boolean }) =>
      sdRequest<Record<string, unknown>>(`/projects/${projectId}/issues/${issueId}/problem`, { method: "PUT", body: JSON.stringify(body) }),
    linkIncident: (projectId: string, problemIssueId: string, incident_issue_id: string) =>
      sdRequest<void>(`/projects/${projectId}/problems/${problemIssueId}/incidents`, { method: "POST", body: JSON.stringify({ incident_issue_id }) }),
    resolveAll: (projectId: string, problemIssueId: string) =>
      sdRequest<{ resolved_incidents: number }>(`/projects/${projectId}/problems/${problemIssueId}/resolve-all`, { method: "POST" }),
  },

  cmdb: {
    listSchemas: (wsId: string) => sdRequest<AssetSchema[]>(`/workspaces/${wsId}/asset-schemas`),
    createSchema: (wsId: string, body: { name: string; icon?: string; description?: string; attributes_schema?: Array<{ key: string; label: string }> }) =>
      sdRequest<AssetSchema>(`/workspaces/${wsId}/asset-schemas`, { method: "POST", body: JSON.stringify(body) }),
    deleteSchema: (wsId: string, id: string) =>
      sdRequest<void>(`/workspaces/${wsId}/asset-schemas/${id}`, { method: "DELETE" }),
    listAssets: (wsId: string, params?: { schema_id?: string; q?: string }) => {
      const qs = new URLSearchParams();
      if (params?.schema_id) qs.set("schema_id", params.schema_id);
      if (params?.q) qs.set("q", params.q);
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      return sdRequest<AssetItem[]>(`/workspaces/${wsId}/assets${suffix}`);
    },
    createAsset: (wsId: string, body: { schema_id: string; asset_key?: string; name: string; status?: string; attributes?: Record<string, unknown> }) =>
      sdRequest<AssetItem>(`/workspaces/${wsId}/assets`, { method: "POST", body: JSON.stringify(body) }),
    deleteAsset: (wsId: string, id: string) =>
      sdRequest<void>(`/workspaces/${wsId}/assets/${id}`, { method: "DELETE" }),
    listRelations: (wsId: string) => sdRequest<AssetRelation[]>(`/workspaces/${wsId}/asset-relations`),
    createRelation: (wsId: string, body: { source_asset_id: string; target_asset_id: string; relation_type: string }) =>
      sdRequest<{ id: string }>(`/workspaces/${wsId}/asset-relations`, { method: "POST", body: JSON.stringify(body) }),
    deleteRelation: (wsId: string, id: string) =>
      sdRequest<void>(`/workspaces/${wsId}/asset-relations/${id}`, { method: "DELETE" }),
  },

  // Public Customer Portal API
  publicPortal: {
    get: (slug: string) => sdRequest<PublicPortalInfo>(`/portal/${encodeURIComponent(slug)}`),
    register: (slug: string, body: { name: string; email: string; password: string }) =>
      sdRequest<{ token: string; customer: PortalCustomerProfile }>(`/portal/${encodeURIComponent(slug)}/auth/register`, { method: "POST", body: JSON.stringify(body) }),
    login: (slug: string, body: { email: string; password: string }) =>
      sdRequest<{ token: string; customer: PortalCustomerProfile }>(`/portal/${encodeURIComponent(slug)}/auth/login`, { method: "POST", body: JSON.stringify(body) }),
    logout: (slug: string, token: string) =>
      sdRequest<void>(`/portal/${encodeURIComponent(slug)}/auth/logout`, { method: "POST" }, token),
    me: (slug: string, token: string) =>
      sdRequest<PortalCustomerProfile>(`/portal/${encodeURIComponent(slug)}/me`, {}, token),
    listRequests: (slug: string, token: string, includeOrg = false) =>
      sdRequest<PortalRequestSummary[]>(`/portal/${encodeURIComponent(slug)}/requests?include_org=${includeOrg}`, {}, token),
    createRequest: (slug: string, body: { request_type_id?: string; title: string; description?: string; priority?: string; reporter_email?: string; reporter_name?: string; form_answers?: Record<string, unknown> }, token?: string) =>
      sdRequest<{ id: string; identifier: string; status_name: string; upload_token: string }>(`/portal/${encodeURIComponent(slug)}/requests`, { method: "POST", body: JSON.stringify(body) }, token),
    getRequest: (slug: string, issueId: string, token: string) =>
      sdRequest<PortalRequestDetail>(`/portal/${encodeURIComponent(slug)}/requests/${issueId}`, {}, token),
    updateRequest: (slug: string, issueId: string, body: { title: string; description?: string }, token: string) =>
      sdRequest<{ id: string; title: string; description?: string | null; updated_at: string }>(
        `/portal/${encodeURIComponent(slug)}/requests/${issueId}`,
        { method: "PATCH", body: JSON.stringify(body) },
        token,
      ),
    uploadAttachment: async (
      slug: string,
      issueId: string,
      file: File,
      opts: { token?: string; uploadToken?: string } = {},
    ): Promise<PortalAttachment> => {
      const form = new FormData();
      form.append("file", file, file.name);
      const headers = new Headers();
      if (opts.token) headers.set("Authorization", `Bearer ${opts.token}`);
      const qs = opts.uploadToken ? `?upload_token=${encodeURIComponent(opts.uploadToken)}` : "";
      const resp = await fetch(
        `${API_BASE}/portal/${encodeURIComponent(slug)}/requests/${issueId}/attachments${qs}`,
        { method: "POST", body: form, credentials: "omit", headers },
      );
      const text = await resp.text();
      const data = text ? JSON.parse(text) : undefined;
      if (!resp.ok) {
        const msg = data?.error?.message || data?.message || `Upload failed (${resp.status})`;
        throw new ApiError(resp.status, data?.error?.code || "UPLOAD_FAILED", msg);
      }
      return data as PortalAttachment;
    },
    attachmentUrl: (slug: string, issueId: string, attachmentId: string, token: string, inline = false) =>
      `${API_BASE}/portal/${encodeURIComponent(slug)}/requests/${issueId}/attachments/${attachmentId}?token=${encodeURIComponent(token)}${inline ? "&inline=true" : ""}`,
    deleteAttachment: (slug: string, issueId: string, attachmentId: string, token: string) =>
      sdRequest<void>(
        `/portal/${encodeURIComponent(slug)}/requests/${issueId}/attachments/${attachmentId}`,
        { method: "DELETE" },
        token,
      ),
    addComment: (slug: string, issueId: string, body: string, token: string) =>
      sdRequest<PortalRequestDetail["comments"][number]>(`/portal/${encodeURIComponent(slug)}/requests/${issueId}/comments`, { method: "POST", body: JSON.stringify({ body }) }, token),
    updateComment: (slug: string, issueId: string, commentId: string, body: string, token: string) =>
      sdRequest<PortalRequestDetail["comments"][number]>(
        `/portal/${encodeURIComponent(slug)}/requests/${issueId}/comments/${commentId}`,
        { method: "PATCH", body: JSON.stringify({ body }) },
        token,
      ),
    reopenRequest: (slug: string, issueId: string, token: string) =>
      sdRequest<{ id: string; status_name: string }>(`/portal/${encodeURIComponent(slug)}/requests/${issueId}/reopen`, { method: "POST" }, token),
    confirmFix: (slug: string, issueId: string, body: { confirmed: boolean; note?: string }, token: string) =>
      sdRequest<{ event_id: string; confirmed: boolean; reopened: boolean; status: string }>(
        `/portal/${encodeURIComponent(slug)}/requests/${issueId}/confirm-fix`,
        { method: "POST", body: JSON.stringify(body) },
        token,
      ),
    kbSuggest: (slug: string, q: string) =>
      sdRequest<KbArticleSuggestion[]>(`/portal/${encodeURIComponent(slug)}/kb/suggest?q=${encodeURIComponent(q)}`),
    kbDeflect: (slug: string, body: { query: string; doc_id?: string; customer_email?: string; deflected: boolean; source?: string }) =>
      sdRequest<void>(`/portal/${encodeURIComponent(slug)}/kb/deflect`, { method: "POST", body: JSON.stringify(body) }),
    virtualAgentAsk: (slug: string, body: { question: string; customer_email?: string }) =>
      sdRequest<{ answer: string; articles: KbArticleSuggestion[]; should_escalate: boolean }>(`/portal/${encodeURIComponent(slug)}/virtual-agent/ask`, { method: "POST", body: JSON.stringify(body) }),
  },
};
