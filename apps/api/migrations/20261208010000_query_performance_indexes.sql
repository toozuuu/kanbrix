-- Additional composite/partial indexes for active workspace projects and private project visibility checks.

CREATE INDEX IF NOT EXISTS idx_projects_workspace_active
    ON projects(workspace_id, created_at ASC)
    WHERE archived_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_project_members_user_project
    ON project_members(user_id, project_id);
