import { ProjectLabelPicker } from "./ProjectLabelPicker";
import { CommentComposer } from "./CommentComposer";
import { IssueTypeIcon } from "./IssueTypeIcon";
import { IssueRelationsPanel } from "./IssueRelationsPanel";
import { IssueAutomation, IssueDevelopment } from "./IssueTools";
import { IssueTimeTools } from "./IssueTimeTools";
import { ConfirmAction } from "../ui/ActionDialogs";
import { SelectBox } from "../ui/SelectBox";
import { DateField } from "../ui/DateField";
import { Input } from "../ui/Input";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../../context/AuthContext";
import { Attachments } from "./Attachments";
import { CompactRichEditor, Markdown } from "../MarkdownEditor";
import React, { useMemo, useState, useEffect, useRef } from "react";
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
import { ArrowRightLeft, Copy, Eye, History, Link2, Lock, Pencil, ThumbsUp, Trash2, MessageSquare, UserRound } from "lucide-react";

const RESOLUTION_OPTIONS = ["Fixed", "Won't Do", "Duplicate", "Cannot Reproduce", "Done"] as const;
const SECURITY_LEVELS: Array<{ value: "workspace" | "members" | "admins"; label: string }> = [
  { value: "workspace", label: "Workspace" },
  { value: "members", label: "Members only" },
  { value: "admins", label: "Admins only" },
];

type IssueDraft = {
  title: string;
  description: string;
  type: string;
  priority: string;
  status_id: string;
  assignee_id: string | null;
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

function createDraft(issue: Issue): IssueDraft {
  return {
    title: issue.title,
    description: issue.description ?? "",
    type: issue.type,
    priority: issue.priority,
    status_id: issue.status_id,
    assignee_id: issue.assignee_id ?? null,
    sprint_id: issue.sprint_id ?? null,
    release_id: issue.release_id ?? null,
    component_id: issue.component_id ?? null,
    resolution: issue.resolution ?? null,
    start_date: issue.start_date?.slice(0, 10) ?? null,
    due_date: issue.due_date?.slice(0, 10) ?? null,
    security_level: issue.security_level ?? "workspace",
    story_points: issue.story_points ?? null,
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
  linkedCommentId?: string;
  onConnectCodingTool?: () => void;
  statuses: IssueStatus[];
  onIssueUpdated: (issue: Issue) => void;
  onIssueDeleted: () => void;
}

export function IssueDetailModal({
  isOpen,
  onClose,
  issue,
  linkedCommentId,
  onConnectCodingTool,
  statuses,
  onIssueUpdated,
  onIssueDeleted,
}: IssueDetailModalProps) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const client = useQueryClient();
  const cfg = useIssueForm();
  const restrictions = useConfiguration().data?.configuration?.restrictions;
  const { currentWorkspace } = useWorkspace();
  const { user } = useAuth();
  const role = currentWorkspace?.role;
  const canComment = !!role && role !== "Viewer";
  const canEditIssues = canComment && (role === "Owner" || !restrictions?.[role]?.includes("edit_issues"));
  const canDeleteIssues = role === "Owner";
  const canManageIntegrations = role === "Owner" || (role === "Admin" &&
    !restrictions?.[role]?.some(permission => permission === "manage_integrations" || permission === "manage_settings"));
  const projectId = issue?.project_id;
  const workspaceId = currentWorkspace?.id;
  const sprints = useQuery({
    queryKey: ["project-sprints", projectId],
    queryFn: () => api.sprints.list(projectId!),
    enabled: isOpen && !!projectId,
  });
  const members = useQuery({
    queryKey: ["workspace-members", workspaceId],
    queryFn: () => api.workspaces.members(workspaceId!),
    enabled: isOpen && !!workspaceId,
  });
  const docs = useQuery({
    queryKey: ["project-docs", projectId],
    queryFn: () => api.projects.docs.list(projectId!),
    enabled: isOpen && !!projectId,
  });
  const components = useQuery({
    queryKey: ["project-components", projectId],
    queryFn: () => api.components.list(projectId!),
    enabled: isOpen && Boolean(projectId && api.components?.list),
  });
  const releases = useQuery({
    queryKey: ["project-releases", projectId],
    queryFn: () => api.releases.list(projectId!),
    enabled: isOpen && Boolean(projectId && api.releases?.list),
  });
  const interactions = useQuery({
    queryKey: ["issue-interactions", issue?.id],
    queryFn: () => api.issues.interactions(issue!.id),
    enabled: isOpen && Boolean(issue?.id && api.issues?.interactions),
  });
  const [interactionBusy, setInteractionBusy] = useState(false);
  const [cloneBusy, setCloneBusy] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [targetProjectId, setTargetProjectId] = useState("");
  const [targetStatusId, setTargetStatusId] = useState("");
  const [moveBusy, setMoveBusy] = useState(false);
  const workspaceProjects = useQuery({
    queryKey: ["workspace-projects", workspaceId],
    queryFn: () => api.projects.list(workspaceId!),
    enabled: isOpen && moveOpen && Boolean(workspaceId && api.projects?.list),
  });
  const targetProjectDetail = useQuery({
    queryKey: ["project-workflow", targetProjectId],
    queryFn: () => api.projects.get(targetProjectId),
    enabled: isOpen && moveOpen && Boolean(targetProjectId && api.projects?.get),
  });
  const [comments, setComments] = useState<Comment[]>([]);
  const linkedCommentRef = useRef<HTMLElement>(null);
  const [activityView, setActivityView] = useState<"comments" | "history">("comments");
  const [newComment, setNewComment] = useState("");
  const [commentOpen, setCommentOpen] = useState(false);
  const [isSubmittingComment, setIsSubmittingComment] = useState(false);
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editingCommentBody, setEditingCommentBody] = useState("");
  const [isSavingCommentEdit, setIsSavingCommentEdit] = useState(false);
  const [deletingCommentId, setDeletingCommentId] = useState<string | null>(null);
  const [isUpdating, setIsUpdating] = useState(false);
  const [editor, setEditor] = useState<{ original: IssueDraft; draft: IssueDraft } | null>(null);
  const [saveError, setSaveError] = useState("");
  const [descriptionDraft, setDescriptionDraft] = useState<string | null>(null);
  const [descriptionError, setDescriptionError] = useState("");
  const { toast } = useToast();
  const draft = editor?.draft;
  const hasLinkedComment = !!linkedCommentId && comments.some(comment => comment.id === linkedCommentId);

  useEffect(() => {
    if (linkedCommentId) setActivityView("comments");
  }, [linkedCommentId]);

  useEffect(() => {
    if (activityView === "comments" && hasLinkedComment) {
      linkedCommentRef.current?.scrollIntoView?.({ block: "nearest" });
    }
  }, [activityView, hasLinkedComment, linkedCommentId]);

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
    setEditor({ original, draft: { ...original, description: descriptionDraft ?? original.description } });
    setSaveError("");
    cancelDescriptionEdit();
  }

  function cancelDescriptionEdit() {
    setDescriptionDraft(null);
    setDescriptionError("");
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
    cancelDescriptionEdit();
    setComments([]);
    setNewComment("");
    setCommentOpen(false);
    setEditingCommentId(null);
    setEditingCommentBody("");
    setDeletingCommentId(null);
    setActivityView("comments");
    if (!isOpen || !issueId) return;
    let active = true;
    api.comments.list(issueId).then(list => {
      if (active) setComments(current => [...list, ...current.filter(comment => !list.some(item => item.id === comment.id))]);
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
  const componentName = components.data?.find(c => c.id === (draft?.component_id ?? issue.component_id))?.name
    ?? (issue.component_id ? "Assigned component" : "None");
  const releaseName = releases.data?.find(r => r.id === (draft?.release_id ?? issue.release_id))?.name
    ?? (issue.release_id ? "Assigned release" : "None");
  const securityLabel = SECURITY_LEVELS.find(s => s.value === (draft?.security_level ?? issue.security_level ?? "workspace"))?.label
    ?? "Workspace";
  const otherProjects = (workspaceProjects.data ?? []).filter(p => p.id !== issue.project_id);
  const targetStatuses = targetProjectDetail.data?.statuses ?? [];
  const visibleFields = cfg?.fields.filter(field => !field.issue_type || field.issue_type === (draft?.type ?? issue.type)) ?? [];
  const archivedValues = Object.entries(issue.custom_values ?? {}).filter(([id]) => cfg && !cfg.fields.some(field => field.id === id));

  const handleToggleWatch = async () => {
    if (interactionBusy || !api.issues?.watch || !api.issues?.unwatch) return;
    setInteractionBusy(true);
    try {
      if (interactions.data?.watching) {
        await api.issues.unwatch(issue.id);
      } else {
        await api.issues.watch(issue.id);
      }
      await client.invalidateQueries({ queryKey: ["issue-interactions", issue.id] });
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not update watch status", "error");
    } finally {
      setInteractionBusy(false);
    }
  };

  const handleToggleVote = async () => {
    if (interactionBusy || !api.issues?.vote || !api.issues?.unvote) return;
    setInteractionBusy(true);
    try {
      if (interactions.data?.voted) {
        await api.issues.unvote(issue.id);
      } else {
        await api.issues.vote(issue.id);
      }
      await client.invalidateQueries({ queryKey: ["issue-interactions", issue.id] });
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not update vote", "error");
    } finally {
      setInteractionBusy(false);
    }
  };

  const handleClone = async () => {
    if (!canEditIssues || cloneBusy || !api.issues?.clone) return;
    setCloneBusy(true);
    try {
      const cloned = await api.issues.clone(issue.id, { include_subtasks: true });
      await client.invalidateQueries({ queryKey: ["board-issues"] });
      await client.invalidateQueries({ queryKey: ["dashboard-issues"] });
      toast(`Cloned as ${cloned.identifier}`, "success");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not clone issue", "error");
    } finally {
      setCloneBusy(false);
    }
  };

  const handleMoveAcrossProjects = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canEditIssues || moveBusy || !targetProjectId || !targetStatusId || !api.issues?.move) return;
    setMoveBusy(true);
    try {
      const moved = await api.issues.move(issue.id, {
        target_project_id: targetProjectId,
        target_status_id: targetStatusId,
      });
      await client.invalidateQueries({ queryKey: ["board-issues"] });
      await client.invalidateQueries({ queryKey: ["dashboard-issues"] });
      toast(`Moved to ${moved.identifier}`, "success");
      setMoveOpen(false);
      setTargetProjectId("");
      setTargetStatusId("");
      onIssueDeleted();
      onClose();
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not move issue", "error");
    } finally {
      setMoveBusy(false);
    }
  };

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
    if (fields.start_date) fields.start_date += "T00:00:00Z";

    setSaveError("");
    setIsUpdating(true);
    try {
      const updated = await api.issues.update(issue.id, fields);
      onIssueUpdated(updated);
      if (fields.status_id) void client.invalidateQueries({ queryKey: ["issue-automation", issue.id] });
      if (activityView === "history") void history.refetch();
      cancelEditing();
      toast("Issue updated", "success");
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Failed to update issue");
    } finally {
      setIsUpdating(false);
    }
  };

  const handleSaveDescription = async () => {
    if (!canEditIssues || descriptionDraft === null || isUpdating) return;
    if (descriptionDraft === (issue.description ?? "")) {
      cancelDescriptionEdit();
      return;
    }

    setDescriptionError("");
    setIsUpdating(true);
    try {
      const updated = await api.issues.update(issue.id, { description: descriptionDraft });
      onIssueUpdated(updated);
      if (activityView === "history") void history.refetch();
      cancelDescriptionEdit();
      toast("Description updated", "success");
    } catch (error) {
      setDescriptionError(error instanceof Error ? error.message : "Failed to update description");
    } finally {
      setIsUpdating(false);
    }
  };

  const handleAddComment = async () => {
    if (!canComment || isSubmittingComment || !newComment.trim()) return;

    try {
      setIsSubmittingComment(true);
      const created = await api.comments.create(issue.id, { body: newComment.trim() });
      setComments(prev => prev.some(comment => comment.id === created.id) ? prev : [...prev, created]);
      setNewComment("");
      setCommentOpen(false);
      toast("Comment posted", "success");
    } catch (err: any) {
      toast(err.message || "Failed to post comment", "error");
    } finally {
      setIsSubmittingComment(false);
    }
  };

  const handleSaveCommentEdit = async (commentId: string) => {
    const trimmed = editingCommentBody.trim();
    if (!trimmed || isSavingCommentEdit) return;

    try {
      setIsSavingCommentEdit(true);
      const updated = await api.comments.update(issue.id, commentId, { body: trimmed });
      setComments(prev => prev.map(comment => (comment.id === updated.id ? updated : comment)));
      setEditingCommentId(null);
      setEditingCommentBody("");
      toast("Comment updated", "success");
    } catch (err: any) {
      toast(err.message || "Failed to update comment", "error");
    } finally {
      setIsSavingCommentEdit(false);
    }
  };

  const handleDeleteComment = async (commentId: string) => {
    setDeletingCommentId(null);
    try {
      await api.comments.delete(issue.id, commentId);
      setComments(prev => prev.filter(comment => comment.id !== commentId));
      if (editingCommentId === commentId) {
        setEditingCommentId(null);
        setEditingCommentBody("");
      }
      toast("Comment deleted", "success");
    } catch (err: any) {
      toast(err.message || "Failed to delete comment", "error");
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
        else if (descriptionDraft !== null) cancelDescriptionEdit();
        else onClose();
      }}
      onKeyDown={event => {
        if (
          isUpdating ||
          confirmDelete ||
          event.defaultPrevented ||
          event.repeat ||
          event.ctrlKey ||
          event.metaKey ||
          event.altKey ||
          event.shiftKey ||
          (event.target instanceof Element &&
            (event.target.closest("dialog") !== event.currentTarget ||
             event.target.closest("input,textarea,select,[contenteditable=true]")))
        ) {
          return;
        }
        if (canComment && event.key.toLowerCase() === "m") {
          event.preventDefault();
          setActivityView("comments");
          setCommentOpen(true);
          return;
        }
        if (draft && user && event.key === "l") {
          event.preventDefault();
          changeDraft({ assignee_id: user.id });
        }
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
                  {(draft?.resolution ?? issue.resolution) && (
                    <MetaChip>{draft?.resolution ?? issue.resolution}</MetaChip>
                  )}
                  {(draft?.security_level ?? issue.security_level) && (draft?.security_level ?? issue.security_level) !== "workspace" && (
                    <MetaChip>
                      <span className="inline-flex items-center gap-1">
                        <Lock className="h-3 w-3" aria-hidden="true" />
                        <span>{securityLabel}</span>
                      </span>
                    </MetaChip>
                  )}
                  {draft && isDirty && (
                    <span className="inline-flex items-center rounded-md border border-warning/30 bg-warning/10 px-2 py-0.5 text-xs font-medium text-warning">
                      Unsaved changes
                    </span>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-1.5">
                {interactions.data && (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant={interactions.data.watching ? "secondary" : "outline"}
                      disabled={interactionBusy}
                      aria-pressed={interactions.data.watching}
                      aria-label={interactions.data.watching ? "Stop watching issue" : "Watch issue"}
                      title={interactions.data.watching ? "Stop watching" : "Watch issue"}
                      onClick={() => void handleToggleWatch()}
                      className="gap-1.5"
                    >
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      <span className="tabular-nums">{interactions.data.watcher_count}</span>
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={interactions.data.voted ? "secondary" : "outline"}
                      disabled={interactionBusy}
                      aria-pressed={interactions.data.voted}
                      aria-label={interactions.data.voted ? "Remove vote" : "Vote for issue"}
                      title={interactions.data.voted ? "Remove vote" : "Vote for issue"}
                      onClick={() => void handleToggleVote()}
                      className="gap-1.5"
                    >
                      <ThumbsUp className="h-3.5 w-3.5" aria-hidden="true" />
                      <span className="tabular-nums">{interactions.data.vote_count}</span>
                    </Button>
                  </>
                )}
                {draft ? (
                  <React.Fragment key="editing-actions">
                    <Button key="save-issue" type="submit" size="sm" isLoading={isUpdating}>
                      {"Save"}
                    </Button>
                    <Button key="cancel-edit" type="button" variant="outline" size="sm" onClick={cancelEditing}>
                      {"Cancel"}
                    </Button>
                    {canDeleteIssues && (
                      <Button
                        key="delete-issue"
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
                    )}
                  </React.Fragment>
                ) : (
                  <React.Fragment key="viewing-actions">
                    <Button
                      key="edit-issue"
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
                    {canEditIssues && (
                      <>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={cloneBusy}
                          isLoading={cloneBusy}
                          onClick={() => void handleClone()}
                          className="gap-1.5"
                          title="Clone issue"
                        >
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Clone</span>
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setTargetProjectId("");
                            setTargetStatusId("");
                            setMoveOpen(true);
                          }}
                          className="gap-1.5"
                          title="Move issue to another project"
                        >
                          <ArrowRightLeft className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Move</span>
                        </Button>
                      </>
                    )}
                  </React.Fragment>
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
                  {!draft && descriptionDraft === null && issue.description && canEditIssues && (
                    <button
                      type="button"
                      onClick={() => setDescriptionDraft(issue.description ?? "")}
                      className="text-xs font-medium text-primary hover:underline"
                    >
                      Edit description
                    </button>
                  )}
                </div>
                {draft || (canEditIssues && descriptionDraft !== null) ? (
                  <>
                    <CompactRichEditor
                      label="Edit description"
                      initialContent={draft?.description ?? descriptionDraft ?? ""}
                      onChange={description => draft ? changeDraft({ description }) : setDescriptionDraft(description)}
                      placeholder="Write a description… Type @ to mention a member or doc"
                      mentionMembers={members.data ?? []}
                      mentionDocs={docs.data ?? []}
                      autoFocus={!draft}
                      disabled={isUpdating}
                    />
                    {!draft && (
                      <>
                        {descriptionError && <p role="alert" className="text-sm text-destructive">{descriptionError}</p>}
                        <div className="flex items-center gap-2">
                          <Button type="button" size="sm" onClick={handleSaveDescription} isLoading={isUpdating}>Save</Button>
                          <Button type="button" size="sm" variant="ghost" onClick={cancelDescriptionEdit}>Cancel</Button>
                        </div>
                      </>
                    )}
                  </>
                ) : issue.description ? (
                  <div className="prose-issue text-sm leading-relaxed text-foreground">
                    <Markdown text={issue.description} />
                  </div>
                ) : canEditIssues ? (
                  <button
                    type="button"
                    onClick={() => setDescriptionDraft("")}
                    className="w-full rounded-lg border border-input bg-background px-3 py-2 text-left text-sm text-muted-foreground hover:border-primary/40 hover:text-foreground"
                  >
                    Add a description…
                  </button>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    No description yet.
                  </p>
                )}
              </section>

              <section className="space-y-4">
                <Attachments issue={issue.id} readOnly={!canEditIssues} />
                <IssueRelationsPanel
                  issue={issue}
                  statuses={statuses}
                  config={cfg}
                  readOnly={!canEditIssues}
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
                      {comments.map(comment => {
                        const isAuthor = !!user?.id && user.id === comment.author_id;
                        const canEditThisComment = canEditIssues && isAuthor;
                        const canDeleteThisComment = canEditIssues && (isAuthor || role === "Owner" || role === "Admin");
                        const isEditingThis = editingCommentId === comment.id;
                        const wasEdited =
                          Boolean(comment.updated_at && comment.created_at) &&
                          Math.abs(new Date(comment.updated_at).getTime() - new Date(comment.created_at).getTime()) > 1000;

                        return (
                          <article
                            key={comment.id}
                            ref={comment.id === linkedCommentId ? linkedCommentRef : undefined}
                            className={cn(
                              "flex gap-3 rounded-lg border px-3 py-2.5",
                              comment.id === linkedCommentId ? "border-primary/60 bg-primary/5" : "border-border/50 bg-secondary/15",
                            )}
                          >
                            <Avatar name={comment.author_name} src={comment.author_avatar_url} size="sm" className="mt-0.5 shrink-0" />
                            <div className="min-w-0 flex-1 space-y-1.5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-baseline gap-2">
                                  <span className="text-sm font-semibold text-foreground">{comment.author_name}</span>
                                  <time className="text-xs text-muted-foreground" dateTime={comment.created_at}>
                                    {formatRelativeTime(comment.created_at)}
                                  </time>
                                  {wasEdited && (
                                    <span className="text-[11px] text-muted-foreground">(edited)</span>
                                  )}
                                </div>
                                {!isEditingThis && (canEditThisComment || canDeleteThisComment) && (
                                  <div className="flex items-center gap-1">
                                    {canEditThisComment && (
                                      <button
                                        type="button"
                                        aria-label="Edit comment"
                                        onClick={() => {
                                          setEditingCommentId(comment.id);
                                          setEditingCommentBody(comment.body);
                                        }}
                                        className="rounded p-1 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                                      >
                                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                                      </button>
                                    )}
                                    {canDeleteThisComment && (
                                      <button
                                        type="button"
                                        aria-label="Delete comment"
                                        onClick={() => setDeletingCommentId(comment.id)}
                                        className="rounded p-1 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                              {isEditingThis ? (
                                <div className="space-y-2 pt-1">
                                  <CompactRichEditor
                                    key={comment.id}
                                    initialContent={comment.body}
                                    onChange={setEditingCommentBody}
                                    label="Edit comment"
                                    placeholder="Edit your comment…"
                                    autoFocus
                                  />
                                  <div className="flex items-center justify-end gap-2">
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="ghost"
                                      disabled={isSavingCommentEdit}
                                      onClick={() => {
                                        setEditingCommentId(null);
                                        setEditingCommentBody("");
                                      }}
                                    >
                                      Cancel
                                    </Button>
                                    <Button
                                      type="button"
                                      size="sm"
                                      disabled={!editingCommentBody.trim() || isSavingCommentEdit}
                                      isLoading={isSavingCommentEdit}
                                      onClick={() => void handleSaveCommentEdit(comment.id)}
                                    >
                                      Save
                                    </Button>
                                  </div>
                                </div>
                              ) : (
                                <Markdown text={comment.body} />
                              )}
                            </div>
                          </article>
                        );
                      })}

                      {comments.length === 0 && (
                        <p className="rounded-lg border border-dashed border-border/70 px-3 py-5 text-center text-sm text-muted-foreground">
                          No comments yet.
                        </p>
                      )}
                    </div>

                    {canComment && <CommentComposer
                      open={commentOpen}
                      onOpenChange={setCommentOpen}
                      value={newComment}
                      onChange={setNewComment}
                      onSubmit={handleAddComment}
                      submitting={isSubmittingComment}
                      userName={user?.name ?? "User"}
                      userAvatarUrl={user?.avatar_url}
                      members={members.data ?? []}
                      docs={docs.data ?? []}
                    />}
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
                {!draft && canEditIssues && (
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
                        aria-label="Assignee"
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
                        aria-label="Sprint"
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

                <PropertyRow label="Resolution">
                  {draft ? (
                    <SelectBox
                      fullWidth
                      aria-label="Resolution"
                      value={draft.resolution ?? ""}
                      onChange={event => changeDraft({ resolution: event.target.value || null })}
                      disabled={isUpdating}
                    >
                      <option value="">Unresolved</option>
                      {RESOLUTION_OPTIONS.map(res => (
                        <option key={res} value={res}>{res}</option>
                      ))}
                    </SelectBox>
                  ) : (
                    issue.resolution ?? "Unresolved"
                  )}
                </PropertyRow>

                <PropertyRow label="Component">
                  {draft ? (
                    <SelectBox
                      fullWidth
                      aria-label="Component"
                      value={draft.component_id ?? ""}
                      unavailableLabel="Assigned component"
                      disabled={isUpdating || components.isPending}
                      onChange={event => changeDraft({ component_id: event.target.value || null })}
                    >
                      <option value="">{components.isPending ? "Loading components…" : "None"}</option>
                      {components.data?.map(comp => (
                        <option key={comp.id} value={comp.id}>{comp.name}</option>
                      ))}
                    </SelectBox>
                  ) : componentName}
                </PropertyRow>

                <PropertyRow label="Release">
                  {draft ? (
                    <SelectBox
                      fullWidth
                      aria-label="Release"
                      value={draft.release_id ?? ""}
                      unavailableLabel="Assigned release"
                      disabled={isUpdating || releases.isPending}
                      onChange={event => changeDraft({ release_id: event.target.value || null })}
                    >
                      <option value="">{releases.isPending ? "Loading releases…" : "None"}</option>
                      {releases.data?.map(rel => (
                        <option key={rel.id} value={rel.id}>{rel.name}</option>
                      ))}
                    </SelectBox>
                  ) : releaseName}
                </PropertyRow>

                <PropertyRow label="Start date">
                  {draft ? (
                    <DateField
                      label="Start date"
                      hideLabel
                      value={draft.start_date ?? ""}
                      onChange={date => changeDraft({ start_date: date || null })}
                    />
                  ) : (
                    issue.start_date ? formatDate(issue.start_date.slice(0, 10)) : "—"
                  )}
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

                <PropertyRow label="Security">
                  {draft ? (
                    <SelectBox
                      fullWidth
                      aria-label="Security level"
                      value={draft.security_level}
                      onChange={event => changeDraft({ security_level: event.target.value as "workspace" | "members" | "admins" })}
                      disabled={isUpdating}
                    >
                      {SECURITY_LEVELS.map(level => (
                        <option key={level.value} value={level.value}>{level.label}</option>
                      ))}
                    </SelectBox>
                  ) : securityLabel}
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
              <div className="space-y-2 pt-2">
                <IssueDevelopment issue={issue} canManageIntegrations={canManageIntegrations} onConnectCodingTool={onConnectCodingTool} />
                <IssueTimeTools issueId={issue.id} canEdit={canEditIssues}>
                  {draft ? (
                    <Input label="Story points" type="number" min={0} max={2147483647} step={1}
                      value={draft.story_points ?? ""}
                      onChange={event => changeDraft({ story_points: event.target.value === "" ? null : event.target.valueAsNumber })} />
                  ) : (
                    <dl><PropertyRow label="Story points">{issue.story_points ?? "—"}</PropertyRow></dl>
                  )}
                </IssueTimeTools>
                <IssueAutomation issueId={issue.id} />
              </div>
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

      {moveOpen && (
        <Modal
          isOpen={moveOpen}
          onClose={() => !moveBusy && setMoveOpen(false)}
          title={`Move ${issue.identifier}`}
          description="Move this issue to another project in your workspace."
          maxWidth="md"
        >
          <form onSubmit={e => void handleMoveAcrossProjects(e)} className="space-y-4">
            <label className="block space-y-1.5 text-xs font-semibold text-foreground">
              <span>Target project</span>
              <SelectBox
                fullWidth
                aria-label="Target project"
                value={targetProjectId}
                disabled={moveBusy || workspaceProjects.isPending}
                onChange={e => {
                  setTargetProjectId(e.target.value);
                  setTargetStatusId("");
                }}
              >
                <option value="">
                  {workspaceProjects.isPending ? "Loading projects…" : "Select a project…"}
                </option>
                {otherProjects.map(p => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.project_key})
                  </option>
                ))}
              </SelectBox>
            </label>

            {targetProjectId && (
              <label className="block space-y-1.5 text-xs font-semibold text-foreground">
                <span>Target status</span>
                <SelectBox
                  fullWidth
                  aria-label="Target status"
                  value={targetStatusId}
                  disabled={moveBusy || targetProjectDetail.isPending}
                  onChange={e => setTargetStatusId(e.target.value)}
                >
                  <option value="">
                    {targetProjectDetail.isPending ? "Loading statuses…" : "Select a status…"}
                  </option>
                  {targetStatuses.map(s => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </SelectBox>
              </label>
            )}

            {workspaceProjects.isSuccess && otherProjects.length === 0 && (
              <p className="text-xs text-muted-foreground">
                No other projects exist in this workspace yet.
              </p>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" size="sm" disabled={moveBusy} onClick={() => setMoveOpen(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                isLoading={moveBusy}
                disabled={!targetProjectId || !targetStatusId || moveBusy}
              >
                Move issue
              </Button>
            </div>
          </form>
        </Modal>
      )}
      {deletingCommentId && (
        <ConfirmAction
          title="Delete comment"
          description="Permanently delete this comment? This action cannot be undone."
          action="Delete comment"
          onCancel={() => setDeletingCommentId(null)}
          onConfirm={() => void handleDeleteComment(deletingCommentId)}
        />
      )}
    </Modal>
  );
}
