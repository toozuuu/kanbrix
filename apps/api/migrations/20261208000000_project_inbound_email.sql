-- Inbound Email-to-Ticket webhook support per project.

ALTER TABLE projects
    ADD COLUMN IF NOT EXISTS inbound_email_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS inbound_email_token VARCHAR(64);

CREATE UNIQUE INDEX IF NOT EXISTS idx_projects_inbound_email_token
    ON projects(inbound_email_token)
    WHERE inbound_email_token IS NOT NULL;
