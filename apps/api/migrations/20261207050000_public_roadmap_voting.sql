-- Public customer-facing project roadmap and feature upvoting portal.

ALTER TABLE projects
    ADD COLUMN IF NOT EXISTS roadmap_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS roadmap_slug VARCHAR(120),
    ADD COLUMN IF NOT EXISTS roadmap_title VARCHAR(200),
    ADD COLUMN IF NOT EXISTS roadmap_description TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_projects_roadmap_slug
    ON projects(roadmap_slug)
    WHERE roadmap_slug IS NOT NULL;

CREATE TABLE IF NOT EXISTS issue_public_votes (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    issue_id UUID NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    voter_key VARCHAR(128) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (issue_id, voter_key)
);

CREATE INDEX IF NOT EXISTS idx_issue_public_votes_project
    ON issue_public_votes(project_id, issue_id);
