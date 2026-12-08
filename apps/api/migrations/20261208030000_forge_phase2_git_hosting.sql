-- Kanbrix Forge+ Phase 2: Native Git Hosting, SSH Keys & Branch Protection

CREATE TABLE IF NOT EXISTS repositories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name VARCHAR(120) NOT NULL,
    slug VARCHAR(120) NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    default_branch VARCHAR(120) NOT NULL DEFAULT 'main',
    visibility VARCHAR(20) NOT NULL DEFAULT 'workspace'
        CHECK (visibility IN ('private', 'workspace', 'public')),
    mirror_url TEXT,
    is_archived BOOLEAN NOT NULL DEFAULT FALSE,
    size_bytes BIGINT NOT NULL DEFAULT 0,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (workspace_id, slug)
);

CREATE INDEX IF NOT EXISTS idx_repositories_project
    ON repositories (project_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_repositories_workspace_slug
    ON repositories (workspace_id, slug);

CREATE TABLE IF NOT EXISTS user_ssh_keys (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title VARCHAR(120) NOT NULL,
    key_type VARCHAR(40) NOT NULL,
    public_key TEXT NOT NULL,
    fingerprint VARCHAR(128) NOT NULL UNIQUE,
    last_used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_ssh_keys_user
    ON user_ssh_keys (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS branch_protection_rules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    repository_id UUID NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
    branch_pattern VARCHAR(120) NOT NULL,
    require_pr BOOLEAN NOT NULL DEFAULT FALSE,
    required_approvals INT NOT NULL DEFAULT 1
        CHECK (required_approvals >= 0 AND required_approvals <= 20),
    require_status_checks BOOLEAN NOT NULL DEFAULT FALSE,
    block_force_push BOOLEAN NOT NULL DEFAULT TRUE,
    block_deletion BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (repository_id, branch_pattern)
);

CREATE INDEX IF NOT EXISTS idx_branch_protection_rules_repo
    ON branch_protection_rules (repository_id, created_at ASC);
