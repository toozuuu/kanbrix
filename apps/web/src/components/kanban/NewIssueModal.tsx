import { ProjectLabelPicker } from "../issues/ProjectLabelPicker";
import { SelectBox } from "../ui/SelectBox";
import { useIssueForm } from "../../context/useIssueForm";
import { useConfiguration } from "../../context/useConfiguration";
import { CustomFields } from "../CustomFields";
import type { Values } from "../../types/configuration";
import { DateField } from "../ui/DateField";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { FolderKanban, GitBranch, Link2, Plus, SlidersHorizontal, X } from "lucide-react";
import React, { useId, useState, type KeyboardEvent } from "react";
import { Modal } from "../ui/Modal";
import { Input } from "../ui/Input";
import { MarkdownEditor } from "../MarkdownEditor";
import { Button } from "../ui/Button";
import { useWorkspace } from "../../context/WorkspaceContext";
import { api } from "../../lib/api";
import { IssueStatus, IssueType, IssuePriority } from "../../types";
import { useToast } from "../ui/Toast";

type DraftSubtask = {
  id: string;
  title: string;
  type: string;
  custom_values: Values;
};

type DraftLink = {
  id: string;
  target_identifier: string;
  link_type: string;
};

const LINK_TYPES = [
  { value: "relates_to", label: "relates to" },
  { value: "blocks", label: "blocks" },
  { value: "is_blocked_by", label: "is blocked by" },
  { value: "duplicates", label: "duplicates" },
] as const;

interface NewIssueModalProps {
  isOpen: boolean;
  onClose: () => void;
  statuses: IssueStatus[];
  initialStatusId?: string;
  onSuccess: () => void;
}

export function NewIssueModal({
  isOpen,
  onClose,
  statuses: suppliedStatuses,
  initialStatusId,
  onSuccess,
}: NewIssueModalProps) {
    const cfg=useIssueForm();
  const configuration = useConfiguration();
  const [values,setValues]=useState<Values>({});
  const { currentProject } = useWorkspace();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [type, setType] = useState<string>("Task");
  const [priority, setPriority] = useState<IssuePriority>("Medium");
  const [storyPoints, setStoryPoints] = useState("");
  const [selectedLabels, setSelectedLabels] = useState<string[]>([]);
  const [subtasks, setSubtasks] = useState<DraftSubtask[]>([]);
  const [links, setLinks] = useState<DraftLink[]>([]);
  const [draftSubtaskTitle, setDraftSubtaskTitle] = useState("");
  const [draftSubtaskType, setDraftSubtaskType] = useState<string>();
  const [draftSubtaskValues, setDraftSubtaskValues] = useState<Values>({});
  const [draftLinkTarget, setDraftLinkTarget] = useState("");
  const [draftLinkType, setDraftLinkType] = useState<string>("relates_to");
  const [openComposer, setOpenComposer] = useState<"subtask" | "link">();
  const draftId = useId();
  const workflow = useQuery({
    queryKey: ["project-workflow", currentProject?.id],
    queryFn: () => api.projects.get(currentProject!.id),
    enabled: isOpen && !!currentProject && !suppliedStatuses.length,
  });
  const workspaceId = currentProject?.workspace_id;
  const members = useQuery({
    queryKey: ["workspace-members", workspaceId],
    queryFn: () => api.workspaces.members(workspaceId!),
    enabled: isOpen && !!workspaceId,
  });
  const statuses = suppliedStatuses.length ? suppliedStatuses : workflow.data?.statuses ?? [];
  const [chosenStatus, setStatusId] = useState("");
  const statusId = [chosenStatus, initialStatusId, statuses[0]?.id]
    .find(id => statuses.some(status => status.id === id)) ?? "";
  const [dueDate, setDueDate] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const { toast } = useToast();
  const issueType = cfg?.types.includes(type) ? type : cfg?.types[0] ?? "";
  const issuePriority = cfg?.priorities.includes(priority) ? priority : cfg?.priorities[0] ?? "";
  const canSubmit = Boolean(issueType && issuePriority && statusId && title.trim().length >= 2);
  const types = cfg?.types ?? [];
  const priorities = cfg?.priorities ?? [];
  const subtaskType = types.find(value => value === draftSubtaskType)
    ?? types.find(value => value.toLowerCase() === "subtask")
    ?? types.find(value => value === "Task")
    ?? types[0]
    ?? "";
  const subtaskPriority = priorities.includes("Medium") ? "Medium" : priorities[0] ?? "";
  const requiredSubtaskFields = cfg?.fields.filter(field =>
    field.required && (!field.issue_type || field.issue_type === subtaskType),
  ) ?? [];
  const canQueueSubtask = draftSubtaskTitle.trim().length >= 2 && !!subtaskType && !!subtaskPriority
    && requiredSubtaskFields.every(field => {
      const value = draftSubtaskValues[field.id];
      return typeof value === "number" ? Number.isFinite(value)
        : typeof value === "string" ? value.trim().length > 0
        : Array.isArray(value) && value.length > 0;
    });
  const canQueueLink = draftLinkTarget.trim().length > 0;

  React.useEffect(() => {
    setValues({});
    setStatusId("");
    setSelectedLabels([]);
    setSubtasks([]);
    setLinks([]);
    setDraftSubtaskTitle("");
    setDraftSubtaskType(undefined);
    setDraftSubtaskValues({});
    setDraftLinkTarget("");
    setDraftLinkType("relates_to");
    setOpenComposer(undefined);
  }, [isOpen, currentProject?.id, initialStatusId]);

  const handleToggleLabel = (labelId: string) => {
    setSelectedLabels(prev =>
      prev.includes(labelId)
        ? prev.filter(id => id !== labelId)
        : [...prev, labelId]
    );
  };

  function resetDrafts() {
    setTitle("");
    setDescription("");
    setDueDate("");
    setStoryPoints("");
    setSelectedLabels([]);
    setSubtasks([]);
    setLinks([]);
    setDraftSubtaskTitle("");
    setDraftSubtaskType(undefined);
    setDraftSubtaskValues({});
    setDraftLinkTarget("");
    setDraftLinkType("relates_to");
    setOpenComposer(undefined);
  }

  function queueSubtask() {
    if (!canQueueSubtask) return;
    setSubtasks(prev => [
      ...prev,
      {
        id: `${draftId}-subtask-${prev.length}-${Date.now()}`,
        title: draftSubtaskTitle.trim(),
        type: subtaskType,
        custom_values: Object.fromEntries(
          requiredSubtaskFields.map(field => [field.id, draftSubtaskValues[field.id]]),
        ),
      },
    ]);
    setDraftSubtaskTitle("");
    setDraftSubtaskValues({});
    setOpenComposer(undefined);
  }

  function queueLink() {
    const target = draftLinkTarget.trim().toUpperCase();
    if (!target) return;
    if (links.some(link => link.target_identifier === target && link.link_type === draftLinkType)) {
      toast("That link is already queued", "error");
      return;
    }
    setLinks(prev => [
      ...prev,
      {
        id: `${draftId}-link-${prev.length}-${Date.now()}`,
        target_identifier: target,
        link_type: draftLinkType,
      },
    ]);
    setDraftLinkTarget("");
    setOpenComposer(undefined);
  }

  function submitOnEnter(event: KeyboardEvent, submit: () => void) {
    if (event.key !== "Enter" || event.defaultPrevented || event.nativeEvent.isComposing
      || !(event.target instanceof HTMLInputElement) || event.target.type === "checkbox") return;
    event.preventDefault();
    submit();
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cfg || !currentProject || !canSubmit || isLoading) return;

    try {
      setIsLoading(true);
      await api.issues.create(currentProject.id, {
        title: title.trim(),
        description: description.trim() || undefined,
        type: issueType,
        priority: issuePriority,
        custom_values: Object.fromEntries(Object.entries(values).filter(([id]) =>
          cfg.fields.some(field => field.id === id && (!field.issue_type || field.issue_type === issueType)),
        )),
        status_id: statusId,
        story_points: storyPoints ? Number(storyPoints) : undefined,
        due_date: dueDate ? new Date(dueDate).toISOString() : undefined,
        labels: selectedLabels.length > 0 ? selectedLabels : undefined,
        subtasks: subtasks.length
          ? subtasks.map(subtask => ({
              title: subtask.title,
              type: subtask.type,
              priority: subtaskPriority,
              custom_values: Object.keys(subtask.custom_values).length ? subtask.custom_values : undefined,
            }))
          : undefined,
        links: links.length
          ? links.map(link => ({
              target_identifier: link.target_identifier,
              link_type: link.link_type,
            }))
          : undefined,
      });

      toast("Issue created successfully!", "success");
      resetDrafts();
      onSuccess();
      onClose();
    } catch (err: any) {
      toast(err.message || "Failed to create issue", "error");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={"Create issue"}
      maxWidth="2xl"
    >
      {!currentProject ? (
        <div className="space-y-4 rounded-lg border border-border bg-secondary/50 p-5">
          <FolderKanban className="text-primary" />
          <p className="text-sm">Choose or create a project before adding an issue.</p>
          <Link to="/projects" onClick={onClose} className="inline-flex rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">View projects</Link>
        </div>
      ) : (
      <form onSubmit={handleSubmit} className="space-y-5">
        <div className="flex items-center gap-3">
          <span className="grid h-9 w-9 place-items-center rounded-lg bg-primary/10 text-primary"><FolderKanban size={18} /></span>
          <div><p className="text-xs text-muted-foreground">{"Project"}</p><p className="text-sm font-semibold">{currentProject.name} <span className="ml-1 font-mono text-xs text-muted-foreground">{currentProject.project_key}</span></p></div>
        </div>
        <Input
          label={"Summary"}
          minLength={2}
          maxLength={255}
          placeholder="What needs to be done?"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          required
        />

        <MarkdownEditor
          label="Description (optional)"
          value={description}
          onChange={setDescription}
          defaultMode="rich"
          mentionMembers={members.data ?? []}
          disabled={isLoading}
        />

        <fieldset className="space-y-3 rounded-lg border border-border bg-secondary/40 px-4 pb-4">
          <legend className="px-1 text-sm font-semibold"><SlidersHorizontal size={14} className="mr-2 inline text-primary" />{"Issue details"}</legend>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label htmlFor="new-issue-type" className="block text-xs font-semibold text-foreground/80 tracking-wide">
              {"Type"}
            </label>
            <SelectBox fullWidth
              id="new-issue-type"
              value={issueType}
              disabled={!issueType}
              onChange={(e) => setType(e.target.value as IssueType)}
            >
              {!issueType && <option value="">{configuration.isFetching ? "Loading types…" : "Types unavailable"}</option>}
              {cfg?.types.map(value => <option key={value} value={value}>{value}</option>)}
            </SelectBox>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="new-issue-priority" className="block text-xs font-semibold text-foreground/80 tracking-wide">
              {"Priority"}
            </label>
            <SelectBox fullWidth
              id="new-issue-priority"
              value={issuePriority}
              disabled={!issuePriority}
              onChange={(e) => setPriority(e.target.value as IssuePriority)}
            >
              {!issuePriority && <option value="">{configuration.isFetching ? "Loading priorities…" : "Priorities unavailable"}</option>}
              {cfg?.priorities.map(value => <option key={value} value={value}>{value}</option>)}
            </SelectBox>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label htmlFor="new-issue-statusId" className="block text-xs font-semibold text-foreground/80 tracking-wide">
              {"Status"}
            </label>
            <SelectBox fullWidth
              id="new-issue-statusId"
              value={statusId}
              onChange={(e) => setStatusId(e.target.value)}
              required
            >
              {!statuses.length && <option value="">{workflow.isFetching ? "Loading statuses" : "No statuses available"}</option>}
              {statuses.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </SelectBox>
          </div>

          <DateField
            label="Due date (optional)"
            value={dueDate}
            onChange={setDueDate}
          />
        </div>

        <Input
          label="Story points (optional)"
          type="number"
          min={0}
          max={100}
          placeholder="e.g. 3"
          value={storyPoints}
          onChange={(e) => setStoryPoints(e.target.value)}
        />

        <div className="space-y-2">
          <label className="text-xs font-semibold text-foreground tracking-wide block">
            {"Labels\", \"Labels"}
          </label>
          <ProjectLabelPicker selected={selectedLabels} toggle={handleToggleLabel} add={id => setSelectedLabels(prev => prev.includes(id) ? prev : [...prev,id])}/>
        </div>

        </fieldset>
        <CustomFields fields={cfg?.fields ?? []} kind={issueType} values={values} change={setValues}/>

        <div className="space-y-4 rounded-lg border border-border bg-secondary/30 px-4 py-3">
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
              <GitBranch className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
              <h3>Subtasks{subtasks.length ? ` (${subtasks.length})` : ""}</h3>
              <Button
                type="button"
                size="xs"
                variant="outline"
                className="ml-auto gap-1"
                disabled={isLoading}
                aria-expanded={openComposer === "subtask"}
                onClick={() => setOpenComposer(openComposer === "subtask" ? undefined : "subtask")}
              >
                <Plus className="size-3" aria-hidden="true" /> Add subtask
              </Button>
            </div>
            {subtasks.length > 0 && (
              <ul className="space-y-1">
                {subtasks.map(subtask => (
                  <li
                    key={subtask.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-background/70 px-2.5 py-1.5 text-xs"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">{subtask.type}</span>
                      <span className="truncate font-medium">{subtask.title}</span>
                    </div>
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      aria-label={`Remove subtask ${subtask.title}`}
                      disabled={isLoading}
                      onClick={() => setSubtasks(prev => prev.filter(item => item.id !== subtask.id))}
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <X className="size-3.5" aria-hidden="true" />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {openComposer === "subtask" && (
              <fieldset
                aria-label="New subtask"
                disabled={isLoading}
                className="min-w-0 space-y-2 rounded-lg border border-border bg-background/70 p-3"
                onKeyDown={event => submitOnEnter(event, queueSubtask)}
              >
                <Input
                  label="Subtask title"
                  value={draftSubtaskTitle}
                  maxLength={255}
                  onChange={event => setDraftSubtaskTitle(event.target.value)}
                />
                {types.length > 1 && (
                  <label className="block space-y-1 text-sm">
                    <span>Subtask type</span>
                    <SelectBox fullWidth value={subtaskType} onChange={event => setDraftSubtaskType(event.target.value)}>
                      {types.map(value => <option key={value} value={value}>{value}</option>)}
                    </SelectBox>
                  </label>
                )}
                <CustomFields
                  fields={requiredSubtaskFields}
                  kind={subtaskType}
                  values={draftSubtaskValues}
                  change={setDraftSubtaskValues}
                  nativeValidation={false}
                />
                {!cfg && <p className="text-sm text-muted-foreground">Issue configuration is unavailable.</p>}
                <Button type="button" size="sm" disabled={!canQueueSubtask} onClick={queueSubtask}>
                  Add subtask
                </Button>
              </fieldset>
            )}
          </div>

          <div className="space-y-2 border-t border-border/60 pt-3">
            <div className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
              <Link2 className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
              <h3>Linked issues{links.length ? ` (${links.length})` : ""}</h3>
              <Button
                type="button"
                size="xs"
                variant="outline"
                className="ml-auto gap-1"
                disabled={isLoading}
                aria-expanded={openComposer === "link"}
                onClick={() => setOpenComposer(openComposer === "link" ? undefined : "link")}
              >
                <Plus className="size-3" aria-hidden="true" /> Link issue
              </Button>
            </div>
            {links.length > 0 && (
              <ul className="space-y-1">
                {links.map(link => (
                  <li
                    key={link.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-background/70 px-2.5 py-1.5 text-xs"
                  >
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                        {link.link_type.replace(/_/g, " ")}
                      </span>
                      <span className="truncate font-mono font-medium text-primary">{link.target_identifier}</span>
                    </div>
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      aria-label={`Remove link to ${link.target_identifier}`}
                      disabled={isLoading}
                      onClick={() => setLinks(prev => prev.filter(item => item.id !== link.id))}
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <X className="size-3.5" aria-hidden="true" />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {openComposer === "link" && (
              <fieldset
                aria-label="New issue link"
                disabled={isLoading}
                className="flex min-w-0 flex-wrap items-end gap-2 rounded-lg border border-border bg-background/70 p-3"
                onKeyDown={event => submitOnEnter(event, queueLink)}
              >
                <SelectBox
                  aria-label="Link type"
                  value={draftLinkType}
                  onChange={event => setDraftLinkType(event.target.value)}
                >
                  {LINK_TYPES.map(option => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </SelectBox>
                <Input
                  aria-label="Target issue key"
                  placeholder="e.g. CORE-12"
                  value={draftLinkTarget}
                  onChange={event => setDraftLinkTarget(event.target.value.toUpperCase())}
                  className="min-w-[7rem] flex-1 font-mono"
                />
                <Button type="button" size="sm" disabled={!canQueueLink} onClick={queueLink}>
                  Add link
                </Button>
              </fieldset>
            )}
          </div>
        </div>

        {cfg?.usesBuiltInOptions && (
          <p className="text-xs text-muted-foreground">Using built-in issue options. Update the API to use workspace-specific fields.</p>
        )}
        {(!issueType || !issuePriority) && !configuration.isFetching && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-secondary/40 p-3 text-sm">
            <p role="status">Issue settings are unavailable. Reload them to create an issue.</p>
            <button type="button" onClick={() => void configuration.refetch()} className="font-medium text-primary underline">
              Retry
            </button>
          </div>
        )}
        {workflow.isError && !statuses.length && <button type="button" onClick={() => workflow.refetch()} className="text-sm text-primary underline">Retry loading statuses</button>}
        <div className="flex justify-end gap-2 pt-2 border-t border-border">
          <Button type="button" variant="outline" onClick={onClose}>
            {"Cancel"}
          </Button>
          <Button type="submit" disabled={!canSubmit} isLoading={isLoading}>
            {"Create Issue"}
          </Button>
        </div>
      </form>
      )}
    </Modal>
  );
}
