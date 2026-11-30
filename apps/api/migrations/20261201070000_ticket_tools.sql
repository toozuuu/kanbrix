CREATE INDEX integration_events_ticket_history ON integration_events (workspace_id, issue_id, id DESC);

CREATE TABLE issue_time_estimates (
    issue_id UUID PRIMARY KEY REFERENCES issues(id) ON DELETE CASCADE,
    original_minutes INTEGER NOT NULL CHECK (original_minutes >= 0)
);

CREATE TABLE issue_time_entries (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    issue_id UUID NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
    user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    started_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    stopped_at TIMESTAMPTZ,
    CHECK (stopped_at >= started_at)
);

CREATE UNIQUE INDEX issue_time_one_active_per_user ON issue_time_entries (user_id)
    WHERE stopped_at IS NULL;
CREATE INDEX issue_time_entries_issue ON issue_time_entries (issue_id);

CREATE FUNCTION stop_archived_issue_timers() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE issue_time_entries
    SET stopped_at = GREATEST(started_at, clock_timestamp())
    WHERE issue_id = NEW.id AND stopped_at IS NULL;
    RETURN NEW;
END;
$$;

CREATE TRIGGER stop_archived_issue_timers AFTER UPDATE OF archived_at ON issues
    FOR EACH ROW WHEN (OLD.archived_at IS NULL AND NEW.archived_at IS NOT NULL)
    EXECUTE FUNCTION stop_archived_issue_timers();

CREATE FUNCTION stop_archived_project_timers() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE issue_time_entries entry
    SET stopped_at = GREATEST(entry.started_at, clock_timestamp())
    FROM issues issue
    WHERE issue.project_id = NEW.id AND entry.issue_id = issue.id AND entry.stopped_at IS NULL;
    RETURN NEW;
END;
$$;

CREATE TRIGGER stop_archived_project_timers AFTER UPDATE OF archived_at ON projects
    FOR EACH ROW WHEN (OLD.archived_at IS NULL AND NEW.archived_at IS NOT NULL)
    EXECUTE FUNCTION stop_archived_project_timers();
