import { ProjectLabelPicker } from "../issues/ProjectLabelPicker";
import { AssigneePicker } from "../issues/AssigneePicker";
import { IssueSuggestInput } from "../issues/IssueSuggestInput";
import { useAuth } from "../../context/AuthContext";
import { SelectBox } from "../ui/SelectBox";
import { useIssueForm } from "../../context/useIssueForm";
import { useConfiguration } from "../../context/useConfiguration";
import { CustomFields } from "../CustomFields";
import type { Values } from "../../types/configuration";
import { DateField } from "../ui/DateField";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { FileCode2, FolderKanban, GitBranch, Link2, Plus, SlidersHorizontal, Trash2, X } from "lucide-react";
import React, { useId, useState, type KeyboardEvent } from "react";
import { Modal } from "../ui/Modal";
import { Input } from "../ui/Input";
import { MarkdownEditor } from "../MarkdownEditor";
import { Button } from "../ui/Button";
import { useWorkspace } from "../../context/WorkspaceContext";
import { api } from "../../lib/api";
import { findSimilarIssues } from "../../lib/duplicateMatch";
import { issuePath } from "../../lib/issueLinks";
import type { Issue, IssueStatus, IssueType, IssuePriority } from "../../types";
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
  initialBoardId?: string;
  onSuccess: () => void;
}

export function NewIssueModal({
  isOpen,
  onClose,
  statuses: suppliedStatuses,
  initialStatusId,
  initialBoardId,
  onSuccess,
}: NewIssueModalProps) {
    const cfg=useIssueForm();
  const configuration = useConfiguration();
  const [values,setValues]=useState<Values>({});
  const { currentProject } = useWorkspace();
  const { user } = useAuth();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [type, setType] = useState<string>("Task");
  const [priority, setPriority] = useState<IssuePriority>("Medium");
  const [storyPoints, setStoryPoints] = useState("");
  const [selectedLabels, setSelectedLabels] = useState<string[]>([]);
  const [selectedAssigneeIds, setSelectedAssigneeIds] = useState<string[]>([]);
  const [subtasks, setSubtasks] = useState<DraftSubtask[]>([]);
  const [links, setLinks] = useState<DraftLink[]>([]);
  const [draftSubtaskTitle, setDraftSubtaskTitle] = useState("");
  const [draftSubtaskType, setDraftSubtaskType] = useState<string>();
  const [draftSubtaskValues, setDraftSubtaskValues] = useState<Values>({});
  const [draftLinkTarget, setDraftLinkTarget] = useState("");
  const [draftLinkType, setDraftLinkType] = useState<string>("relates_to");
  const [selectedTemplateId, setSelectedTemplateId] = useState("");
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [newTemplateName, setNewTemplateName] = useState("");
  const [templateBusy, setTemplateBusy] = useState(false);
  const queryClient = useQueryClient();
  const draftId = useId();
  const workflow = useQuery({
    queryKey: ["project-workflow", currentProject?.id],
    queryFn: () => api.projects.get(currentProject!.id),
    enabled: isOpen && !!currentProject && !suppliedStatuses.length,
  });
  const templates = useQuery({
    queryKey: ["project-templates", currentProject?.id],
    queryFn: () => api.templates.list(currentProject!.id),
    enabled: isOpen && !!currentProject,
  });
  const workspaceId = currentProject?.workspace_id;
  const members = useQuery({
    queryKey: ["workspace-members", workspaceId],
    queryFn: () => api.workspaces.members(workspaceId!),
    enabled: isOpen && !!workspaceId,
  });
  const docs = useQuery({
    queryKey: ["project-docs", currentProject?.id],
    queryFn: () => api.projects.docs.list(currentProject!.id),
    enabled: isOpen && !!currentProject,
  });
  const boardsQuery = useQuery({
    queryKey: ["project-boards", currentProject?.id],
    queryFn: () => api.projects.boards.list(currentProject!.id),
    enabled: isOpen && !!currentProject,
  });
  const boards = boardsQuery.data ?? [];
  const [chosenBoardId, setChosenBoardId] = useState("");
  const defaultBoardId = boards.find(board => board.is_default)?.id ?? boards[0]?.id ?? "";
  const boardId = [chosenBoardId, initialBoardId, defaultBoardId]
    .find(id => id && boards.some(board => board.id === id)) ?? initialBoardId ?? "";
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

  const cachedProjectIssues = React.useMemo(() => {
    if (!isOpen || !currentProject) return [];
    const seen = new Map<string, Issue>();
    for (const prefix of ["board-issues", "dashboard-issues"]) {
      const entries = queryClient.getQueriesData<unknown>({ queryKey: [prefix] });
      for (const [, data] of entries) {
        const list: Issue[] = Array.isArray(data)
          ? data
          : data && typeof data === "object" && "issues" in data && Array.isArray((data as { issues: unknown }).issues)
            ? (data as { issues: Issue[] }).issues
            : [];
        for (const item of list) {
          if (item && typeof item.id === "string" && item.project_id === currentProject.id) {
            seen.set(item.id, item);
          }
        }
      }
    }
    return Array.from(seen.values());
  }, [isOpen, currentProject, queryClient]);

  const similarIssues = React.useMemo(
    () => findSimilarIssues(title, cachedProjectIssues, 3),
    [title, cachedProjectIssues],
  );

  React.useEffect(() => {
    void isOpen;
    void currentProject?.id;
    void initialStatusId;
    setValues({});
    setStatusId("");
    setSelectedLabels([]);
    setSelectedAssigneeIds([]);
    setSubtasks([]);
    setLinks([]);
    setDraftSubtaskTitle("");
    setDraftSubtaskType(undefined);
    setDraftSubtaskValues({});
    setDraftLinkTarget("");
    setDraftLinkType("relates_to");
    setSelectedTemplateId("");
    setSavingTemplate(false);
    setNewTemplateName("");
  }, [isOpen, currentProject?.id, initialStatusId]);

  const applyTemplate = (templateId: string) => {
    setSelectedTemplateId(templateId);
    if (!templateId) return;
    const tpl = templates.data?.find((t) => t.id === templateId);
    if (!tpl) return;
    if (tpl.issue_type) setType(tpl.issue_type);
    if (tpl.priority) setPriority(tpl.priority as IssuePriority);
    if (tpl.default_title != null) setTitle(tpl.default_title);
    if (tpl.default_description != null) setDescription(tpl.default_description);
  };

  const handleSaveTemplate = async () => {
    const name = newTemplateName.trim();
    if (!currentProject || !name || templateBusy) return;
    setTemplateBusy(true);
    try {
      const created = await api.templates.create(currentProject.id, {
        name,
        issue_type: issueType || "Task",
        priority: issuePriority || "Medium",
        default_title: title.trim() || undefined,
        default_description: description.trim() || undefined,
      });
      await queryClient.invalidateQueries({ queryKey: ["project-templates", currentProject.id] });
      setSelectedTemplateId(created.id);
      setNewTemplateName("");
      setSavingTemplate(false);
      toast("Template saved", "success");
    } catch (err: any) {
      toast(err.message || "Could not save template", "error");
    } finally {
      setTemplateBusy(false);
    }
  };

  const handleDeleteTemplate = async (templateId: string) => {
    if (!currentProject || !templateId || templateBusy) return;
    setTemplateBusy(true);
    try {
      await api.templates.delete(currentProject.id, templateId);
      await queryClient.invalidateQueries({ queryKey: ["project-templates", currentProject.id] });
      if (selectedTemplateId === templateId) setSelectedTemplateId("");
      toast("Template deleted", "success");
    } catch (err: any) {
      toast(err.message || "Could not delete template", "error");
    } finally {
      setTemplateBusy(false);
    }
  };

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
    setSelectedAssigneeIds([]);
    setSubtasks([]);
    setLinks([]);
    setDraftSubtaskTitle("");
    setDraftSubtaskType(undefined);
    setDraftSubtaskValues({});
    setDraftLinkTarget("");
    setDraftLinkType("relates_to");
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
        board_id: boardId || undefined,
        assignee_ids: selectedAssigneeIds.length > 0 ? selectedAssigneeIds : undefined,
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
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="grid h-9 w-9 place-items-center rounded-lg bg-primary/10 text-primary"><FolderKanban size={18} /></span>
            <div><p className="text-xs text-muted-foreground">{"Project"}</p><p className="text-sm font-semibold">{currentProject.name} <span className="ml-1 font-mono text-xs text-muted-foreground">{currentProject.project_key}</span></p></div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <FileCode2 className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
            <SelectBox
              aria-label="Issue template"
              value={selectedTemplateId}
              disabled={templateBusy}
              onChange={(e) => applyTemplate(e.target.value)}
            >
              <option value="">No template</option>
              {templates.data?.map((tpl) => (
                <option key={tpl.id} value={tpl.id}>{tpl.name}</option>
              ))}
            </SelectBox>
            {selectedTemplateId && (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                aria-label="Delete selected template"
                disabled={templateBusy}
                onClick={() => void handleDeleteTemplate(selectedTemplateId)}
                className="text-muted-foreground hover:text-destructive"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            )}
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={templateBusy}
              onClick={() => setSavingTemplate((open) => !open)}
            >
              {savingTemplate ? "Cancel" : "Save template"}
            </Button>
          </div>
        </div>
        {savingTemplate && (
          <div className="flex flex-wrap items-end gap-2 rounded-lg border border-border bg-secondary/40 p-3">
            <div className="min-w-[12rem] flex-1">
              <Input
                label="Template name"
                placeholder="e.g. Bug Report"
                value={newTemplateName}
                maxLength={80}
                onChange={(e) => setNewTemplateName(e.target.value)}
              />
            </div>
            <Button
              type="button"
              size="sm"
              disabled={!newTemplateName.trim() || templateBusy}
              isLoading={templateBusy}
              onClick={() => void handleSaveTemplate()}
            >
              Save
            </Button>
          </div>
        )}
        <Input
          label={"Summary"}
          minLength={2}
          maxLength={255}
          placeholder="What needs to be done?"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          required
        />
        {similarIssues.length > 0 && (
          <div
            role="status"
            className="rounded-lg border border-warning/35 bg-warning/10 px-3 py-2 text-xs"
          >
            <p className="font-semibold text-warning">Possible duplicate issues:</p>
            <ul className="mt-1 space-y-1">
              {similarIssues.map((match) => (
                <li key={match.id} className="flex items-center justify-between gap-2">
                  <Link
                    to={issuePath(match.id)}
                    onClick={onClose}
                    className="min-w-0 truncate text-foreground hover:text-primary hover:underline"
                  >
                    <span className="mr-1.5 font-mono text-muted-foreground">{match.identifier}</span>
                    {match.title}
                  </Link>
                  {match.status_name && (
                    <span className="shrink-0 rounded bg-background/80 px-1.5 py-0.5 text-[11px] text-muted-foreground">
                      {match.status_name}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        <MarkdownEditor
          label="Description (optional)"
          value={description}
          onChange={setDescription}
          defaultMode="rich"
          mentionMembers={members.data ?? []}
          mentionDocs={docs.data ?? []}
          disabled={isLoading}
          placeholder="Write a description… Type @ to mention a member or doc"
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

          {boards.length > 1 && (
            <div className="space-y-1.5">
              <label htmlFor="new-issue-boardId" className="block text-xs font-semibold text-foreground/80 tracking-wide">
                {"Board"}
              </label>
              <SelectBox
                fullWidth
                id="new-issue-boardId"
                value={boardId}
                onChange={(e) => setChosenBoardId(e.target.value)}
              >
                {boards.map((board) => (
                  <option key={board.id} value={board.id}>
                    {board.name}
                    {board.is_default ? " (default)" : ""}
                  </option>
                ))}
              </SelectBox>
            </div>
          )}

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
          <span className="text-xs font-semibold text-foreground tracking-wide block">
            Assignees
          </span>
          <AssigneePicker
            members={members.data ?? []}
            selectedIds={selectedAssigneeIds}
            onChange={setSelectedAssigneeIds}
            disabled={isLoading}
            loading={members.isPending}
            currentUserId={user?.id}
          />
        </div>

        <div className="space-y-2">
          <p className="text-xs font-semibold text-foreground tracking-wide block">
            Labels
          </p>
          <ProjectLabelPicker selected={selectedLabels} toggle={handleToggleLabel} add={id => setSelectedLabels(prev => prev.includes(id) ? prev : [...prev,id])}/>
        </div>

        </fieldset>
        <CustomFields fields={cfg?.fields ?? []} kind={issueType} values={values} change={setValues}/>

        <div className="space-y-4 rounded-lg border border-border bg-secondary/30 px-4 py-3">
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
              <GitBranch className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
              <h3>Subtasks ({subtasks.length})</h3>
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
            <fieldset
              aria-label="New subtask"
              disabled={isLoading}
              className="min-w-0 space-y-2"
              onKeyDown={event => submitOnEnter(event, queueSubtask)}
            >
              <div className="flex min-w-0 items-center gap-2">
                <div className="min-w-0 flex-1">
                  <Input
                    aria-label="Subtask title"
                    placeholder="Add subtask..."
                    value={draftSubtaskTitle}
                    maxLength={255}
                    onChange={event => setDraftSubtaskTitle(event.target.value)}
                  />
                </div>
                <Button type="button" size="sm" variant="secondary" className="shrink-0 gap-1" disabled={!canQueueSubtask} onClick={queueSubtask}>
                  <Plus className="size-3" aria-hidden="true" /> Add
                </Button>
              </div>
              {types.length > 1 && (
                <label className="block space-y-1 text-sm">
                  <span>Subtask type</span>
                  <SelectBox fullWidth value={subtaskType} onChange={event => setDraftSubtaskType(event.target.value)}>
                    {types.map(value => <option key={value} value={value}>{value}</option>)}
                  </SelectBox>
                </label>
              )}
              {requiredSubtaskFields.length > 0 && (
                <CustomFields
                  fields={requiredSubtaskFields}
                  kind={subtaskType}
                  values={draftSubtaskValues}
                  change={setDraftSubtaskValues}
                  nativeValidation={false}
                />
              )}
            </fieldset>
          </div>

          <div className="space-y-2 border-t border-border/60 pt-3">
            <div className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
              <Link2 className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
              <h3>Linked Issues ({links.length})</h3>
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
            <fieldset
              aria-label="New issue link"
              disabled={isLoading}
              className="flex min-w-0 items-center gap-2"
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
              <IssueSuggestInput
                projectId={currentProject?.id ?? ""}
                value={draftLinkTarget}
                onChange={setDraftLinkTarget}
                excludeIdentifiers={links.map((lk) => lk.target_identifier)}
                placeholder="Search by key or title (e.g. CORE-12)"
                disabled={isLoading}
              />
              <Button type="button" size="sm" variant="secondary" className="shrink-0" disabled={!canQueueLink} onClick={queueLink}>
                Link
              </Button>
            </fieldset>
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
