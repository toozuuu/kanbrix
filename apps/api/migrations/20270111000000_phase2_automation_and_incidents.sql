-- Phase 2A: Multi-step automation workflow graph & per-step execution history
ALTER TABLE workspace_automation_rules
    ADD COLUMN IF NOT EXISTS steps JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE TABLE automation_step_executions (
    id BIGSERIAL PRIMARY KEY,
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    execution_id BIGINT REFERENCES automation_executions(id) ON DELETE CASCADE,
    rule_id UUID NOT NULL REFERENCES workspace_automation_rules(id) ON DELETE CASCADE,
    issue_id UUID REFERENCES issues(id) ON DELETE CASCADE,
    step_id VARCHAR(64) NOT NULL,
    step_kind VARCHAR(32) NOT NULL,
    status VARCHAR(24) NOT NULL CHECK (status IN ('pending', 'waiting_approval', 'succeeded', 'failed', 'skipped')),
    attempts INT NOT NULL DEFAULT 1,
    redacted_input JSONB NOT NULL DEFAULT '{}'::jsonb,
    message TEXT,
    approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
    approved_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_automation_step_exec_rule ON automation_step_executions(workspace_id, rule_id, created_at DESC);
