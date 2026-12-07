import { useState, type KeyboardEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { GitBranch, Link2, Plus, X } from "lucide-react";
import { Link } from "react-router-dom";
import type { useIssueForm } from "../../context/useIssueForm";
import { api } from "../../lib/api";
import { issuePath } from "../../lib/issueLinks";
import type { Issue, IssueStatus } from "../../types";
import type { Values } from "../../types/configuration";
import { CustomFields } from "../CustomFields";
import { Button } from "../ui/Button";
import { Input } from "../ui/Input";
import { SelectBox } from "../ui/SelectBox";
import { useToast } from "../ui/Toast";
import { IssueSuggestInput } from "./IssueSuggestInput";

export function IssueRelationsPanel({
  issue,
  statuses,
  config,
  onChanged,
  readOnly,
}: {
  issue: Issue;
  statuses: IssueStatus[];
  config: ReturnType<typeof useIssueForm>;
  onChanged: () => void;
  readOnly: boolean;
}) {
  const client = useQueryClient();
  const { toast } = useToast();
  const relations = useQuery({
    queryKey: ["issue-relations", issue.id],
    queryFn: () => api.issues.relations(issue.id),
  });

  const [openComposer, setOpenComposer] = useState<"subtask" | "link">();
  const [subtaskTitle, setSubtaskTitle] = useState("");
  const [selectedType, setSelectedType] = useState<string>();
  const [subtaskValues, setSubtaskValues] = useState<Values>({});
  const [addingSubtask, setAddingSubtask] = useState(false);
  const [linkTarget, setLinkTarget] = useState("");
  const [linkType, setLinkType] = useState("relates_to");
  const [addingLink, setAddingLink] = useState(false);
  const [removingLink, setRemovingLink] = useState<string>();
  const [removingSubtask, setRemovingSubtask] = useState<string>();

  const defaultStatusId = statuses[0]?.id ?? issue.status_id;
  const types = config?.types ?? [];
  const subtaskType = types.find(type => type === selectedType)
    ?? types.find(type => type.toLowerCase() === "subtask")
    ?? types.find(type => type === "Task")
    ?? types[0];
  const priorities = config?.priorities ?? [];
  const subtaskPriority = priorities.includes("Medium") ? "Medium" : priorities[0];
  const requiredFields = config?.fields.filter(field => field.required && (!field.issue_type || field.issue_type === subtaskType)) ?? [];
  const canCreateSubtask = subtaskTitle.trim().length >= 2 && !!subtaskType && !!subtaskPriority
    && requiredFields.every(field => {
      const value = subtaskValues[field.id];
      return typeof value === "number" ? Number.isFinite(value)
        : typeof value === "string" ? value.trim().length > 0
        : Array.isArray(value) && value.length > 0;
    });

  async function handleAddSubtask() {
    const title = subtaskTitle.trim();
    if (readOnly || addingSubtask || !canCreateSubtask) return;
    setAddingSubtask(true);
    try {
      await api.issues.create(issue.project_id, {
        title,
        type: subtaskType,
        priority: subtaskPriority,
        status_id: defaultStatusId,
        parent_issue_id: issue.id,
        custom_values: Object.fromEntries(requiredFields.map(field => [field.id, subtaskValues[field.id]])),
      });
      setSubtaskTitle("");
      setSubtaskValues({});
      setOpenComposer(undefined);
      await client.invalidateQueries({ queryKey: ["issue-relations", issue.id] });
      onChanged();
      toast("Subtask created", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to create subtask", "error");
    } finally {
      setAddingSubtask(false);
    }
  }

  async function handleAddLink() {
    const target = linkTarget.trim().toUpperCase();
    if (readOnly || addingLink || !target) return;
    setAddingLink(true);
    try {
      await api.issues.addLink(issue.id, {
        target_identifier: target,
        link_type: linkType,
      });
      setLinkTarget("");
      setOpenComposer(undefined);
      await client.invalidateQueries({ queryKey: ["issue-relations"] });
      toast("Issue linked", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to link issue", "error");
    } finally {
      setAddingLink(false);
    }
  }

  async function handleRemoveLink(linkId: string) {
    if (readOnly || removingLink) return;
    setRemovingLink(linkId);
    try {
      await api.issues.removeLink(issue.id, linkId);
      await client.invalidateQueries({ queryKey: ["issue-relations"] });
      onChanged();
      toast("Link removed", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to remove link", "error");
    } finally {
      setRemovingLink(undefined);
    }
  }

  async function handleRemoveSubtask(subtaskId: string) {
    if (readOnly || removingSubtask) return;
    setRemovingSubtask(subtaskId);
    try {
      await api.issues.removeSubtask(issue.id, subtaskId);
      await client.invalidateQueries({ queryKey: ["issue-relations"] });
      onChanged();
      toast("Subtask removed", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to remove subtask", "error");
    } finally {
      setRemovingSubtask(undefined);
    }
  }

  const subtasks = relations.data?.subtasks ?? [];
  const links = relations.data?.links ?? [];
  const busy = addingSubtask || addingLink;

  function submitOnEnter(event: KeyboardEvent, submit: () => void) {
    if (event.key !== "Enter" || event.defaultPrevented || event.nativeEvent.isComposing
      || !(event.target instanceof HTMLInputElement) || event.target.type === "checkbox") return;
    event.preventDefault();
    submit();
  }

  return (
    <div className="space-y-4 pt-2 border-t border-border/60">
      {issue.parent_issue_id && (
        <Link to={issuePath(issue.parent_issue_id)} className="text-sm font-medium text-primary underline">
          Open parent issue
        </Link>
      )}
      {relations.isPending && <p role="status" className="text-sm text-muted-foreground">Loading issue relationships…</p>}
      {relations.isError && (
        <p role="alert" className="text-sm text-destructive">
          Could not load issue relationships.{" "}
          <button type="button" className="underline" onClick={() => void relations.refetch()}>Retry</button>
        </p>
      )}
      <div className="space-y-2">
        <div className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
          <GitBranch className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
          <h3>Subtasks{relations.data ? ` (${subtasks.length})` : ""}</h3>
          {!readOnly && (
            <Button type="button" size="xs" variant="outline" className="ml-auto gap-1" disabled={busy}
              aria-expanded={openComposer === "subtask"} onClick={() => setOpenComposer(openComposer === "subtask" ? undefined : "subtask")}>
              <Plus className="size-3" aria-hidden="true" /> Add subtask
            </Button>
          )}
        </div>
        {subtasks.length > 0 && (
          <ul className="space-y-1">
            {subtasks.map((st) => (
              <li
                key={st.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-secondary/20 px-2.5 py-1.5 text-xs"
              >
                <Link to={issuePath(st.id)} className="flex min-w-0 items-center gap-2 rounded-sm hover:underline">
                  <span className="font-mono text-primary shrink-0">{st.identifier}</span>
                  <span className="truncate font-medium">{st.title}</span>
                </Link>
                <div className="flex max-w-[50%] shrink-0 items-center gap-2">
                  <span className="min-w-0 truncate rounded bg-secondary px-1.5 py-0.5 text-[11px] text-muted-foreground" title={st.status_name}>
                    {st.status_name}
                  </span>
                  {!readOnly && (
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      aria-label={`Remove subtask ${st.identifier}`}
                      disabled={!!removingSubtask}
                      onClick={() => void handleRemoveSubtask(st.id)}
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <X className="size-3.5" aria-hidden="true" />
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        {!readOnly && openComposer === "subtask" && (
          <fieldset aria-label="New subtask" disabled={addingSubtask} className="min-w-0 space-y-2 rounded-lg border border-border p-3"
            onKeyDown={event => submitOnEnter(event, () => void handleAddSubtask())}>
            <Input label="Subtask title" value={subtaskTitle} maxLength={255} onChange={event => setSubtaskTitle(event.target.value)} />
            {types.length > 1 && (
              <label className="block space-y-1 text-sm">
                <span>Subtask type</span>
                <SelectBox fullWidth value={subtaskType} onChange={event => setSelectedType(event.target.value)}>
                  {types.map(type => <option key={type}>{type}</option>)}
                </SelectBox>
              </label>
            )}
            <CustomFields fields={requiredFields} kind={subtaskType ?? ""} values={subtaskValues} change={setSubtaskValues} nativeValidation={false} />
            {!config && <p className="text-sm text-muted-foreground">Issue configuration is unavailable.</p>}
            <Button type="button" size="sm" isLoading={addingSubtask} disabled={!canCreateSubtask} onClick={() => void handleAddSubtask()}>
              Create subtask
            </Button>
          </fieldset>
        )}
      </div>

      <div className="space-y-2">
        <div className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
          <Link2 className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
          <h3>Linked issues{relations.data ? ` (${links.length})` : ""}</h3>
          {!readOnly && (
            <Button type="button" size="xs" variant="outline" className="ml-auto gap-1" disabled={busy}
              aria-expanded={openComposer === "link"} onClick={() => setOpenComposer(openComposer === "link" ? undefined : "link")}>
              <Plus className="size-3" aria-hidden="true" /> Link issue
            </Button>
          )}
        </div>
        {links.length > 0 && (
          <ul className="space-y-1">
            {links.map((lk) => (
              <li
                key={lk.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-secondary/20 px-2.5 py-1.5 text-xs"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                    {lk.link_type.replace(/_/g, " ")}
                  </span>
                  <Link to={issuePath(lk.issue_id)} className="inline-flex min-w-0 items-center gap-2 rounded-sm hover:underline">
                    <span className="shrink-0 font-mono text-primary">{lk.identifier}</span>
                    <span className="truncate font-medium">{lk.title}</span>
                  </Link>
                </div>
                <div className="flex max-w-[50%] shrink-0 items-center gap-2">
                  <span className="min-w-0 truncate rounded bg-secondary px-1.5 py-0.5 text-[11px] text-muted-foreground" title={lk.status_name}>{lk.status_name}</span>
                  {!readOnly && <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    aria-label={`Remove link to ${lk.identifier}`}
                    disabled={!!removingLink}
                    onClick={() => void handleRemoveLink(lk.id)}
                    className="text-muted-foreground hover:text-destructive"
                  >
                    <X className="size-3.5" aria-hidden="true" />
                  </Button>}
                </div>
              </li>
            ))}
          </ul>
        )}
        {!readOnly && openComposer === "link" && <fieldset aria-label="New issue link" disabled={addingLink} className="flex min-w-0 flex-wrap items-center gap-2 rounded-lg border border-border p-3"
          onKeyDown={event => submitOnEnter(event, () => void handleAddLink())}>
          <SelectBox
            aria-label="Link type"
            value={linkType}
            onChange={(e) => setLinkType(e.target.value)}
          >
            <option value="relates_to">relates to</option>
            <option value="blocks">blocks</option>
            <option value="is_blocked_by">is blocked by</option>
            <option value="duplicates">duplicates</option>
          </SelectBox>
          <IssueSuggestInput
            projectId={issue.project_id}
            value={linkTarget}
            onChange={setLinkTarget}
            excludeIdentifiers={[issue.identifier, ...links.map((lk) => lk.identifier)]}
            placeholder="Search by key or title (e.g. CORE-12)"
            disabled={addingLink}
          />
          <Button type="button" size="sm" variant="secondary" className="shrink-0" isLoading={addingLink} disabled={!linkTarget.trim()} onClick={() => void handleAddLink()}>
            Link
          </Button>
        </fieldset>}
      </div>
    </div>
  );
}
