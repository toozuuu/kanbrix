import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Clock,
  Eye,
  FileText,
  History,
  MessageSquare,
  MessageSquarePlus,
  Pencil,
} from "lucide-react";
import { api } from "../lib/api";
import { useToast } from "../components/ui/Toast";
import { Button } from "../components/ui/Button";
import { Input } from "../components/ui/Input";
import { Markdown, MarkdownEditor } from "../components/MarkdownEditor";
import { ProjectSpinner } from "../components/ui/ProjectSpinner";
import { DocCommentsPanel } from "../components/docs/DocCommentsPanel";
import { formatRelativeTime } from "../lib/utils";
import { useDocumentMeta } from "../lib/useDocumentMeta";

const GUEST_NAME_STORAGE_KEY = "kanbrix_guest_name";

type SelectionPopup = {
  text: string;
  top: number;
  left: number;
};

export function SharedDocPage() {
  const { token = "" } = useParams<{ token: string }>();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [guestName, setGuestName] = useState<string>(() => {
    try {
      return localStorage.getItem(GUEST_NAME_STORAGE_KEY) ?? "";
    } catch {
      return "";
    }
  });
  const [isEditing, setIsEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftContent, setDraftContent] = useState("");
  const [saving, setSaving] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [showComments, setShowComments] = useState(true);
  const [selectedQuote, setSelectedQuote] = useState<string | null>(null);
  const [selectionPopup, setSelectionPopup] = useState<SelectionPopup | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);

  const updateGuestName = (next: string) => {
    setGuestName(next);
    try {
      localStorage.setItem(GUEST_NAME_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  };

  const docQuery = useQuery({
    queryKey: ["public-shared-doc", token],
    queryFn: () => api.publicDocs.get(token),
    enabled: Boolean(token),
    retry: false,
  });

  const doc = docQuery.data;

  useDocumentMeta({
    title: doc ? `${doc.title} | Kanbrix Shared Doc` : "Shared Document | Kanbrix",
    description: doc ? `Shared documentation from ${doc.project_name}` : "Shared Kanbrix documentation page.",
  });

  const canComment = doc?.share_access === "comment" || doc?.share_access === "edit";
  const canEdit = doc?.share_access === "edit";

  const handleTextSelection = useCallback(() => {
    if (!canComment || isEditing || !contentRef.current) {
      setSelectionPopup(null);
      return;
    }
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
      setSelectionPopup(null);
      return;
    }
    const range = selection.getRangeAt(0);
    if (!contentRef.current.contains(range.commonAncestorContainer)) {
      setSelectionPopup(null);
      return;
    }
    const text = selection.toString().trim().replace(/\s+/g, " ");
    if (text.length < 2) {
      setSelectionPopup(null);
      return;
    }
    const rect = range.getBoundingClientRect();
    const containerRect = contentRef.current.getBoundingClientRect();
    setSelectionPopup({
      text: text.slice(0, 1000),
      top: Math.max(0, rect.top - containerRect.top - 40),
      left: Math.max(8, Math.min(containerRect.width - 180, rect.left - containerRect.left)),
    });
  }, [canComment, isEditing]);

  useEffect(() => {
    const onMouseDown = (e: MouseEvent) => {
      if (contentRef.current && !contentRef.current.contains(e.target as Node)) {
        setSelectionPopup(null);
      }
    };
    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, []);

  const handleJumpToQuote = (quote: string) => {
    if (!contentRef.current) return;
    const snippet = quote.slice(0, 60).toLowerCase();
    const walker = document.createTreeWalker(contentRef.current, NodeFilter.SHOW_TEXT);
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

  const startEditing = () => {
    if (!doc || !canEdit) return;
    setDraftTitle(doc.title);
    setDraftContent(doc.content);
    setIsEditing(true);
    setShowHistory(false);
    setSelectionPopup(null);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!doc || !canEdit) return;
    if (!guestName.trim()) {
      toast("Please enter your name so version history records your edit.", "error");
      return;
    }
    try {
      setSaving(true);
      const updated = await api.publicDocs.update(token, {
        title: draftTitle.trim(),
        content: draftContent,
        author_name: guestName.trim(),
        expected_updated_at: doc.updated_at,
      });
      queryClient.setQueryData(["public-shared-doc", token], updated);
      setIsEditing(false);
      toast("Changes saved to document history", "success");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Could not save changes";
      toast(msg, "error");
    } finally {
      setSaving(false);
    }
  };

  const handleAddComment = async ({
    body,
    quote,
    authorName,
  }: {
    body: string;
    quote: string | null;
    authorName?: string;
  }) => {
    if (!authorName?.trim()) {
      toast("Please enter your name before posting a comment.", "error");
      return;
    }
    try {
      await api.publicDocs.createComment(token, {
        author_name: authorName.trim(),
        body,
        quote,
      });
      await queryClient.invalidateQueries({ queryKey: ["public-shared-doc", token] });
      toast("Comment posted", "success");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Could not post comment";
      toast(msg, "error");
      throw err;
    }
  };

  if (docQuery.isPending) {
    return <ProjectSpinner fullScreen message="Loading shared document…" />;
  }

  if (docQuery.isError || !doc) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center bg-background p-6 text-center">
        <div className="max-w-md space-y-4 rounded-2xl border border-border bg-card p-8 shadow-sm">
          <FileText className="mx-auto h-10 w-10 text-muted-foreground" aria-hidden="true" />
          <h1 className="text-lg font-bold text-foreground">Shared document unavailable</h1>
          <p className="text-sm text-muted-foreground">
            This share link is invalid, expired, or has been disabled by the document owner.
          </p>
          <Link
            to="/login"
            className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground hover:opacity-90"
          >
            Sign in to Kanbrix
          </Link>
        </div>
      </div>
    );
  }

  const accessBadge =
    doc.share_access === "edit"
      ? { label: "Can edit", icon: Pencil, tone: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" }
      : doc.share_access === "comment"
        ? { label: "Can comment", icon: MessageSquare, tone: "bg-blue-500/15 text-blue-700 dark:text-blue-300" }
        : { label: "View only", icon: Eye, tone: "bg-secondary text-muted-foreground" };
  const AccessIcon = accessBadge.icon;
  const openCommentsCount = doc.comments.filter((c) => !c.resolved).length;

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <header className="sticky top-0 z-20 border-b border-border/75 bg-card/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <Link to="/" className="inline-flex shrink-0 items-center gap-2 font-bold tracking-tight text-foreground">
              <img src="/kanbrix.svg" alt="" width="26" height="26" />
              <span className="text-base">Kanbrix</span>
            </Link>
            <span className="text-border">/</span>
            <span className="truncate text-xs font-medium text-muted-foreground">
              {doc.project_name}
            </span>
            <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${accessBadge.tone}`}>
              <AccessIcon className="h-3 w-3" aria-hidden="true" />
              {accessBadge.label}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant={showHistory ? "secondary" : "outline"}
              onClick={() => setShowHistory((prev) => !prev)}
              className="gap-1.5"
            >
              <History className="h-3.5 w-3.5" aria-hidden="true" />
              History ({doc.versions.length})
            </Button>
            <Button
              type="button"
              size="sm"
              variant={showComments ? "secondary" : "outline"}
              onClick={() => setShowComments((prev) => !prev)}
              className="gap-1.5"
            >
              <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
              Comments ({openCommentsCount})
            </Button>
            {canEdit && !isEditing && (
              <Button type="button" size="sm" onClick={startEditing} className="gap-1.5">
                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                Edit doc
              </Button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        <div
          className={
            showComments
              ? "grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_21rem]"
              : "mx-auto max-w-4xl"
          }
        >
          <section className="min-w-0 rounded-2xl border border-border/75 bg-card p-5 shadow-sm sm:p-8">
            {isEditing ? (
              <form onSubmit={handleSaveEdit} className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Input
                    type="text"
                    label="Document title"
                    value={draftTitle}
                    onChange={(e) => setDraftTitle(e.target.value)}
                    maxLength={255}
                    required
                  />
                  <Input
                    type="text"
                    label="Your name (saved in version history)"
                    placeholder="Alex Rivera"
                    value={guestName}
                    onChange={(e) => updateGuestName(e.target.value)}
                    maxLength={120}
                    required
                  />
                </div>
                <MarkdownEditor
                  value={draftContent}
                  onChange={setDraftContent}
                  placeholder="Write documentation…"
                />
                <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border/60 pt-3">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setIsEditing(false)}
                    disabled={saving}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    size="sm"
                    isLoading={saving}
                    disabled={!draftTitle.trim() || !guestName.trim()}
                  >
                    Save changes
                  </Button>
                </div>
              </form>
            ) : (
              <article className="space-y-5">
                <div className="border-b border-border/60 pb-4">
                  <h1 className="text-2xl font-bold tracking-tight text-foreground">{doc.title}</h1>
                  <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                    {doc.updated_by_name ? `Last updated by ${doc.updated_by_name} · ` : "Updated "}
                    {formatRelativeTime(doc.updated_at)}
                  </p>
                </div>

                {showHistory && (
                  <div className="rounded-xl border border-border/70 bg-secondary/20 p-3.5">
                    <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      Revision history
                    </h2>
                    {doc.versions.length === 0 ? (
                      <p className="text-xs text-muted-foreground">No saved revisions yet.</p>
                    ) : (
                      <ul className="max-h-52 space-y-1.5 overflow-y-auto text-xs">
                        {doc.versions.map((v) => (
                          <li
                            key={v.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/50 bg-card px-2.5 py-1.5"
                          >
                            <div className="min-w-0">
                              <span className="font-semibold text-foreground">v{v.version_number}</span>{" "}
                              <span className="text-muted-foreground">· {v.title}</span>
                            </div>
                            <span className="text-[11px] text-muted-foreground">
                              {v.created_by_name ?? "Contributor"} · {formatRelativeTime(v.created_at)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                {/* biome-ignore lint/a11y/noStaticElementInteractions: detects text selection for inline comment popover */}
                <div
                  ref={contentRef}
                  onMouseUp={handleTextSelection}
                  onKeyUp={handleTextSelection}
                  className="relative min-h-[12rem]"
                >
                  {selectionPopup && (
                    <button
                      type="button"
                      style={{ top: selectionPopup.top, left: selectionPopup.left }}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setSelectedQuote(selectionPopup.text);
                        setShowComments(true);
                        setSelectionPopup(null);
                        window.getSelection()?.removeAllRanges();
                      }}
                      className="absolute z-30 inline-flex items-center gap-1.5 rounded-full border border-border bg-foreground px-3 py-1.5 text-xs font-semibold text-background shadow-lg transition-transform hover:scale-105"
                    >
                      <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden="true" />
                      Comment on selection
                    </button>
                  )}

                  {doc.content.trim() ? (
                    <Markdown text={doc.content} />
                  ) : (
                    <p className="text-sm italic text-muted-foreground">This document has no content yet.</p>
                  )}
                </div>
              </article>
            )}
          </section>

          {showComments && (
            <DocCommentsPanel
              comments={doc.comments}
              canComment={canComment}
              requireGuestName
              guestName={guestName}
              onGuestNameChange={updateGuestName}
              selectedQuote={selectedQuote}
              onClearSelectedQuote={() => setSelectedQuote(null)}
              onAddComment={handleAddComment}
              onSelectQuote={handleJumpToQuote}
            />
          )}
        </div>
      </main>
    </div>
  );
}
