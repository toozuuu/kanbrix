import { useId, useMemo, useState, type KeyboardEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../lib/api";
import { Input } from "../ui/Input";

interface IssueSuggestInputProps {
  projectId: string;
  value: string;
  onChange: (value: string) => void;
  excludeIdentifiers?: string[];
  placeholder?: string;
  disabled?: boolean;
  "aria-label"?: string;
}

export function IssueSuggestInput({
  projectId,
  value,
  onChange,
  excludeIdentifiers = [],
  placeholder = "Search by key or title (e.g. CORE-12)",
  disabled,
  "aria-label": ariaLabel = "Target issue key",
}: IssueSuggestInputProps) {
  const listboxId = useId();
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  const issuesQuery = useQuery({
    queryKey: ["issue-link-suggestions", projectId],
    queryFn: () => api.issues.list(projectId, { limit: 100 }),
    enabled: Boolean(projectId) && !disabled,
    staleTime: 30_000,
  });

  const excluded = useMemo(
    () => new Set(excludeIdentifiers.map((id) => id.trim().toUpperCase()).filter(Boolean)),
    [excludeIdentifiers],
  );

  const suggestions = useMemo(() => {
    const raw = issuesQuery.data ?? [];
    const term = value.trim().toLowerCase();
    const filtered = raw.filter((item) => {
      if (excluded.has(item.identifier.toUpperCase())) return false;
      if (!term) return true;
      return (
        item.identifier.toLowerCase().includes(term) ||
        item.title.toLowerCase().includes(term)
      );
    });
    return filtered.slice(0, 8);
  }, [issuesQuery.data, value, excluded]);

  const showDropdown = open && !disabled && suggestions.length > 0;
  const clampedIndex = Math.min(activeIndex, Math.max(0, suggestions.length - 1));

  function selectIdentifier(identifier: string) {
    onChange(identifier);
    setOpen(false);
    setActiveIndex(0);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (!showDropdown) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % suggestions.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((prev) => (prev - 1 + suggestions.length) % suggestions.length);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    } else if (event.key === "Enter") {
      const selected = suggestions[clampedIndex];
      if (selected && selected.identifier.toUpperCase() !== value.trim().toUpperCase()) {
        event.preventDefault();
        event.stopPropagation();
        selectIdentifier(selected.identifier);
      }
    }
  }

  return (
    <div className="relative min-w-[7rem] flex-1">
      <Input
        aria-label={ariaLabel}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={showDropdown}
        aria-controls={showDropdown ? listboxId : undefined}
        placeholder={placeholder}
        value={value}
        disabled={disabled}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={handleKeyDown}
        onChange={(event) => {
          onChange(event.target.value);
          setOpen(true);
          setActiveIndex(0);
        }}
        className="font-mono"
      />
      {showDropdown && (
        <ul
          id={listboxId}
          role="listbox"
          aria-label="Suggested issues"
          className="absolute left-0 right-0 top-full z-40 mt-1 max-h-56 overflow-y-auto rounded-lg border border-border bg-card p-1 shadow-[var(--shadow-xl)]"
        >
          {suggestions.map((item, idx) => {
            const active = idx === clampedIndex;
            return (
              <li key={item.id} role="option" aria-selected={active}>
                <button
                  type="button"
                  onMouseDown={(event) => {
                    event.preventDefault();
                    selectIdentifier(item.identifier);
                  }}
                  onMouseEnter={() => setActiveIndex(idx)}
                  className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors ${
                    active ? "bg-accent text-foreground" : "text-foreground hover:bg-accent/70"
                  }`}
                >
                  <span className="shrink-0 font-mono font-semibold text-primary">
                    {item.identifier}
                  </span>
                  <span className="min-w-0 flex-1 truncate font-medium">
                    {item.title}
                  </span>
                  {item.status_name && (
                    <span className="shrink-0 rounded bg-secondary px-1.5 py-0.5 text-[10px] text-muted-foreground">
                      {item.status_name}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
