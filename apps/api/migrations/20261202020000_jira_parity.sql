-- Jira parity pack: components, resolution, start_date, security levels, watchers, votes,
-- issue key redirects, intake forms, board card layout/density & multi-project boards,
-- parallel sprints, workflow rules, and scheduled automation triggers.

CREATE TABLE IF NOT EXISTS project_components (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name VARCHAR(120) NOT NULL,
    description TEXT,
    lead_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (project_id, name)
);

CREATE INDEX IF NOT EXISTS idx_project_components_project
    ON project_components (project_id, name);

ALTER TABLE issues
    ADD COLUMN IF NOT EXISTS component_id UUID REFERENCES project_components(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS resolution VARCHAR(40),
    ADD COLUMN IF NOT EXISTS start_date TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS security_level VARCHAR(32) NOT NULL DEFAULT 'workspace';

CREATE INDEX IF NOT EXISTS idx_issues_component_id
    ON issues (component_id)
    WHERE component_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS issue_watchers (
    issue_id UUID NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (issue_id, user_id)
);

CREATE TABLE IF NOT EXISTS issue_votes (
    issue_id UUID NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (issue_id, user_id)
);

CREATE TABLE IF NOT EXISTS issue_key_redirects (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    old_key VARCHAR(40) NOT NULL,
    issue_id UUID NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (workspace_id, old_key)
);

CREATE TABLE IF NOT EXISTS project_intake_forms (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    slug VARCHAR(80) NOT NULL UNIQUE,
    title VARCHAR(160) NOT NULL,
    description TEXT,
    default_status_id UUID REFERENCES issue_statuses(id) ON DELETE SET NULL,
    default_type VARCHAR(30) NOT NULL DEFAULT 'Task',
    default_priority VARCHAR(30) NOT NULL DEFAULT 'Medium',
    is_public BOOLEAN NOT NULL DEFAULT TRUE,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_project_intake_forms_project
    ON project_intake_forms (project_id, created_at DESC);

ALTER TABLE project_boards
    ADD COLUMN IF NOT EXISTS card_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS card_density VARCHAR(16) NOT NULL DEFAULT 'comfortable',
    ADD COLUMN IF NOT EXISTS project_ids UUID[] NOT NULL DEFAULT '{}';

ALTER TABLE projects
    ADD COLUMN IF NOT EXISTS allow_parallel_sprints BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS workflow_rules JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE workspace_automation_rules
    ADD COLUMN IF NOT EXISTS schedule_interval_minutes INTEGER,
    ADD COLUMN IF NOT EXISTS last_run_at TIMESTAMPTZ;
