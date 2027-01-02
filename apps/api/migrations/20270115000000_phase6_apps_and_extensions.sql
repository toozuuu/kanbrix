-- Phase 6A: Declarative apps persisted server-evaluated calculated fields
ALTER TABLE workspace_app_records
    ADD COLUMN IF NOT EXISTS computed_fields JSONB NOT NULL DEFAULT '{}'::jsonb;

-- Phase 6B: Extension failure auditing & workspace-trusted Ed25519 signing keys
ALTER TABLE extension_activity
    ADD COLUMN IF NOT EXISTS status VARCHAR(24) NOT NULL DEFAULT 'succeeded',
    ADD COLUMN IF NOT EXISTS error_message TEXT;

CREATE TABLE workspace_extension_signing_keys (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    key_name VARCHAR(80) NOT NULL,
    public_key_hex VARCHAR(64) NOT NULL,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, public_key_hex)
);
