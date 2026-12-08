import type React from "react";
import { useState } from "react";
import type { Issue } from "../../types";
import { Modal } from "../ui/Modal";
import { SelectBox } from "../ui/SelectBox";
import { Button } from "../ui/Button";
import { Textarea } from "../ui/Textarea";

const RESOLUTION_OPTIONS = ["Fixed", "Done", "Won't Do", "Duplicate", "Cannot Reproduce"] as const;

interface TransitionPromptModalProps {
  isOpen: boolean;
  issue: Issue | null;
  targetStatusName: string;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: (payload: { resolution: string; comment: string }) => void;
}

export function TransitionPromptModal({
  isOpen,
  issue,
  targetStatusName,
  busy = false,
  onCancel,
  onConfirm,
}: TransitionPromptModalProps) {
  const [resolution, setResolution] = useState<string>(issue?.resolution || "Done");
  const [comment, setComment] = useState("");

  if (!issue) return null;

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    onConfirm({ resolution, comment: comment.trim() });
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => !busy && onCancel()}
      title={`Complete ${issue.identifier}`}
      description={`Moving to "${targetStatusName}". Choose a resolution and optionally leave a closing note.`}
      maxWidth="md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <label htmlFor="transition-resolution" className="block text-xs font-semibold text-foreground">
            Resolution
          </label>
          <SelectBox
            id="transition-resolution"
            fullWidth
            value={resolution}
            disabled={busy}
            onChange={(e) => setResolution(e.target.value)}
          >
            {RESOLUTION_OPTIONS.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </SelectBox>
        </div>

        <Textarea
          label="Closing comment (optional)"
          placeholder="Add a brief summary or release note…"
          rows={3}
          value={comment}
          disabled={busy}
          onChange={(e) => setComment(e.target.value)}
        />

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" size="sm" isLoading={busy}>
            Move to {targetStatusName}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
