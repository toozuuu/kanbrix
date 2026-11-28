ALTER TABLE integration_settings
    ADD COLUMN jira_allowed_origins text[] NOT NULL DEFAULT '{}';
