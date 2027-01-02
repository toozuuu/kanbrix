-- Administrator-managed CI. A single workflow per repository, opt-in.
CREATE TABLE ci_auto_workflows (
    repository_id UUID PRIMARY KEY REFERENCES repositories(id) ON DELETE CASCADE,
    enabled BOOLEAN NOT NULL DEFAULT FALSE,
    on_push BOOLEAN NOT NULL DEFAULT TRUE,
    on_pr BOOLEAN NOT NULL DEFAULT TRUE,
    branch_pattern VARCHAR(120) NOT NULL DEFAULT '*',
    path_prefix VARCHAR(255) NOT NULL DEFAULT '',
    revision BIGINT NOT NULL DEFAULT 1
);
ALTER TABLE ci_workflow_runs ADD COLUMN auto_key VARCHAR(255);
CREATE UNIQUE INDEX ci_auto_event ON ci_workflow_runs(repository_id,auto_key);
