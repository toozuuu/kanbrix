ALTER TABLE workspace_invitations
    ADD COLUMN claimed_by UUID REFERENCES users(id) ON DELETE SET NULL;
