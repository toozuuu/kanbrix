-- Kanbrix Forge+ Phase 4: Kanbrix Actions (CI/CD Workflows, Runners, Statuses & Secrets)

CREATE TABLE IF NOT EXISTS ci_runners (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name VARCHAR(120) NOT NULL,
    token_hash VARCHAR(128) NOT NULL UNIQUE,
    token_prefix VARCHAR(24) NOT NULL,
    labels TEXT[] NOT NULL DEFAULT ARRAY['linux', 'docker']::TEXT[],
    status VARCHAR(20) NOT NULL DEFAULT 'offline'
        CHECK (status IN ('online', 'busy', 'offline')),
    last_heartbeat_at TIMESTAMPTZ,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ci_runners_workspace
    ON ci_runners (workspace_id, created_at DESC);

CREATE TABLE IF NOT EXISTS ci_workflow_runs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    repository_id UUID NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
    run_number INT NOT NULL,
    workflow_name VARCHAR(160) NOT NULL,
    workflow_path VARCHAR(255) NOT NULL DEFAULT '.kanbrix/workflows/ci.yml',
    event VARCHAR(40) NOT NULL DEFAULT 'workflow_dispatch',
    git_ref VARCHAR(120) NOT NULL,
    commit_sha VARCHAR(64) NOT NULL DEFAULT '',
    status VARCHAR(20) NOT NULL DEFAULT 'queued'
        CHECK (status IN ('queued', 'in_progress', 'success', 'failure', 'cancelled')),
    triggered_by UUID REFERENCES users(id) ON DELETE SET NULL,
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (repository_id, run_number)
);

CREATE INDEX IF NOT EXISTS idx_ci_runs_repo
    ON ci_workflow_runs (repository_id, created_at DESC);

CREATE TABLE IF NOT EXISTS ci_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id UUID NOT NULL REFERENCES ci_workflow_runs(id) ON DELETE CASCADE,
    name VARCHAR(160) NOT NULL,
    required_labels TEXT[] NOT NULL DEFAULT ARRAY['linux']::TEXT[],
    runner_id UUID REFERENCES ci_runners(id) ON DELETE SET NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'queued'
        CHECK (status IN ('queued', 'in_progress', 'success', 'failure', 'cancelled')),
    logs TEXT NOT NULL DEFAULT '',
    exit_code INT,
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ci_jobs_run
    ON ci_jobs (run_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_ci_jobs_status
    ON ci_jobs (status, created_at ASC);

CREATE TABLE IF NOT EXISTS ci_commit_statuses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    repository_id UUID NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
    commit_sha VARCHAR(64) NOT NULL,
    context VARCHAR(120) NOT NULL,
    state VARCHAR(20) NOT NULL CHECK (state IN ('pending', 'success', 'failure', 'error')),
    description VARCHAR(500) NOT NULL DEFAULT '',
    target_url TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (repository_id, commit_sha, context)
);

CREATE INDEX IF NOT EXISTS idx_ci_statuses_repo_sha
    ON ci_commit_statuses (repository_id, commit_sha);

CREATE TABLE IF NOT EXISTS ci_secrets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    repository_id UUID NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
    name VARCHAR(120) NOT NULL,
    encrypted_value TEXT NOT NULL,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (repository_id, name)
);

CREATE INDEX IF NOT EXISTS idx_ci_secrets_repo
    ON ci_secrets (repository_id, name ASC);
