CREATE TABLE delivery_resolution_policies (
    issue_id UUID PRIMARY KEY REFERENCES issues(id) ON DELETE CASCADE,
    product VARCHAR(100) NOT NULL,
    release_line VARCHAR(64) NOT NULL,
    prior_status_id UUID REFERENCES issue_statuses(id) ON DELETE SET NULL,
    resolved_status_id UUID REFERENCES issue_statuses(id) ON DELETE SET NULL,
    changed_by UUID REFERENCES users(id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
