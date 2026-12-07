-- Jira-style ticket flagging (impediment highlight + optional reason).

ALTER TABLE issues
    ADD COLUMN IF NOT EXISTS flagged BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS flag_reason TEXT;

CREATE INDEX IF NOT EXISTS idx_issues_project_flagged
    ON issues (project_id)
    WHERE flagged = TRUE AND archived_at IS NULL;
