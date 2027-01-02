-- Automatic offline-sync tombstone recording on issue archive/delete, doc delete, and attachment delete.
-- Guarded with EXISTS(projects) so cascading project/workspace deletes never trigger FK violations.
CREATE OR REPLACE FUNCTION record_issue_sync_tombstone() RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF EXISTS (SELECT 1 FROM projects WHERE id = OLD.project_id) THEN
            INSERT INTO project_sync_tombstones (project_id, entity_type, entity_id)
            VALUES (OLD.project_id, 'issue', OLD.id);
        END IF;
        RETURN OLD;
    ELSIF TG_OP = 'UPDATE' AND OLD.archived_at IS NULL AND NEW.archived_at IS NOT NULL THEN
        INSERT INTO project_sync_tombstones (project_id, entity_type, entity_id)
        VALUES (NEW.project_id, 'issue', NEW.id);
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_issues_sync_tombstone ON issues;
CREATE TRIGGER trg_issues_sync_tombstone
    AFTER DELETE OR UPDATE OF archived_at ON issues
    FOR EACH ROW EXECUTE FUNCTION record_issue_sync_tombstone();

CREATE OR REPLACE FUNCTION record_doc_sync_tombstone() RETURNS TRIGGER AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM projects WHERE id = OLD.project_id) THEN
        INSERT INTO project_sync_tombstones (project_id, entity_type, entity_id)
        VALUES (OLD.project_id, 'doc', OLD.id);
    END IF;
    RETURN OLD;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_docs_sync_tombstone ON project_docs;
CREATE TRIGGER trg_docs_sync_tombstone
    AFTER DELETE ON project_docs
    FOR EACH ROW EXECUTE FUNCTION record_doc_sync_tombstone();

CREATE OR REPLACE FUNCTION record_attachment_sync_tombstone() RETURNS TRIGGER AS $$
DECLARE
    proj UUID;
BEGIN
    SELECT i.project_id INTO proj
    FROM issues i
    JOIN projects p ON p.id = i.project_id
    WHERE i.id = OLD.issue_id;
    IF proj IS NOT NULL THEN
        INSERT INTO project_sync_tombstones (project_id, entity_type, entity_id)
        VALUES (proj, 'attachment', OLD.id);
    END IF;
    RETURN OLD;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_attachments_sync_tombstone ON attachments;
CREATE TRIGGER trg_attachments_sync_tombstone
    AFTER DELETE ON attachments
    FOR EACH ROW EXECUTE FUNCTION record_attachment_sync_tombstone();

-- Retry scheduling indexes for background delivery workers
ALTER TABLE customer_notifications
    ADD COLUMN IF NOT EXISTS next_retry_at TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_customer_notifications_retry
    ON customer_notifications(status, next_retry_at)
    WHERE status = 'failed';

CREATE INDEX IF NOT EXISTS idx_exchange_deliveries_retry
    ON exchange_deliveries(status, next_retry_at)
    WHERE status = 'failed';
