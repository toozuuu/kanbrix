ALTER TABLE workspaces
    ADD COLUMN IF NOT EXISTS avatar_url TEXT;

COMMENT ON COLUMN workspaces.avatar_url IS 'Optional workspace avatar served from /api/v1/workspaces/{id}/avatar/file';
