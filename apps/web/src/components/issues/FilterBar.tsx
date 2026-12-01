import { useId, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Search, SlidersHorizontal, X } from "lucide-react";
import { api } from "../../lib/api";
import { useIssueForm } from "../../context/useIssueForm";
import { useConfiguration } from "../../context/useConfiguration";
import { useWorkspace } from "../../context/WorkspaceContext";
import { SelectBox } from "../ui/SelectBox";

interface FilterBarProps {
  search: string;
  onSearchChange: (val: string) => void;
  priority?: string;
  onPriorityChange: (val?: string) => void;
  type?: string;
  onTypeChange: (val?: string) => void;
  assignment: string;
  onAssignmentChange: (value: string) => void;
  recentlyUpdated: boolean;
  onRecentlyUpdatedChange: () => void;
  overdue: boolean;
  onOverdueChange: () => void;
  selectedLabels: string[];
  onSelectedLabelsChange: (labelIds: string[]) => void;
  additionalFilters: ReactNode;
  additionalActiveFilters: number;
  memberFilter?: ReactNode;
  hasMemberFilters?: boolean;
  onClear: () => void;
}

export function FilterBar({
  search, onSearchChange, priority, onPriorityChange, type, onTypeChange,
  assignment, onAssignmentChange, recentlyUpdated, onRecentlyUpdatedChange,
  overdue, onOverdueChange, selectedLabels, onSelectedLabelsChange,
  additionalFilters, additionalActiveFilters, memberFilter, hasMemberFilters, onClear,
}: FilterBarProps) {
  const [showMore, setShowMore] = useState(false);
  const advancedId = useId();
  const cfg = useIssueForm();
  const configuration = useConfiguration();
  const { currentWorkspace, currentProject } = useWorkspace();
  const labels = useQuery({
    queryKey: ["project-labels", currentWorkspace?.id, currentProject?.id],
    queryFn: () => api.labels.list(currentWorkspace!.id, currentProject!.id),
    enabled: !!currentWorkspace && !!currentProject,
  });
  const advancedCount = [priority, type, overdue, recentlyUpdated, selectedLabels.length > 0].filter(Boolean).length + additionalActiveFilters;
  const hasFilters = Boolean(search || assignment || hasMemberFilters || advancedCount);

  return (
    <div className="rounded-xl border border-border/75 bg-card px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full min-w-0 sm:max-w-sm sm:min-w-40 sm:flex-1">
          <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            aria-label="Filter issues by text"
            placeholder="Filter… e.g. assignee:me priority:high status:!done"
            title="Supports structured tokens: assignee:me, priority:high, type:bug, status:!done, label:backend, updated:>24h"
            value={search}
            onChange={event => onSearchChange(event.target.value)}
            className="w-full rounded-md border border-input bg-background pl-8 pr-3 text-sm text-foreground placeholder:text-muted-foreground"
          />
        </div>
        <SelectBox aria-label="Filter by assignment" data-filter-active={Boolean(assignment)} value={assignment} onChange={event => onAssignmentChange(event.target.value)}>
          <option value="">All assignees</option>
          <option value="mine">Assigned to me</option>
          <option value="unassigned">Unassigned</option>
        </SelectBox>
        {memberFilter}
        <button type="button" aria-expanded={showMore} aria-controls={advancedId} onClick={() => setShowMore(open => !open)}
          className="inline-flex min-h-[var(--control-height)] items-center gap-1.5 rounded-md border border-input px-2.5 text-sm font-medium hover:bg-accent aria-expanded:bg-accent">
          <SlidersHorizontal size={14} aria-hidden="true" />
          More filters{advancedCount ? ` (${advancedCount})` : ""}
        </button>
        {hasFilters && (
          <button type="button" onClick={onClear}
            className="inline-flex min-h-[var(--control-height)] items-center gap-1 rounded-md px-2 text-sm text-muted-foreground hover:bg-accent hover:text-foreground">
            <X size={14} aria-hidden="true" /> Clear filters
          </button>
        )}
      </div>

      <div id={advancedId} hidden={!showMore} className="mt-3 space-y-3 border-t border-border pt-3">
        <div className="flex flex-wrap items-center gap-2">
          <SelectBox
            aria-label="Filter by priority" data-filter-active={Boolean(priority)}
            value={priority || ""} disabled={!cfg?.priorities.length && !priority} unavailableLabel={priority}
            onChange={event => onPriorityChange(event.target.value || undefined)}
          >
            <option value="">{cfg?.priorities.length ? "All priorities" : configuration.isFetching ? "Loading priorities…" : "Priorities unavailable"}</option>
            {cfg?.priorities.map(value => <option key={value}>{value}</option>)}
          </SelectBox>
          <SelectBox
            aria-label="Filter by issue type" data-filter-active={Boolean(type)}
            value={type || ""} disabled={!cfg?.types.length && !type} unavailableLabel={type}
            onChange={event => onTypeChange(event.target.value || undefined)}
          >
            <option value="">{cfg?.types.length ? "All types" : configuration.isFetching ? "Loading types…" : "Types unavailable"}</option>
            {cfg?.types.map(value => <option key={value}>{value}</option>)}
          </SelectBox>
          <button type="button" aria-pressed={recentlyUpdated} onClick={onRecentlyUpdatedChange} title="Updated in the last 24 hours"
            className="min-h-[var(--control-height)] rounded-md border border-input px-2.5 text-sm hover:bg-accent aria-pressed:border-primary aria-pressed:bg-primary/10">
            Recently updated
          </button>
          <button type="button" aria-pressed={overdue} onClick={onOverdueChange}
            className="min-h-[var(--control-height)] rounded-md border border-input px-2.5 text-sm hover:bg-accent aria-pressed:border-primary aria-pressed:bg-primary/10">
            Overdue
          </button>
          {additionalFilters}
        </div>
        {labels.data && labels.data.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Labels">
            <span className="mr-1 text-sm text-muted-foreground">Labels</span>
            {labels.data.map(label => {
              const isSelected = selectedLabels.includes(label.id);
              return (
                <button key={label.id} type="button" aria-pressed={isSelected}
                  onClick={() => onSelectedLabelsChange(isSelected
                    ? selectedLabels.filter(id => id !== label.id)
                    : [...selectedLabels, label.id])}
                  className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-border px-2 text-xs text-foreground hover:bg-accent aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:font-semibold">
                  <span aria-hidden="true" className="size-2 rounded-full" style={{ backgroundColor: label.color }} />
                  {label.name}
                </button>
              );
            })}
          </div>
        )}
        {labels.isError && <button type="button" className="text-sm text-primary underline" onClick={() => void labels.refetch()}>Retry labels</button>}
        {configuration.isError && !cfg && (
          <button type="button" className="text-sm text-primary underline" onClick={() => void configuration.refetch()}>Retry loading filters</button>
        )}
      </div>
    </div>
  );
}
