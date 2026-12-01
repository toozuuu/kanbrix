ALTER TABLE issues ADD COLUMN external_source TEXT
    CHECK (external_source IS NULL OR octet_length(external_source) BETWEEN 1 AND 1024);

DROP INDEX idx_issues_project_external_id;

CREATE UNIQUE INDEX idx_issues_project_external_id
    ON issues (project_id, external_id, (COALESCE(external_source, '')))
    WHERE external_id IS NOT NULL;
