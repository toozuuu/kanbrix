import { useEffect, useRef, useState } from "react";
import { CheckCircle2, MessageSquarePlus, Quote, RotateCcw, Trash2, X } from "lucide-react";
import { Button } from "../ui/Button";
import { Input } from "../ui/Input";
import { Textarea } from "../ui/Textarea";
import { cn, formatRelativeTime } from "../../lib/utils";
import type { ProjectDocComment } from "../../types";

type DocCommentsPanelProps = {
  comments: ProjectDocComment[];
  canComment: boolean;
  canModerate?: boolean;
  currentUserId?: string;
  requireGuestName?: boolean;
  guestName?: string;
  onGuestNameChange?: (name: string) => void;
  selectedQuote: string | null;
  onClearSelectedQuote: () => void;
  onAddComment: (payload: { body: string; quote: string | null; authorName?: string }) => Promise<void>;
  onToggleResolve?: (comment: ProjectDocComment) => Promise<void>;
  onDeleteComment?: (comment: ProjectDocComment) => Promise<void>;
  onSelectQuote?: (quote: string) => void;
};

export function DocCommentsPanel({
  comments,
  canComment,
  canModerate = false,
  currentUserId,
  requireGuestName = false,
  guestName = "",
  onGuestNameChange,
  selectedQuote,
  onClearSelectedQuote,
  onAddComment,
  onToggleResolve,
  onDeleteComment,
  onSelectQuote,
}: DocCommentsPanelProps) {
  const [body, setBody] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [showResolved, setShowResolved] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (selectedQuote && textareaRef.current) {
      textareaRef.current.focus();
    }
  }, [selectedQuote]);

  const openCount = comments.filter((c) => !c.resolved).length;
  const resolvedCount = comments.length - openCount;
  const visibleComments = showResolved ? comments : comments.filter((c) => !c.resolved);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!body.trim()) return;
    if (requireGuestName && !guestName.trim()) return;
    try {
      setSubmitting(true);
      await onAddComment({
        body: body.trim(),
        quote: selectedQuote,
        authorName: requireGuestName ? guestName.trim() : undefined,
      });
      setBody("");
      onClearSelectedQuote();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <aside className="flex flex-col gap-3 rounded-xl border border-border/75 bg-card p-3.5 shadow-sm">
      <div className="flex items-center justify-between gap-2 border-b border-border/60 pb-2.5">
        <div className="flex items-center gap-2">
          <MessageSquarePlus className="h-4 w-4 text-primary" aria-hidden="true" />
          <h3 className="text-xs font-semibold uppercase tracking-wider text-foreground">
            Comments ({openCount})
          </h3>
        </div>
        {resolvedCount > 0 && (
          <button
            type="button"
            onClick={() => setShowResolved((prev) => !prev)}
            className="text-[11px] font-medium text-muted-foreground hover:text-foreground hover:underline"
          >
            {showResolved ? "Hide resolved" : `Show resolved (${resolvedCount})`}
          </button>
        )}
      </div>

      {canComment && (
        <form onSubmit={handleSubmit} className="space-y-2.5 rounded-lg border border-border/70 bg-secondary/20 p-2.5">
          {selectedQuote ? (
            <div className="flex items-start justify-between gap-2 rounded-md border-l-2 border-amber-500 bg-amber-500/10 px-2.5 py-1.5 text-xs text-foreground">
              <div className="min-w-0">
                <p className="mb-0.5 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-300">
                  <Quote className="h-3 w-3" aria-hidden="true" />
                  Highlighted section
                </p>
                <p className="line-clamp-3 italic text-muted-foreground">“{selectedQuote}”</p>
              </div>
              <button
                type="button"
                aria-label="Clear highlighted section"
                onClick={onClearSelectedQuote}
                className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <p className="text-[11px] text-muted-foreground">
              Tip: highlight any text in the document to comment on a specific section.
            </p>
          )}

          {requireGuestName && (
            <Input
              type="text"
              label="Your name"
              placeholder="Alex Rivera"
              value={guestName}
              onChange={(e) => onGuestNameChange?.(e.target.value)}
              maxLength={120}
              required
            />
          )}

          <Textarea
            ref={textareaRef}
            placeholder={selectedQuote ? "Add a comment about this section…" : "Add a comment…"}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={3}
            maxLength={10000}
            required
          />

          <div className="flex justify-end">
            <Button
              type="submit"
              size="sm"
              isLoading={submitting}
              disabled={!body.trim() || (requireGuestName && !guestName.trim())}
            >
              Post comment
            </Button>
          </div>
        </form>
      )}

      {visibleComments.length === 0 ? (
        <p className="py-4 text-center text-xs text-muted-foreground">
          {comments.length === 0 ? "No comments yet." : "All comments are resolved."}
        </p>
      ) : (
        <ul className="space-y-2.5">
          {visibleComments.map((comment) => {
            const canDelete =
              canModerate || (Boolean(currentUserId) && comment.author_user_id === currentUserId);
            return (
              <li
                key={comment.id}
                className={cn(
                  "rounded-lg border border-border/70 bg-background/60 p-2.5 text-xs transition-colors",
                  comment.resolved && "opacity-65",
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-foreground">{comment.author_name}</span>
                      {!comment.author_user_id && (
                        <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                          Guest
                        </span>
                      )}
                      {comment.resolved && (
                        <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                          Resolved
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      {formatRelativeTime(comment.created_at)}
                    </p>
                  </div>
                  {(onToggleResolve || onDeleteComment) && (
                    <div className="flex shrink-0 items-center gap-1">
                      {onToggleResolve && canModerate && (
                        <button
                          type="button"
                          title={comment.resolved ? "Reopen comment" : "Resolve comment"}
                          onClick={() => void onToggleResolve(comment)}
                          className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                        >
                          {comment.resolved ? (
                            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                        </button>
                      )}
                      {onDeleteComment && canDelete && (
                        <button
                          type="button"
                          title="Delete comment"
                          onClick={() => void onDeleteComment(comment)}
                          className="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {comment.quote && (
                  <button
                    type="button"
                    onClick={() => onSelectQuote?.(comment.quote!)}
                    className="mt-2 block w-full rounded border-l-2 border-amber-500 bg-amber-500/10 px-2 py-1 text-left text-[11px] italic text-muted-foreground hover:bg-amber-500/15"
                    title="Jump to highlighted section"
                  >
                    “{comment.quote}”
                  </button>
                )}

                <p className="mt-2 whitespace-pre-wrap break-words text-xs leading-relaxed text-foreground">
                  {comment.body}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </aside>
  );
}
