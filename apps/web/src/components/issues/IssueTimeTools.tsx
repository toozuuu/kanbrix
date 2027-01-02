import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Clock3, Plus, Trash2 } from "lucide-react";
import { api } from "../../lib/api";
import { request } from "../../lib/api/client";
import { Button } from "../ui/Button";
import { Input } from "../ui/Input";
import { ProjectSpinner } from "../ui/ProjectSpinner";
import { useToast } from "../ui/Toast";
import { IssueToolPanel } from "./IssueTools";

interface WorklogEntry {
  id: number;
  user_name: string;
  started_at: string;
  duration_seconds: number;
  note?: string | null;
}

function formatDuration(seconds: number) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

export function IssueTimeTools({ issueId, canEdit, children }: {
  issueId: string;
  canEdit: boolean;
  children: ReactNode;
}) {
  const client = useQueryClient();
  const { toast } = useToast();
  const [moreOpen, setMoreOpen] = useState(false);
  const [timerOpen, setTimerOpen] = useState(false);
  const [estimateDraft, setEstimateDraft] = useState<string | null>(null);
  const [manualMinutes, setManualMinutes] = useState("");
  const [manualNote, setManualNote] = useState("");
  const [now, setNow] = useState(Date.now);
  const queryKey = ["issue-time", issueId];
  const entriesKey = ["issue-time-entries", issueId];
  const time = useQuery({
    queryKey,
    queryFn: () => api.issues.time(issueId),
    enabled: moreOpen || timerOpen,
    refetchInterval: timerOpen ? 15_000 : false,
  });
  const entries = useQuery({
    queryKey: entriesKey,
    queryFn: () => request<WorklogEntry[]>(`/issues/${issueId}/time/entries`),
    enabled: timerOpen,
  });
  const active = time.data?.started_at;
  useEffect(() => {
    if (!active || !timerOpen) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active, timerOpen]);

  const runningSeconds = active && time.data
    ? Math.max(0, Math.floor((Date.parse(time.data.server_time) - Date.parse(active) + now - time.dataUpdatedAt) / 1000))
    : 0;
  const estimate = time.data?.original_estimate_minutes;
  const reportError = (error: Error) => toast(error.message, "error");
  const updateEstimate = useMutation({
    mutationFn: (minutes: number | null) => api.issues.setTimeEstimate(issueId, minutes),
    onSuccess: data => {
      client.setQueryData(queryKey, data);
      setEstimateDraft(null);
    },
    onError: reportError,
  });
  const timer = useMutation({
    mutationFn: (action: "start" | "stop") => api.issues.changeTimer(issueId, action),
    onSuccess: data => {
      setNow(Date.now());
      client.setQueryData(queryKey, data);
      void client.invalidateQueries({ queryKey: entriesKey });
    },
    onError: reportError,
  });
  const logManual = useMutation({
    mutationFn: () =>
      request<typeof time.data>(`/issues/${issueId}/time/manual`, {
        method: "POST",
        body: JSON.stringify({
          minutes: Number(manualMinutes),
          note: manualNote.trim() || undefined,
        }),
      }),
    onSuccess: (data) => {
      if (data) client.setQueryData(queryKey, data);
      setManualMinutes("");
      setManualNote("");
      void client.invalidateQueries({ queryKey: entriesKey });
      toast("Worklog recorded", "success");
    },
    onError: reportError,
  });
  const removeEntry = useMutation({
    mutationFn: (entryId: number) =>
      request(`/issues/${issueId}/time/entries/${entryId}`, { method: "DELETE" }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey });
      void client.invalidateQueries({ queryKey: entriesKey });
      toast("Worklog entry deleted", "success");
    },
    onError: reportError,
  });
  const enteredMinutes = estimateDraft?.trim() ?? "";
  const minutes = enteredMinutes ? Number(enteredMinutes) : null;
  const invalid = minutes !== null && (!/^\d+$/.test(enteredMinutes) || minutes > 2147483647);
  const saving = updateEstimate.isPending || timer.isPending;
  const unavailable = !time.data && (
    time.isError ? <p role="alert" className="text-xs">Could not load time tracking.{" "}
      <button type="button" className="text-primary underline" onClick={() => void time.refetch()}>Retry</button>
    </p> : <ProjectSpinner size="sm" message="Loading time tracking…" />
  );

  return (
    <>
      <IssueToolPanel title="More fields" summary="Estimates" onToggle={setMoreOpen}>
        {children}
        <div className="space-y-2 border-t border-border/60 pt-3">
          {unavailable || (estimateDraft === null ? (
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="text-xs text-muted-foreground">Original estimate</span>
              <span className="ml-auto">{estimate == null ? "—" : `${estimate} min`}</span>
              {canEdit && <Button type="button" size="xs" variant="ghost"
                onClick={() => setEstimateDraft(estimate == null ? "" : String(estimate))}>Edit estimate</Button>}
            </div>
          ) : (
            <>
              <Input inputMode="numeric" label="Original estimate (minutes)"
                value={estimateDraft} disabled={updateEstimate.isPending} onChange={event => setEstimateDraft(event.target.value)}
                onKeyDown={event => {
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  if (!invalid && !saving) updateEstimate.mutate(minutes);
                }} />
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="xs" isLoading={updateEstimate.isPending} disabled={invalid || saving}
                  onClick={() => updateEstimate.mutate(minutes)}>Save estimate</Button>
                <Button type="button" size="xs" variant="ghost" disabled={updateEstimate.isPending}
                  onClick={() => setEstimateDraft(null)}>Cancel</Button>
              </div>
            </>
          ))}
        </div>
      </IssueToolPanel>
      <IssueToolPanel title="Time tracking" icon={Clock3} summary={active ? "Running" : undefined} onToggle={setTimerOpen}>
        {unavailable || (
          <>
            <dl className="space-y-2 text-sm">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted-foreground">Logged time</dt>
                <dd className="font-mono tabular-nums">{formatDuration(time.data?.logged_seconds ?? 0)}</dd>
              </div>
              {active && <div className="flex items-center justify-between gap-2">
                <dt className="text-muted-foreground">Your timer</dt>
                <dd role="timer" className="font-mono font-semibold tabular-nums text-primary">{formatDuration(runningSeconds)}</dd>
              </div>}
            </dl>
            {(canEdit || active) && <Button type="button" size="sm" variant={active ? "outline" : "default"}
              isLoading={timer.isPending} disabled={saving} onClick={() => timer.mutate(active ? "stop" : "start")}>
              {active ? "Stop timer" : "Start timer"}
            </Button>}
            {canEdit && (
              <div className="space-y-2 border-t border-border/60 pt-3">
                <p className="text-xs font-medium text-muted-foreground">Log manual worklog</p>
                <div className="grid grid-cols-[5.5rem_1fr] gap-2">
                  <Input
                    inputMode="numeric"
                    aria-label="Worklog minutes"
                    placeholder="Mins"
                    value={manualMinutes}
                    onChange={(e) => setManualMinutes(e.target.value)}
                  />
                  <Input
                    aria-label="Worklog note"
                    placeholder="What did you work on?"
                    value={manualNote}
                    onChange={(e) => setManualNote(e.target.value)}
                  />
                </div>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={
                    logManual.isPending ||
                    !/^\d+$/.test(manualMinutes.trim()) ||
                    Number(manualMinutes) <= 0
                  }
                  onClick={() => logManual.mutate()}
                >
                  <Plus className="mr-1 h-3 w-3" aria-hidden="true" />
                  Add worklog
                </Button>
              </div>
            )}
            {(entries.data ?? []).length > 0 && (
              <ul className="space-y-1.5 border-t border-border/60 pt-2 text-xs">
                {(entries.data ?? []).slice(0, 6).map((entry) => (
                  <li
                    key={entry.id}
                    className="flex items-start justify-between gap-2 rounded bg-secondary/35 px-2 py-1.5"
                  >
                    <div className="min-w-0">
                      <span className="font-mono font-semibold text-foreground">
                        {Math.max(1, Math.round(entry.duration_seconds / 60))}m
                      </span>{" "}
                      <span className="text-muted-foreground">by {entry.user_name}</span>
                      {entry.note && (
                        <p className="truncate text-muted-foreground">{entry.note}</p>
                      )}
                    </div>
                    {canEdit && (
                      <button
                        type="button"
                        aria-label="Delete worklog entry"
                        onClick={() => removeEntry.mutate(entry.id)}
                        className="rounded p-0.5 text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </IssueToolPanel>
    </>
  );
}
