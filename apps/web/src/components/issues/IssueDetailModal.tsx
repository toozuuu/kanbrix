import { ProjectLabelPicker } from "./ProjectLabelPicker";
import { IssueTypeIcon } from "./IssueTypeIcon";
import { IssueRelationsPanel } from "./IssueRelationsPanel";
import { ConfirmAction } from "../ui/ActionDialogs";
import { SelectBox } from "../ui/SelectBox";
import { DateField } from "../ui/DateField";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "../../context/AuthContext";
import { Attachments } from "./Attachments";
import { Markdown, MarkdownEditor } from "../MarkdownEditor";
import React, { useMemo, useState, useEffect } from "react";
import { useIssueForm } from "../../context/useIssueForm";
import { useConfiguration } from "../../context/useConfiguration";
import { useWorkspace } from "../../context/WorkspaceContext";
import { CustomFields } from "../CustomFields";
import type { Values } from "../../types/configuration";
import { Modal } from "../ui/Modal";
import { Button } from "../ui/Button";
import { Avatar } from "../ui/Avatar";
import { LabelBadge } from "../ui/LabelBadge";
import { Issue, Comment, IssueStatus } from "../../types";
import { api } from "../../lib/api";
import { issuePath } from "../../lib/issueLinks";
import { useToast } from "../ui/Toast";
import { cn, formatDate, formatRelativeTime } from "../../lib/utils";
import { History, Link2, Pencil, Trash2, Send, MessageSquare, UserRound } from "lucide-react";

type IssueDraft = {
  title: string;
  description: string;
  type: string;
  priority: string;
  status_id: string;
  assignee_id: string | null;
  sprint_id: string | null;
  due_date: string | null;
  custom_values: Values;
  labels: string[];
};

function createDraft(issue: Issue): IssueDraft {
  return {
    title: issue.title,
    description: issue.description ?? "",
    type: issue.type,
    priority: issue.priority,
    status_id: issue.status_id,
    assignee_id: issue.assignee_id ?? null,
    sprint_id: issue.sprint_id ?? null,
    due_date: issue.due_date?.slice(0, 10) ?? null,
    custom_values: issue.custom_values ?? {},
    labels: (issue.labels ?? []).map(label => label.id).sort(),
  };
}

function PropertyRow({
  label,
  children,
  align = "center",
}: {
  label: string;
  children: React.ReactNode;
  align?: "center" | "start";
}) {
  return (
    <div className={cn(
      "grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-1 border-b border-border/40 py-2.5 last:border-b-0",
      align === "center" ? "items-center" : "items-start",
    )}>
      <dt className="pt-0.5 text-xs text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-sm text-foreground">{children}</dd>
    </div>
  );
}

function MetaChip({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex max-w-full items-center truncate rounded-md border border-border/70 bg-background/80 px-2 py-0.5 text-xs font-medium text-foreground">
      {children}
    </span>
  );
}

interface IssueDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  issue: Issue | null;
  statuses: IssueStatus[];
  onIssueUpdated: (issue: Issue) => void;
  onIssueDeleted: () => void;
}

export function IssueDetailModal({
  isOpen,
  onClose,
  issue,
  statuses,
  onIssueUpdated,
  onIssueDeleted,
}: IssueDetailModalProps) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const cfg = useIssueForm();
  const restrictions = useConfiguration().data?.configuration?.restrictions;
  const { currentWorkspace } = useWorkspace();
  const { user } = useAuth();
  const role = currentWorkspace?.role;
  const canEditIssues = !!role && role !== "Viewer" && (role === "Owner" || !restrictions?.[role]?.includes("edit_issues"));
  const projectId = issue?.project_id;
  const workspaceId = currentWorkspace?.id;
  const sprints = useQuery({
    queryKey: ["project-sprints", projectId],
    queryFn: () => api.sprints.list(projectId!),
    enabled: isOpen && !!projectId,
  });
  const members = useQuery({
    queryKey: ["issue-assignees", workspaceId],
    queryFn: () => api.workspaces.members(workspaceId!),
    enabled: isOpen && !!workspaceId,
  });
  const [comments, setComments] = useState<Comment[]>([]);
  const [activityView, setActivityView] = useState<"comments" | "history">("comments");
  const [newComment, setNewComment] = useState("");
  const [isSubmittingComment, setIsSubmittingComment] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [editor, setEditor] = useState<{ original: IssueDraft; draft: IssueDraft } | null>(null);
  const [saveError, setSaveError] = useState("");
  const { toast } = useToast();
  const draft = editor?.draft;

  const isDirty = useMemo(() => {
    if (!editor) return false;
    return JSON.stringify(editor.draft) !== JSON.stringify(editor.original);
  }, [editor]);

  function changeDraft(fields: Partial<IssueDraft>) {
    setEditor(current => current && { ...current, draft: { ...current.draft, ...fields } });
  }

  function cancelEditing() {
    setEditor(null);
    setSaveError("");
  }

  function startEditing() {
    if (!issue || !canEditIssues) return;
    const original = createDraft(issue);
    setEditor({ original, draft: { ...original } });
    setSaveError("");
  }

  const issueId = issue?.id;
  const history = useQuery({
    queryKey: ["issue-history", workspaceId, issueId],
    queryFn: () => api.workspaces.activity(workspaceId!, issueId!),
    enabled: isOpen && !!workspaceId && !!issueId && activityView === "history",
  });
  const historyEntries = history.data?.filter(entry => entry.entity_type === "issue" && entry.entity_id === issueId);
  useEffect(() => {
    setEditor(null);
    setSaveError("");
    setComments([]);
    setNewComment("");
    setActivityView("comments");
    if (!isOpen || !issueId) return;
    let active = true;
    api.comments.list(issueId).then(list => {
      if (active) setComments(list);
    }).catch(error => {
      if (active) console.error("Failed to load comments", error);
    });
    return () => { active = false; };
  }, [isOpen, issueId]);

  if (!issue) return null;

  const statusName = statuses.find(status => status.id === (draft?.status_id ?? issue.status_id))?.name
    ?? issue.status_name;
  const sprintName = sprints.data?.find(sprint => sprint.id === (draft?.sprint_id ?? issue.sprint_id))?.name
    ?? (issue.sprint_id ? "Current sprint" : "No sprint");
  const visibleFields = cfg?.fields.filter(field => !field.issue_type || field.issue_type === (draft?.type ?? issue.type)) ?? [];
  const archivedValues = Object.entries(issue.custom_values ?? {}).filter(([id]) => cfg && !cfg.fields.some(field => field.id === id));

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!editor || isUpdating) return;
    const { original, draft: next } = editor;
    if (!next.title.trim()) {
      setSaveError("Enter an issue title.");
      return;
    }
    const fields = Object.fromEntries(
      Object.entries(next).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(original[key as keyof IssueDraft])),
    ) as Partial<IssueDraft>;
    if (!Object.keys(fields).length) {
      cancelEditing();
      return;
    }
    if (fields.due_date) fields.due_date += "T00:00:00Z";

    setSaveError("");
    setIsUpdating(true);
    try {
      const updated = await api.issues.update(issue.id, fields);
      onIssueUpdated(updated);
      if (activityView === "history") void history.refetch();
      cancelEditing();
      toast("Issue updated", "success");
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Failed to update issue");
    } finally {
      setIsUpdating(false);
    }
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newComment.trim()) return;

    try {
      setIsSubmittingComment(true);
      const created = await api.comments.create(issue.id, { body: newComment.trim() });
      setComments(prev => [...prev, created]);
      setNewComment("");
      toast("Comment posted", "success");
    } catch (err: any) {
      toast(err.message || "Failed to post comment", "error");
    } finally {
      setIsSubmittingComment(false);
    }
  };

  const handleDelete = async () => {
    setConfirmDelete(false);

    try {
      await api.issues.delete(issue.id);
      toast("Issue deleted", "success");
      onIssueDeleted();
      onClose();
    } catch (err: any) {
      toast(err.message || "Failed to delete issue", "error");
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => {
        if (isUpdating) return;
        if (draft) cancelEditing();
        else onClose();
      }}
      onKeyDown={event => {
        if (!draft || isUpdating || confirmDelete || !user || event.key !== "l" || event.defaultPrevented ||
            event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ||
            (event.target instanceof Element && event.target.closest("input,textarea,select,[contenteditable=true]"))) return;
        event.preventDefault();
        changeDraft({ assignee_id: user.id });
      }}
      title={issue.identifier}
      description={issue.project_key}
      maxWidth="issue"
    >
      <form className="space-y-5" onSubmit={handleSave}>
        <fieldset disabled={isUpdating} className="min-w-0 space-y-5">
          <header className="space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1 space-y-2">
                {draft ? (
                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-muted-foreground">{"Title"}</span>
                    <input
                      type="text"
                      autoFocus
                      required
                      maxLength={255}
                      value={draft.title}
                      onChange={event => changeDraft({ title: event.target.value })}
                      className="w-full rounded-lg border border-input bg-background px-3 py-2 text-xl font-semibold tracking-tight text-foreground shadow-sm outline-none transition-[border-color,box-shadow] focus:border-primary focus:ring-2 focus:ring-primary/20"
                    />
                  </label>
                ) : (
                  <h3 className="min-w-0 break-words text-2xl font-semibold tracking-tight text-foreground">
                    {issue.title}
                  </h3>
                )}
                <div className="flex flex-wrap items-center gap-1.5">
                  <MetaChip>{statusName}</MetaChip>
                  <MetaChip>{draft?.priority ?? issue.priority}</MetaChip>
                  <MetaChip>
                    <span className="inline-flex items-center gap-1">
                      <IssueTypeIcon type={draft?.type ?? issue.type} className="h-3 w-3" />
                      <span>{draft?.type ?? issue.type}</span>
                    </span>
                  </MetaChip>
                  {draft && isDirty && (
                    <span className="inline-flex items-center rounded-md border border-warning/30 bg-warning/10 px-2 py-0.5 text-xs font-medium text-warning">
                      Unsaved changes
                    </span>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2">
                {draft ? (
                  <>
                    <Button type="submit" size="sm" isLoading={isUpdating}>
                      {"Save"}
                    </Button>
                    <Button type="button" variant="outline" size="sm" onClick={cancelEditing}>
                      {"Cancel"}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => setConfirmDelete(true)}
                      className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                      title="Delete issue"
                      aria-label="Delete issue"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    className="gap-1.5"
                    disabled={!canEditIssues}
                    title={!canEditIssues ? "You do not have permission to edit issues" : undefined}
                    onClick={startEditing}
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    {"Edit issue"}
                  </Button>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(new URL(issuePath(issue.id), window.location.origin).href);
                      toast("Issue link copied", "success");
                    } catch {
                      toast("Could not copy issue link", "error");
                    }
                  }}
                >
                  <Link2 className="h-4 w-4" aria-hidden="true" />
                  {"Copy issue link"}
                </Button>
              </div>
            </div>
            {saveError && <p role="alert" className="text-sm text-destructive">{saveError}</p>}
          </header>

          <div className="grid min-w-0 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(16.5rem,20rem)]">
            <div className="min-w-0 space-y-5">
              <section className="space-y-2 rounded-xl border border-border/70 bg-background/40 p-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-foreground">{"Description"}</h3>
                  {!draft && !issue.description && canEditIssues && (
                    <button
                      type="button"
                      onClick={startEditing}
                      className="text-xs font-medium text-primary hover:underline"
                    >
                      Add description
                    </button>
                  )}
                </div>
                {draft ? (
                  <MarkdownEditor
                    label={"Edit description"}
                    value={draft.description}
                    onChange={description => changeDraft({ description })}
                    defaultMode="rich"
                  />
                ) : issue.description ? (
                  <div className="prose-issue text-sm leading-relaxed text-foreground">
                    <Markdown text={issue.description} />
                  </div>
                ) : (
                  <p className="rounded-lg border border-dashed border-border/80 bg-secondary/20 px-3 py-6 text-center text-sm text-muted-foreground">
                    No description yet.
                  </p>
                )}
              </section>

              <section className="space-y-4">
                <Attachments issue={issue.id} readOnly={!draft} />
                <IssueRelationsPanel
                  issue={issue}
                  statuses={statuses}
                  readOnly={!draft}
                  onChanged={() => onIssueUpdated(issue)}
                />
              </section>

              <section className="space-y-3 rounded-xl border border-border/70 bg-card p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                    <MessageSquare className="h-4 w-4 text-primary" aria-hidden="true" />
                    Activity
                  </div>
                  <div className="inline-flex rounded-lg border border-border/70 bg-secondary/40 p-0.5" role="group" aria-label="Issue activity view">
                    <button
                      type="button"
                      aria-pressed={activityView === "comments"}
                      onClick={() => setActivityView("comments")}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors",
                        activityView === "comments"
                          ? "bg-background text-foreground shadow-sm"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                      Comments ({comments.length})
                    </button>
                    <button
                      type="button"
                      aria-pressed={activityView === "history"}
                      onClick={() => setActivityView("history")}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors",
                        activityView === "history"
                          ? "bg-background text-foreground shadow-sm"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <History className="h-3.5 w-3.5" aria-hidden="true" />
                      History
                    </button>
                  </div>
                </div>

                {activityView === "comments" ? (
                  <div className="space-y-3">
                    <div className="space-y-2.5">
                      {comments.map(comment => (
                        <article
                          key={comment.id}
                          className="flex gap-3 rounded-lg border border-border/50 bg-secondary/15 px-3 py-2.5"
                        >
                          <Avatar name={comment.author_name} src={comment.author_avatar_url} size="sm" className="mt-0.5 shrink-0" />
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-baseline justify-between gap-2">
                              <span className="text-sm font-semibold text-foreground">{comment.author_name}</span>
                              <time className="text-xs text-muted-foreground" dateTime={comment.created_at}>
                                {formatRelativeTime(comment.created_at)}
                              </time>
                            </div>
                            <Markdown text={comment.body} />
                          </div>
                        </article>
                      ))}

                      {comments.length === 0 && (
                        <p className="rounded-lg border border-dashed border-border/70 px-3 py-5 text-center text-sm text-muted-foreground">
                          No comments yet. Start the discussion below.
                        </p>
                      )}
                    </div>

                    <form onSubmit={handleAddComment} className="space-y-2 border-t border-border/60 pt-3">
                      <MarkdownEditor
                        className="w-full"
                        label={"Add a comment"}
                        value={newComment}
                        onChange={setNewComment}
                        defaultMode="rich"
                      />
                      <div className="flex justify-end">
                        <Button size="sm" type="submit" isLoading={isSubmittingComment} className="gap-1.5">
                          <Send className="h-3.5 w-3.5" aria-hidden="true" />
                          Post comment
                        </Button>
                      </div>
                    </form>
                  </div>
                ) : (
                  <div className="space-y-2 text-sm" aria-live="polite">
                    {history.isPending && <p className="text-muted-foreground">Loading issue history…</p>}
                    {history.isError && (
                      <button type="button" className="text-primary underline" onClick={() => void history.refetch()}>
                        Retry history
                      </button>
                    )}
                    {historyEntries?.length === 0 && (
                      <p className="rounded-lg border border-dashed border-border/70 px-3 py-5 text-center text-muted-foreground">
                        No recorded changes.
                      </p>
                    )}
                    {historyEntries?.map(entry => (
                      <div
                        key={entry.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-secondary/10 px-3 py-2"
                      >
                        <span className="text-sm text-foreground">
                          <span className="font-medium">{entry.actor_name ?? "System"}</span>
                          <span className="text-muted-foreground"> · {entry.action}</span>
                        </span>
                        <time className="text-xs text-muted-foreground" dateTime={entry.created_at}>
                          {formatRelativeTime(entry.created_at)}
                        </time>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>

            <aside
              aria-label={"Issue details"}
              className="min-w-0 space-y-1 rounded-xl border border-border/70 bg-secondary/25 p-3 sm:p-4 lg:sticky lg:top-0"
            >
              <div className="mb-1 flex items-center justify-between gap-2 px-0.5">
                <h3 className="text-sm font-semibold text-foreground">{"Issue details"}</h3>
                {!draft && (
                  <button
                    type="button"
                    onClick={startEditing}
                    className="text-xs font-medium text-primary hover:underline"
                  >
                    Edit fields
                  </button>
                )}
              </div>

              <dl className="min-w-0">
                <PropertyRow label={"Status"}>
                  {draft ? (
                    <SelectBox
                      fullWidth
                      aria-label={"Status"}
                      value={draft.status_id}
                      unavailableLabel={issue.status_name}
                      onChange={event => changeDraft({ status_id: event.target.value })}
                      disabled={isUpdating}
                    >
                      {statuses.map(status => (
                        <option key={status.id} value={status.id}>{status.name}</option>
                      ))}
                    </SelectBox>
                  ) : statusName}
                </PropertyRow>

                <PropertyRow label={"Priority"}>
                  {draft ? (
                    <SelectBox
                      fullWidth
                      aria-label={"Priority"}
                      value={draft.priority}
                      onChange={event => changeDraft({ priority: event.target.value })}
                      disabled={isUpdating}
                    >
                      {Array.from(new Set([issue.priority, ...(cfg?.priorities ?? [])])).map(value => (
                        <option key={value}>{value}</option>
                      ))}
                    </SelectBox>
                  ) : issue.priority}
                </PropertyRow>

                <PropertyRow label={"Type"}>
                  {draft ? (
                    <SelectBox
                      fullWidth
                      aria-label={"Type"}
                      value={draft.type}
                      onChange={event => changeDraft({ type: event.target.value })}
                      disabled={isUpdating}
                    >
                      {Array.from(new Set([issue.type, draft.type, ...(cfg?.types ?? [])])).map(value => (
                        <option key={value} value={value}>{value}</option>
                      ))}
                    </SelectBox>
                  ) : issue.type}
                </PropertyRow>

                <PropertyRow label="Assignee">
                  {draft ? (
                    <div className="space-y-1.5">
                      <SelectBox
                        fullWidth
                        value={draft.assignee_id ?? ""}
                        unavailableLabel={issue.assignee_name ?? "Current assignee"}
                        disabled={isUpdating || members.isPending || members.isError}
                        onChange={event => changeDraft({ assignee_id: event.target.value || null })}
                      >
                        <option value="">{members.isPending ? "Loading assignees…" : "Unassigned"}</option>
                        {members.data?.map(member => (
                          <option key={member.user_id} value={member.user_id}>{member.name}</option>
                        ))}
                      </SelectBox>
                      {user && draft.assignee_id !== user.id && (
                        <button
                          type="button"
                          disabled={isUpdating}
                          className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                          onClick={() => changeDraft({ assignee_id: user.id })}
                        >
                          <UserRound className="h-3 w-3" aria-hidden="true" />
                          Assign to me
                          <kbd className="rounded border border-border/70 bg-background px-1 text-[0.65rem] text-muted-foreground">L</kbd>
                        </button>
                      )}
                      {members.isError && (
                        <button type="button" className="block text-xs text-primary underline" onClick={() => void members.refetch()}>
                          Retry assignees
                        </button>
                      )}
                    </div>
                  ) : (
                    <span className="inline-flex items-center gap-2">
                      {issue.assignee_name ? <Avatar name={issue.assignee_name} src={issue.assignee_avatar_url} size="sm" /> : null}
                      {issue.assignee_name ?? "Unassigned"}
                    </span>
                  )}
                </PropertyRow>

                <PropertyRow label="Sprint">
                  {draft ? (
                    <div className="space-y-1.5">
                      <SelectBox
                        fullWidth
                        value={draft.sprint_id ?? ""}
                        unavailableLabel="Current sprint"
                        disabled={isUpdating || sprints.isPending || sprints.isError}
                        onChange={event => changeDraft({ sprint_id: event.target.value || null })}
                      >
                        <option value="">{sprints.isPending ? "Loading sprints…" : "No sprint"}</option>
                        {sprints.data
                          ?.filter(sprint => sprint.status !== "completed" || sprint.id === issue.sprint_id)
                          .map(sprint => (
                            <option key={sprint.id} value={sprint.id}>{sprint.name}</option>
                          ))}
                      </SelectBox>
                      {sprints.isError && (
                        <button type="button" className="text-xs text-primary underline" onClick={() => void sprints.refetch()}>
                          Retry sprints
                        </button>
                      )}
                    </div>
                  ) : sprintName}
                </PropertyRow>

                <PropertyRow label="Due date">
                  {draft ? (
                    <DateField
                      label="Due date"
                      hideLabel
                      value={draft.due_date ?? ""}
                      onChange={date => changeDraft({ due_date: date || null })}
                    />
                  ) : (
                    issue.due_date ? formatDate(issue.due_date.slice(0, 10)) : "—"
                  )}
                </PropertyRow>

                <PropertyRow label={"Labels"} align="start">
                  {draft ? (
                    <ProjectLabelPicker
                      selected={draft.labels}
                      toggle={id => changeDraft({
                        labels: draft.labels.includes(id)
                          ? draft.labels.filter(label => label !== id)
                          : [...draft.labels, id].sort(),
                      })}
                    />
                  ) : issue.labels?.length ? (
                    <div className="flex flex-wrap gap-1.5">
                      {issue.labels.map(label => <LabelBadge key={label.id} label={label} />)}
                    </div>
                  ) : (
                    <span className="text-muted-foreground">No labels</span>
                  )}
                </PropertyRow>

                {draft ? (
                  <div className="border-b border-border/40 py-2.5 last:border-b-0">
                    <CustomFields
                      fields={cfg?.fields ?? []}
                      kind={draft.type}
                      values={draft.custom_values}
                      change={custom_values => changeDraft({ custom_values })}
                    />
                  </div>
                ) : visibleFields.length > 0 ? (
                  visibleFields.map(field => {
                    const value = issue.custom_values?.[field.id];
                    const options = Array.isArray(value)
                      ? value.map(option => field.option_labels?.[option] || option).join(", ")
                      : value;
                    const display = typeof options === "string" && !Array.isArray(value)
                      ? field.option_labels?.[options] || options
                      : options;
                    return (
                      <PropertyRow key={field.id} label={field.label}>
                        {display == null || display === "" ? "—" : display}
                      </PropertyRow>
                    );
                  })
                ) : null}

                {archivedValues.length > 0 && (
                  <details className="border-b border-border/40 py-2.5 text-sm last:border-b-0">
                    <summary className="cursor-pointer text-xs text-muted-foreground">Archived field values</summary>
                    <div className="mt-2 space-y-1">
                      {archivedValues.map(([id, value]) => (
                        <p key={id} className="text-sm">{id}: {String(value ?? "")}</p>
                      ))}
                    </div>
                  </details>
                )}

                <PropertyRow label="Reporter">
                  <span className="inline-flex items-center gap-2">
                    <Avatar name={issue.reporter_name} src={issue.reporter_avatar_url} size="sm" />
                    {issue.reporter_name}
                  </span>
                </PropertyRow>
              </dl>

              <p className="px-0.5 pt-2 text-xs text-muted-foreground">
                Created {formatRelativeTime(issue.created_at)}
              </p>
            </aside>
          </div>
        </fieldset>

        {draft && (
          <div className="sticky bottom-0 -mx-1 flex flex-wrap items-center justify-between gap-3 border-t border-border/70 bg-card/95 px-1 py-3 backdrop-blur supports-[backdrop-filter]:bg-card/80">
            <p className="text-xs text-muted-foreground">
              {isDirty ? "You have unsaved changes." : "No changes yet."}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" onClick={cancelEditing} disabled={isUpdating}>
                {"Cancel"}
              </Button>
              <Button type="submit" size="sm" isLoading={isUpdating} disabled={!isDirty}>
                {"Save"}
              </Button>
            </div>
          </div>
        )}
      </form>

      {confirmDelete && (
        <ConfirmAction
          title="Delete issue?"
          description={`“${issue.title}” will be archived.`}
          action="Delete issue"
          onCancel={() => setConfirmDelete(false)}
          onConfirm={handleDelete}
        />
      )}
    </Modal>
  );
}
