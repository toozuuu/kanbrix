CREATE FUNCTION notify_notification_recipient() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM pg_notify('kanbrix_notifications', COALESCE(NEW.recipient_id, OLD.recipient_id)::text);
    RETURN NULL;
END;
$$;

CREATE TRIGGER notify_notification_recipient
    AFTER INSERT OR UPDATE OF read_at OR DELETE ON notifications
    FOR EACH ROW EXECUTE FUNCTION notify_notification_recipient();

CREATE FUNCTION notify_board_issue_labels() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM pg_notify('kanbrix_board', project_id::text)
    FROM issues WHERE id = COALESCE(NEW.issue_id, OLD.issue_id);
    RETURN NULL;
END;
$$;

CREATE TRIGGER notify_board_issue_labels
    AFTER INSERT OR DELETE ON issue_labels
    FOR EACH ROW EXECUTE FUNCTION notify_board_issue_labels();

-- Match pending invitations to unambiguous accounts that existed when they were invited.
WITH accounts AS (
    SELECT lower(email) AS email, (array_agg(id))[1] AS id, min(created_at) AS created_at
    FROM users GROUP BY lower(email) HAVING count(*) = 1
), invitations AS (
    UPDATE workspace_invitations AS i SET claimed_by = u.id
    FROM accounts AS u
    WHERE lower(i.email) = u.email AND u.created_at <= i.created_at
      AND i.claimed_by IS NULL AND i.accepted_at IS NULL AND i.declined_at IS NULL
      AND i.expires_at > NOW()
      AND NOT EXISTS (
          SELECT 1 FROM workspace_members
          WHERE workspace_id = i.workspace_id AND user_id = u.id
      )
    RETURNING i.id, i.workspace_id, i.claimed_by, i.role
)
INSERT INTO notifications (recipient_id, type, payload)
SELECT i.claimed_by, 'workspace.invitation', jsonb_build_object(
    'invitation_id', i.id, 'workspace_id', i.workspace_id,
    'workspace_name', w.name, 'role', i.role,
    'message', format('You were invited to join %s as %s.', w.name, i.role)
)
FROM invitations i JOIN workspaces w ON w.id = i.workspace_id
WHERE NOT EXISTS (
    SELECT 1 FROM notifications n WHERE n.recipient_id = i.claimed_by
      AND n.type = 'workspace.invitation' AND n.payload->>'invitation_id' = i.id::text
);
