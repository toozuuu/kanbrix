-- Phase 5A: Richer whiteboard elements, version snapshots & presence
ALTER TABLE project_board_notes
    ADD COLUMN IF NOT EXISTS kind VARCHAR(24) NOT NULL DEFAULT 'sticky'
        CHECK (kind IN ('sticky', 'shape', 'frame', 'connector')),
    ADD COLUMN IF NOT EXISTS width INT NOT NULL DEFAULT 192
        CHECK (width BETWEEN 40 AND 2000),
    ADD COLUMN IF NOT EXISTS height INT NOT NULL DEFAULT 144
        CHECK (height BETWEEN 40 AND 2000),
    ADD COLUMN IF NOT EXISTS meta JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE TABLE whiteboard_snapshots (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name VARCHAR(120) NOT NULL,
    nodes_json JSONB NOT NULL,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_whiteboard_snapshots_proj ON whiteboard_snapshots(project_id, created_at DESC);

CREATE TABLE whiteboard_presence (
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    cursor_x INT NOT NULL DEFAULT 0,
    cursor_y INT NOT NULL DEFAULT 0,
    seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (project_id, user_id)
);

-- Phase 5B: Partner exchange mappings, automatic delivery outbox & receipts
ALTER TABLE exchange_channels
    ADD COLUMN IF NOT EXISTS field_mapping JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS peer_endpoint VARCHAR(500);

CREATE TABLE exchange_deliveries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    channel_id UUID NOT NULL REFERENCES exchange_channels(id) ON DELETE CASCADE,
    message_id UUID NOT NULL REFERENCES exchange_messages(id) ON DELETE CASCADE,
    target_url VARCHAR(500) NOT NULL,
    status VARCHAR(24) NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'delivered', 'failed')),
    attempts INT NOT NULL DEFAULT 0,
    http_status INT,
    last_error TEXT,
    next_retry_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    delivered_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (message_id)
);
CREATE INDEX idx_exchange_deliveries_channel ON exchange_deliveries(channel_id, created_at DESC);

-- Phase 5C: Incremental offline sync tombstones
CREATE TABLE project_sync_tombstones (
    id BIGSERIAL PRIMARY KEY,
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    entity_type VARCHAR(24) NOT NULL CHECK (entity_type IN ('issue', 'doc', 'attachment')),
    entity_id UUID NOT NULL,
    deleted_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_project_sync_tombstones_proj ON project_sync_tombstones(project_id, deleted_at);
