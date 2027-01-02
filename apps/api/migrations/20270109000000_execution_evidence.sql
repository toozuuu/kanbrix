ALTER TABLE automation_executions ADD COLUMN sample JSONB;

CREATE TABLE sprint_completion_items (
    sprint_id UUID NOT NULL REFERENCES sprints(id) ON DELETE CASCADE,
    issue_id UUID NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
    completed BOOLEAN NOT NULL,
    captured_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (sprint_id,issue_id)
);
ALTER TABLE sprints ADD COLUMN snapshot_at TIMESTAMPTZ;

CREATE TABLE extension_activity (
    id BIGSERIAL PRIMARY KEY,
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
    slug VARCHAR(80) NOT NULL,
    action VARCHAR(24) NOT NULL,
    version INTEGER NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX extension_activity_recent ON extension_activity(workspace_id,slug,action,created_at);
