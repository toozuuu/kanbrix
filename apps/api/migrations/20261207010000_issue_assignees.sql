-- Support multiple assignees per issue while keeping issues.assignee_id synced as the primary assignee.

CREATE TABLE IF NOT EXISTS issue_assignees (
    issue_id UUID NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    position INTEGER NOT NULL DEFAULT 0,
    assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (issue_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_issue_assignees_user
    ON issue_assignees (user_id, issue_id);

INSERT INTO issue_assignees (issue_id, user_id, position)
SELECT id, assignee_id, 0
FROM issues
WHERE assignee_id IS NOT NULL
ON CONFLICT (issue_id, user_id) DO NOTHING;
