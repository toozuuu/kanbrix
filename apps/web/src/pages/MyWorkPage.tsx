import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlarmClock, BellRing, ChevronRight } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useWorkspace } from "../context/WorkspaceContext";
import { api } from "../lib/api";
import { isIssueSnoozed, loadSnoozes, saveSnoozes, tomorrowMorning, type SnoozeMap } from "../lib/snooze";
import { formatDate } from "../lib/utils";
import type { Issue, Project } from "../types";
import { Button } from "../components/ui/Button";
import { ListSkeleton } from "../components/ui/Skeleton";
import { useToast } from "../components/ui/Toast";
import { useCalendar } from "./PersonalSettings";

const assignmentColumns = "lg:grid lg:grid-cols-[minmax(0,2.4fr)_minmax(0,1fr)_minmax(0,1fr)_8rem_1rem] lg:gap-5";

export function MyWorkPage({ onSelectIssue }: { onSelectIssue: (issue: Issue, project: Project) => void }) {
  const { user } = useAuth();
  const { currentWorkspace, isLoading } = useWorkspace();
  const { toast } = useToast();
  const today = useCalendar().day();
  const [offsets, setOffsets] = useState([0]);
  const offset = offsets[offsets.length - 1];
  const workspaceId = currentWorkspace?.id;
  const work = useQuery({
    queryKey: ["my-work", user?.id, workspaceId, offset],
    enabled: !!workspaceId && !!user,
    queryFn: () => api.workspaces.myWork(workspaceId!, offset),
  });
  const openIssue = useMutation({
    mutationFn: async (issueId: string) => {
      const issue = await api.issues.get(issueId);
      const project = await api.projects.get(issue.project_id);
      if (project.workspace_id !== workspaceId) throw new Error("Issue is outside the selected workspace");
      return { issue, project };
    },
  });
  const next = work.data?.next_offset;
  const assignments = work.data?.items ?? [];
  const paginated = offset > 0 || next != null;
  const [snoozes, setSnoozes] = useState<SnoozeMap>(() => loadSnoozes());

  const snoozeIssue = (issueId: string, identifier: string) => {
    const until = tomorrowMorning();
    setSnoozes((prev) => {
      const nextMap = { ...prev, [issueId]: until };
      saveSnoozes(nextMap);
      return nextMap;
    });
    toast(`Snoozed ${identifier} until tomorrow 9:00 AM`, "info", {
      actionLabel: "Undo",
      onAction: () => unsnoozeIssue(issueId),
    });
  };

  const unsnoozeIssue = (issueId: string) => {
    setSnoozes((prev) => {
      const { [issueId]: _, ...rest } = prev;
      saveSnoozes(rest);
      return rest;
    });
  };

  const activeAssignments = assignments.filter((item) => !isIssueSnoozed(snoozes, item.id));
  const snoozedAssignments = assignments.filter((item) => isIssueSnoozed(snoozes, item.id));

  return (
    <div className="mx-auto w-full max-w-[112rem] min-w-0 space-y-5">
      <header className="space-y-1 px-1 py-2 sm:py-3">
        <h1 className="page-heading">My Work</h1>
        {currentWorkspace && <p className="break-words text-sm text-muted-foreground">{currentWorkspace.name}</p>}
      </header>
      {isLoading || (workspaceId && work.isPending) ? <ListSkeleton /> :
        !workspaceId ? <p className="text-sm text-muted-foreground">Select a workspace to see your assignments.</p> :
        work.isError ? (
          <p role="alert" className="text-sm">
            Could not load your assignments.{" "}
            <button type="button" className="text-primary underline" onClick={() => void work.refetch()}>Retry</button>
          </p>
        ) : (
          <section aria-labelledby="my-work-assignments" className="min-w-0 overflow-hidden rounded-xl border border-border bg-card">
            <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-border/75 px-4 py-4 sm:px-5">
              <h2 id="my-work-assignments" className="text-base font-semibold">Open assignments</h2>
              {assignments.length > 0 && (
                <p className="text-xs tabular-nums text-muted-foreground">
                  {paginated
                    ? `Showing ${offset + 1}–${offset + assignments.length}`
                    : `${assignments.length} ${assignments.length === 1 ? "assignment" : "assignments"}`}
                </p>
              )}
            </header>
            {activeAssignments.length ? (
              <>
                <div aria-hidden="true" className={`hidden border-b border-border/75 bg-muted/60 px-5 py-2.5 text-xs font-medium text-muted-foreground ${assignmentColumns}`}>
                  <span>Issue</span>
                  <span>Project</span>
                  <span>Status</span>
                  <span>Due date</span>
                </div>
                <ul className="divide-y divide-border/75">
                  {activeAssignments.map(item => {
                    const date = item.due_date?.slice(0, 10);
                    const overdue = date != null && date < today;
                    return (
                      <li key={item.id} className="flex items-center">
                        <button type="button"
                          className={`group flex min-w-0 flex-1 items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-accent/60 focus-visible:outline-offset-[-3px] sm:px-5 ${assignmentColumns}`}
                          onClick={() => openIssue.mutate(item.id, {
                            onSuccess: ({ issue, project }) => onSelectIssue(issue, project),
                            onError: () => toast("Could not open the issue.", "error"),
                          })}
                          disabled={openIssue.isPending && openIssue.variables === item.id}
                        >
                          <span className="min-w-0 space-y-1.5 lg:contents lg:space-y-0">
                            <span className="block min-w-0">
                              <span className="block font-mono text-xs font-medium text-primary [overflow-wrap:anywhere]">{item.identifier}</span>
                              <span className="block text-sm font-semibold [overflow-wrap:anywhere]">{item.title}</span>
                            </span>
                            <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs lg:contents">
                              <span className="min-w-0 text-muted-foreground [overflow-wrap:anywhere] lg:text-sm">
                                <span className="sr-only">Project </span>{item.project_name}
                              </span>
                              <span className="min-w-0">
                                <span className="inline-block max-w-full rounded-md bg-secondary px-2 py-0.5 font-medium text-secondary-foreground [overflow-wrap:anywhere]">
                                  <span className="sr-only">Status </span>{item.status_name}
                                </span>
                              </span>
                              {date ? (
                                <span className={overdue ? "text-destructive" : "text-muted-foreground"}>
                                  <span className="sr-only">Due </span>
                                  <time dateTime={date} className="whitespace-nowrap lg:block lg:text-sm">{formatDate(date)}</time>
                                  {overdue && <span className="ml-1 font-medium lg:ml-0 lg:block">Overdue</span>}
                                </span>
                              ) : <span className="hidden text-muted-foreground lg:block"><span aria-hidden="true">—</span><span className="sr-only">No due date</span></span>}
                            </span>
                          </span>
                          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground group-hover:text-primary" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Snooze ${item.identifier} until tomorrow`}
                          title="Snooze until tomorrow 9:00 AM"
                          onClick={() => snoozeIssue(item.id, item.identifier)}
                          className="mr-3 grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                        >
                          <AlarmClock className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </>
            ) : <p className="px-4 py-8 text-sm text-muted-foreground sm:px-5">{snoozedAssignments.length ? "All open assignments are currently snoozed." : offset ? "No more open assignments." : "You have no open assignments in this workspace."}</p>}
            {snoozedAssignments.length > 0 && (
              <details className="border-t border-border/75 bg-muted/25">
                <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3 text-xs font-semibold text-muted-foreground hover:text-foreground sm:px-5 [&::-webkit-details-marker]:hidden">
                  <span className="inline-flex items-center gap-1.5">
                    <AlarmClock className="h-3.5 w-3.5" aria-hidden="true" />
                    Snoozed ({snoozedAssignments.length})
                  </span>
                  <span>Show / hide</span>
                </summary>
                <ul className="divide-y divide-border/60 border-t border-border/60">
                  {snoozedAssignments.map((item) => (
                    <li key={item.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm sm:px-5">
                      <button
                        type="button"
                        onClick={() => openIssue.mutate(item.id, {
                          onSuccess: ({ issue, project }) => onSelectIssue(issue, project),
                          onError: () => toast("Could not open the issue.", "error"),
                        })}
                        className="min-w-0 flex-1 text-left hover:underline"
                      >
                        <span className="mr-2 font-mono text-xs text-muted-foreground">{item.identifier}</span>
                        <span className="font-medium text-foreground">{item.title}</span>
                      </button>
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        className="shrink-0 gap-1"
                        onClick={() => unsnoozeIssue(item.id)}
                      >
                        <BellRing className="h-3 w-3" aria-hidden="true" />
                        Wake now
                      </Button>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {paginated && (
              <nav aria-label="Assignment pages" className="flex justify-end gap-2 border-t border-border px-4 py-3">
                <Button type="button" size="sm" variant="outline" disabled={!offset} onClick={() => setOffsets(previous => previous.slice(0, -1))}>
                  Previous
                </Button>
                <Button type="button" size="sm" variant="outline" disabled={next == null} onClick={() => {
                  if (next != null) setOffsets(previous => [...previous, next]);
                }}>
                  Next
                </Button>
              </nav>
            )}
          </section>
        )}
    </div>
  );
}
