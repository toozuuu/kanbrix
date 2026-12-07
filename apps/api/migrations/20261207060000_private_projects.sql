-- Optional private projects visible only to workspace Owners/Admins and explicit project members.

ALTER TABLE projects
    ADD COLUMN IF NOT EXISTS is_private BOOLEAN NOT NULL DEFAULT FALSE;
