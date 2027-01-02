export type User = {
  id: string;
  name: string;
  email: string;
  avatar_url?: string | null;
  can_manage_instance_backups?: boolean;
  created_at: string;
};

export type Workspace = {
  id: string;
  name: string;
  slug: string;
  owner_id: string;
  avatar_url?: string | null;
  role: 'Owner' | 'Admin' | 'Member' | 'Viewer';
  created_at: string;
  updated_at: string;
};

export type WorkspaceMember = {
  user_id: string;
  name: string;
  email: string;
  avatar_url?: string | null;
  role: 'Owner' | 'Admin' | 'Member' | 'Viewer';
  joined_at: string;
};

export type IssueStatus = {
  id: string;
  name: string;
  category: string;
  position: number;
  wip_limit?: number | null;
};

export type Project = {
  id: string;
  workspace_id: string;
  name: string;
  project_key: string;
  description?: string | null;
  theme_color?: string | null;
  is_private?: boolean;
  issue_counter: number;
  archived_at?: string | null;
  created_at: string;
  updated_at: string;
  statuses?: IssueStatus[];
};

export type IssueType = 'Task' | 'Bug' | 'Story' | 'Epic';
export type IssuePriority = 'Lowest' | 'Low' | 'Medium' | 'High' | 'Urgent';

export type Label = {
  id: string;
  workspace_id?: string;
  name: string;
  color: string;
};

export type LabelResponse = Label;

export type IssueAssignee = {
  user_id: string;
  name: string;
  avatar_url?: string | null;
};

export type Issue = {
  custom_values?: import('./configuration').Values;
  id: string;
  project_id: string;
  project_key: string;
  issue_number: number;
  identifier: string; // e.g. "CORE-42"
  title: string;
  description?: string | null;
  type: IssueType;
  priority: IssuePriority;
  status_id: string;
  status_name: string;
  status_category: string;
  board_id?: string | null;
  assignee_id?: string | null;
  assignee_name?: string | null;
  assignee_avatar_url?: string | null;
  assignees?: IssueAssignee[];
  reporter_id: string;
  reporter_name: string;
  reporter_email?: string | null;
  form_answers?: Record<string, unknown>;
  form_fields?: Array<{ key: string; label?: string }>;
  reporter_avatar_url?: string | null;
  parent_issue_id?: string | null;
  sprint_id?: string | null;
  release_id?: string | null;
  component_id?: string | null;
  resolution?: string | null;
  start_date?: string | null;
  security_level?: 'workspace' | 'members' | 'admins';
  flagged?: boolean;
  flag_reason?: string | null;
  story_points?: number | null;
  subtask_count?: number;
  subtask_done_count?: number;
  position: number;
  due_date?: string | null;
  created_at: string;
  updated_at: string;
  labels: Label[];
};

export type ProjectComponent = {
  id: string;
  project_id: string;
  name: string;
  description?: string | null;
  lead_user_id?: string | null;
  lead_name?: string | null;
  issue_count?: number;
};

export type IssueInteractions = {
  watcher_count: number;
  watching: boolean;
  vote_count: number;
  voted: boolean;
  watchers: Array<{ user_id: string; name: string; avatar_url?: string | null }>;
};

export type IntakeForm = {
  id: string;
  project_id: string;
  slug: string;
  title: string;
  description?: string | null;
  default_status_id?: string | null;
  default_type: string;
  default_priority: string;
  is_public: boolean;
  enabled: boolean;
};

export type PublicIntakeForm = {
  slug: string;
  title: string;
  description?: string | null;
  project_name: string;
  project_key: string;
  default_type: string;
  default_priority: string;
};

export type CreatedResolvedDay = {
  day: string;
  created: number;
  resolved: number;
};

export type SubtaskSummary = {
  id: string;
  identifier: string;
  title: string;
  priority: string;
  status_name: string;
  status_category: string;
};

export type LinkedIssueSummary = {
  id: string;
  link_type: 'blocks' | 'is_blocked_by' | 'relates_to' | 'duplicates';
  issue_id: string;
  identifier: string;
  title: string;
  status_name: string;
};

export type IssueRelations = {
  subtasks: SubtaskSummary[];
  links: LinkedIssueSummary[];
};

export type SavedFilter = {
  id: string;
  name: string;
  query_params: Record<string, string>;
};

export type ProjectBoard = {
  id: string;
  project_id: string;
  name: string;
  description?: string | null;
  position: number;
  filter_params: Record<string, string>;
  is_default: boolean;
  created_at: string;
  updated_at: string;
};

export type Comment = {
  id: string;
  issue_id: string;
  author_id: string;
  author_name: string;
  author_avatar_url?: string | null;
  body: string;
  is_internal?: boolean;
  portal_author_email?: string | null;
  portal_author_name?: string | null;
  created_at: string;
  updated_at: string;
};

export type TicketTime = {
  original_estimate_minutes: number | null;
  logged_seconds: number;
  started_at: string | null;
  server_time: string;
};

export type Sprint = {
  id: string;
  project_id: string;
  name: string;
  goal?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  status: 'planned' | 'active' | 'completed';
  created_at: string;
};

export type Notification = {
  id: string;
  recipient_id: string;
  actor_id?: string | null;
  actor_name?: string | null;
  type: string;
  payload: Record<string, any>;
  read_at?: string | null;
  created_at: string;
};

export type ActivityLog = {
  id: string;
  workspace_id: string;
  actor_id?: string | null;
  actor_name?: string | null;
  actor_avatar_url?: string | null;
  entity_type: string;
  entity_id: string;
  action: string;
  metadata: Record<string, any>;
  created_at: string;
};

export type Attachment = {
  id: string;
  filename: string;
  size: number;
  content_type?: string | null;
};

export type DocShareAccess = "view" | "comment" | "edit";

export type ProjectDoc = {
  id: string;
  project_id: string;
  parent_id?: string | null;
  title: string;
  content: string;
  position: number;
  share_enabled?: boolean;
  share_token?: string | null;
  share_access?: DocShareAccess;
  created_by?: string | null;
  created_by_name?: string | null;
  updated_by?: string | null;
  updated_by_name?: string | null;
  created_at: string;
  updated_at: string;
};

export type ProjectDocComment = {
  id: string;
  doc_id: string;
  project_id: string;
  author_user_id?: string | null;
  author_name: string;
  quote?: string | null;
  body: string;
  resolved: boolean;
  resolved_by?: string | null;
  resolved_at?: string | null;
  created_at: string;
};

export type PublicDocVersionSummary = {
  id: string;
  version_number: number;
  title: string;
  created_by_name?: string | null;
  created_at: string;
};

export type PublicSharedDoc = {
  id: string;
  project_name: string;
  title: string;
  content: string;
  share_access: DocShareAccess;
  updated_by_name?: string | null;
  created_at: string;
  updated_at: string;
  comments: ProjectDocComment[];
  versions: PublicDocVersionSummary[];
};

export type ProjectRoadmapSettings = {
  project_id: string;
  roadmap_enabled: boolean;
  roadmap_slug?: string | null;
  roadmap_title?: string | null;
  roadmap_description?: string | null;
};

export type PublicRoadmapIssue = {
  id: string;
  identifier: string;
  title: string;
  issue_type: string;
  priority: string;
  status_name: string;
  status_category: string;
  vote_count: number;
  voted_by_me: boolean;
  updated_at: string;
};

export type PublicRoadmapResponse = {
  project_name: string;
  slug: string;
  title: string;
  description?: string | null;
  intake_form_slug?: string | null;
  issues: PublicRoadmapIssue[];
};

export type ProjectDocVersion = {
  id: string;
  doc_id: string;
  project_id: string;
  version_number: number;
  title: string;
  content: string;
  created_by?: string | null;
  created_by_name?: string | null;
  created_at: string;
};

export type Release = {
  id: string;
  project_id: string;
  name: string;
  description?: string | null;
  status: string;
  start_date?: string | null;
  release_date?: string | null;
  released_at?: string | null;
  total_issues: number;
  completed_issues: number;
  created_at: string;
  updated_at: string;
};

export type ReleaseNotes = {
  release_id: string;
  release_name: string;
  markdown: string;
  issue_count: number;
};

export type IssueTemplate = {
  id: string;
  project_id: string;
  name: string;
  description?: string | null;
  issue_type: string;
  priority: string;
  default_title?: string | null;
  default_description?: string | null;
};

export type SprintVelocity = {
  sprint_id: string;
  sprint_name: string;
  status: string;
  committed_points: number;
  completed_points: number;
  total_issues: number;
  completed_issues: number;
};

export type PresenceUser = {
  id: string;
  name: string;
  avatar_url?: string | null;
};

export type AutomationExecution = {
  sample?: Record<string, unknown> | null;
  id: string;
  rule_id: string;
  rule_name: string;
  issue_id?: string | null;
  trigger: string;
  action_type: string;
  status: string;
  message?: string | null;
  created_at: string;
};

export type MfaStatus = {
  enabled: boolean;
  recovery_codes_remaining: number;
};

export type MfaSetup = {
  secret: string;
  otpauth_uri: string;
};

export type MfaConfirmResult = {
  enabled: boolean;
  recovery_codes: string[];
};

export type AiBotProvider = "openai" | "grok" | "openrouter" | "custom" | "ollama";

export type AiBotSettings = {
  enabled: boolean;
  provider: AiBotProvider;
  bot_name: string;
  bot_handle: string;
  api_base_url: string;
  model: string;
  has_api_key: boolean;
  system_prompt?: string | null;
  auto_reply_mentions: boolean;
  daily_request_budget?: number;
  allowed_roles?: string[];
  retention_days?: number;
};

export type AiBotStatus = {
  enabled: boolean;
  provider: AiBotProvider;
  bot_name: string;
  bot_handle: string;
  model: string;
  auto_reply_mentions: boolean;
};

export type AiBotTestResult = {
  ok: boolean;
  reply: string;
  model: string;
};

export type AiBotAssistResponse = {
  sources?: { ticket: string; version: string; description: boolean; comments: string[] };
  bot_name: string;
  model: string;
  content: string;
  comment_id?: string | null;
  citation_warnings?: string[];
};
