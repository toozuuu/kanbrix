-- Keep status and manual pause changes on a single timeline so overlapping
-- pauses are counted only once. Existing aggregate pause time is preserved.
CREATE TABLE sla_clock_events (
    issue_id uuid NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
    changed_at timestamptz NOT NULL,
    status_name text NOT NULL,
    manually_paused boolean NOT NULL,
    PRIMARY KEY (issue_id, changed_at)
);
ALTER TABLE issues ADD COLUMN sla_legacy_pause_seconds bigint NOT NULL DEFAULT 0;
UPDATE issues SET sla_legacy_pause_seconds = sla_paused_seconds WHERE sla_paused_seconds > 0;
INSERT INTO sla_clock_events
SELECT i.id, i.created_at, s.name, false FROM issues i JOIN issue_statuses s ON s.id=i.status_id;
INSERT INTO sla_clock_events
SELECT i.id, i.sla_paused_at, s.name, true FROM issues i JOIN issue_statuses s ON s.id=i.status_id
WHERE i.sla_paused_at IS NOT NULL
ON CONFLICT (issue_id,changed_at) DO UPDATE SET manually_paused=true;

CREATE FUNCTION note_sla_clock_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP='UPDATE' AND NEW.status_id=OLD.status_id AND NEW.sla_paused_at IS NOT DISTINCT FROM OLD.sla_paused_at THEN
        RETURN NEW;
    END IF;
    INSERT INTO sla_clock_events
    SELECT NEW.id, CASE WHEN TG_OP='INSERT' THEN NEW.created_at ELSE clock_timestamp() END,
           s.name, NEW.sla_paused_at IS NOT NULL FROM issue_statuses s WHERE s.id=NEW.status_id
    ON CONFLICT (issue_id,changed_at) DO UPDATE SET status_name=excluded.status_name, manually_paused=excluded.manually_paused;
    RETURN NEW;
END $$;
CREATE TRIGGER track_sla_clock AFTER INSERT OR UPDATE OF status_id,sla_paused_at ON issues
FOR EACH ROW EXECUTE FUNCTION note_sla_clock_change();

-- Intersect active intervals with local working hours before measuring UTC seconds.
CREATE FUNCTION sla_work_seconds(ticket uuid, cutoff timestamptz, pauses jsonb, cal sla_calendars)
RETURNS bigint LANGUAGE sql STABLE AS $$
WITH events AS (
    SELECT changed_at AS a, lead(changed_at,1,cutoff) OVER (ORDER BY changed_at) AS b,
           status_name, manually_paused
    FROM sla_clock_events WHERE issue_id=ticket AND changed_at < cutoff
), active AS (
    SELECT a,b FROM events WHERE NOT manually_paused AND NOT EXISTS (
        SELECT FROM jsonb_array_elements_text(pauses) AS p WHERE lower(p)=lower(status_name)
    )
), segments AS (
    SELECT a,b FROM active WHERE cal.id IS NULL
    UNION ALL
    SELECT greatest(a,(d+make_interval(hours=>cal.start_hour)) AT TIME ZONE cal.timezone),
           least(b,(d+make_interval(hours=>cal.end_hour)) AT TIME ZONE cal.timezone)
    FROM active CROSS JOIN LATERAL generate_series(
        (a AT TIME ZONE cal.timezone)::date::timestamp,
        (b AT TIME ZONE cal.timezone)::date::timestamp, interval '1 day') AS d
    WHERE cal.id IS NOT NULL
      AND (CASE WHEN cal.work_days='[]'::jsonb THEN '[1,2,3,4,5]'::jsonb ELSE cal.work_days END)
          @> to_jsonb(extract(isodow from d)::int)
      AND NOT (cal.holidays ? to_char(d,'YYYY-MM-DD'))
)
SELECT floor(coalesce(sum(extract(epoch from b-a)) FILTER (WHERE b>a),0))::bigint FROM segments
$$;

ALTER TABLE workspaces ADD COLUMN asset_counter bigint NOT NULL DEFAULT 0;
CREATE INDEX inbound_message_lookup ON email_thread_messages(message_id,issue_id) WHERE direction='inbound';
-- Repair stale approval flags left by older builds.
UPDATE change_requests c SET cab_approved=false WHERE EXISTS (
    SELECT FROM issue_approvals a WHERE a.issue_id=c.issue_id AND a.status='declined'
);

