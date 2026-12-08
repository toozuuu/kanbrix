import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, CheckCircle2, Copy, FileText, Plus, Rocket, RotateCcw, Trash2 } from "lucide-react";
import { api } from "../lib/api";
import { copyTextToClipboard } from "../lib/utils";
import type { Release, ReleaseNotes } from "../types";
import { Button } from "./ui/Button";
import { MilestonesPanel } from "./MilestonesPanel";
import { ReleaseAssetsSection } from "./ReleaseAssetsSection";
import { DateField } from "./ui/DateField";
import { Input } from "./ui/Input";
import { Modal } from "./ui/Modal";
import { ProjectSpinner } from "./ui/ProjectSpinner";
import { useToast } from "./ui/Toast";

interface ReleasesPanelProps {
  projectId: string;
  onFilterByRelease?: (releaseId: string) => void;
}

export function ReleasesPanel({ projectId, onFilterByRelease }: ReleasesPanelProps) {
  const client = useQueryClient();
  const { toast } = useToast();
  const [showCreate, setShowCreate] = useState(false);
  const [statusFilter, setStatusFilter] = useState<"all" | "unreleased" | "released">("all");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [startDate, setStartDate] = useState("");
  const [releaseDate, setReleaseDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [notesModal, setNotesModal] = useState<ReleaseNotes | null>(null);

  const releasesQuery = useQuery({
    queryKey: ["project-releases", projectId],
    queryFn: () => api.releases.list(projectId),
    enabled: Boolean(projectId && api.releases?.list),
  });

  if (!api.releases?.list) return null;

  const releases = releasesQuery.data ?? [];
  const unreleasedCount = releases.filter((r) => r.status.toLowerCase() !== "released").length;
  const releasedCount = releases.filter((r) => r.status.toLowerCase() === "released").length;
  const visibleReleases = releases.filter((r) => {
    if (statusFilter === "all") return true;
    const isRel = r.status.toLowerCase() === "released";
    return statusFilter === "released" ? isRel : !isRel;
  });

  async function refresh() {
    await client.invalidateQueries({ queryKey: ["project-releases", projectId] });
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      await api.releases.create(projectId, {
        name: name.trim(),
        description: description.trim() || undefined,
        start_date: startDate ? `${startDate}T00:00:00Z` : undefined,
        release_date: releaseDate ? `${releaseDate}T00:00:00Z` : undefined,
      });
      setName("");
      setDescription("");
      setStartDate("");
      setReleaseDate("");
      setShowCreate(false);
      await refresh();
      toast("Release created", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not create release", "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleSetStatus(release: Release, nextStatus: "released" | "unreleased") {
    setBusy(true);
    try {
      await api.releases.update(projectId, release.id, { status: nextStatus });
      await refresh();
      toast(
        nextStatus === "released" ? `Marked ${release.name} as released` : `Marked ${release.name} as unreleased`,
        "success",
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not update release", "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(release: Release) {
    setBusy(true);
    try {
      await api.releases.delete(projectId, release.id);
      await refresh();
      toast(`Deleted release ${release.name}`, "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not delete release", "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleOpenNotes(release: Release) {
    setBusy(true);
    try {
      const notes = await api.releases.notes(projectId, release.id);
      setNotesModal(notes);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not generate release notes", "error");
    } finally {
      setBusy(false);
    }
  }

  async function copyNotes(markdown: string) {
    if (await copyTextToClipboard(markdown)) {
      toast("Release notes copied to clipboard", "success");
    } else {
      toast("Could not copy to clipboard", "error");
    }
  }

  return (
    <section
      className="min-w-0 overflow-hidden rounded-xl border border-border bg-card"
      aria-labelledby="dashboard-releases"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border/75 px-4 py-4 sm:px-5">
        <h2 id="dashboard-releases" className="flex min-w-0 items-center gap-2 text-base font-semibold tracking-tight">
          <Rocket className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          Releases & Roadmap
        </h2>
        <Button type="button" size="sm" variant="outline" onClick={() => setShowCreate((v) => !v)} className="gap-1.5">
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          {showCreate ? "Cancel" : "New release"}
        </Button>
      </div>

      {showCreate && (
        <form onSubmit={(e) => void handleCreate(e)} className="space-y-3 border-b border-border/75 bg-secondary/20 px-4 py-4 sm:px-5">
          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label="Release name"
              placeholder="e.g. v1.4.0"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              maxLength={80}
            />
            <Input
              label="Description (optional)"
              placeholder="Highlights of this release"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={240}
            />
            <DateField
              label="Start date (optional)"
              value={startDate}
              onChange={setStartDate}
            />
            <DateField
              label="Target release date (optional)"
              value={releaseDate}
              min={startDate || undefined}
              onChange={setReleaseDate}
            />
          </div>
          <div className="flex justify-end">
            <Button type="submit" size="sm" isLoading={busy} disabled={!name.trim()}>
              Create release
            </Button>
          </div>
        </form>
      )}

      {releasesQuery.isPending && <ProjectSpinner size="sm" message="Loading releases…" className="p-4" />}
      {releasesQuery.isError && (
        <p role="alert" className="px-4 py-6 text-sm text-muted-foreground sm:px-5">
          Could not load releases.{" "}
          <button type="button" className="text-primary underline" onClick={() => void releasesQuery.refetch()}>
            Retry
          </button>
        </p>
      )}
      {releasesQuery.isSuccess && releases.length === 0 && !showCreate && (
        <div className="flex flex-col items-center justify-center gap-2 px-4 py-9 text-center sm:px-5">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-primary/10 text-primary">
            <Rocket className="h-5 w-5" aria-hidden="true" />
          </span>
          <p className="text-sm font-medium text-foreground">No releases yet</p>
          <p className="max-w-sm text-xs text-muted-foreground">
            Create a version to track issue progress and auto-generate Markdown release notes.
          </p>
          <Button type="button" size="sm" variant="outline" onClick={() => setShowCreate(true)} className="mt-1 gap-1.5">
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Create first release
          </Button>
        </div>
      )}

      {releases.length > 0 && (
        <>
          <fieldset className="m-0 flex flex-wrap items-center gap-1.5 border-0 border-b border-border/60 bg-secondary/15 px-4 py-2 sm:px-5" aria-label="Filter releases by status">
            {(
              [
                { key: "all", label: `All (${releases.length})` },
                { key: "unreleased", label: `Unreleased (${unreleasedCount})` },
                { key: "released", label: `Released (${releasedCount})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                aria-pressed={statusFilter === tab.key}
                onClick={() => setStatusFilter(tab.key)}
                className="rounded-md px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground aria-pressed:bg-card aria-pressed:text-primary aria-pressed:shadow-sm"
              >
                {tab.label}
              </button>
            ))}
          </fieldset>
          {visibleReleases.length === 0 ? (
            <p className="px-4 py-6 text-center text-xs text-muted-foreground sm:px-5">
              No {statusFilter} releases.
            </p>
          ) : (
            <ul className="divide-y divide-border/75">
              {visibleReleases.map((release) => {
                const pct = release.total_issues > 0
                  ? Math.round((release.completed_issues * 100) / release.total_issues)
                  : 0;
                const isReleased = release.status.toLowerCase() === "released";
                return (
                  <li key={release.id} className="space-y-2.5 px-4 py-3.5 transition-colors hover:bg-accent/35 sm:px-5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-sm text-foreground">{release.name}</span>
                          <span
                            className={
                              isReleased
                                ? "rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400"
                                : "rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium text-muted-foreground"
                            }
                          >
                            {isReleased ? "Released" : "Unreleased"}
                          </span>
                          {release.release_date && (
                            <span className="text-xs text-muted-foreground">
                              Target: {release.release_date.slice(0, 10)}
                            </span>
                          )}
                        </div>
                        {release.description && (
                          <p className="mt-0.5 text-xs text-muted-foreground">{release.description}</p>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {onFilterByRelease && (
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            onClick={() => onFilterByRelease(release.id)}
                            className="gap-1"
                          >
                            <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                            View on board
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          disabled={busy}
                          onClick={() => void handleOpenNotes(release)}
                          className="gap-1"
                        >
                          <FileText className="h-3 w-3" aria-hidden="true" />
                          Notes
                        </Button>
                        {isReleased ? (
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            disabled={busy}
                            onClick={() => void handleSetStatus(release, "unreleased")}
                            className="gap-1"
                          >
                            <RotateCcw className="h-3 w-3" aria-hidden="true" />
                            Unrelease
                          </Button>
                        ) : (
                          <Button
                            type="button"
                            size="xs"
                            variant="secondary"
                            disabled={busy}
                            onClick={() => void handleSetStatus(release, "released")}
                            className="gap-1"
                          >
                            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                            Mark released
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          aria-label={`Delete release ${release.name}`}
                          disabled={busy}
                          onClick={() => void handleDelete(release)}
                          className="text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <div
                        className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted"
                        role="progressbar"
                        aria-label={`${release.name} progress`}
                        aria-valuenow={pct}
                        aria-valuemin={0}
                        aria-valuemax={100}
                      >
                        <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
                      </div>
                      <span className="text-xs tabular-nums text-muted-foreground">
                        {release.completed_issues}/{release.total_issues} ({pct}%)
                      </span>
                    </div>
                    <ReleaseAssetsSection projectId={projectId} releaseId={release.id} />
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}

      <MilestonesPanel projectId={projectId} />

      <Modal
        isOpen={Boolean(notesModal)}
        onClose={() => setNotesModal(null)}
        title={notesModal ? `Release notes · ${notesModal.release_name}` : "Release notes"}
        maxWidth="2xl"
      >
        {notesModal && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>{notesModal.issue_count} issues included</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void copyNotes(notesModal.markdown)}
                className="gap-1.5"
              >
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                Copy Markdown
              </Button>
            </div>
            <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded-lg border border-border bg-secondary/40 p-3 font-mono text-xs text-foreground">
              {notesModal.markdown}
            </pre>
          </div>
        )}
      </Modal>
    </section>
  );
}
