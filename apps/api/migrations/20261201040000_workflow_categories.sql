-- Custom workflow category names (mapped to report/color buckets) + live board notify on status insert/delete.

ALTER TABLE issue_statuses
    ALTER COLUMN category TYPE VARCHAR(64);

CREATE OR REPLACE FUNCTION workflow_category_bucket(p_project_id uuid, p_category text)
RETURNS text
LANGUAGE sql
STABLE
AS $$
  SELECT COALESCE(
    (
      SELECT elem->>'bucket'
      FROM projects p
      JOIN LATERAL (
        SELECT configuration
        FROM configuration_revisions
        WHERE workspace_id = p.workspace_id
        ORDER BY revision DESC
        LIMIT 1
      ) cfg ON true
      CROSS JOIN LATERAL jsonb_array_elements(
        CASE
          WHEN jsonb_typeof(cfg.configuration->'categories') = 'array'
            THEN cfg.configuration->'categories'
          ELSE '[]'::jsonb
        END
      ) AS elem
      WHERE p.id = p_project_id
        AND elem->>'name' = p_category
        AND elem->>'bucket' IN ('Backlog', 'Todo', 'InProgress', 'InReview', 'Done')
      LIMIT 1
    ),
    CASE
      WHEN p_category IN ('Backlog', 'Todo', 'InProgress', 'InReview', 'Done') THEN p_category
      ELSE 'Todo'
    END
  );
$$;

CREATE OR REPLACE FUNCTION observe_issue() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM pg_notify('kanbrix_board', NEW.project_id::text);
    IF TG_OP = 'INSERT'
       OR (NEW.sprint_id, NEW.status_id, NEW.archived_at)
          IS DISTINCT FROM (OLD.sprint_id, OLD.status_id, OLD.archived_at)
    THEN
        INSERT INTO issue_history(project_id, issue_id, sprint_id, category, archived)
        SELECT NEW.project_id,
               NEW.id,
               NEW.sprint_id,
               workflow_category_bucket(NEW.project_id, s.category),
               NEW.archived_at IS NOT NULL
        FROM issue_statuses s
        WHERE s.id = NEW.status_id;
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION observe_workflow() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    project uuid;
    next_category text;
    prev_category text;
BEGIN
    project := COALESCE(NEW.project_id, OLD.project_id);
    PERFORM pg_notify('kanbrix_board', project::text);

    IF TG_OP = 'UPDATE' THEN
        next_category := workflow_category_bucket(project, NEW.category);
        prev_category := workflow_category_bucket(project, OLD.category);
        IF next_category IS DISTINCT FROM prev_category THEN
            INSERT INTO issue_history(project_id, issue_id, sprint_id, category, archived)
            SELECT i.project_id,
                   i.id,
                   i.sprint_id,
                   next_category,
                   i.archived_at IS NOT NULL
            FROM issues i
            WHERE i.status_id = NEW.id;
        END IF;
    END IF;

    RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS observe_workflow ON issue_statuses;
CREATE TRIGGER observe_workflow
    AFTER INSERT OR UPDATE OR DELETE ON issue_statuses
    FOR EACH ROW
    EXECUTE FUNCTION observe_workflow();
