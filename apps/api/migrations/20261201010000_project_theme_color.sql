ALTER TABLE projects
    ADD COLUMN IF NOT EXISTS theme_color VARCHAR(7);

COMMENT ON COLUMN projects.theme_color IS 'Optional #RRGGBB accent for this project; overrides workspace branding when set.';
