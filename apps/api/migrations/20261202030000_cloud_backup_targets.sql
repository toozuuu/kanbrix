ALTER TABLE system_backup_settings
    ADD COLUMN IF NOT EXISTS cloud_provider TEXT NOT NULL DEFAULT 'none',
    ADD COLUMN IF NOT EXISTS cloud_folder TEXT NOT NULL DEFAULT 'Kanbrix Backups',
    ADD COLUMN IF NOT EXISTS cloud_access_token TEXT;

ALTER TABLE system_backups
    ADD COLUMN IF NOT EXISTS cloud_provider TEXT,
    ADD COLUMN IF NOT EXISTS cloud_status TEXT,
    ADD COLUMN IF NOT EXISTS cloud_remote_id TEXT,
    ADD COLUMN IF NOT EXISTS cloud_web_url TEXT,
    ADD COLUMN IF NOT EXISTS cloud_error TEXT;
