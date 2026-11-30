CREATE TABLE IF NOT EXISTS system_backup_settings (
    id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
    enabled BOOLEAN NOT NULL DEFAULT FALSE,
    interval_hours INTEGER NOT NULL DEFAULT 24
        CHECK (interval_hours IN (6, 12, 24, 168)),
    retention_count INTEGER NOT NULL DEFAULT 7
        CHECK (retention_count BETWEEN 1 AND 30),
    next_run_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_by UUID REFERENCES users(id) ON DELETE SET NULL
);

INSERT INTO system_backup_settings (id)
VALUES (TRUE)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS system_backups (
    id UUID PRIMARY KEY,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    finished_at TIMESTAMPTZ,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    trigger TEXT NOT NULL CHECK (trigger IN ('manual', 'scheduled')),
    status TEXT NOT NULL CHECK (status IN ('running', 'ready', 'failed')),
    filename TEXT,
    size_bytes BIGINT,
    error TEXT,
    storage_key TEXT
);

CREATE INDEX IF NOT EXISTS system_backups_created_at_idx
    ON system_backups (created_at DESC);
