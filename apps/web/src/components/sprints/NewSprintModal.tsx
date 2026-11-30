import { DateField } from "../ui/DateField";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { Modal } from "../ui/Modal";
import { Input } from "../ui/Input";
import { Textarea } from "../ui/Textarea";
import { Button } from "../ui/Button";
import { useWorkspace } from "../../context/WorkspaceContext";
import { api } from "../../lib/api";
import { useToast } from "../ui/Toast";
import { CalendarRange } from "lucide-react";

interface NewSprintModalProps {
  onClose: () => void;
  onSuccess: () => void;
}

function inclusiveDayCount(startDate: string, endDate: string) {
  const start = Date.parse(`${startDate}T00:00:00Z`);
  const end = Date.parse(`${endDate}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  return Math.round((end - start) / 86_400_000) + 1;
}

export function NewSprintModal({ onClose, onSuccess }: NewSprintModalProps) {
  const { currentProject } = useWorkspace();
  const [name, setName] = useState("");
  const [goal, setGoal] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const nameInput = useRef<HTMLInputElement>(null);
  const { toast } = useToast();
  const sprintName = name.trim();
  const nameLength = [...sprintName].length;
  const invalidName = nameLength < 2 || nameLength > 100;
  const dateError = startDate && endDate && endDate < startDate
    ? "End date must be on or after the start date."
    : undefined;
  const durationDays = useMemo(
    () => (startDate && endDate ? inclusiveDayCount(startDate, endDate) : null),
    [startDate, endDate],
  );

  useEffect(() => { nameInput.current?.focus(); }, []);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isLoading || !currentProject) return;
    setSubmitted(true);
    setSubmitError("");
    if (invalidName || dateError) return;

    setIsLoading(true);
    try {
      await api.sprints.create(currentProject.id, {
        name: sprintName,
        goal: goal.trim() || undefined,
        start_date: startDate ? new Date(startDate).toISOString() : undefined,
        end_date: endDate ? new Date(endDate).toISOString() : undefined,
      });
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : "Failed to create sprint");
      return;
    } finally {
      setIsLoading(false);
    }

    toast("Sprint created successfully!", "success");
    onSuccess();
    onClose();
  };

  return (
    <Modal
      isOpen
      onClose={() => { if (!isLoading) onClose(); }}
      title="Create Planned Sprint"
      description={currentProject
        ? `${currentProject.name}${currentProject.project_key ? ` (${currentProject.project_key})` : ""}`
        : undefined}
      maxWidth="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-5">
        <fieldset disabled={isLoading} className="min-w-0 space-y-5">
          <Input
            ref={nameInput}
            label="Sprint name"
            placeholder="e.g. Sprint 2 – Core Services"
            value={name}
            onChange={(e) => setName(e.target.value)}
            error={submitted && invalidName ? "Enter a sprint name between 2 and 100 characters." : undefined}
            required
          />

          <Textarea
            label="Sprint goal (optional)"
            placeholder="What should this sprint accomplish?"
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            rows={3}
          />

          <section className="min-w-0 space-y-3 rounded-xl border border-border/70 bg-secondary/20 p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  <CalendarRange className="h-4 w-4 text-primary" aria-hidden="true" />
                  Schedule
                </div>
                <p className="text-xs text-muted-foreground">
                  Optional. Leave blank to plan the sprint without dates.
                </p>
              </div>
              {durationDays != null && !dateError && (
                <p className="rounded-md border border-border/70 bg-background/70 px-2 py-1 text-xs font-medium text-foreground">
                  {durationDays} day{durationDays === 1 ? "" : "s"}
                </p>
              )}
            </div>

            <div className="grid min-w-0 items-start gap-4 sm:grid-cols-2">
              <DateField
                label="Start date"
                value={startDate}
                onChange={value => {
                  setStartDate(value);
                  if (value && endDate && endDate < value) setEndDate(value);
                }}
                max={endDate || undefined}
              />
              <DateField
                label="End date"
                value={endDate}
                onChange={setEndDate}
                min={startDate || undefined}
                error={dateError}
                help={!dateError && startDate ? "Must be on or after the start date." : undefined}
              />
            </div>
          </section>
        </fieldset>

        {submitError && <p role="alert" className="text-sm text-destructive break-words">{submitError}</p>}

        <div className="sticky bottom-0 -mx-1 flex flex-wrap justify-end gap-2 border-t border-border/60 bg-card/95 px-1 pt-3 backdrop-blur supports-[backdrop-filter]:bg-card/80">
          <Button type="button" variant="outline" onClick={onClose} disabled={isLoading}>
            Cancel
          </Button>
          <Button type="submit" isLoading={isLoading}>
            {isLoading ? "Creating sprint…" : "Create Sprint"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
