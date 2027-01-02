import { Check, ChevronDown, UserRound, X } from "lucide-react";
import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { Issue, IssueAssignee, WorkspaceMember } from "../../types";
import { Avatar } from "../ui/Avatar";

/** Returns the deduplicated list of assignees for an issue, falling back to legacy single assignee fields. */
export function issueAssignees(
  issue: Pick<Issue, "assignees" | "assignee_id" | "assignee_name" | "assignee_avatar_url">,
): IssueAssignee[] {
  if (issue.assignees && issue.assignees.length > 0) {
    return issue.assignees;
  }
  if (issue.assignee_id && issue.assignee_name) {
    return [
      {
        user_id: issue.assignee_id,
        name: issue.assignee_name,
        avatar_url: issue.assignee_avatar_url ?? null,
      },
    ];
  }
  return [];
}

export function issueAssigneeIds(issue: Pick<Issue, "assignees" | "assignee_id">): string[] {
  if (issue.assignees && issue.assignees.length > 0) {
    return issue.assignees.map((a) => a.user_id);
  }
  return issue.assignee_id ? [issue.assignee_id] : [];
}

interface AssigneePickerProps {
  members: WorkspaceMember[];
  selectedIds: string[];
  onChange: (ids: string[]) => void;
  disabled?: boolean;
  loading?: boolean;
  currentUserId?: string;
}

export function AssigneePicker({
  members,
  selectedIds,
  onChange,
  disabled,
  loading,
  currentUserId,
}: AssigneePickerProps) {
  const listboxId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  const selectedMembers = useMemo(
    () =>
      selectedIds
        .map((id) => members.find((m) => m.user_id === id))
        .filter((m): m is WorkspaceMember => Boolean(m)),
    [selectedIds, members],
  );

  const filteredMembers = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return members;
    return members.filter(
      (member) =>
        member.name.toLowerCase().includes(term) ||
        member.email.toLowerCase().includes(term),
    );
  }, [members, query]);

  const showDropdown = open && !disabled && !loading;
  const clampedIndex = Math.min(activeIndex, Math.max(0, filteredMembers.length - 1));

  function toggleMember(userId: string) {
    if (disabled) return;
    if (selectedIds.includes(userId)) {
      onChange(selectedIds.filter((id) => id !== userId));
    } else {
      onChange([...selectedIds, userId]);
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (disabled) return;
    if (event.key === "Backspace" && !query && selectedIds.length > 0) {
      event.preventDefault();
      onChange(selectedIds.slice(0, -1));
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        setActiveIndex(0);
      } else if (filteredMembers.length > 0) {
        setActiveIndex((prev) => (prev + 1) % filteredMembers.length);
      }
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (open && filteredMembers.length > 0) {
        setActiveIndex((prev) => (prev - 1 + filteredMembers.length) % filteredMembers.length);
      }
      return;
    }
    if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      return;
    }
    if (event.key === "Enter" && open && filteredMembers.length > 0) {
      event.preventDefault();
      event.stopPropagation();
      const target = filteredMembers[clampedIndex];
      if (target) {
        toggleMember(target.user_id);
        setQuery("");
        setActiveIndex(0);
      }
    }
  }

  const canAssignToMe = Boolean(
    currentUserId &&
      !selectedIds.includes(currentUserId) &&
      members.some((m) => m.user_id === currentUserId),
  );

  return (
    <div className="space-y-1.5">
      <div className="relative">
        {/* biome-ignore lint/a11y/noStaticElementInteractions: clicking container padding focuses the embedded combobox input */}
        <div
          className={`flex min-h-[var(--control-height)] flex-wrap items-center gap-1.5 rounded-[var(--input-radius)] border border-input bg-[hsl(var(--field-surface))] px-2.5 py-1 pr-8 text-sm shadow-[0_1px_2px_rgb(0_0_0/0.04)] transition-[border-color,box-shadow] focus-within:border-primary focus-within:shadow-[0_0_0_3px_hsl(var(--primary)/0.16)] ${
            disabled ? "cursor-not-allowed opacity-60" : "cursor-text hover:border-foreground/35"
          }`}
          onMouseDown={(event) => {
            if (disabled) return;
            if ((event.target as HTMLElement).closest("button")) return;
            event.preventDefault();
            inputRef.current?.focus();
            setOpen(true);
          }}
        >
          {selectedMembers.map((member) => (
            <span
              key={member.user_id}
              className="inline-flex max-w-full items-center gap-1 rounded-full border border-border/80 bg-secondary/80 py-0.5 pl-1 pr-1.5 text-xs text-foreground"
            >
              <Avatar name={member.name} src={member.avatar_url} size="xs" className="h-4 w-4 text-[8px]" />
              <span className="max-w-[9rem] truncate font-medium">{member.name}</span>
              {!disabled && (
                <button
                  type="button"
                  aria-label={`Remove assignee ${member.name}`}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => toggleMember(member.user_id)}
                  className="rounded-full p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              )}
            </span>
          ))}
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-label="Assignees"
            aria-autocomplete="list"
            aria-expanded={showDropdown}
            aria-controls={showDropdown ? listboxId : undefined}
            disabled={disabled || loading}
            value={query}
            placeholder={
              loading
                ? "Loading assignees…"
                : selectedMembers.length > 0
                  ? "Add assignee…"
                  : "Search assignees…"
            }
            onFocus={() => setOpen(true)}
            onBlur={() => setOpen(false)}
            onKeyDown={handleKeyDown}
            onChange={(event) => {
              setQuery(event.target.value);
              setOpen(true);
              setActiveIndex(0);
            }}
            className="h-6 min-h-0 min-w-[5rem] flex-1 rounded-none border-0 bg-transparent px-0.5 py-0 text-sm text-foreground shadow-none placeholder:text-muted-foreground focus:outline-none focus:ring-0 focus-visible:border-0 focus-visible:shadow-none focus-visible:outline-none disabled:cursor-not-allowed"
          />
          <button
            type="button"
            tabIndex={-1}
            aria-label={open ? "Close assignees list" : "Open assignees list"}
            disabled={disabled || loading}
            onMouseDown={(event) => {
              event.preventDefault();
              if (disabled || loading) return;
              setOpen((prev) => !prev);
              inputRef.current?.focus();
            }}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground disabled:opacity-50"
          >
            <ChevronDown
              className={`h-3.5 w-3.5 transition-transform duration-150 ${showDropdown ? "rotate-180 text-primary" : ""}`}
              aria-hidden="true"
            />
          </button>
        </div>

        {showDropdown && (
          <div
            id={listboxId}
            role="listbox"
            aria-multiselectable="true"
            aria-label="Workspace members"
            className="dropdown-surface absolute left-0 right-0 top-full z-40 mt-1.5 max-h-56 space-y-0.5 overflow-y-auto overscroll-contain"
          >
            {filteredMembers.length === 0 ? (
              <div className="px-2.5 py-2 text-xs text-muted-foreground">No matching members</div>
            ) : (
              filteredMembers.map((member, idx) => {
                const checked = selectedIds.includes(member.user_id);
                const active = idx === clampedIndex;
                return (
                  <button
                    key={member.user_id}
                    type="button"
                    role="option"
                    aria-selected={checked}
                    onMouseDown={(event) => {
                      event.preventDefault();
                      toggleMember(member.user_id);
                      setQuery("");
                    }}
                    onMouseEnter={() => setActiveIndex(idx)}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors ${
                      checked
                        ? active
                          ? "bg-primary/15 text-primary"
                          : "bg-primary/10 text-foreground hover:bg-primary/15"
                        : active
                          ? "bg-accent text-accent-foreground"
                          : "text-popover-foreground hover:bg-accent/70"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <Avatar
                        name={member.name}
                        src={member.avatar_url}
                        size="sm"
                        className="h-5 w-5 text-[10px]"
                      />
                      <span className="min-w-0">
                        <span className="block truncate font-medium leading-tight">{member.name}</span>
                        <span className="block truncate text-[11px] leading-tight text-muted-foreground">
                          {member.email}
                        </span>
                      </span>
                    </span>
                    {checked && (
                      <Check className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                    )}
                  </button>
                );
              })
            )}
          </div>
        )}
      </div>

      {!disabled && (canAssignToMe || selectedIds.length > 0) && (
        <div className="flex flex-wrap items-center gap-3 text-xs">
          {canAssignToMe && (
            <button
              type="button"
              onClick={() => toggleMember(currentUserId!)}
              className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
            >
              <UserRound className="h-3 w-3" aria-hidden="true" />
              Assign to me
            </button>
          )}
          {selectedIds.length > 0 && (
            <button
              type="button"
              onClick={() => onChange([])}
              className="text-muted-foreground hover:text-foreground hover:underline"
            >
              Clear
            </button>
          )}
        </div>
      )}
    </div>
  );
}
