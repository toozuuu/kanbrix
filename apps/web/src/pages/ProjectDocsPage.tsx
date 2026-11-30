import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BookOpen,
  ChevronRight,
  FileText,
  Pencil,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { useWorkspace } from "../context/WorkspaceContext";
import { useAuth } from "../context/AuthContext";
import { api } from "../lib/api";
import { ProjectDoc } from "../types";
import { ProjectEmptyState } from "../components/ui/ProjectEmptyState";
import { ProjectSpinner } from "../components/ui/ProjectSpinner";
import { Button } from "../components/ui/Button";
import { SelectBox } from "../components/ui/SelectBox";
import { ConfirmModal } from "../components/ui/ConfirmModal";
import { useToast } from "../components/ui/Toast";
import { Markdown, MarkdownEditor } from "../components/MarkdownEditor";
import { cn, formatRelativeTime } from "../lib/utils";

export function ProjectDocsPage() {
  const { currentProject, currentWorkspace } = useWorkspace();
  const { user } = useAuth();
  const client = useQueryClient();
  const { toast } = useToast();

  const projectId = currentProject?.id;
  const role = currentWorkspace?.role;
  const canEditDocs = !!role && role !== "Viewer";

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState(false);
  const [creatingParentId, setCreatingParentId] = useState<string | null | undefined>(undefined);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftContent, setDraftContent] = useState("");
  const [draftParentId, setDraftParentId] = useState<string>("");
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const docsQuery = useQuery({
    queryKey: ["project-docs", projectId],
    queryFn: () => api.projects.docs.list(projectId!),
    enabled: !!projectId,
  });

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

  const docs = docsQuery.data ?? [];
  const docById = new Map(docs.map((d) => [d.id, d]));
  const activeDoc =
    (selectedId && docById.get(selectedId)) || docs[0] || null;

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
        });
        await client.invalidateQueries({ queryKey: ["project-docs", projectId] });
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

  const canDeleteActive =
    !!activeDoc &&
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
      <ul className="space-y-0.5">
        {items.map((doc) => {
          const isSelected = !isCreating && activeDoc?.id === doc.id;
          return (
            <li key={doc.id}>
              <div
                className={cn(
                  "group flex items-center gap-1 rounded-lg pr-1 text-sm transition-colors",
                  isSelected
                    ? "bg-primary/10 font-medium text-primary"
                    : "text-muted-foreground hover:bg-secondary/70 hover:text-foreground",
                )}
                style={{ paddingLeft: `${8 + depth * 14}px` }}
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
                    className="rounded p-1 opacity-0 transition-opacity hover:bg-accent group-hover:opacity-100 focus:opacity-100"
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
    <div className="flex min-h-full flex-col gap-4">
      <header className="page-header">
        <div>
          <p className="text-xs font-medium text-muted-foreground">{currentProject.project_key}</p>
          <h1 className="page-heading">{currentProject.name} Docs</h1>
        </div>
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
              <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_14rem]">
                <label className="block space-y-1 text-xs font-medium text-muted-foreground">
                  <span>Page title</span>
                  <input
                    aria-label="Page title"
                    required
                    maxLength={255}
                    placeholder="e.g. Architecture & Onboarding"
                    value={draftTitle}
                    onChange={(e) => setDraftTitle(e.target.value)}
                    className="h-10 w-full rounded-md border border-input bg-background px-3 text-base font-semibold text-foreground"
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
                defaultMode="rich"
                value={draftContent}
                onChange={setDraftContent}
                placeholder="Write documentation, specs, meeting notes, or runbooks…"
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
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!canEditDocs}
                    onClick={() => startEdit(activeDoc)}
                    className="gap-1.5"
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    Edit
                  </Button>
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

              <div className="prose-sm max-w-none text-foreground">
                <Markdown
                  text={activeDoc.content || "*This page is empty. Click Edit to add content.*"}
                />
              </div>
            </article>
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
    </div>
  );
}
