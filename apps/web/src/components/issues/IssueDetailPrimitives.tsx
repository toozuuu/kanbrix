import type React from "react";
import { cn } from "../../lib/utils";
import type { Issue } from "../../types";
import type { Values } from "../../types/configuration";
import { issueAssigneeIds } from "./AssigneePicker";

export const RESOLUTION_OPTIONS = [
  "Fixed",
  "Won't Do",
  "Duplicate",
  "Cannot Reproduce",
  "Done",
] as const;

export const SECURITY_LEVELS: Array<{ value: "workspace" | "members" | "admins"; label: string }> =
  [
    { value: "workspace", label: "Workspace" },
    { value: "members", label: "Members only" },
    { value: "admins", label: "Admins only" },
  ];

export type IssueDraft = {
  title: string;
  description: string;
  type: string;
  priority: string;
  status_id: string;
  board_id: string | null;
  assignee_ids: string[];
  sprint_id: string | null;
  release_id: string | null;
  component_id: string | null;
  resolution: string | null;
  start_date: string | null;
  due_date: string | null;
  security_level: "workspace" | "members" | "admins";
  story_points: number | null;
  custom_values: Values;
  labels: string[];
};

export function createDraft(issue: Issue): IssueDraft {
  return {
    title: issue.title,
    description: issue.description ?? "",
    type: issue.type,
    priority: issue.priority,
    status_id: issue.status_id,
    board_id: issue.board_id ?? null,
    assignee_ids: issueAssigneeIds(issue),
    sprint_id: issue.sprint_id ?? null,
    release_id: issue.release_id ?? null,
    component_id: issue.component_id ?? null,
    resolution: issue.resolution ?? null,
    start_date: issue.start_date?.slice(0, 10) ?? null,
    due_date: issue.due_date?.slice(0, 10) ?? null,
    security_level: issue.security_level ?? "workspace",
    story_points: issue.story_points ?? null,
    custom_values: issue.custom_values ?? {},
    labels: (issue.labels ?? []).map((label) => label.id).sort(),
  };
}

export function PropertyRow({
  label,
  children,
  align = "center",
}: {
  label: string;
  children: React.ReactNode;
  align?: "center" | "start";
}) {
  return (
    <div
      className={cn(
        "grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-1 border-b border-border/40 py-2.5 last:border-b-0",
        align === "center" ? "items-center" : "items-start",
      )}
    >
      <dt className="pt-0.5 text-xs text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-sm text-foreground">{children}</dd>
    </div>
  );
}

export function MetaChip({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex max-w-full items-center truncate rounded-md border border-border/70 bg-background/80 px-2 py-0.5 text-xs font-medium text-foreground">
      {children}
    </span>
  );
}
