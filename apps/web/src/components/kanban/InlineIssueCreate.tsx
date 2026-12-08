import { useRef, useState, type FormEvent } from "react";
import { ArrowDownLeft, Plus, X } from "lucide-react";
import { useIssueForm } from "../../context/useIssueForm";
import { api } from "../../lib/api";
import type { Issue } from "../../types";
import type { Values } from "../../types/configuration";
import { CustomFields } from "../CustomFields";
import { Button } from "../ui/Button";
import { SelectBox } from "../ui/SelectBox";

export function InlineIssueCreate({ issue, dragging, groupBy, onCreated }: {
  issue: Issue;
  dragging: boolean;
  groupBy?: "assignee" | "priority" | "type";
  onCreated: () => void;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }

  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-label={`Create issue before ${issue.identifier}`}
        aria-expanded={open}
        title="Create issue"
        disabled={dragging}
        onClick={() => setOpen(true)}
        className="group absolute inset-x-0 -top-2 z-10 flex h-2 cursor-pointer items-center text-primary focus-visible:outline-none pointer-events-none [@media(hover:hover)]:pointer-events-auto disabled:pointer-events-none"
      >
        <span aria-hidden="true" className="invisible h-0.5 w-full rounded-full bg-primary group-hover:visible group-focus-visible:visible" />
        <span className="invisible absolute left-0 grid size-6 place-items-center rounded-md border border-primary/40 bg-card shadow-sm group-hover:visible group-focus-visible:visible">
          <Plus size={14} aria-hidden="true" />
        </span>
      </button>
      {open && <IssueComposer issue={issue} groupBy={groupBy} onClose={close} onCreated={onCreated} />}
    </>
  );
}

function IssueComposer({ issue, groupBy, onClose, onCreated }: {
  issue: Issue;
  groupBy?: "assignee" | "priority" | "type";
  onClose: () => void;
  onCreated: () => void;
}) {
  const config = useIssueForm();
  const [title, setTitle] = useState("");
  const [selectedType, setType] = useState<string>(groupBy === "type" ? issue.type : "Task");
  const [values, setValues] = useState<Values>({});
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string>();
  const type = config?.types.includes(selectedType) ? selectedType : config?.types[0];
  const preferredPriority = groupBy === "priority" ? issue.priority : "Medium";
  const priority = config?.priorities.includes(preferredPriority) ? preferredPriority : config?.priorities[0];
  const fields = config?.fields.filter(field => field.required && (!field.issue_type || field.issue_type === type)) ?? [];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const summary = title.trim();
    if (submitting || summary.length < 2 || !type || !priority) return;

    setSubmitting(true);
    setError(undefined);
    try {
      await api.issues.create(issue.project_id, {
        title: summary,
        type,
        priority,
        status_id: issue.status_id,
        board_id: issue.board_id ?? undefined,
        assignee_id: groupBy === "assignee" ? issue.assignee_id : undefined,
        before_issue_id: issue.id,
        custom_values: Object.fromEntries(fields.map(field => [field.id, values[field.id]])),
      });
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not create issue.");
      setSubmitting(false);
      return;
    }
    onCreated();
    onClose();
  }

  return (
    <form
      aria-label={`New issue before ${issue.identifier}`}
      onSubmit={submit}
      onKeyDown={event => {
        if (event.key === "Escape" && !event.defaultPrevented && !submitting) {
          event.stopPropagation();
          onClose();
        }
      }}
      className="mb-2 rounded-xl border border-primary bg-card p-2.5 ring-1 ring-primary"
    >
      <fieldset disabled={submitting} className="min-w-0 space-y-2">
        <input
          // biome-ignore lint/a11y/noAutofocus: inline creator mounts only after user clicks Add Issue
          autoFocus
          aria-label="Issue summary"
          placeholder="What needs to be done?"
          value={title}
          onChange={event => setTitle(event.target.value)}
          required
          minLength={2}
          maxLength={255}
          className="w-full rounded-md bg-transparent px-1 py-1.5 text-sm focus-visible:outline-none"
        />
        <CustomFields fields={fields} kind={type ?? ""} values={values} change={setValues} />
        {error && <p role="alert" className="break-words text-xs text-destructive">{error}</p>}
        <div className="flex items-center gap-1.5">
          <div className="min-w-0 flex-1">
            <SelectBox fullWidth aria-label="Issue type" value={type ?? ""} disabled={!type} onChange={event => setType(event.target.value)}>
              {!type && <option value="">Type unavailable</option>}
              {config?.types.map(value => <option key={value} value={value}>{value}</option>)}
            </SelectBox>
          </div>
          <Button type="button" size="icon" variant="ghost" title="Cancel" aria-label="Cancel" onClick={onClose}>
            <X size={15} aria-hidden="true" />
          </Button>
          <Button type="submit" size="icon" title="Create issue" aria-label="Create issue" disabled={title.trim().length < 2 || !type || !priority} isLoading={submitting}>
            {!submitting && <ArrowDownLeft size={16} aria-hidden="true" />}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}
