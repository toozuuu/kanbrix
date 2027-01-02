-- Phase 4A: Shared cross-project releases & collaborative planning scenarios
CREATE TABLE workspace_shared_releases (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name VARCHAR(120) NOT NULL,
    target_date DATE,
    status VARCHAR(24) NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'in_progress', 'released', 'cancelled')),
    project_ids UUID[] NOT NULL DEFAULT '{}'::uuid[],
    notes TEXT NOT NULL DEFAULT '',
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_shared_releases_ws ON workspace_shared_releases(workspace_id, target_date);

CREATE TABLE planning_scenarios (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name VARCHAR(120) NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    changes_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    revision INT NOT NULL DEFAULT 1,
    status VARCHAR(24) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'applied', 'archived')),
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_planning_scenarios_ws ON planning_scenarios(workspace_id, updated_at DESC);

-- Phase 4B: Versioned QA test plans & runner provenance on case results
ALTER TABLE case_results
    ADD COLUMN IF NOT EXISTS runner_id UUID REFERENCES ci_runners(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS ci_run_id UUID REFERENCES ci_workflow_runs(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS provenance VARCHAR(32) NOT NULL DEFAULT 'manual';

CREATE TABLE qa_test_plans (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name VARCHAR(160) NOT NULL,
    target_build VARCHAR(128) NOT NULL DEFAULT '',
    status VARCHAR(24) NOT NULL DEFAULT 'active' CHECK (status IN ('draft', 'active', 'completed', 'archived')),
    revision INT NOT NULL DEFAULT 1,
    case_ids UUID[] NOT NULL DEFAULT '{}'::uuid[],
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_qa_test_plans_proj ON qa_test_plans(project_id, updated_at DESC);

-- Phase 4C: Team calendars, explicit currencies & exchange rates, project budgets, immutable corrections
ALTER TABLE workspace_allocations DROP CONSTRAINT IF EXISTS workspace_allocations_percent_check;
ALTER TABLE workspace_allocations
    ADD CONSTRAINT workspace_allocations_percent_check CHECK (percent BETWEEN -100 AND 100 AND percent <> 0);
ALTER TABLE workspace_allocations
    ADD COLUMN IF NOT EXISTS currency VARCHAR(3) NOT NULL DEFAULT 'USD',
    ADD COLUMN IF NOT EXISTS correction_of UUID REFERENCES workspace_allocations(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS note VARCHAR(500) NOT NULL DEFAULT '';

CREATE TABLE workspace_work_calendars (
    workspace_id UUID PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
    name VARCHAR(80) NOT NULL DEFAULT 'Standard',
    timezone VARCHAR(64) NOT NULL DEFAULT 'UTC',
    work_days INT[] NOT NULL DEFAULT ARRAY[1, 2, 3, 4, 5]::int[],
    hours_per_day INT NOT NULL DEFAULT 8 CHECK (hours_per_day BETWEEN 1 AND 24),
    holidays TEXT[] NOT NULL DEFAULT '{}'::text[],
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE workspace_exchange_rates (
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    from_currency VARCHAR(3) NOT NULL,
    to_currency VARCHAR(3) NOT NULL,
    rate DOUBLE PRECISION NOT NULL CHECK (rate > 0),
    effective_date DATE NOT NULL DEFAULT CURRENT_DATE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, from_currency, to_currency)
);

CREATE TABLE project_budgets (
    project_id UUID PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    currency VARCHAR(3) NOT NULL DEFAULT 'USD',
    budget_cents BIGINT NOT NULL CHECK (budget_cents >= 0),
    alert_threshold_pct INT NOT NULL DEFAULT 80 CHECK (alert_threshold_pct BETWEEN 1 AND 100),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
