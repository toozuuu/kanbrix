CREATE TABLE workspace_app_versions (
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    slug VARCHAR(64) NOT NULL,
    revision INT NOT NULL,
    definition JSONB NOT NULL,
    actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id,slug,revision)
);
CREATE TABLE workspace_app_records (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    slug VARCHAR(64) NOT NULL,
    revision INT NOT NULL,
    creator_id UUID REFERENCES users(id) ON DELETE SET NULL,
    reviewer_id UUID REFERENCES users(id) ON DELETE SET NULL,
    fields JSONB NOT NULL,
    state VARCHAR(20) NOT NULL DEFAULT 'submitted',
    asset_id UUID REFERENCES assets(id) ON DELETE SET NULL,
    operation_id UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE(workspace_id,operation_id)
);
CREATE INDEX app_records_schema ON workspace_app_records(workspace_id,slug,revision);
CREATE TABLE workspace_extensions (
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    slug VARCHAR(64) NOT NULL,
    manifest JSONB NOT NULL,
    previous JSONB,
    enabled BOOLEAN NOT NULL DEFAULT false,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id,slug)
);
CREATE TABLE exchange_channels (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    issue_id UUID NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
    signing_key BYTEA NOT NULL,
    public_key VARCHAR(64) NOT NULL,
    peer_key VARCHAR(64),
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE(workspace_id,public_key)
);
CREATE TABLE exchange_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    channel_id UUID NOT NULL REFERENCES exchange_channels(id) ON DELETE CASCADE,
    incoming BOOLEAN NOT NULL,
    sequence_number INT NOT NULL,
    payload TEXT NOT NULL,
    signature TEXT NOT NULL,
    actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE(channel_id,incoming,sequence_number)
);
