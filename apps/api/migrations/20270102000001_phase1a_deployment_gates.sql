-- Phase 1A: Protected deployment environments, revision-bound change approvals,
-- typed deployment metadata on CI jobs, and deduplicated deployment gate audit log.

CREATE TABLE IF NOT EXISTS deployment_environments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name VARCHAR(120) NOT NULL,
    slug VARCHAR(64) NOT NULL,
    is_protected BOOLEAN NOT NULL DEFAULT TRUE,
    require_change_request BOOLEAN NOT NULL DEFAULT TRUE,
    require_approval BOOLEAN NOT NULL DEFAULT TRUE,
    require_checks BOOLEAN NOT NULL DEFAULT TRUE,
    enforce_freezes BOOLEAN NOT NULL DEFAULT TRUE,
    required_check_contexts TEXT[] NOT NULL DEFAULT '{}',
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (project_id, slug)
);

CREATE INDEX IF NOT EXISTS idx_deployment_environments_project
    ON deployment_environments (project_id, is_protected);

ALTER TABLE change_requests
    ADD COLUMN IF NOT EXISTS repository_id UUID REFERENCES repositories(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS commit_sha VARCHAR(64),
    ADD COLUMN IF NOT EXISTS artifact_version_id UUID REFERENCES registry_package_versions(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS target_environment VARCHAR(64),
    ADD COLUMN IF NOT EXISTS approved_commit_sha VARCHAR(64);

ALTER TABLE issue_approvals
    ADD COLUMN IF NOT EXISTS reviewed_commit_sha VARCHAR(64),
    ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;

ALTER TABLE ci_jobs
    ADD COLUMN IF NOT EXISTS job_kind VARCHAR(32) NOT NULL DEFAULT 'standard',
    ADD COLUMN IF NOT EXISTS project_id UUID REFERENCES projects(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS target_environment VARCHAR(64),
    ADD COLUMN IF NOT EXISTS change_request_issue_id UUID REFERENCES issues(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS commit_sha VARCHAR(64),
    ADD COLUMN IF NOT EXISTS artifact_version_id UUID REFERENCES registry_package_versions(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS gate_status VARCHAR(32) NOT NULL DEFAULT 'not_required',
    ADD COLUMN IF NOT EXISTS blocked_reason TEXT,
    ADD COLUMN IF NOT EXISTS blocked_next_action TEXT,
    ADD COLUMN IF NOT EXISTS last_gate_evaluated_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS last_gate_decision_hash VARCHAR(64);

CREATE INDEX IF NOT EXISTS idx_ci_jobs_gate_status
    ON ci_jobs (status, gate_status, created_at);

CREATE INDEX IF NOT EXISTS idx_ci_jobs_change_request
    ON ci_jobs (change_request_issue_id)
    WHERE change_request_issue_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS deployment_gate_decisions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    job_id UUID REFERENCES ci_jobs(id) ON DELETE SET NULL,
    issue_id UUID REFERENCES issues(id) ON DELETE SET NULL,
    environment_slug VARCHAR(64),
    commit_sha VARCHAR(64),
    decision VARCHAR(32) NOT NULL,
    reasons JSONB NOT NULL DEFAULT '[]'::jsonb,
    next_action TEXT,
    actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
    runner_id UUID REFERENCES ci_runners(id) ON DELETE SET NULL,
    correlation_id VARCHAR(64) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_deployment_gate_decisions_project
    ON deployment_gate_decisions (project_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_deployment_gate_decisions_job
    ON deployment_gate_decisions (job_id, created_at DESC)
    WHERE job_id IS NOT NULL;
