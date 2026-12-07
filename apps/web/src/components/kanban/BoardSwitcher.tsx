import { useState } from "react";
import { LayoutGrid, Plus } from "lucide-react";
import type { ProjectBoard } from "../../types";
import { SelectBox } from "../ui/SelectBox";
import { Button } from "../ui/Button";
import { ManageBoardsModal } from "./ManageBoardsModal";

type BoardSwitcherProps = {
  projectId: string;
  projectName: string;
  workspaceId?: string;
  boards: ProjectBoard[];
  activeBoard: ProjectBoard | null;
  canManage: boolean;
  currentFilterParams: Record<string, string>;
  onSelectBoard: (board: ProjectBoard) => void;
};

export function BoardSwitcher({
  projectId,
  projectName,
  workspaceId,
  boards,
  activeBoard,
  canManage,
  currentFilterParams,
  onSelectBoard,
}: BoardSwitcherProps) {
  const [modalState, setModalState] = useState<{
    open: boolean;
    mode: "list" | "create" | "edit";
    editBoardId?: string | null;
  }>({ open: false, mode: "list" });

  return (
    <div className="flex flex-wrap items-center gap-2">
      {boards.length > 0 && (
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
      )}

      {canManage && (
        <>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setModalState({ open: true, mode: "create" })}
            className="gap-1.5"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>New board</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setModalState({ open: true, mode: "list" })}
            className="gap-1.5"
          >
            <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Manage boards</span>
          </Button>
        </>
      )}

      {canManage && (
        <ManageBoardsModal
          isOpen={modalState.open}
          onClose={() => setModalState((prev) => ({ ...prev, open: false }))}
          projectId={projectId}
          projectName={projectName}
          workspaceId={workspaceId}
          boards={boards}
          activeBoardId={activeBoard?.id ?? null}
          currentFilterParams={currentFilterParams}
          initialMode={modalState.mode}
          initialEditBoardId={modalState.editBoardId ?? null}
          onSelectBoard={onSelectBoard}
        />
      )}
    </div>
  );
}
