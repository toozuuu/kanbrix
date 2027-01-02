-- Phase 3A: Workspace-persisted AI governance (daily budget, allowed roles, retention)
ALTER TABLE workspace_ai_bot_settings
    ADD COLUMN IF NOT EXISTS daily_request_budget INT NOT NULL DEFAULT 200
        CHECK (daily_request_budget BETWEEN 1 AND 100000),
    ADD COLUMN IF NOT EXISTS allowed_roles TEXT[] NOT NULL DEFAULT ARRAY['Owner', 'Admin', 'Member']::text[],
    ADD COLUMN IF NOT EXISTS retention_days INT NOT NULL DEFAULT 90
        CHECK (retention_days BETWEEN 1 AND 3650);

-- Phase 3B: Proposal citation warnings & specialist apply target tracking
ALTER TABLE assistant_proposals
    ADD COLUMN IF NOT EXISTS citation_warnings JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS applied_target_type VARCHAR(32),
    ADD COLUMN IF NOT EXISTS applied_target_id UUID;

-- Phase 3C: Forecast snapshots for delta tracking over time
CREATE TABLE forecast_snapshots (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    open_count INT NOT NULL,
    p50_sprints INT,
    p80_sprints INT,
    median_throughput DOUBLE PRECISION,
    risk_factors JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_forecast_snapshots_proj ON forecast_snapshots(project_id, created_at DESC);
