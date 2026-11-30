import { Download, Eye, FileText, Paperclip, Trash2, Upload } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { apiHooks } from "../../lib/generated-api";
import { request } from "../../lib/api";
import { useToast } from "../ui/Toast";
import { ConfirmAction } from "../ui/ActionDialogs";
import { Button } from "../ui/Button";
import { Modal } from "../ui/Modal";
import type { components } from "../../lib/api-schema";

type Attachment = components["schemas"]["Attachment"] & { content_type?: string | null };

type PreviewKind = "image" | "pdf" | "text" | "unsupported";

function extensionOf(filename: string) {
  const parts = filename.toLowerCase().split(".");
  return parts.length > 1 ? parts.at(-1)! : "";
}

function resolveContentType(file: Attachment) {
  const declared = file.content_type?.trim();
  if (declared && declared !== "application/octet-stream") return declared.toLowerCase();
  switch (extensionOf(file.filename)) {
    case "png": return "image/png";
    case "jpg":
    case "jpeg": return "image/jpeg";
    case "gif": return "image/gif";
    case "webp": return "image/webp";
    case "svg": return "image/svg+xml";
    case "bmp": return "image/bmp";
    case "pdf": return "application/pdf";
    case "txt":
    case "log": return "text/plain";
    case "md":
    case "markdown": return "text/markdown";
    case "csv": return "text/csv";
    case "json": return "application/json";
    case "xml": return "application/xml";
    default: return "application/octet-stream";
  }
}

function previewKind(file: Attachment): PreviewKind {
  const type = resolveContentType(file);
  if (type.startsWith("image/")) return "image";
  if (type === "application/pdf") return "pdf";
  if (
    type.startsWith("text/")
    || type === "application/json"
    || type === "application/xml"
  ) return "text";
  return "unsupported";
}

function attachmentUrl(issue: string, id: string, inline = false) {
  const base = `/api/v1/issues/${issue}/attachments/${id}`;
  return inline ? `${base}?inline=1` : base;
}

function formatSize(size: number) {
  if (size >= 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} MiB`;
  if (size >= 1024) return `${(size / 1024).toFixed(1)} KiB`;
  return `${size} B`;
}

export function Attachments({ issue, readOnly = false }: { issue: string; readOnly?: boolean }) {
  const base = `/issues/${issue}/attachments`;
  const query = apiHooks.useQuery("get", "/api/v1/issues/{issue}/attachments", {
    params: { path: { issue } },
  });
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [pendingRemove, setPendingRemove] = useState<Attachment | null>(null);
  const [preview, setPreview] = useState<Attachment | null>(null);
  const lock = useRef(false);
  const { toast } = useToast();

  async function upload(files: File[]) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      for (const file of files) {
        if (!file.size || file.size > 10 * 1024 * 1024) throw Error("Select nonempty files up to 10 MiB each");
        const body = new FormData();
        body.append("file", file);
        await request(base, { method: "POST", body });
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : "Upload failed", "error");
    } finally {
      await query.refetch();
      lock.current = false;
      setBusy(false);
    }
  }

  async function removeAttachment(id: string) {
    if (busy || removing) return;
    setRemoving(id);
    try {
      await request(`${base}/${id}`, { method: "DELETE" });
      await query.refetch();
      toast("Attachment removed", "success");
      if (preview?.id === id) setPreview(null);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not remove attachment", "error");
    } finally {
      setRemoving(null);
      setPendingRemove(null);
    }
  }

  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold">Attachments</h3>

      {!readOnly && (
        <label
          className="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-2xl border-2 border-dashed border-border/80 bg-secondary/20 p-5 text-center text-sm transition-all hover:border-primary/50 hover:bg-primary/[0.04]"
          onDragOver={event => {
            event.preventDefault();
            event.dataTransfer.dropEffect = busy ? "none" : "copy";
          }}
          onDrop={event => {
            event.preventDefault();
            if (!busy) void upload(Array.from(event.dataTransfer.files));
          }}
        >
          <Upload className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
          <span className="font-medium text-foreground">
            {busy ? "Uploading…" : "Drop files here or click to browse"}
          </span>
          <span className="text-xs text-muted-foreground">10 MiB each</span>
          <input
            disabled={busy}
            type="file"
            multiple
            className="sr-only"
            onChange={e => {
              void upload(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />
        </label>
      )}

      {query.isError && (
        <button
          type="button"
          onClick={() => query.refetch()}
          className="text-xs text-primary hover:underline"
        >
          Retry
        </button>
      )}

      {query.data && query.data.length > 0 && (
        <ul className="max-h-56 space-y-1.5 overflow-y-auto">
          {query.data.map((file: Attachment) => {
            const kind = previewKind(file);
            const canPreview = kind !== "unsupported";
            return (
              <li
                key={file.id}
                className="flex items-center gap-2 rounded-xl border border-border/70 bg-card px-3 py-2 text-sm shadow-sm transition-colors hover:border-primary/40 hover:bg-accent/30"
              >
                {kind === "image" ? (
                  <button
                    type="button"
                    onClick={() => setPreview(file)}
                    className="h-10 w-10 shrink-0 overflow-hidden rounded-md border border-border/70 bg-secondary/40"
                    aria-label={`Open thumbnail for ${file.filename}`}
                  >
                    <img
                      src={attachmentUrl(issue, file.id, true)}
                      alt=""
                      className="h-full w-full object-cover"
                    />
                  </button>
                ) : (
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-md border border-border/70 bg-secondary/40 text-muted-foreground">
                    {kind === "pdf" || kind === "text"
                      ? <FileText className="h-4 w-4" aria-hidden="true" />
                      : <Paperclip className="h-4 w-4" aria-hidden="true" />}
                  </span>
                )}

                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-foreground">{file.filename}</p>
                  <p className="text-xs text-muted-foreground">{formatSize(file.size)}</p>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-1">
                  {canPreview && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={`Preview ${file.filename}`}
                      onClick={() => setPreview(file)}
                      className="gap-1.5"
                    >
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      Preview
                    </Button>
                  )}
                  <a
                    href={attachmentUrl(issue, file.id)}
                    download={file.filename}
                    className="inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-primary hover:bg-secondary"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    Download
                  </a>
                  {!readOnly && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={`Remove ${file.filename}`}
                      title="Remove attachment"
                      disabled={busy || removing !== null}
                      isLoading={removing === file.id}
                      onClick={() => setPendingRemove(file)}
                      className="gap-1.5 text-destructive hover:bg-destructive/10 hover:text-destructive"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Remove
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {query.data && query.data.length === 0 && !busy && (
        <p className="text-xs italic text-muted-foreground/60">
          No attachments yet
        </p>
      )}

      {preview && (
        <AttachmentPreview
          issue={issue}
          file={preview}
          onClose={() => setPreview(null)}
        />
      )}

      {pendingRemove && (
        <ConfirmAction
          title="Remove attachment?"
          description={`“${pendingRemove.filename}” will be permanently deleted from this issue.`}
          action="Remove attachment"
          onCancel={() => setPendingRemove(null)}
          onConfirm={() => void removeAttachment(pendingRemove.id)}
        />
      )}
    </section>
  );
}

function AttachmentPreview({
  issue,
  file,
  onClose,
}: {
  issue: string;
  file: Attachment;
  onClose: () => void;
}) {
  const kind = previewKind(file);
  const url = useMemo(() => attachmentUrl(issue, file.id, true), [issue, file.id]);
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [loadingText, setLoadingText] = useState(kind === "text");

  useEffect(() => {
    if (kind !== "text") return;
    let cancelled = false;
    setLoadingText(true);
    setError("");
    fetch(url, { credentials: "include" })
      .then(async response => {
        if (!response.ok) throw new Error("Could not load preview");
        const body = await response.text();
        if (!cancelled) setText(body);
      })
      .catch(err => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load preview");
      })
      .finally(() => {
        if (!cancelled) setLoadingText(false);
      });
    return () => {
      cancelled = true;
    };
  }, [kind, url]);

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={file.filename}
      description={`${formatSize(file.size)} · ${resolveContentType(file)}`}
      maxWidth="2xl"
    >
      <div className="space-y-4">
        <div className="overflow-hidden rounded-xl border border-border/70 bg-secondary/20">
          {kind === "image" && (
            <img
              src={url}
              alt={file.filename}
              className="mx-auto max-h-[min(70dvh,40rem)] w-full object-contain"
            />
          )}
          {kind === "pdf" && (
            <iframe
              title={file.filename}
              src={url}
              className="h-[min(70dvh,40rem)] w-full bg-background"
            />
          )}
          {kind === "text" && (
            <div className="max-h-[min(70dvh,40rem)] overflow-auto p-4">
              {loadingText && <p className="text-sm text-muted-foreground">Loading preview…</p>}
              {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
              {!loadingText && !error && (
                <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-foreground">
                  {text}
                </pre>
              )}
            </div>
          )}
          {kind === "unsupported" && (
            <p className="p-6 text-center text-sm text-muted-foreground">
              Preview is not available for this file type. Download it to open locally.
            </p>
          )}
        </div>

        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            Close
          </Button>
          <a
            href={attachmentUrl(issue, file.id)}
            download={file.filename}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:opacity-90"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Download
          </a>
        </div>
      </div>
    </Modal>
  );
}
