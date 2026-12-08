-- Kanbrix Forge+ Phase 5: Built-In Package & OCI Container Registry

CREATE TABLE IF NOT EXISTS registry_packages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    project_id UUID REFERENCES projects(id) ON DELETE SET NULL,
    ecosystem VARCHAR(20) NOT NULL
        CHECK (ecosystem IN ('oci', 'npm', 'cargo', 'pypi', 'generic')),
    name VARCHAR(200) NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    visibility VARCHAR(20) NOT NULL DEFAULT 'workspace'
        CHECK (visibility IN ('private', 'workspace', 'public')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (workspace_id, ecosystem, name)
);

CREATE INDEX IF NOT EXISTS idx_registry_packages_workspace
    ON registry_packages (workspace_id, ecosystem, updated_at DESC);

CREATE TABLE IF NOT EXISTS registry_package_versions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    package_id UUID NOT NULL REFERENCES registry_packages(id) ON DELETE CASCADE,
    version VARCHAR(120) NOT NULL,
    filename VARCHAR(255) NOT NULL,
    content_type VARCHAR(160) NOT NULL DEFAULT 'application/octet-stream',
    digest_sha256 VARCHAR(128) NOT NULL,
    size_bytes BIGINT NOT NULL DEFAULT 0,
    storage_key TEXT NOT NULL,
    metadata JSONB NOT NULL DEFAULT '{}'::JSONB,
    download_count BIGINT NOT NULL DEFAULT 0,
    uploaded_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (package_id, version, filename)
);

CREATE INDEX IF NOT EXISTS idx_registry_versions_package
    ON registry_package_versions (package_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_registry_versions_digest
    ON registry_package_versions (digest_sha256);
