-- SLA Policies per project priority and Recurring Scheduled Issues.

CREATE TABLE IF NOT EXISTS project_sla_policies (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    priority VARCHAR(32) NOT NULL CHECK (priority IN ('Lowest', 'Low', 'Medium', 'High', 'Urgent')),
    first_response_minutes INTEGER NOT NULL CHECK (first_response_minutes > 0),
    resolution_minutes INTEGER NOT NULL CHECK (resolution_minutes > 0),
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (project_id, priority)
);

CREATE INDEX IF NOT EXISTS idx_project_sla_policies_project
    ON project_sla_policies(project_id);

CREATE TABLE IF NOT EXISTS recurring_issues (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    status_id UUID NOT NULL REFERENCES issue_statuses(id) ON DELETE CASCADE,
    title VARCHAR(255) NOT NULL,
    description TEXT,
    issue_type VARCHAR(32) NOT NULL DEFAULT 'Task',
    priority VARCHAR(32) NOT NULL DEFAULT 'Medium',
    assignee_id UUID REFERENCES users(id) ON DELETE SET NULL,
    cadence VARCHAR(16) NOT NULL CHECK (cadence IN ('daily', 'weekly', 'monthly')),
    next_run_at TIMESTAMPTZ NOT NULL,
    last_run_at TIMESTAMPTZ,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_recurring_issues_due
    ON recurring_issues(enabled, next_run_at)
    WHERE enabled = TRUE;
