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
