-- Power features: manual worklogs, sprint commitment/scope tracking,
-- workflow transition validators & post-functions, filter subscriptions,
-- PWA web push subscriptions, and workspace backup snapshots.

ALTER TABLE issue_time_entries
    ADD COLUMN IF NOT EXISTS note TEXT;

CREATE TABLE IF NOT EXISTS sprint_scope_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sprint_id UUID NOT NULL REFERENCES sprints(id) ON DELETE CASCADE,
    issue_id UUID NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
    event_type VARCHAR(24) NOT NULL CHECK (event_type IN ('committed', 'added', 'removed', 'completed')),
    story_points INTEGER,
    actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sprint_scope_events_sprint
    ON sprint_scope_events(sprint_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_sprint_scope_events_issue
    ON sprint_scope_events(issue_id);

CREATE TABLE IF NOT EXISTS workflow_transition_rules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    from_status_id UUID REFERENCES issue_statuses(id) ON DELETE CASCADE,
    to_status_id UUID NOT NULL REFERENCES issue_statuses(id) ON DELETE CASCADE,
    require_assignee BOOLEAN NOT NULL DEFAULT FALSE,
    require_resolution BOOLEAN NOT NULL DEFAULT FALSE,
    require_description BOOLEAN NOT NULL DEFAULT FALSE,
    require_comment BOOLEAN NOT NULL DEFAULT FALSE,
    post_set_resolution VARCHAR(64),
    post_add_label_id UUID REFERENCES labels(id) ON DELETE SET NULL,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_workflow_transition_rules_project
    ON workflow_transition_rules(project_id, to_status_id);

CREATE TABLE IF NOT EXISTS filter_subscriptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(120) NOT NULL,
    query TEXT NOT NULL DEFAULT '',
    cadence VARCHAR(16) NOT NULL DEFAULT 'daily' CHECK (cadence IN ('daily', 'weekly')),
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    last_sent_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_filter_subscriptions_project_user
    ON filter_subscriptions(project_id, user_id);

CREATE TABLE IF NOT EXISTS push_subscriptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    endpoint VARCHAR(512) NOT NULL,
    p256dh VARCHAR(512) NOT NULL,
    auth VARCHAR(256) NOT NULL,
    user_agent TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, endpoint)
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user
    ON push_subscriptions(user_id);

CREATE TABLE IF NOT EXISTS workspace_backups (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    item_count INTEGER NOT NULL DEFAULT 0,
    size_bytes BIGINT NOT NULL DEFAULT 0,
    sha256 VARCHAR(64) NOT NULL,
    status VARCHAR(24) NOT NULL DEFAULT 'completed',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_workspace_backups_workspace
    ON workspace_backups(workspace_id, created_at DESC);
