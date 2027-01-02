import { useQuery } from "@tanstack/react-query";
import { GitPullRequest } from "lucide-react";
import { useState } from "react";
import { request } from "../../lib/api/client";
import { formatRelativeTime } from "../../lib/utils";
import { IssueToolPanel } from "./IssueTools";

type DeliveryEvent = {
  id: string;
  kind: string;
  repository: string;
  project_id: string;
  repository_id?: string;
  run_id?: string;
  label: string;
  status: string;
  sha: string;
  actor: string | null;
  evidence_url?: string | null;
  occurred_at: string;
};

export function DeliveryTimeline({ issueId }: { issueId: string }) {
  const [open, setOpen] = useState(false);
  const events = useQuery({
    queryKey: ["issue-delivery", issueId],
    queryFn: () => request<DeliveryEvent[]>(`/issues/${issueId}/delivery`),
    enabled: open,
    refetchInterval: open ? 30000 : false,
  });
  return (
    <IssueToolPanel title="Delivery timeline" icon={GitPullRequest} onToggle={setOpen}>
      {open &&
        (events.isPending ? (
          <p role="status">Loading delivery activity…</p>
        ) : events.isError ? (
          <p role="alert" className="text-xs">
            Could not load delivery activity.{" "}
            <button type="button" className="text-primary underline" onClick={() => void events.refetch()}>
              Retry
            </button>
          </p>
        ) : !events.data.length ? (
          <p className="text-xs text-muted-foreground">No delivery activity for this issue yet.</p>
        ) : (
          <ol className="max-h-80 divide-y divide-border overflow-y-auto text-xs">
            {events.data.map((event) => (
              <li className="space-y-1 break-words py-2" key={event.id}>
                <div className="flex flex-wrap justify-between gap-1 font-semibold">
                  <span>{event.kind}</span>
                  <span className={event.status === "failure" || event.status === "error" ? "text-destructive" : ""}>
                    {event.status}
                  </span>
                </div>
                {event.repository_id && (event.run_id || event.kind === "Pull request") ? (
                  <a
                    className="text-primary underline"
                    href={`/code?${new URLSearchParams({
                      project: event.project_id,
                      repo: event.repository_id,
                      ...(event.run_id ? { run: event.run_id } : { pull: event.id }),
                    })}`}
                  >
                    {event.label}
                  </a>
                ) : event.evidence_url ? (
                  <a
                    className="text-primary underline"
                    href={event.evidence_url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {event.label}
                  </a>
                ) : (
                  <p>{event.label}</p>
                )}
                <p className="text-muted-foreground">
                  {event.repository} <code title={event.sha}>{event.sha.slice(0, 8)}</code>
                  {event.actor && ` · ${event.actor}`} ·{" "}
                  <time dateTime={event.occurred_at} title={new Date(event.occurred_at).toLocaleString()}>
                    {formatRelativeTime(event.occurred_at)}
                  </time>
                </p>
              </li>
            ))}
          </ol>
        ))}
    </IssueToolPanel>
  );
}
