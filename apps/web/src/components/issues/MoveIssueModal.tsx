import type React from "react";
import type { IssueStatus, Project } from "../../types";
import { Modal } from "../ui/Modal";
import { SelectBox } from "../ui/SelectBox";
import { Button } from "../ui/Button";

interface MoveIssueModalProps {
  isOpen: boolean;
  issueIdentifier: string;
  moveBusy: boolean;
  projectsPending: boolean;
  projectsSuccess: boolean;
  otherProjects: Project[];
  targetProjectId: string;
  onTargetProjectChange: (projectId: string) => void;
  statusesPending: boolean;
  targetStatuses: IssueStatus[];
  targetStatusId: string;
  onTargetStatusChange: (statusId: string) => void;
  onClose: () => void;
  onSubmit: (event: React.FormEvent) => void;
}

export function MoveIssueModal({
  isOpen,
  issueIdentifier,
  moveBusy,
  projectsPending,
  projectsSuccess,
  otherProjects,
  targetProjectId,
  onTargetProjectChange,
  statusesPending,
  targetStatuses,
  targetStatusId,
  onTargetStatusChange,
  onClose,
  onSubmit,
}: MoveIssueModalProps) {
  return (
    <Modal
      isOpen={isOpen}
      onClose={() => !moveBusy && onClose()}
      title={`Move ${issueIdentifier}`}
      description="Move this issue to another project in your workspace."
      maxWidth="md"
    >
      <form onSubmit={onSubmit} className="space-y-4">
        <label className="block space-y-1.5 text-xs font-semibold text-foreground">
          <span>Target project</span>
          <SelectBox
            fullWidth
            aria-label="Target project"
            value={targetProjectId}
            disabled={moveBusy || projectsPending}
            onChange={e => onTargetProjectChange(e.target.value)}
          >
            <option value="">
              {projectsPending ? "Loading projects…" : "Select a project…"}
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
              disabled={moveBusy || statusesPending}
              onChange={e => onTargetStatusChange(e.target.value)}
            >
              <option value="">
                {statusesPending ? "Loading statuses…" : "Select a status…"}
              </option>
              {targetStatuses.map(s => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </SelectBox>
          </label>
        )}

        {projectsSuccess && otherProjects.length === 0 && (
          <p className="text-xs text-muted-foreground">
            No other projects exist in this workspace yet.
          </p>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" size="sm" disabled={moveBusy} onClick={onClose}>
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
  );
}
