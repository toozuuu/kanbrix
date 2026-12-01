import { useState } from "react";
import { ChevronDown, Plus, Save, Star, Trash2 } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../../lib/api";
import type { ProjectBoard } from "../../types";
import { SelectBox } from "../ui/SelectBox";
import { Button } from "../ui/Button";
import { ConfirmModal } from "../ui/ConfirmModal";
import { useDropdownDisclosure } from "../ui/useDropdownDisclosure";
import { useToast } from "../ui/Toast";

type BoardSwitcherProps = {
  projectId: string;
  boards: ProjectBoard[];
  activeBoard: ProjectBoard | null;
  canManage: boolean;
  currentFilterParams: Record<string, string>;
  onSelectBoard: (board: ProjectBoard) => void;
};

export function BoardSwitcher({
  projectId,
  boards,
  activeBoard,
  canManage,
  currentFilterParams,
  onSelectBoard,
}: BoardSwitcherProps) {
  const client = useQueryClient();
  const { toast } = useToast();
  const [menuOpen, setMenuOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [draftName, setDraftName] = useState("");
  const disclosure = useDropdownDisclosure(menuOpen, setMenuOpen);

  async function refreshBoards() {
    await client.invalidateQueries({ queryKey: ["project-boards", projectId] });
  }

  async function handleCreate() {
    const name = draftName.trim();
    if (!name) return;
    setBusy(true);
    try {
      const board = await api.projects.boards.create(projectId, {
        name,
        filter_params: currentFilterParams,
      });
      await refreshBoards();
      onSelectBoard(board);
      setCreateOpen(false);
      setDraftName("");
      setMenuOpen(false);
      toast(`Board "${board.name}" created`, "success");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not create board", "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleRename() {
    if (!activeBoard) return;
    const name = draftName.trim();
    if (!name) return;
    setBusy(true);
    try {
      const board = await api.projects.boards.update(projectId, activeBoard.id, { name });
      await refreshBoards();
      onSelectBoard(board);
      setRenameOpen(false);
      setDraftName("");
      setMenuOpen(false);
      toast("Board renamed", "success");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not rename board", "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveFilters() {
    if (!activeBoard) return;
    setBusy(true);
    try {
      const board = await api.projects.boards.update(projectId, activeBoard.id, {
        filter_params: currentFilterParams,
      });
      await refreshBoards();
      onSelectBoard(board);
      setMenuOpen(false);
      toast("Board filters updated", "success");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not update board filters", "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleSetDefault() {
    if (!activeBoard || activeBoard.is_default) return;
    setBusy(true);
    try {
      const board = await api.projects.boards.update(projectId, activeBoard.id, { is_default: true });
      await refreshBoards();
      onSelectBoard(board);
      setMenuOpen(false);
      toast("Default board updated", "success");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not set default board", "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (!activeBoard) return;
    setBusy(true);
    try {
      await api.projects.boards.delete(projectId, activeBoard.id);
      await refreshBoards();
      setConfirmDelete(false);
      setMenuOpen(false);
      toast("Board deleted", "success");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not delete board", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <SelectBox
        aria-label="Project board"
        value={activeBoard?.id ?? ""}
        unavailableLabel="Loading boards…"
        onChange={(event) => {
          const board = boards.find((item) => item.id === event.target.value);
          if (board) onSelectBoard(board);
        }}
      >
        {boards.map((board) => (
          <option key={board.id} value={board.id}>
            {board.name}
            {board.is_default ? " (default)" : ""}
          </option>
        ))}
      </SelectBox>

      {canManage && (
        <div className="relative" {...disclosure.container}>
          <Button
            type="button"
            size="sm"
            variant="outline"
            {...disclosure.trigger}
            onClick={() => setMenuOpen((prev) => !prev)}
            className="gap-1.5"
          >
            Manage
            <ChevronDown className="h-3.5 w-3.5 opacity-70" aria-hidden="true" />
          </Button>
          {menuOpen && (
            <div
              id={disclosure.panel.id}
              role="menu"
              aria-label="Board actions"
              className="absolute right-0 top-full z-30 mt-1.5 w-56 rounded-lg border border-border bg-card p-1 shadow-lg"
            >
              <button
                type="button"
                role="menuitem"
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium hover:bg-accent"
                onClick={() => {
                  setDraftName("");
                  setCreateOpen(true);
                  setMenuOpen(false);
                }}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                New board from filters
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={!activeBoard}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium hover:bg-accent disabled:opacity-40"
                onClick={() => {
                  setDraftName(activeBoard?.name ?? "");
                  setRenameOpen(true);
                  setMenuOpen(false);
                }}
              >
                Rename board
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={!activeBoard || busy}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium hover:bg-accent disabled:opacity-40"
                onClick={() => void handleSaveFilters()}
              >
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
                Update board filters
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={!activeBoard || activeBoard.is_default || busy}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium hover:bg-accent disabled:opacity-40"
                onClick={() => void handleSetDefault()}
              >
                <Star className="h-3.5 w-3.5" aria-hidden="true" />
                Set as default
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={!activeBoard || boards.length <= 1}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-destructive hover:bg-accent disabled:opacity-40"
                onClick={() => {
                  setConfirmDelete(true);
                  setMenuOpen(false);
                }}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                Delete board
              </button>
            </div>
          )}
        </div>
      )}

      {(createOpen || renameOpen) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form
            className="w-full max-w-sm space-y-3 rounded-xl border border-border bg-card p-4 shadow-xl"
            onSubmit={(event) => {
              event.preventDefault();
              void (createOpen ? handleCreate() : handleRename());
            }}
          >
            <h2 className="text-sm font-semibold text-foreground">
              {createOpen ? "Create board" : "Rename board"}
            </h2>
            <label className="block space-y-1 text-xs font-medium text-muted-foreground">
              <span>Name</span>
              <input
                autoFocus
                required
                maxLength={120}
                value={draftName}
                onChange={(event) => setDraftName(event.target.value)}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground"
              />
            </label>
            {createOpen && (
              <p className="text-xs text-muted-foreground">
                Saves the current board filters onto the new board.
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setCreateOpen(false);
                  setRenameOpen(false);
                  setDraftName("");
                }}
              >
                Cancel
              </Button>
              <Button type="submit" size="sm" isLoading={busy} disabled={!draftName.trim()}>
                {createOpen ? "Create" : "Save"}
              </Button>
            </div>
          </form>
        </div>
      )}

      <ConfirmModal
        isOpen={confirmDelete}
        title="Delete board?"
        description={
          activeBoard
            ? `Delete "${activeBoard.name}"? Issues stay on the project; only this board view is removed.`
            : "Delete this board?"
        }
        confirmText="Delete board"
        variant="destructive"
        isLoading={busy}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() => void handleDelete()}
      />
    </div>
  );
}
