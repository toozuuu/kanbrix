import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { request } from "../lib/api/client";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";

type Settings = {
  enabled: boolean;
  on_push: boolean;
  on_pr: boolean;
  branch_pattern: string;
  path_prefix: string;
  revision: number;
  max_concurrent_runs?: number;
};

type TriggerEvent = {
  id: number;
  event_type: string;
  git_ref: string;
  commit_sha: string;
  status: string;
  attempts: number;
  last_error: string | null;
  created_at: string;
};

export function AutomaticCi({ repoId }: { repoId: string }) {
  const url = `/repositories/${repoId}/automatic-ci`;
  const eventsUrl = `${url}/events`;
  const queryKey = ["automatic-ci", repoId];
  const client = useQueryClient();
  const [showQueue, setShowQueue] = useState(false);
  const { data, error } = useQuery({
    queryKey,
    queryFn: () => request<Settings>(url),
    refetchOnWindowFocus: false,
  });
  const events = useQuery({
    queryKey: ["automatic-ci-events", repoId],
    queryFn: () => request<TriggerEvent[]>(eventsUrl),
    enabled: showQueue,
    refetchOnWindowFocus: false,
  });
  const save = useMutation({
    mutationFn: (settings: Settings) =>
      request<Settings>(url, {
        method: "PUT",
        body: JSON.stringify(settings),
      }),
    onSuccess: (settings) => client.setQueryData(queryKey, settings),
  });
  const retryEvent = useMutation({
    mutationFn: (eventId: number) =>
      request<boolean>(`${eventsUrl}/${eventId}/retry`, { method: "POST" }),
    onSuccess: () => void events.refetch(),
  });
  return (
    <details className="rounded-xl border border-border bg-card p-4 text-sm">
      <summary className="cursor-pointer font-semibold">
        Automatic CI {data && (data.enabled ? "· Enabled" : "· Off")}
      </summary>
      {error && <p role="alert">{error.message}</p>}
      {data && (
        <form
          key={data.revision}
          className="mt-4 space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            const rawMax = Number(fields.get("max_concurrent_runs") || data.max_concurrent_runs || 1);
            const maxConcurrent = Number.isFinite(rawMax) ? Math.max(1, Math.min(20, Math.round(rawMax))) : 1;
            const payload: Settings = {
              enabled: fields.has("enabled"),
              on_push: fields.has("on_push"),
              on_pr: fields.has("on_pr"),
              revision: data.revision,
              branch_pattern: String(fields.get("branch_pattern")),
              path_prefix: String(fields.get("path_prefix")),
              ...(data.max_concurrent_runs !== undefined || maxConcurrent !== 1
                ? { max_concurrent_runs: maxConcurrent }
                : {}),
            };
            save.mutate(payload);
          }}
        >
          <p>
            Run build-and-test on an isolated runner labeled <code>isolated-ci</code>. Configure runner isolation
            separately before enabling.
          </p>
          <div className="flex flex-wrap gap-4">
            <label>
              <input type="checkbox" name="enabled" defaultChecked={data.enabled} /> Enable workflow
            </label>
            <label>
              <input type="checkbox" name="on_push" defaultChecked={data.on_push} /> Push
            </label>
            <label>
              <input type="checkbox" name="on_pr" defaultChecked={data.on_pr} /> Pull request opened or updated
            </label>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <label>
              Source branch (* matches all)
              <Input name="branch_pattern" defaultValue={data.branch_pattern} required maxLength={120} />
            </label>
            <label>
              File or directory (optional)
              <Input name="path_prefix" defaultValue={data.path_prefix} placeholder="apps/web" maxLength={255} />
            </label>
            <label>
              Max concurrent runs
              <Input
                type="number"
                name="max_concurrent_runs"
                min={1}
                max={20}
                defaultValue={data.max_concurrent_runs ?? 1}
              />
            </label>
          </div>
          <Button type="submit" disabled={save.isPending}>
            Save workflow
          </Button>
          {save.error && <p role="alert">{save.error.message}</p>}
          {save.isSuccess && <p role="status">Saved revision {save.data.revision}</p>}
        </form>
      )}
      {data && (
        <details
          className="mt-4 border-t border-border pt-3 text-xs"
          onToggle={(e) => setShowQueue(e.currentTarget.open)}
        >
          <summary className="cursor-pointer font-semibold">Trigger event queue</summary>
          {events.isFetching && <p role="status">Loading trigger events…</p>}
          {events.error && <p role="alert">{events.error.message}</p>}
          {events.data && events.data.length === 0 && (
            <p className="mt-2 text-muted-foreground">No queued trigger events yet.</p>
          )}
          {events.data && events.data.length > 0 && (
            <ul className="mt-2 space-y-1.5">
              {events.data.slice(0, 8).map((ev) => (
                <li key={ev.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    {ev.event_type} · <code>{ev.git_ref}</code> · <code>{ev.commit_sha.slice(0, 8)}</code> · {ev.status}
                    {ev.last_error ? ` (${ev.last_error})` : ""}
                  </span>
                  {ev.status === "failed" && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={retryEvent.isPending}
                      onClick={() => retryEvent.mutate(ev.id)}
                    >
                      Retry trigger
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </details>
      )}
    </details>
  );
}
