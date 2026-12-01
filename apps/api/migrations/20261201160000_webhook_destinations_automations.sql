-- UI-managed outbound webhook destinations and a small automation rules engine.
-- Env KANBRIX_WEBHOOK_DESTINATIONS remains supported as a fallback.

CREATE TABLE workspace_webhook_destinations (
    id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
    workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name text NOT NULL CHECK (length(name) BETWEEN 1 AND 64),
    url text NOT NULL CHECK (length(url) <= 2048),
    bearer_token text,
    enabled boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, name)
);

CREATE TABLE workspace_automation_rules (
    id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
    workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
    enabled boolean NOT NULL DEFAULT true,
    trigger text NOT NULL CHECK (trigger IN ('issue.created', 'issue.status_changed')),
    action_type text NOT NULL CHECK (action_type IN ('webhook', 'set_status')),
    action_config jsonb NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX workspace_automation_rules_lookup
    ON workspace_automation_rules (workspace_id, trigger) WHERE enabled;

-- Outbound events fan out to every enabled DB destination too; track which
-- destinations already received an event so retries never duplicate deliveries.
ALTER TABLE integration_events ADD COLUMN delivered_to text[] NOT NULL DEFAULT '{}';
DROP INDEX integration_pending;
CREATE INDEX integration_pending ON integration_events (next_attempt, id)
    WHERE NOT delivered AND attempts < 5;

-- Queue of issue changes awaiting automation evaluation (processed by the API worker).
CREATE TABLE automation_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    issue_id uuid NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
    trigger text NOT NULL,
    from_status_id uuid,
    to_status_id uuid,
    depth integer NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION queue_automation_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ws uuid; ev text; prev_status uuid; cur_depth integer;
BEGIN
    IF TG_OP = 'INSERT' THEN
        ev := 'issue.created';
    ELSIF OLD.status_id IS DISTINCT FROM NEW.status_id THEN
        ev := 'issue.status_changed';
        prev_status := OLD.status_id;
    ELSE
        RETURN NEW;
    END IF;
    SELECT workspace_id INTO ws FROM projects WHERE id = NEW.project_id;
    IF NOT EXISTS (
        SELECT 1 FROM workspace_automation_rules
        WHERE workspace_id = ws AND enabled AND trigger = ev
    ) THEN
        RETURN NEW;
    END IF;
    -- Status moves made by automations carry an increasing depth so rules cannot loop forever.
    cur_depth := COALESCE(NULLIF(current_setting('kanbrix.automation_depth', true), ''), '0')::integer;
    INSERT INTO automation_events(workspace_id, issue_id, trigger, from_status_id, to_status_id, depth)
    VALUES (ws, NEW.id, ev, prev_status, NEW.status_id, cur_depth);
    RETURN NEW;
END;
$$;
CREATE TRIGGER queue_automation_event AFTER INSERT OR UPDATE OF status_id ON issues
    FOR EACH ROW EXECUTE FUNCTION queue_automation_event();
