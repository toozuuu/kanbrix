SELECT i.id, p.project_key || '-' || i.issue_number AS identifier,
       i.title, i.priority, s.name AS status_name, i.first_response_at,
       r.name AS rule_name, r.resolution_minutes, r.first_response_minutes, r.escalation_percent,
       (i.sla_paused_at IS NOT NULL OR EXISTS (
           SELECT FROM jsonb_array_elements_text(r.pause_status_names) n WHERE lower(n)=lower(s.name)
       )) AS paused,
       greatest(0, sla_work_seconds(i.id,now(),r.pause_status_names,c)-i.sla_legacy_pause_seconds) AS elapsed_seconds,
       greatest(0, sla_work_seconds(i.id,coalesce(i.first_response_at,now()),r.pause_status_names,c)-i.sla_legacy_pause_seconds) AS response_seconds
FROM issues i
JOIN projects p ON p.id=i.project_id
JOIN issue_statuses s ON s.id=i.status_id
LEFT JOIN customer_organizations org ON org.id=i.customer_org_id
JOIN LATERAL (
    SELECT * FROM sla_rules r
    WHERE r.project_id=i.project_id AND r.enabled
      AND (r.match_priority IS NULL OR lower(r.match_priority)=lower(i.priority))
      AND (r.match_request_type_id IS NULL OR r.match_request_type_id=i.request_type_id)
      AND (r.match_sla_tier IS NULL OR lower(r.match_sla_tier)=lower(org.sla_tier))
    ORDER BY ((r.match_priority IS NOT NULL)::int*2 + (r.match_request_type_id IS NOT NULL)::int*4
            + (r.match_sla_tier IS NOT NULL)::int*3) DESC, r.created_at DESC
    LIMIT 1
) r ON true
LEFT JOIN sla_calendars c ON c.project_id=i.project_id AND c.id=coalesce(r.calendar_id,(
    SELECT id FROM sla_calendars WHERE project_id=i.project_id AND is_default ORDER BY created_at LIMIT 1
))
WHERE i.project_id=$1 AND i.archived_at IS NULL AND s.category <> 'Done'
ORDER BY i.created_at
LIMIT 200
