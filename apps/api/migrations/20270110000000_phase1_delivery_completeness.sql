-- Phase 1B: Automatic CI concurrency limit & durable trigger outbox
ALTER TABLE ci_auto_workflows
    ADD COLUMN IF NOT EXISTS max_concurrent_runs INT NOT NULL DEFAULT 1
    CHECK (max_concurrent_runs BETWEEN 1 AND 20);

CREATE TABLE ci_trigger_events (
    id BIGSERIAL PRIMARY KEY,
    repository_id UUID NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
    event_key VARCHAR(255) NOT NULL,
    event_type VARCHAR(40) NOT NULL,
    git_ref VARCHAR(255) NOT NULL,
    old_sha VARCHAR(64) NOT NULL DEFAULT '',
    commit_sha VARCHAR(64) NOT NULL,
    status VARCHAR(24) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processed', 'failed')),
    attempts INT NOT NULL DEFAULT 0,
    last_error TEXT,
    available_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    processed_at TIMESTAMPTZ,
    UNIQUE (repository_id, event_key)
);
CREATE INDEX ci_trigger_events_pending ON ci_trigger_events(status, available_at, id);

-- Phase 1C: Immutable delivery event log & multi-installation resolution policy
CREATE TABLE issue_delivery_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    issue_id UUID NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
    event_kind VARCHAR(40) NOT NULL,
    environment VARCHAR(64) NOT NULL DEFAULT '',
    label VARCHAR(240) NOT NULL,
    status VARCHAR(32) NOT NULL,
    commit_sha VARCHAR(64) NOT NULL DEFAULT '',
    actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
    actor_label VARCHAR(120),
    evidence_url VARCHAR(500),
    is_public BOOLEAN NOT NULL DEFAULT FALSE,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_issue_delivery_events_issue ON issue_delivery_events(issue_id, occurred_at DESC);

ALTER TABLE delivery_resolution_policies
    ADD COLUMN IF NOT EXISTS require_all_installations BOOLEAN NOT NULL DEFAULT FALSE;

-- Phase 1D: Customer notification preferences & approved customer notification outbox
CREATE TABLE customer_notification_preferences (
    organization_id UUID NOT NULL REFERENCES customer_organizations(id) ON DELETE CASCADE,
    channel VARCHAR(32) NOT NULL DEFAULT 'email',
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    notify_on_fix_available BOOLEAN NOT NULL DEFAULT TRUE,
    notify_on_verified_fixed BOOLEAN NOT NULL DEFAULT TRUE,
    notify_on_rollback BOOLEAN NOT NULL DEFAULT TRUE,
    recipient_email VARCHAR(255),
    updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (organization_id, channel)
);

CREATE TABLE customer_notifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    issue_id UUID NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
    organization_id UUID NOT NULL REFERENCES customer_organizations(id) ON DELETE CASCADE,
    operation_id UUID NOT NULL,
    channel VARCHAR(32) NOT NULL DEFAULT 'email',
    recipient VARCHAR(255) NOT NULL,
    subject VARCHAR(240) NOT NULL,
    body TEXT NOT NULL,
    status VARCHAR(24) NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'suppressed', 'failed')),
    attempts INT NOT NULL DEFAULT 0,
    last_error TEXT,
    approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
    sent_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, operation_id)
);
CREATE INDEX idx_customer_notifications_issue ON customer_notifications(issue_id, created_at DESC);
