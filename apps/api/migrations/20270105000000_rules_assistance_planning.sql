ALTER TABLE workspace_automation_rules DROP CONSTRAINT IF EXISTS workspace_automation_rules_action_type_check;
ALTER TABLE workspace_automation_rules ADD CONSTRAINT workspace_automation_rules_action_type_check CHECK (action_type IN ('webhook','set_status','assign_user','add_label','post_comment','notify_user'));
ALTER TABLE workspace_automation_rules DROP CONSTRAINT IF EXISTS workspace_automation_rules_trigger_check;
ALTER TABLE workspace_automation_rules ADD CONSTRAINT workspace_automation_rules_trigger_check CHECK (trigger IN ('issue.created','issue.status_changed','schedule'));

CREATE TABLE ai_daily_usage (
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    usage_day DATE NOT NULL,
    requests INT NOT NULL,
    PRIMARY KEY (workspace_id,usage_day)
);
CREATE TABLE assistant_proposals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    issue_id UUID NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
    author_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    specialist VARCHAR(30) NOT NULL,
    content TEXT NOT NULL,
    issue_version TIMESTAMPTZ NOT NULL,
    revision INT NOT NULL DEFAULT 1,
    state VARCHAR(20) NOT NULL DEFAULT 'draft',
    reviewer_id UUID REFERENCES users(id) ON DELETE SET NULL,
    comment_id UUID REFERENCES comments(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX assistant_proposals_ticket ON assistant_proposals(issue_id,created_at DESC);
CREATE TABLE project_board_notes (
    id UUID PRIMARY KEY,
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    author_id UUID REFERENCES users(id) ON DELETE SET NULL,
    body TEXT NOT NULL,
    x INT NOT NULL,
    y INT NOT NULL,
    revision INT NOT NULL DEFAULT 1,
    issue_id UUID REFERENCES issues(id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX board_project ON project_board_notes(project_id,updated_at);
CREATE TABLE workspace_allocations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    project_id UUID REFERENCES projects(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    work_day DATE NOT NULL,
    kind VARCHAR(20) NOT NULL,
    percent INT NOT NULL CHECK(percent BETWEEN 1 AND 100),
    rate_cents INT NOT NULL DEFAULT 0,
    approved_at TIMESTAMPTZ,
    operation_id UUID NOT NULL,
    UNIQUE (workspace_id,operation_id)
);
CREATE INDEX allocation_day ON workspace_allocations(workspace_id,work_day,user_id);
