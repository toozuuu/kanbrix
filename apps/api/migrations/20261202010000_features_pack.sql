-- Feature pack: releases/versions, issue templates, automation conditions & execution log, and TOTP MFA.

CREATE TABLE IF NOT EXISTS project_releases (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name VARCHAR(120) NOT NULL,
    description TEXT,
    status VARCHAR(20) NOT NULL DEFAULT 'unreleased'
        CHECK (status IN ('unreleased', 'released', 'archived')),
    start_date TIMESTAMPTZ,
    release_date TIMESTAMPTZ,
    released_at TIMESTAMPTZ,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (project_id, name)
);

CREATE INDEX IF NOT EXISTS idx_project_releases_project
    ON project_releases (project_id, release_date ASC NULLS LAST, created_at DESC);

ALTER TABLE issues
    ADD COLUMN IF NOT EXISTS release_id UUID REFERENCES project_releases(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_issues_release_id
    ON issues (release_id)
    WHERE release_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS project_issue_templates (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name VARCHAR(120) NOT NULL,
    description TEXT,
    issue_type VARCHAR(30) NOT NULL DEFAULT 'Task',
    priority VARCHAR(30) NOT NULL DEFAULT 'Medium',
    default_title VARCHAR(255) NOT NULL DEFAULT '',
    default_description TEXT NOT NULL DEFAULT '',
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (project_id, name)
);

CREATE INDEX IF NOT EXISTS idx_project_issue_templates_project
    ON project_issue_templates (project_id, name);

ALTER TABLE workspace_automation_rules
    ADD COLUMN IF NOT EXISTS conditions JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE TABLE IF NOT EXISTS automation_executions (
    id BIGSERIAL PRIMARY KEY,
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    rule_id UUID REFERENCES workspace_automation_rules(id) ON DELETE SET NULL,
    rule_name VARCHAR(120) NOT NULL,
    issue_id UUID REFERENCES issues(id) ON DELETE SET NULL,
    trigger VARCHAR(64) NOT NULL,
    action_type VARCHAR(64) NOT NULL,
    status VARCHAR(24) NOT NULL,
    message TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_automation_executions_workspace
    ON automation_executions (workspace_id, created_at DESC, id DESC);

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS totp_secret TEXT,
    ADD COLUMN IF NOT EXISTS totp_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS totp_recovery_hashes TEXT[] NOT NULL DEFAULT '{}';
