import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, Rocket, Sparkles } from "lucide-react";
import { api } from "../../lib/api";
import { useWorkspace } from "../../context/WorkspaceContext";
import type { Issue, Release } from "../../types";
import { IssueTypeIcon } from "../issues/IssueTypeIcon";
import { Button } from "../ui/Button";
import { DateField } from "../ui/DateField";
import { Input } from "../ui/Input";
import { Textarea } from "../ui/Textarea";
import { Modal } from "../ui/Modal";
import { SelectBox } from "../ui/SelectBox";
import { useToast } from "../ui/Toast";

interface ReleaseBoardModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectId: string;
  releases: Release[];
  doneIssues: Issue[];
  onReleased: (release: Release, assignedCount: number) => void;
}

export function ReleaseBoardModal({
  isOpen,
  onClose,
  projectId,
  releases,
  doneIssues,
  onReleased,
}: ReleaseBoardModalProps) {
  const { toast } = useToast();
  const { currentWorkspace } = useWorkspace();
  const workspaceId = currentWorkspace?.id;
  const aiBotStatus = useQuery({
    queryKey: ["workspace-ai-bot-status", workspaceId],
    queryFn: () => api.aiBot.status(workspaceId!),
    enabled: isOpen && Boolean(workspaceId && api.aiBot?.status),
  });
  const [draftingNotes, setDraftingNotes] = useState(false);
  const unreleasedVersions = useMemo(
    () => releases.filter((r) => r.status.toLowerCase() !== "released"),
    [releases],
  );
  const [mode, setMode] = useState<"new" | "existing">("new");
  const [selectedReleaseId, setSelectedReleaseId] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [releaseDate, setReleaseDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [markReleased, setMarkReleased] = useState(true);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setMode("new");
    setSelectedReleaseId(unreleasedVersions[0]?.id ?? "");
    setName("");
    setDescription("");
    setReleaseDate(new Date().toISOString().slice(0, 10));
    setMarkReleased(true);
    setSelectedIds(doneIssues.map((i) => i.id));
  }, [isOpen, doneIssues, unreleasedVersions]);

  const toggleIssue = (issueId: string) => {
    setSelectedIds((prev) =>
      prev.includes(issueId) ? prev.filter((id) => id !== issueId) : [...prev, issueId],
    );
  };

  const canSubmit =
    !busy && (mode === "new" ? Boolean(name.trim()) : Boolean(selectedReleaseId));

  async function handleDraftNotesWithAi() {
    if (!workspaceId || selectedIds.length === 0 || draftingNotes) return;
    setDraftingNotes(true);
    try {
      const res = await api.aiBot.draftReleaseNotes(workspaceId, {
        project_id: projectId,
        release_name: name.trim() || undefined,
        issue_ids: selectedIds,
      });
      setDescription(res.content);
      toast(`Drafted release notes with ${res.bot_name}`, "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not draft release notes", "error");
    } finally {
      setDraftingNotes(false);
    }
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    try {
      let targetRelease: Release;
      if (mode === "new") {
        targetRelease = await api.releases.create(projectId, {
          name: name.trim(),
          description: description.trim() || undefined,
          release_date: releaseDate ? `${releaseDate}T00:00:00Z` : undefined,
        });
      } else {
        const found = unreleasedVersions.find((r) => r.id === selectedReleaseId);
        if (!found) {
          toast("Select a valid release version", "error");
          return;
        }
        targetRelease = found;
      }

      if (selectedIds.length > 0) {
        await api.issues.bulkUpdate(projectId, {
          issue_ids: selectedIds,
          release_id: targetRelease.id,
        });
      }

      if (markReleased && targetRelease.status.toLowerCase() !== "released") {
        targetRelease = await api.releases.update(projectId, targetRelease.id, {
          status: "released",
          release_date: releaseDate ? `${releaseDate}T00:00:00Z` : undefined,
        });
      }

      toast(
        selectedIds.length > 0
          ? `Released ${targetRelease.name} with ${selectedIds.length} issue${selectedIds.length === 1 ? "" : "s"}`
          : `Created release ${targetRelease.name}`,
        "success",
      );
      onReleased(targetRelease, selectedIds.length);
      onClose();
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not complete release", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => {
        if (!busy) onClose();
      }}
      title="Release from board"
      description="Bundle completed issues from this board into a version release."
      maxWidth="lg"
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        {unreleasedVersions.length > 0 && (
          <fieldset className="m-0 inline-flex rounded-lg border border-border bg-secondary/40 p-0.5 text-xs" aria-label="Release mode">
            <button
              type="button"
              aria-pressed={mode === "new"}
              onClick={() => setMode("new")}
              className="rounded-md px-3 py-1.5 font-medium text-muted-foreground transition-colors hover:text-foreground aria-pressed:bg-card aria-pressed:text-primary aria-pressed:shadow-sm"
            >
              Create new version
            </button>
            <button
              type="button"
              aria-pressed={mode === "existing"}
              onClick={() => setMode("existing")}
              className="rounded-md px-3 py-1.5 font-medium text-muted-foreground transition-colors hover:text-foreground aria-pressed:bg-card aria-pressed:text-primary aria-pressed:shadow-sm"
            >
              Add to existing ({unreleasedVersions.length})
            </button>
          </fieldset>
        )}

        {mode === "new" ? (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                label="Version name"
                placeholder="e.g. v1.4.0"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                maxLength={80}
                autoFocus
              />
              <DateField
                label="Release date"
                value={releaseDate}
                onChange={setReleaseDate}
              />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-foreground">
                  Release notes / description (optional)
                </span>
                {aiBotStatus.data?.enabled && selectedIds.length > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    isLoading={draftingNotes}
                    disabled={busy}
                    onClick={() => void handleDraftNotesWithAi()}
                    className="h-7 gap-1 px-2 text-[11px]"
                  >
                    <Sparkles className="h-3 w-3 text-primary" aria-hidden="true" />
                    Draft with AI
                  </Button>
                )}
              </div>
              <Textarea
                placeholder="Summary of what ships in this version"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={4}
              />
            </div>
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="board-release-select" className="block text-xs font-medium text-foreground">
                Unreleased version
              </label>
              <SelectBox
                id="board-release-select"
                fullWidth
                value={selectedReleaseId}
                onChange={(e) => setSelectedReleaseId(e.target.value)}
              >
                {unreleasedVersions.map((rel) => (
                  <option key={rel.id} value={rel.id}>
                    {rel.name}
                  </option>
                ))}
              </SelectBox>
            </div>
            <DateField
              label="Release date"
              value={releaseDate}
              onChange={setReleaseDate}
            />
          </div>
        )}

        <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-border/70 bg-secondary/20 px-3 py-2 text-xs font-medium text-foreground">
          <input
            type="checkbox"
            checked={markReleased}
            onChange={(e) => setMarkReleased(e.target.checked)}
          />
          <span>Mark version as released now</span>
        </label>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-foreground">
              Completed issues to include ({selectedIds.length}/{doneIssues.length})
            </p>
            {doneIssues.length > 0 && (
              <button
                type="button"
                className="text-xs font-medium text-primary hover:underline"
                onClick={() =>
                  setSelectedIds(
                    selectedIds.length === doneIssues.length ? [] : doneIssues.map((i) => i.id),
                  )
                }
              >
                {selectedIds.length === doneIssues.length ? "Deselect all" : "Select all"}
              </button>
            )}
          </div>

          {doneIssues.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border bg-secondary/15 px-4 py-5 text-center text-xs text-muted-foreground">
              No unreleased Done issues on this board right now. You can still create the version and assign issues later.
            </div>
          ) : (
            <ul className="max-h-56 divide-y divide-border/60 overflow-y-auto rounded-lg border border-border bg-background">
              {doneIssues.map((issue) => {
                const checked = selectedIds.includes(issue.id);
                return (
                  <li key={issue.id}>
                    <label className="flex cursor-pointer items-center gap-2.5 px-3 py-2 text-xs transition-colors hover:bg-accent/40">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleIssue(issue.id)}
                      />
                      <IssueTypeIcon type={issue.type} className="h-3.5 w-3.5 shrink-0" />
                      <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                        {issue.identifier}
                      </span>
                      <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                        {issue.title}
                      </span>
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" aria-hidden="true" />
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-border/70 pt-3">
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" size="sm" isLoading={busy} disabled={!canSubmit} className="gap-1.5">
            <Rocket className="h-3.5 w-3.5" aria-hidden="true" />
            {markReleased ? "Release version" : "Save version"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
