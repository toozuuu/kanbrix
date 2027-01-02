-- Jira Service Management (JSM) & ITIL capabilities (Tiers 1, 2, 3)

-- ---------------------------------------------------------------------------
-- Tier 1: Internal notes, Customer Portal, Customer Organizations,
--         Request Types & Dynamic Forms, Two-Way Email Threading
-- ---------------------------------------------------------------------------

ALTER TABLE comments
    ADD COLUMN IF NOT EXISTS is_internal BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS portal_author_email TEXT,
    ADD COLUMN IF NOT EXISTS portal_author_name TEXT,
    ADD COLUMN IF NOT EXISTS email_message_id TEXT;

ALTER TABLE issue_statuses
    ADD COLUMN IF NOT EXISTS customer_label TEXT;

CREATE TABLE IF NOT EXISTS customer_organizations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    domains TEXT[] NOT NULL DEFAULT '{}',
    sla_tier TEXT NOT NULL DEFAULT 'standard',
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (workspace_id, name)
);
CREATE INDEX IF NOT EXISTS idx_customer_orgs_workspace ON customer_organizations(workspace_id);

CREATE TABLE IF NOT EXISTS service_portals (
    project_id UUID PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    slug VARCHAR(255) NOT NULL UNIQUE,
    title TEXT NOT NULL,
    welcome_message TEXT,
    logo_url TEXT,
    accent_color TEXT,
    enabled BOOLEAN NOT NULL DEFAULT FALSE,
    allow_signup BOOLEAN NOT NULL DEFAULT TRUE,
    kb_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    virtual_agent_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS service_request_types (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    category TEXT NOT NULL DEFAULT 'General',
    name VARCHAR(255) NOT NULL,
    description TEXT,
    icon TEXT NOT NULL DEFAULT 'help-circle',
    default_issue_type TEXT NOT NULL DEFAULT 'Task',
    default_priority TEXT NOT NULL DEFAULT 'Medium',
    default_status_id UUID REFERENCES issue_statuses(id) ON DELETE SET NULL,
    fields_schema JSONB NOT NULL DEFAULT '[]'::jsonb,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    position INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_service_request_types_project ON service_request_types(project_id, position);

CREATE TABLE IF NOT EXISTS portal_customers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    customer_org_id UUID REFERENCES customer_organizations(id) ON DELETE SET NULL,
    email VARCHAR(255) NOT NULL,
    name VARCHAR(255) NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (workspace_id, email)
);
CREATE INDEX IF NOT EXISTS idx_portal_customers_workspace ON portal_customers(workspace_id);
CREATE INDEX IF NOT EXISTS idx_portal_customers_org ON portal_customers(customer_org_id);

CREATE TABLE IF NOT EXISTS portal_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_id UUID NOT NULL REFERENCES portal_customers(id) ON DELETE CASCADE,
    token_hash VARCHAR(255) NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_portal_sessions_customer ON portal_sessions(customer_id);

ALTER TABLE issues
    ADD COLUMN IF NOT EXISTS reporter_email VARCHAR(255),
    ADD COLUMN IF NOT EXISTS reporter_name TEXT,
    ADD COLUMN IF NOT EXISTS customer_org_id UUID REFERENCES customer_organizations(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS request_type_id UUID REFERENCES service_request_types(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS form_answers JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS email_thread_id VARCHAR(255),
    ADD COLUMN IF NOT EXISTS sla_paused_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS sla_paused_seconds BIGINT NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS first_response_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_issues_reporter_email ON issues(project_id, reporter_email);
CREATE INDEX IF NOT EXISTS idx_issues_customer_org ON issues(customer_org_id);
CREATE INDEX IF NOT EXISTS idx_issues_email_thread ON issues(email_thread_id);

CREATE TABLE IF NOT EXISTS email_thread_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    issue_id UUID NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
    comment_id UUID REFERENCES comments(id) ON DELETE SET NULL,
    direction TEXT NOT NULL,
    message_id VARCHAR(255) NOT NULL,
    in_reply_to TEXT,
    from_email TEXT NOT NULL,
    to_email TEXT NOT NULL,
    subject TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_email_thread_issue ON email_thread_messages(issue_id);
CREATE INDEX IF NOT EXISTS idx_email_thread_msgid ON email_thread_messages(message_id);

-- ---------------------------------------------------------------------------
-- Tier 2: Business-hours SLA Calendars & Rules, Queues & Auto-Assignment,
--         Canned Responses, CSAT Surveys, KB Deflection Analytics
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS sla_calendars (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    timezone TEXT NOT NULL DEFAULT 'UTC',
    work_days JSONB NOT NULL DEFAULT '[1,2,3,4,5]'::jsonb,
    start_hour INTEGER NOT NULL DEFAULT 9,
    end_hour INTEGER NOT NULL DEFAULT 17,
    holidays JSONB NOT NULL DEFAULT '[]'::jsonb,
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_sla_calendars_project ON sla_calendars(project_id);

CREATE TABLE IF NOT EXISTS sla_rules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    calendar_id UUID REFERENCES sla_calendars(id) ON DELETE SET NULL,
    match_priority TEXT,
    match_request_type_id UUID REFERENCES service_request_types(id) ON DELETE SET NULL,
    match_sla_tier TEXT,
    first_response_minutes INTEGER NOT NULL DEFAULT 60,
    resolution_minutes INTEGER NOT NULL DEFAULT 480,
    pause_status_names JSONB NOT NULL DEFAULT '["Waiting for Customer","On Hold"]'::jsonb,
    stop_categories JSONB NOT NULL DEFAULT '["Done"]'::jsonb,
    escalation_percent INTEGER NOT NULL DEFAULT 75,
    escalation_target_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_sla_rules_project ON sla_rules(project_id);

CREATE TABLE IF NOT EXISTS service_queues (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    description TEXT,
    filter_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    sort_by TEXT NOT NULL DEFAULT 'sla_remaining',
    auto_assign_mode TEXT NOT NULL DEFAULT 'manual',
    assignee_pool JSONB NOT NULL DEFAULT '[]'::jsonb,
    last_assigned_index INTEGER NOT NULL DEFAULT 0,
    position INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_service_queues_project ON service_queues(project_id, position);

CREATE TABLE IF NOT EXISTS canned_responses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    shortcut TEXT,
    body TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'General',
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_canned_responses_project ON canned_responses(project_id);

CREATE TABLE IF NOT EXISTS csat_surveys (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    issue_id UUID NOT NULL UNIQUE REFERENCES issues(id) ON DELETE CASCADE,
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    token VARCHAR(255) NOT NULL UNIQUE,
    customer_email TEXT,
    rating INTEGER CHECK (rating IS NULL OR (rating >= 1 AND rating <= 5)),
    feedback TEXT,
    submitted_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_csat_surveys_project ON csat_surveys(project_id);

CREATE TABLE IF NOT EXISTS kb_deflections (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    query TEXT NOT NULL,
    doc_id UUID REFERENCES project_docs(id) ON DELETE SET NULL,
    customer_email TEXT,
    deflected BOOLEAN NOT NULL DEFAULT FALSE,
    source TEXT NOT NULL DEFAULT 'portal_search',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_kb_deflections_project ON kb_deflections(project_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- Tier 3: Approvals, Change Management & Freeze Windows, Incident Alerts,
--         On-Call Schedules, Statuspage, Problem Management, Assets / CMDB
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS issue_approvals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    issue_id UUID NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    required_approvals INTEGER NOT NULL DEFAULT 1,
    target_status_id UUID REFERENCES issue_statuses(id) ON DELETE SET NULL,
    decline_status_id UUID REFERENCES issue_statuses(id) ON DELETE SET NULL,
    status VARCHAR(64) NOT NULL DEFAULT 'pending',
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    decided_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_issue_approvals_issue ON issue_approvals(issue_id);
CREATE INDEX IF NOT EXISTS idx_issue_approvals_project ON issue_approvals(project_id, status);

CREATE TABLE IF NOT EXISTS issue_approval_votes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    approval_id UUID NOT NULL REFERENCES issue_approvals(id) ON DELETE CASCADE,
    approver_id UUID REFERENCES users(id) ON DELETE SET NULL,
    approver_email VARCHAR(255) NOT NULL,
    decision TEXT NOT NULL DEFAULT 'pending',
    comment TEXT,
    decided_at TIMESTAMPTZ,
    UNIQUE (approval_id, approver_email)
);
CREATE INDEX IF NOT EXISTS idx_issue_approval_votes_approval ON issue_approval_votes(approval_id);

CREATE TABLE IF NOT EXISTS change_requests (
    issue_id UUID PRIMARY KEY REFERENCES issues(id) ON DELETE CASCADE,
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    change_type TEXT NOT NULL DEFAULT 'normal',
    risk_level TEXT NOT NULL DEFAULT 'medium',
    impact TEXT NOT NULL DEFAULT 'low',
    planned_start TIMESTAMPTZ,
    planned_end TIMESTAMPTZ,
    backout_plan TEXT,
    implementation_plan TEXT,
    cab_approved BOOLEAN NOT NULL DEFAULT FALSE,
    deployment_gate_token TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_change_requests_project ON change_requests(project_id, planned_start);

CREATE TABLE IF NOT EXISTS change_freeze_windows (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    window_type TEXT NOT NULL DEFAULT 'freeze',
    starts_at TIMESTAMPTZ NOT NULL,
    ends_at TIMESTAMPTZ NOT NULL,
    reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_change_freeze_project ON change_freeze_windows(project_id, starts_at);

CREATE TABLE IF NOT EXISTS alert_integrations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    provider TEXT NOT NULL DEFAULT 'generic',
    token VARCHAR(255) NOT NULL UNIQUE,
    auto_create_incident BOOLEAN NOT NULL DEFAULT TRUE,
    default_priority TEXT NOT NULL DEFAULT 'Urgent',
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_alert_integrations_project ON alert_integrations(project_id);

CREATE TABLE IF NOT EXISTS service_alerts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    integration_id UUID REFERENCES alert_integrations(id) ON DELETE SET NULL,
    fingerprint VARCHAR(255) NOT NULL,
    title TEXT NOT NULL,
    message TEXT,
    severity TEXT NOT NULL DEFAULT 'critical',
    status VARCHAR(64) NOT NULL DEFAULT 'open',
    source TEXT NOT NULL DEFAULT 'generic',
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    occurrence_count INTEGER NOT NULL DEFAULT 1,
    linked_issue_id UUID REFERENCES issues(id) ON DELETE SET NULL,
    acknowledged_by UUID REFERENCES users(id) ON DELETE SET NULL,
    acknowledged_at TIMESTAMPTZ,
    resolved_at TIMESTAMPTZ,
    first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_service_alerts_project ON service_alerts(project_id, status, last_seen_at DESC);
CREATE INDEX IF NOT EXISTS idx_service_alerts_fingerprint ON service_alerts(project_id, fingerprint);

CREATE TABLE IF NOT EXISTS oncall_schedules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    timezone TEXT NOT NULL DEFAULT 'UTC',
    rotation_interval_hours INTEGER NOT NULL DEFAULT 168,
    members JSONB NOT NULL DEFAULT '[]'::jsonb,
    escalation_minutes INTEGER NOT NULL DEFAULT 15,
    escalation_target_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    starts_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_oncall_schedules_project ON oncall_schedules(project_id);

CREATE TABLE IF NOT EXISTS incident_updates (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    issue_id UUID NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    update_type TEXT NOT NULL DEFAULT 'status',
    status_label TEXT NOT NULL DEFAULT 'investigating',
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    is_public BOOLEAN NOT NULL DEFAULT TRUE,
    author_id UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_incident_updates_issue ON incident_updates(issue_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_incident_updates_project ON incident_updates(project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS statuspage_components (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    description TEXT,
    status TEXT NOT NULL DEFAULT 'operational',
    position INTEGER NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_statuspage_components_project ON statuspage_components(project_id, position);

CREATE TABLE IF NOT EXISTS problem_records (
    issue_id UUID PRIMARY KEY REFERENCES issues(id) ON DELETE CASCADE,
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    root_cause TEXT,
    workaround TEXT,
    known_error BOOLEAN NOT NULL DEFAULT FALSE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_problem_records_project ON problem_records(project_id);

CREATE TABLE IF NOT EXISTS problem_incidents (
    problem_issue_id UUID NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
    incident_issue_id UUID NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
    linked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (problem_issue_id, incident_issue_id)
);
CREATE INDEX IF NOT EXISTS idx_problem_incidents_incident ON problem_incidents(incident_issue_id);

CREATE TABLE IF NOT EXISTS asset_schemas (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    icon TEXT NOT NULL DEFAULT 'server',
    description TEXT,
    attributes_schema JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (workspace_id, name)
);
CREATE INDEX IF NOT EXISTS idx_asset_schemas_workspace ON asset_schemas(workspace_id);

CREATE TABLE IF NOT EXISTS assets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    schema_id UUID NOT NULL REFERENCES asset_schemas(id) ON DELETE CASCADE,
    asset_key VARCHAR(128) NOT NULL,
    name VARCHAR(255) NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    owner_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    attributes JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (workspace_id, asset_key)
);
CREATE INDEX IF NOT EXISTS idx_assets_workspace ON assets(workspace_id, schema_id);

CREATE TABLE IF NOT EXISTS asset_relations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    source_asset_id UUID NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
    target_asset_id UUID NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
    relation_type VARCHAR(128) NOT NULL DEFAULT 'depends_on',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (source_asset_id, target_asset_id, relation_type)
);
CREATE INDEX IF NOT EXISTS idx_asset_relations_source ON asset_relations(source_asset_id);
CREATE INDEX IF NOT EXISTS idx_asset_relations_target ON asset_relations(target_asset_id);

CREATE TABLE IF NOT EXISTS issue_assets (
    issue_id UUID NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
    asset_id UUID NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
    impact_type TEXT NOT NULL DEFAULT 'affected',
    linked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (issue_id, asset_id)
);
CREATE INDEX IF NOT EXISTS idx_issue_assets_asset ON issue_assets(asset_id);
