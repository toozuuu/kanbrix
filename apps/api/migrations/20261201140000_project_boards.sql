CREATE TABLE IF NOT EXISTS project_boards (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name VARCHAR(120) NOT NULL,
    description TEXT,
    position DOUBLE PRECISION NOT NULL DEFAULT 1000,
    filter_params JSONB NOT NULL DEFAULT '{}'::jsonb,
    is_default BOOLEAN NOT NULL DEFAULT false,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_project_boards_project_position
    ON project_boards(project_id, position);

CREATE UNIQUE INDEX IF NOT EXISTS idx_project_boards_one_default
    ON project_boards(project_id)
    WHERE is_default;

INSERT INTO project_boards (project_id, name, position, filter_params, is_default)
SELECT p.id, 'Board', 1000, '{}'::jsonb, true
FROM projects p
WHERE NOT EXISTS (
    SELECT 1 FROM project_boards b WHERE b.project_id = p.id
);
