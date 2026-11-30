ALTER TABLE workspace_invitations
    ADD COLUMN IF NOT EXISTS declined_at TIMESTAMPTZ;

DROP INDEX IF EXISTS idx_workspace_invitations_pending_email;

CREATE UNIQUE INDEX idx_workspace_invitations_pending_email
    ON workspace_invitations (workspace_id, email)
    WHERE accepted_at IS NULL AND declined_at IS NULL;

COMMENT ON COLUMN workspace_invitations.declined_at IS 'When the invitee declined; pending invites have accepted_at and declined_at null.';
