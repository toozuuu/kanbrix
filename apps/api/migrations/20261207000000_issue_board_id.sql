-- Assign each issue to a project board so multiple boards within a project hold their own tickets.

ALTER TABLE issues
    ADD COLUMN IF NOT EXISTS board_id UUID REFERENCES project_boards(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_issues_project_board_status
    ON issues (project_id, board_id, status_id, position);

INSERT INTO project_boards (project_id, name, position, filter_params, is_default)
SELECT p.id, 'Board', 1000.0, '{}'::jsonb, true
FROM projects p
WHERE NOT EXISTS (
    SELECT 1 FROM project_boards b WHERE b.project_id = p.id
);

UPDATE issues i
SET board_id = (
    SELECT b.id
    FROM project_boards b
    WHERE b.project_id = i.project_id
    ORDER BY b.is_default DESC, b.position ASC, b.created_at ASC
    LIMIT 1
)
WHERE i.board_id IS NULL;
