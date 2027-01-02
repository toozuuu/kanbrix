import { useCallback, useEffect, useRef, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { copyTextToClipboard } from "../lib/utils";
import {
  ArrowRightLeft,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Globe,
  History,
  Link2,
  MessageSquare,
  MessageSquarePlus,
  Pencil,
  Plus,
  PlusSquare,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  Upload,
} from "lucide-react";
import { useDropdownDisclosure } from "../components/ui/useDropdownDisclosure";
import { useWorkspace } from "../context/WorkspaceContext";
import { useAuth } from "../context/AuthContext";
import { api } from "../lib/api";
import { projectDocPath } from "../lib/docLinks";
import type { DocShareAccess, IssuePriority, IssueType, ProjectDoc, ProjectDocComment } from "../types";
import { DocCommentsPanel } from "../components/docs/DocCommentsPanel";
import { Input } from "../components/ui/Input";
import { Textarea } from "../components/ui/Textarea";
import { ProjectEmptyState } from "../components/ui/ProjectEmptyState";
import { ProjectSpinner } from "../components/ui/ProjectSpinner";
import { Button } from "../components/ui/Button";
import { SelectBox } from "../components/ui/SelectBox";
import { Modal } from "../components/ui/Modal";
import { ConfirmModal } from "../components/ui/ConfirmModal";
import { useToast } from "../components/ui/Toast";
import { Markdown, MarkdownEditor } from "../components/MarkdownEditor";
import { isRichText, sanitizeRichText } from "../lib/richText";
import { cn, formatRelativeTime } from "../lib/utils";

export function ProjectDocsPage() {
  const { currentProject, currentWorkspace, projects = [] } = useWorkspace();
  const { user } = useAuth();
  const client = useQueryClient();
  const { toast } = useToast();

  const projectId = currentProject?.id;
  const workspaceId = currentWorkspace?.id;
  const role = currentWorkspace?.role;
  const canEditDocs = !!role && role !== "Viewer";

  const [params, setParams] = useSearchParams();
  const selectedId = params.get("doc");
  const setSelectedId = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set("doc", id);
    else next.delete("doc");
    setParams(next, { replace: true });
  };
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState(false);
  const [creatingParentId, setCreatingParentId] = useState<string | null | undefined>(undefined);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftContent, setDraftContent] = useState("");
  const [draftParentId, setDraftParentId] = useState<string>("");
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveTargetProjectId, setMoveTargetProjectId] = useState("");
  const [movingDoc, setMovingDoc] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [previewVersionId, setPreviewVersionId] = useState<string | null>(null);
  const [restoringVersion, setRestoringVersion] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [savingShare, setSavingShare] = useState(false);
  const [showComments, setShowComments] = useState(false);
  const [selectedQuote, setSelectedQuote] = useState<string | null>(null);
  const [selectionPopup, setSelectionPopup] = useState<{
    text: string;
    top: number;
    left: number;
  } | null>(null);
  const [createIssueOpen, setCreateIssueOpen] = useState(false);
  const [issueTitle, setIssueTitle] = useState("");
  const [issueDescription, setIssueDescription] = useState("");
  const [issueType, setIssueType] = useState<IssueType>("Task");
  const [issuePriority, setIssuePriority] = useState<IssuePriority>("Medium");
  const [issueStatusId, setIssueStatusId] = useState("");
  const [appendLinkToDoc, setAppendLinkToDoc] = useState(true);
  const [creatingIssue, setCreatingIssue] = useState(false);
  const exportDisclosure = useDropdownDisclosure(exportOpen, setExportOpen);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const docContentRef = useRef<HTMLDivElement>(null);

  const docsQuery = useQuery({
    queryKey: ["project-docs", projectId],
    queryFn: () => api.projects.docs.list(projectId!),
    enabled: !!projectId,
  });
  const membersQuery = useQuery({
    queryKey: ["workspace-members", workspaceId],
    queryFn: () => api.workspaces.members(workspaceId!),
    enabled: !!workspaceId && canEditDocs && (editing || creatingParentId !== undefined),
  });

  const docs = docsQuery.data ?? [];
  const otherProjects = projects.filter((p) => p.id !== projectId);
  const docById = new Map(docs.map((d) => [d.id, d]));
  const activeDoc = (selectedId ? docById.get(selectedId) : docs[0]) ?? null;

  const versionsQuery = useQuery({
    queryKey: ["project-doc-versions", projectId, activeDoc?.id],
    queryFn: () => api.projects.docs.versions(projectId!, activeDoc!.id),
    enabled: !!projectId && !!activeDoc?.id && showHistory,
  });
  const commentsQuery = useQuery({
    queryKey: ["project-doc-comments", projectId, activeDoc?.id],
    queryFn: () => api.projects.docs.comments.list(projectId!, activeDoc!.id),
    enabled: !!projectId && !!activeDoc?.id,
  });
  const versions = versionsQuery.data ?? [];
  const docComments = commentsQuery.data ?? [];
  const openCommentsCount = docComments.filter((c) => !c.resolved).length;
  const previewVersion =
    (previewVersionId && versions.find((v) => v.id === previewVersionId)) || versions[0] || null;

  const handleDocSelection = useCallback(() => {
    if (editing || showHistory || !docContentRef.current) {
      setSelectionPopup(null);
      return;
    }
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
      setSelectionPopup(null);
      return;
    }
    const range = selection.getRangeAt(0);
    if (!docContentRef.current.contains(range.commonAncestorContainer)) {
      setSelectionPopup(null);
      return;
    }
    const text = selection.toString().trim().replace(/\s+/g, " ");
    if (text.length < 2) {
      setSelectionPopup(null);
      return;
    }
    const rect = range.getBoundingClientRect();
    const containerRect = docContentRef.current.getBoundingClientRect();
    setSelectionPopup({
      text: text.slice(0, 1000),
      top: Math.max(0, rect.top - containerRect.top - 40),
      left: Math.max(8, Math.min(containerRect.width - 180, rect.left - containerRect.left)),
    });
  }, [editing, showHistory]);

  useEffect(() => {
    const onMouseDown = (e: MouseEvent) => {
      if (docContentRef.current && !docContentRef.current.contains(e.target as Node)) {
        setSelectionPopup(null);
      }
    };
    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, []);

  const handleJumpToQuote = (quote: string) => {
    if (!docContentRef.current) return;
    const snippet = quote.slice(0, 60).toLowerCase();
    const walker = document.createTreeWalker(docContentRef.current, NodeFilter.SHOW_TEXT);
    let node: Node | null = walker.nextNode();
    while (node) {
      if (node.textContent?.toLowerCase().includes(snippet)) {
        const el = node.parentElement;
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "center" });
          el.classList.add("bg-amber-500/25", "rounded", "transition-colors");
          window.setTimeout(() => {
            el.classList.remove("bg-amber-500/25");
          }, 1800);
        }
        return;
      }
      node = walker.nextNode();
    }
    toast("Highlighted text was edited or moved in a newer version.", "info");
  };

  const handleUpdateShare = async (patch: {
    share_enabled?: boolean;
    share_access?: DocShareAccess;
    regenerate_token?: boolean;
  }) => {
    if (!projectId || !activeDoc) return;
    try {
      setSavingShare(true);
      await api.projects.docs.updateShare(projectId, activeDoc.id, patch);
      await client.invalidateQueries({ queryKey: ["project-docs", projectId] });
      toast(
        patch.regenerate_token
          ? "Public share link regenerated"
          : patch.share_enabled === false
            ? "Public sharing disabled"
            : "Public share settings updated",
        "success",
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not update share settings", "error");
    } finally {
      setSavingShare(false);
    }
  };

  const handleCreateIssueFromSelection = (selectedText: string) => {
    if (!activeDoc || !currentProject) return;
    const firstSentence = selectedText.split(/[.!?\n]/)[0]?.trim() || selectedText;
    const suggestedTitle =
      firstSentence.length > 100 ? `${firstSentence.slice(0, 97).trimEnd()}…` : firstSentence;
    const docLink = projectDocPath(activeDoc.project_id, activeDoc.id);
    const defaultStatus =
      currentProject.statuses?.find((s) => s.category === "Todo" || s.category === "Backlog") ??
      currentProject.statuses?.[0];
    setIssueTitle(suggestedTitle);
    setIssueDescription(
      `> ${selectedText}\n\nCreated from documentation: [${activeDoc.title}](${docLink})`,
    );
    setIssueType("Task");
    setIssuePriority("Medium");
    setIssueStatusId(defaultStatus?.id ?? "");
    setAppendLinkToDoc(true);
    setCreateIssueOpen(true);
  };

  const handleSubmitIssueFromDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId || !activeDoc || !issueTitle.trim() || !issueStatusId || creatingIssue) return;
    try {
      setCreatingIssue(true);
      const created = await api.issues.create(projectId, {
        title: issueTitle.trim(),
        description: issueDescription.trim() || undefined,
        type: issueType,
        priority: issuePriority,
        status_id: issueStatusId,
      });
      if (appendLinkToDoc) {
        const refLine = `\n\n- Linked issue: **${created.identifier}** — ${created.title}`;
        await api.projects.docs.update(projectId, activeDoc.id, {
          content: `${activeDoc.content ?? ""}${refLine}`,
        });
        await client.invalidateQueries({ queryKey: ["project-docs", projectId] });
      }
      await client.invalidateQueries({ queryKey: ["issues", projectId] });
      setCreateIssueOpen(false);
      toast(`Created ${created.identifier} from highlighted text`, "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not create issue", "error");
    } finally {
      setCreatingIssue(false);
    }
  };

  const handleAddDocComment = async ({ body, quote }: { body: string; quote: string | null }) => {
    if (!projectId || !activeDoc) return;
    try {
      await api.projects.docs.comments.create(projectId, activeDoc.id, { body, quote });
      await client.invalidateQueries({ queryKey: ["project-doc-comments", projectId, activeDoc.id] });
      toast("Comment added", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not add comment", "error");
      throw err;
    }
  };

  const handleToggleResolveComment = async (comment: ProjectDocComment) => {
    if (!projectId || !activeDoc) return;
    try {
      await api.projects.docs.comments.update(projectId, activeDoc.id, comment.id, {
        resolved: !comment.resolved,
      });
      await client.invalidateQueries({ queryKey: ["project-doc-comments", projectId, activeDoc.id] });
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not update comment", "error");
    }
  };

  const handleDeleteDocComment = async (comment: ProjectDocComment) => {
    if (!projectId || !activeDoc) return;
    try {
      await api.projects.docs.comments.delete(projectId, activeDoc.id, comment.id);
      await client.invalidateQueries({ queryKey: ["project-doc-comments", projectId, activeDoc.id] });
      toast("Comment deleted", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not delete comment", "error");
    }
  };

  if (!currentProject) return <ProjectEmptyState />;
  if (docsQuery.isPending) {
    return <ProjectSpinner size="sm" message="Loading project docs…" />;
  }
  if (docsQuery.isError) {
    return (
      <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
        Could not load project docs.{" "}
        <button type="button" className="underline" onClick={() => void docsQuery.refetch()}>
          Retry
        </button>
      </div>
    );
  }

  const isCreating = creatingParentId !== undefined;
  const normalizedSearch = search.trim().toLowerCase();
  const visibleDocs = normalizedSearch
    ? docs.filter((d) => d.title.toLowerCase().includes(normalizedSearch))
    : docs;

  const childrenByParent = new Map<string | null, ProjectDoc[]>();
  for (const d of visibleDocs) {
    const pid = d.parent_id && docById.has(d.parent_id) && !normalizedSearch ? d.parent_id : null;
    const list = childrenByParent.get(pid) ?? [];
    list.push(d);
    childrenByParent.set(pid, list);
  }

  const startCreate = (parentId: string | null = null) => {
    if (!canEditDocs) return;
    setCreatingParentId(parentId);
    setEditing(true);
    setDraftTitle("");
    setDraftContent("");
    setDraftParentId(parentId ?? "");
  };

  const startEdit = (doc: ProjectDoc) => {
    if (!canEditDocs) return;
    setCreatingParentId(undefined);
    setEditing(true);
    setDraftTitle(doc.title);
    setDraftContent(doc.content);
    setDraftParentId(doc.parent_id ?? "");
  };

  const cancelEditor = () => {
    setEditing(false);
    setCreatingParentId(undefined);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId || !draftTitle.trim()) return;
    setSaving(true);
    try {
      if (isCreating) {
        const created = await api.projects.docs.create(projectId, {
          title: draftTitle.trim(),
          content: draftContent,
          parent_id: draftParentId || null,
        });
        await client.invalidateQueries({ queryKey: ["project-docs", projectId] });
        setSelectedId(created.id);
        toast("Page created", "success");
      } else if (activeDoc) {
        const updated = await api.projects.docs.update(projectId, activeDoc.id, {
          title: draftTitle.trim(),
          content: draftContent,
          parent_id: draftParentId || null,
          expected_updated_at: activeDoc.updated_at,
        });
        await client.invalidateQueries({ queryKey: ["project-docs", projectId] });
        await client.invalidateQueries({ queryKey: ["project-doc-versions", projectId, activeDoc.id] });
        setSelectedId(updated.id);
        toast("Page saved", "success");
      }
      setEditing(false);
      setCreatingParentId(undefined);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not save page", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!projectId || !activeDoc) return;
    try {
      await api.projects.docs.delete(projectId, activeDoc.id);
      await client.invalidateQueries({ queryKey: ["project-docs", projectId] });
      setSelectedId(null);
      setConfirmDelete(false);
      setEditing(false);
      toast("Page deleted", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not delete page", "error");
    }
  };

  const handleImportMarkdown = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!projectId || !canEditDocs || files.length === 0) return;

    setImporting(true);
    try {
      let lastCreated: ProjectDoc | null = null;
      for (const file of files) {
        const raw = await file.text();
        const normalized = raw.replace(/\r\n/g, "\n");
        const headingMatch = normalized.match(/^\s*#\s+([^\n]+)\n?/);
        const fallbackTitle = file.name.replace(/\.(md|markdown)$/i, "").trim() || "Untitled";
        const title = (headingMatch?.[1]?.trim() || fallbackTitle).slice(0, 255);
        const content = headingMatch ? normalized.slice(headingMatch[0].length).trimStart() : normalized;

        lastCreated = await api.projects.docs.create(projectId, {
          title,
          content,
          parent_id: null,
        });
      }
      await client.invalidateQueries({ queryKey: ["project-docs", projectId] });
      if (lastCreated) {
        setSelectedId(lastCreated.id);
        setEditing(false);
        setCreatingParentId(undefined);
      }
      toast(
        files.length === 1 && lastCreated
          ? `Imported "${lastCreated.title}"`
          : `Imported ${files.length} pages`,
        "success",
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not import markdown file", "error");
    } finally {
      setImporting(false);
    }
  };

  const downloadFile = (filename: string, contents: string, mime: string) => {
    const blob = new Blob([contents], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const docFilenameBase = (title: string) =>
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "document";

  const handleCopyLink = async () => {
    if (!activeDoc) return;
    const shareUrl = new URL(projectDocPath(activeDoc.project_id, activeDoc.id), window.location.origin).href;
    if (await copyTextToClipboard(shareUrl)) {
      toast("Page link copied", "success");
    } else {
      toast("Could not copy page link", "error");
    }
  };

  const handleExportMarkdown = () => {
    if (!activeDoc) return;
    const body = `${`# ${activeDoc.title}\n\n${activeDoc.content ?? ""}`.trimEnd()}\n`;
    downloadFile(`${docFilenameBase(activeDoc.title)}.md`, body, "text/markdown;charset=utf-8");
    setExportOpen(false);
  };

  const escapeHtml = (value: string) =>
    value
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");

  const renderExportHtml = (content: string) => {
    const raw = content ?? "";
    if (!raw.trim()) return "";
    if (isRichText(raw)) return sanitizeRichText(raw);
    return sanitizeRichText(
      renderToStaticMarkup(
        <ReactMarkdown skipHtml remarkPlugins={[remarkGfm]}>
          {raw}
        </ReactMarkdown>,
      ),
    );
  };

  const handleExportWord = () => {
    if (!activeDoc) return;
    const escapedTitle = escapeHtml(activeDoc.title);
    const bodyHtml = renderExportHtml(activeDoc.content);
    const wordHtml = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">
<head><meta charset="utf-8" /><title>${escapedTitle}</title></head>
<body>
<h1>${escapedTitle}</h1>
<div>${bodyHtml}</div>
</body>
</html>`;
    downloadFile(
      `${docFilenameBase(activeDoc.title)}.doc`,
      wordHtml,
      "application/msword;charset=utf-8",
    );
    setExportOpen(false);
  };

  const handleExportPdf = () => {
    if (!activeDoc) return;
    const escapedTitle = escapeHtml(activeDoc.title);
    const bodyHtml = renderExportHtml(activeDoc.content);
    const printWin = window.open("", "_blank");
    if (printWin) {
      printWin.opener = null;
      printWin.document.open();
      printWin.document.write(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapedTitle}</title>
<style>body{font-family:system-ui,-apple-system,sans-serif;max-width:48rem;margin:2.5rem auto;padding:0 1rem;line-height:1.6;color:#111827}pre{background:#f3f4f6;padding:.75rem;border-radius:.5rem;overflow:auto}</style>
</head>
<body>
<h1>${escapedTitle}</h1>
<div>${bodyHtml}</div>
</body>
</html>`);
      printWin.document.close();
      printWin.focus();
      printWin.print();
    } else {
      window.print();
    }
    setExportOpen(false);
  };

  const handleRestoreVersion = async (versionId: string) => {
    if (!projectId || !activeDoc || !canEditDocs) return;
    setRestoringVersion(true);
    try {
      await api.projects.docs.restoreVersion(projectId, activeDoc.id, versionId);
      await Promise.all([
        client.invalidateQueries({ queryKey: ["project-docs", projectId] }),
        client.invalidateQueries({ queryKey: ["project-doc-versions", projectId, activeDoc.id] }),
      ]);
      setShowHistory(false);
      setPreviewVersionId(null);
      toast("Version restored", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not restore version", "error");
    } finally {
      setRestoringVersion(false);
    }
  };

  const canDeleteActive =
    !!activeDoc &&
    role !== "Viewer" &&
    (role === "Owner" || role === "Admin" || activeDoc.created_by === user?.id);

  const breadcrumbs: ProjectDoc[] = [];
  if (activeDoc) {
    let cursor: ProjectDoc | undefined = activeDoc;
    const seen = new Set<string>();
    while (cursor?.parent_id && !seen.has(cursor.id)) {
      seen.add(cursor.id);
      const parent = docById.get(cursor.parent_id);
      if (parent) breadcrumbs.unshift(parent);
      cursor = parent;
    }
  }

  const renderTree = (parentId: string | null, depth = 0): React.ReactNode => {
    const items = childrenByParent.get(parentId) ?? [];
    if (items.length === 0) return null;
    return (
      <ul
        className={cn(
          "space-y-1",
          depth > 0 && "ml-3 mt-1 border-l border-border/60 pl-2",
        )}
      >
        {items.map((doc) => {
          const isSelected = !isCreating && activeDoc?.id === doc.id;
          return (
            <li key={doc.id}>
              <div
                className={cn(
                  "group flex items-center gap-1 rounded-md px-2 text-sm transition-colors",
                  isSelected
                    ? "bg-primary/10 font-medium text-primary"
                    : "text-muted-foreground hover:bg-secondary/70 hover:text-foreground",
                )}
              >
                <button
                  type="button"
                  onClick={() => {
                    setSelectedId(doc.id);
                    setEditing(false);
                    setCreatingParentId(undefined);
                  }}
                  className="flex min-w-0 flex-1 items-center gap-2 py-1.5 text-left"
                >
                  <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{doc.title}</span>
                </button>
                {canEditDocs && (
                  <button
                    type="button"
                    aria-label={`Add child page under ${doc.title}`}
                    title="Add child page"
                    onClick={() => startCreate(doc.id)}
                    className="shrink-0 rounded-sm p-1 text-muted-foreground opacity-0 transition-opacity hover:bg-accent hover:text-foreground group-hover:opacity-100 focus:opacity-100"
                  >
                    <Plus className="h-3 w-3" aria-hidden="true" />
                  </button>
                )}
              </div>
              {renderTree(doc.id, depth + 1)}
            </li>
          );
        })}
      </ul>
    );
  };

  return (
    <div className="mx-auto flex min-h-full w-full min-w-0 max-w-[112rem] flex-col gap-4">
      <header className="page-header">
        <div>
          <p className="text-xs font-medium text-muted-foreground">{currentProject.project_key}</p>
          <h1 className="page-heading">{currentProject.name} Docs</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".md,.markdown,text/markdown,text/plain"
            multiple
            aria-label="Import markdown files"
            className="hidden"
            onChange={handleImportMarkdown}
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!canEditDocs || importing}
            isLoading={importing}
            title={!canEditDocs ? "Viewers cannot import pages" : "Import .md file"}
            onClick={() => fileInputRef.current?.click()}
            className="gap-1.5"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Import .md</span>
          </Button>
          <Button
            size="sm"
            disabled={!canEditDocs}
            title={!canEditDocs ? "Viewers cannot create pages" : undefined}
            onClick={() => startCreate(null)}
            className="gap-1.5"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>New page</span>
          </Button>
        </div>
      </header>

      <div className="grid min-h-[28rem] gap-4 lg:grid-cols-[17rem_minmax(0,1fr)]">
        {/* Pages Tree Sidebar */}
        <aside className="flex flex-col gap-3 rounded-xl border border-border/75 bg-card p-3 shadow-[var(--shadow-sm)]">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Filter pages"
              placeholder="Filter pages…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-9 w-full rounded-md border border-input bg-background pl-8 pr-2.5 text-sm"
            />
          </div>

          <nav aria-label="Project pages" className="min-h-0 flex-1 overflow-y-auto">
            {visibleDocs.length > 0 ? (
              renderTree(null)
            ) : (
              <p className="px-2 py-4 text-center text-xs text-muted-foreground">
                {docs.length === 0 ? "No pages yet." : "No matching pages."}
              </p>
            )}
          </nav>
        </aside>

        {/* Page Viewer / Editor */}
        <main className="min-w-0 rounded-xl border border-border/75 bg-card p-5 shadow-[var(--shadow-sm)]">
          {editing ? (
            <form onSubmit={handleSave} className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_16rem]">
                <label className="block space-y-1 text-xs font-medium text-muted-foreground">
                  <span>Page title</span>
                  <input
                    aria-label="Page title"
                    required
                    maxLength={255}
                    placeholder="e.g. Architecture & Onboarding"
                    value={draftTitle}
                    onChange={(e) => setDraftTitle(e.target.value)}
                    className="w-full rounded-md border border-input bg-background px-3 text-base font-semibold text-foreground"
                  />
                </label>

                <label className="block space-y-1 text-xs font-medium text-muted-foreground">
                  <span>Parent page</span>
                  <SelectBox
                    fullWidth
                    aria-label="Parent page"
                    value={draftParentId}
                    onChange={(e) => setDraftParentId(e.target.value)}
                  >
                    <option value="">None (top-level)</option>
                    {docs
                      .filter((d) => isCreating || d.id !== activeDoc?.id)
                      .map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.title}
                        </option>
                      ))}
                  </SelectBox>
                </label>
              </div>

              <MarkdownEditor
                label="Page content"
                variant="docs"
                defaultMode="rich"
                value={draftContent}
                onChange={setDraftContent}
                mentionMembers={membersQuery.data ?? []}
                mentionDocs={docs.filter(doc => doc.id !== activeDoc?.id)}
                disabled={saving}
                placeholder="Write documentation… Add mermaid code fences for diagrams. Type @ to mention a member or another doc"
              />

              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border/60 pt-3">
                <Button type="button" variant="outline" size="sm" onClick={cancelEditor} disabled={saving}>
                  Cancel
                </Button>
                <Button type="submit" size="sm" isLoading={saving} disabled={!draftTitle.trim()}>
                  {isCreating ? "Create page" : "Save page"}
                </Button>
              </div>
            </form>
          ) : activeDoc ? (
            <article className="space-y-4">
              {breadcrumbs.length > 0 && (
                <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                  {breadcrumbs.map((crumb) => (
                    <span key={crumb.id} className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setSelectedId(crumb.id)}
                        className="hover:text-foreground hover:underline"
                      >
                        {crumb.title}
                      </button>
                      <ChevronRight className="h-3 w-3" aria-hidden="true" />
                    </span>
                  ))}
                  <span className="font-medium text-foreground">{activeDoc.title}</span>
                </nav>
              )}

              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/60 pb-4">
                <div className="min-w-0 space-y-1">
                  <h2 className="text-xl font-bold tracking-tight text-foreground">
                    {activeDoc.title}
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    {activeDoc.updated_by_name ? `Updated by ${activeDoc.updated_by_name} · ` : ""}
                    {formatRelativeTime(activeDoc.updated_at)}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void handleCopyLink()}
                    className="gap-1.5"
                  >
                    <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Copy link
                  </Button>
                  {canEditDocs && (
                    <Button
                      type="button"
                      size="sm"
                      variant={activeDoc.share_enabled ? "secondary" : "outline"}
                      onClick={() => setShareOpen(true)}
                      className="gap-1.5"
                    >
                      <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                      Share
                      {activeDoc.share_enabled && (
                        <>
                          <span
                            className="h-1.5 w-1.5 rounded-full bg-emerald-500"
                            aria-hidden="true"
                          />
                          <span className="sr-only">Public link active</span>
                        </>
                      )}
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant={showComments ? "secondary" : "outline"}
                    aria-pressed={showComments}
                    onClick={() => setShowComments((prev) => !prev)}
                    className="gap-1.5"
                  >
                    <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                    Comments{openCommentsCount > 0 ? ` (${openCommentsCount})` : ""}
                  </Button>
                  <div className="relative" {...exportDisclosure.container}>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      {...exportDisclosure.trigger}
                      onClick={() => setExportOpen((prev) => !prev)}
                      className="gap-1.5"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      Export
                      <ChevronDown
                        className={cn("h-3.5 w-3.5 opacity-70 transition-transform duration-150", exportOpen && "rotate-180 text-primary opacity-100")}
                        aria-hidden="true"
                      />
                    </Button>
                    {exportOpen && (
                      <div
                        id={exportDisclosure.panel.id}
                        role="menu"
                        aria-label="Export options"
                        className="dropdown-surface absolute right-0 top-full z-30 mt-1.5 w-48 space-y-0.5 p-1.5"
                      >
                        <button
                          type="button"
                          role="menuitem"
                          onClick={handleExportWord}
                          className="flex w-full items-center rounded-lg px-2.5 py-2 text-left text-xs font-medium text-popover-foreground transition-colors hover:bg-accent"
                        >
                          Export to Word
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={handleExportPdf}
                          className="flex w-full items-center rounded-lg px-2.5 py-2 text-left text-xs font-medium text-popover-foreground transition-colors hover:bg-accent"
                        >
                          Export to PDF
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={handleExportMarkdown}
                          className="flex w-full items-center rounded-lg px-2.5 py-2 text-left text-xs font-medium text-popover-foreground transition-colors hover:bg-accent"
                        >
                          Export to Markdown
                        </button>
                      </div>
                    )}
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant={showHistory ? "secondary" : "outline"}
                    aria-pressed={showHistory}
                    onClick={() => {
                      setShowHistory((prev) => !prev);
                      setPreviewVersionId(null);
                    }}
                    className="gap-1.5"
                  >
                    <History className="h-3.5 w-3.5" aria-hidden="true" />
                    History
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!canEditDocs}
                    onClick={() => {
                      setShowHistory(false);
                      startEdit(activeDoc);
                    }}
                    className="gap-1.5"
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    Edit
                  </Button>
                  {canEditDocs && otherProjects.length > 0 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setMoveTargetProjectId(otherProjects[0]?.id ?? "");
                        setMoveOpen(true);
                      }}
                      className="gap-1.5"
                      title="Move page to another project"
                    >
                      <ArrowRightLeft className="h-3.5 w-3.5" aria-hidden="true" />
                      Move
                    </Button>
                  )}
                  {canDeleteActive && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-label="Delete page"
                      onClick={() => setConfirmDelete(true)}
                      className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  )}
                </div>
              </div>

              {showHistory ? (
                <div className="grid gap-4 lg:grid-cols-[15rem_minmax(0,1fr)]">
                  <div className="space-y-2 rounded-lg border border-border/70 bg-secondary/20 p-2.5">
                    <h3 className="px-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      Version history
                    </h3>
                    {versionsQuery.isPending ? (
                      <p className="px-1 py-2 text-xs text-muted-foreground">Loading versions…</p>
                    ) : versionsQuery.isError ? (
                      <p className="px-1 py-2 text-xs text-destructive">Could not load versions.</p>
                    ) : versions.length === 0 ? (
                      <p className="px-1 py-2 text-xs text-muted-foreground">No saved versions yet.</p>
                    ) : (
                      <ul className="space-y-1">
                        {versions.map((v) => {
                          const selected = previewVersion?.id === v.id;
                          return (
                            <li key={v.id}>
                              <button
                                type="button"
                                onClick={() => setPreviewVersionId(v.id)}
                                className={cn(
                                  "w-full rounded-md px-2.5 py-2 text-left text-xs transition-colors",
                                  selected
                                    ? "bg-primary/10 font-medium text-primary"
                                    : "text-foreground hover:bg-secondary",
                                )}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-semibold">v{v.version_number}</span>
                                  <span className="text-[11px] text-muted-foreground">
                                    {formatRelativeTime(v.created_at)}
                                  </span>
                                </div>
                                <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                                  {v.created_by_name || "Unknown"}
                                </p>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>

                  <div className="min-w-0 space-y-3 rounded-lg border border-border/70 bg-background/50 p-4">
                    {previewVersion ? (
                      <>
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-3">
                          <div>
                            <p className="text-xs font-medium text-muted-foreground">
                              Version {previewVersion.version_number}
                              {previewVersion.created_by_name ? ` · ${previewVersion.created_by_name}` : ""}
                            </p>
                            <h3 className="text-base font-semibold text-foreground">
                              {previewVersion.title}
                            </h3>
                          </div>
                          {canEditDocs && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              isLoading={restoringVersion}
                              onClick={() => void handleRestoreVersion(previewVersion.id)}
                              className="gap-1.5"
                            >
                              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                              Restore this version
                            </Button>
                          )}
                        </div>
                        <div className="max-w-none text-foreground">
                          <Markdown
                            text={previewVersion.content || "*Empty version content.*"}
                          />
                        </div>
                      </>
                    ) : (
                      <p className="text-xs text-muted-foreground">Select a version to preview.</p>
                    )}
                  </div>
                </div>
              ) : (
                <div
                  className={cn(
                    showComments && "grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_20rem]",
                  )}
                >
                  {/* biome-ignore lint/a11y/noStaticElementInteractions: detects text selection for inline comment popover */}
                  <div
                    ref={docContentRef}
                    onMouseUp={handleDocSelection}
                    onKeyUp={handleDocSelection}
                    className="relative max-w-none text-foreground"
                  >
                    {selectionPopup && (
                      <div
                        style={{ top: selectionPopup.top, left: selectionPopup.left }}
                        className="absolute z-30 inline-flex items-center gap-1 rounded-full border border-border bg-foreground p-1 text-xs font-semibold text-background shadow-lg"
                      >
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => {
                            setSelectedQuote(selectionPopup.text);
                            setShowComments(true);
                            setSelectionPopup(null);
                            window.getSelection()?.removeAllRanges();
                          }}
                          className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 transition-colors hover:bg-background/15"
                        >
                          <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden="true" />
                          Comment
                        </button>
                        {canEditDocs && (currentProject.statuses?.length ?? 0) > 0 && (
                          <button
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                              const text = selectionPopup.text;
                              setSelectionPopup(null);
                              window.getSelection()?.removeAllRanges();
                              handleCreateIssueFromSelection(text);
                            }}
                            className="inline-flex items-center gap-1.5 rounded-full bg-primary px-2.5 py-1 text-primary-foreground transition-opacity hover:opacity-90"
                          >
                            <PlusSquare className="h-3.5 w-3.5" aria-hidden="true" />
                            Create issue
                          </button>
                        )}
                      </div>
                    )}
                    <Markdown
                      text={activeDoc.content || "*This page is empty. Click Edit to add content.*"}
                    />
                  </div>

                  {showComments && (
                    <DocCommentsPanel
                      comments={docComments}
                      canComment
                      canModerate={canEditDocs}
                      currentUserId={user?.id}
                      selectedQuote={selectedQuote}
                      onClearSelectedQuote={() => setSelectedQuote(null)}
                      onAddComment={handleAddDocComment}
                      onToggleResolve={handleToggleResolveComment}
                      onDeleteComment={handleDeleteDocComment}
                      onSelectQuote={handleJumpToQuote}
                    />
                  )}
                </div>
              )}
            </article>
          ) : selectedId ? (
            <p role="alert" className="text-sm text-muted-foreground">This document is unavailable. Select another page from the list.</p>
          ) : (
            <div className="flex h-full min-h-[20rem] flex-col items-center justify-center text-center">
              <div className="grid h-12 w-12 place-items-center rounded-xl bg-secondary text-muted-foreground">
                <BookOpen className="h-6 w-6" aria-hidden="true" />
              </div>
              <h2 className="mt-3 text-base font-semibold text-foreground">
                Document your project
              </h2>
              <p className="mt-1 max-w-sm text-xs text-muted-foreground">
                Create Confluence-style pages for specs, runbooks, meeting notes, and team onboarding.
              </p>
              {canEditDocs && (
                <Button size="sm" className="mt-4 gap-1.5" onClick={() => startCreate(null)}>
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Create first page
                </Button>
              )}
            </div>
          )}
        </main>
      </div>

      <ConfirmModal
        isOpen={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={handleDelete}
        title="Delete page"
        description={`Are you sure you want to delete "${activeDoc?.title ?? ""}"? Child pages will become top-level pages.`}
        confirmText="Delete"
        cancelText="Cancel"
        variant="destructive"
      />

      {createIssueOpen && activeDoc && currentProject && (
        <Modal
          isOpen={createIssueOpen}
          onClose={() => !creatingIssue && setCreateIssueOpen(false)}
          title="Create issue from selection"
          description={`Turn the highlighted text in "${activeDoc.title}" into a tracked ticket in ${currentProject.name}.`}
          maxWidth="md"
        >
          <form onSubmit={handleSubmitIssueFromDoc} className="space-y-4">
            <Input
              type="text"
              label="Issue title"
              value={issueTitle}
              onChange={(e) => setIssueTitle(e.target.value)}
              maxLength={255}
              required
            />
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <span className="block text-xs font-semibold text-foreground">Type</span>
                <SelectBox
                  fullWidth
                  aria-label="Issue type"
                  value={issueType}
                  onChange={(e) => setIssueType(e.target.value as IssueType)}
                >
                  <option value="Task">Task</option>
                  <option value="Bug">Bug</option>
                  <option value="Story">Story</option>
                  <option value="Epic">Epic</option>
                </SelectBox>
              </div>
              <div className="space-y-1">
                <span className="block text-xs font-semibold text-foreground">Priority</span>
                <SelectBox
                  fullWidth
                  aria-label="Issue priority"
                  value={issuePriority}
                  onChange={(e) => setIssuePriority(e.target.value as IssuePriority)}
                >
                  <option value="Lowest">Lowest</option>
                  <option value="Low">Low</option>
                  <option value="Medium">Medium</option>
                  <option value="High">High</option>
                  <option value="Urgent">Urgent</option>
                </SelectBox>
              </div>
              <div className="space-y-1">
                <span className="block text-xs font-semibold text-foreground">Status</span>
                <SelectBox
                  fullWidth
                  aria-label="Issue status"
                  value={issueStatusId}
                  onChange={(e) => setIssueStatusId(e.target.value)}
                >
                  {(currentProject.statuses ?? []).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </SelectBox>
              </div>
            </div>
            <Textarea
              label="Description"
              value={issueDescription}
              onChange={(e) => setIssueDescription(e.target.value)}
              rows={5}
            />
            <label className="flex items-center gap-2 text-xs text-foreground">
              <input
                type="checkbox"
                checked={appendLinkToDoc}
                onChange={(e) => setAppendLinkToDoc(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-border"
              />
              Append linked issue reference to the bottom of this document
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={creatingIssue}
                onClick={() => setCreateIssueOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                isLoading={creatingIssue}
                disabled={!issueTitle.trim() || !issueStatusId}
              >
                Create issue
              </Button>
            </div>
          </form>
        </Modal>
      )}

      {shareOpen && activeDoc && projectId && (
        <Modal
          isOpen={shareOpen}
          onClose={() => !savingShare && setShareOpen(false)}
          title={`Share "${activeDoc.title}"`}
          description="Control whether anyone outside your workspace can access this document via a public link."
          maxWidth="md"
        >
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3 rounded-lg border border-border/75 bg-secondary/25 p-3">
              <div>
                <p className="text-sm font-semibold text-foreground">Public link access</p>
                <p className="text-xs text-muted-foreground">
                  {activeDoc.share_enabled
                    ? "Anyone with the link can access this page without signing in."
                    : "Only workspace members can view this page."}
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant={activeDoc.share_enabled ? "secondary" : "default"}
                isLoading={savingShare}
                onClick={() =>
                  void handleUpdateShare({ share_enabled: !activeDoc.share_enabled })
                }
              >
                {activeDoc.share_enabled ? "Disable" : "Enable"}
              </Button>
            </div>

            {activeDoc.share_enabled && activeDoc.share_token && (
              <>
                <label className="block space-y-1.5 text-xs font-semibold text-foreground">
                  <span>Permission level</span>
                  <SelectBox
                    fullWidth
                    aria-label="Public link permission level"
                    value={activeDoc.share_access ?? "view"}
                    disabled={savingShare}
                    onChange={(e) =>
                      void handleUpdateShare({
                        share_access: e.target.value as DocShareAccess,
                      })
                    }
                  >
                    <option value="view">View only — can read the document</option>
                    <option value="comment">
                      Can comment — can read, highlight text, and post comments
                    </option>
                    <option value="edit">
                      Can edit — can edit content (tracked in version history) and comment
                    </option>
                  </SelectBox>
                </label>

                <div className="space-y-1.5">
                  <span className="block text-xs font-semibold text-foreground">Public URL</span>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={`${window.location.origin}/shared/docs/${activeDoc.share_token}`}
                      className="h-9 min-w-0 flex-1 rounded-md border border-border bg-background px-2.5 text-xs text-foreground"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="gap-1.5 shrink-0"
                      onClick={async () => {
                        const url = `${window.location.origin}/shared/docs/${activeDoc.share_token}`;
                        if (await copyTextToClipboard(url)) {
                          toast("Public share link copied", "success");
                        } else {
                          toast("Could not copy public link", "error");
                        }
                      }}
                    >
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      Copy
                    </Button>
                    <a
                      href={`/shared/docs/${activeDoc.share_token}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-9 items-center justify-center rounded-md border border-border bg-card px-2.5 text-xs font-medium text-foreground hover:bg-accent"
                      title="Open shared link in new tab"
                    >
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-3">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    isLoading={savingShare}
                    onClick={() => void handleUpdateShare({ regenerate_token: true })}
                    className="gap-1.5"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    Regenerate link
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => setShareOpen(false)}
                  >
                    Done
                  </Button>
                </div>
              </>
            )}
          </div>
        </Modal>
      )}

      {moveOpen && activeDoc && projectId && (
        <Modal
          isOpen={moveOpen}
          onClose={() => !movingDoc && setMoveOpen(false)}
          title={`Move "${activeDoc.title}"`}
          description="Move this page and its version history to another project in your workspace. Any child pages will remain as top-level pages here."
          maxWidth="md"
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!moveTargetProjectId || movingDoc) return;
              setMovingDoc(true);
              try {
                await api.projects.docs.move(projectId, activeDoc.id, {
                  target_project_id: moveTargetProjectId,
                });
                const targetProject = otherProjects.find((p) => p.id === moveTargetProjectId);
                await Promise.all([
                  client.invalidateQueries({ queryKey: ["project-docs", projectId] }),
                  client.invalidateQueries({ queryKey: ["project-docs", moveTargetProjectId] }),
                ]);
                setMoveOpen(false);
                setMoveTargetProjectId("");
                setSelectedId(null);
                toast(
                  targetProject ? `Moved to ${targetProject.name}` : "Page moved",
                  "success",
                );
              } catch (err) {
                toast(err instanceof Error ? err.message : "Could not move page", "error");
              } finally {
                setMovingDoc(false);
              }
            }}
            className="space-y-4"
          >
            <label className="block space-y-1.5 text-xs font-semibold text-foreground">
              <span>Target project</span>
              <SelectBox
                fullWidth
                aria-label="Target project"
                value={moveTargetProjectId}
                disabled={movingDoc}
                onChange={(e) => setMoveTargetProjectId(e.target.value)}
              >
                {otherProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.project_key})
                  </option>
                ))}
              </SelectBox>
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={movingDoc}
                onClick={() => setMoveOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                isLoading={movingDoc}
                disabled={!moveTargetProjectId || movingDoc}
              >
                Move page
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
