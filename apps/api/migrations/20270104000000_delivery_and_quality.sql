-- Historical installation evidence is never overwritten by a rollback.
CREATE TABLE installation_reports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    issue_id UUID NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
    organization_id UUID NOT NULL REFERENCES customer_organizations(id) ON DELETE CASCADE,
    operation_id UUID NOT NULL,
    actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
    product VARCHAR(100) NOT NULL,
    environment VARCHAR(64) NOT NULL,
    release_line VARCHAR(64) NOT NULL,
    installed VARCHAR(100) NOT NULL,
    fixed_version VARCHAR(100) NOT NULL,
    outcome VARCHAR(32) NOT NULL,
    source VARCHAR(24) NOT NULL,
    observed_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    published BOOLEAN NOT NULL DEFAULT FALSE,
    UNIQUE(issue_id,operation_id)
);
CREATE INDEX installation_reports_history ON installation_reports(issue_id,observed_at DESC);
CREATE TABLE issue_match_decisions (
    issue_id UUID NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
    candidate_id UUID NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
    actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
    decision VARCHAR(20) NOT NULL CHECK(decision IN ('grouped','dismissed')),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY(issue_id,candidate_id),
    CHECK(issue_id < candidate_id)
);
CREATE TABLE requirement_cases (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    issue_id UUID NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
    suite VARCHAR(100) NOT NULL,
    title VARCHAR(240) NOT NULL,
    expected TEXT NOT NULL,
    author_id UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE(issue_id,suite,title)
);
CREATE TABLE case_results (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    case_id UUID NOT NULL REFERENCES requirement_cases(id) ON DELETE CASCADE,
    operation_id UUID NOT NULL,
    actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
    build VARCHAR(128) NOT NULL,
    outcome VARCHAR(12) NOT NULL CHECK(outcome IN ('passed','failed','skipped')),
    notes TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE(case_id,operation_id)
);
CREATE INDEX case_results_history ON case_results(case_id,created_at DESC);
CREATE TABLE automation_versions (
    id BIGSERIAL PRIMARY KEY,
    rule_id UUID NOT NULL REFERENCES workspace_automation_rules(id) ON DELETE CASCADE,
    actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
    definition JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX automation_version_history ON automation_versions(rule_id,id);
ALTER TABLE automation_events ADD COLUMN available_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE automation_events ADD COLUMN deferred_rule UUID REFERENCES workspace_automation_rules(id) ON DELETE CASCADE;
ALTER TABLE automation_events ADD COLUMN deferred_version BIGINT REFERENCES automation_versions(id) ON DELETE CASCADE;
CREATE INDEX automation_due ON automation_events(available_at,id);
