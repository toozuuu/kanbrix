import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { addMonths, format, isAfter, isBefore, isSameDay, isValid, parseISO, startOfDay, startOfMonth } from "date-fns";
import { CalendarDays, ChevronLeft, ChevronRight, X } from "lucide-react";
import { useConfiguration } from "../../context/useConfiguration";
import { cn } from "../../lib/utils";
import { Button } from "./Button";

interface DateFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  min?: string;
  max?: string;
  required?: boolean;
  help?: string;
  error?: string;
  hideLabel?: boolean;
}

const formats: Record<string, string> = {
  "yyyy-MM-dd": "yyyy-MM-dd",
  "dd/MM/yyyy": "dd/MM/yyyy",
  "MM/dd/yyyy": "MM/dd/yyyy",
  "MMM d, yyyy": "MMM d, yyyy",
};

function parseValue(value: string) {
  if (!value) return null;
  const iso = parseISO(value);
  return isValid(iso) ? startOfDay(iso) : null;
}

function toIsoDay(date: Date) {
  return format(date, "yyyy-MM-dd");
}

function buildMonthDays(month: Date, weekStart: number) {
  const first = startOfMonth(month);
  const startOffset = (first.getDay() - weekStart + 7) % 7;
  const gridStart = new Date(first);
  gridStart.setDate(first.getDate() - startOffset);
  return Array.from({ length: 42 }, (_, index) => {
    const day = new Date(gridStart);
    day.setDate(gridStart.getDate() + index);
    return startOfDay(day);
  });
}

const weekdayLabels = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function DateField({
  label,
  value,
  onChange,
  min,
  max,
  required,
  help,
  error,
  hideLabel,
}: DateFieldProps) {
  const cfg = useConfiguration().data?.configuration;
  const displayFormat = formats[cfg?.date_format ?? "yyyy-MM-dd"] ?? "yyyy-MM-dd";
  const weekStart = cfg?.week_start ?? 1;
  const id = useId();
  const titleId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const selected = parseValue(value);
  const minDate = parseValue(min ?? "");
  const maxDate = parseValue(max ?? "");
  const [visibleMonth, setVisibleMonth] = useState(() => startOfMonth(selected ?? new Date()));

  const nestedInDialog = Boolean(host && host.tagName === "DIALOG");

  useEffect(() => {
    if (!open) return;
    setVisibleMonth(startOfMonth(parseValue(value) ?? new Date()));
  }, [open, value]);

  useEffect(() => {
    if (!open || nestedInDialog) return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, [open, nestedInDialog]);

  useEffect(() => {
    if (!open || !nestedInDialog) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
      }
    }
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [open, nestedInDialog]);

  const days = useMemo(() => buildMonthDays(visibleMonth, weekStart), [visibleMonth, weekStart]);
  const weekdays = useMemo(
    () => Array.from({ length: 7 }, (_, index) => weekdayLabels[(weekStart + index) % 7]),
    [weekStart],
  );

  const shown = selected ? format(selected, displayFormat) : "";

  function isDisabled(day: Date) {
    if (minDate && isBefore(day, minDate)) return true;
    if (maxDate && isAfter(day, maxDate)) return true;
    return false;
  }

  function choose(day: Date) {
    if (isDisabled(day)) return;
    onChange(toIsoDay(day));
    setOpen(false);
  }

  function openPicker() {
    const parentDialog = rootRef.current?.closest("dialog");
    setHost(parentDialog ?? document.body);
    setOpen(true);
  }

  const panel = (
    <div className="flex w-[calc(100%-2rem)] max-w-sm flex-col overflow-hidden rounded-[var(--modal-radius)] border border-border/80 bg-card text-foreground shadow-[var(--shadow-2xl)]">
      <div className="flex items-start justify-between gap-3 border-b border-border/70 px-5 py-4">
        <div className="min-w-0">
          <h2 id={titleId} className="text-lg font-semibold tracking-tight">
            {label}
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {shown ? `Selected ${shown}` : "Pick a day to set this field"}
          </p>
        </div>
        <button
          type="button"
          aria-label="Close dialog"
          onClick={() => setOpen(false)}
          className="rounded-full bg-secondary p-2 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="space-y-3 px-5 py-4">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            aria-label="Previous month"
            className="grid h-9 w-9 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            onClick={() => setVisibleMonth(month => startOfMonth(addMonths(month, -1)))}
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <p className="text-sm font-semibold">{format(visibleMonth, "MMMM yyyy")}</p>
          <button
            type="button"
            aria-label="Next month"
            className="grid h-9 w-9 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            onClick={() => setVisibleMonth(month => startOfMonth(addMonths(month, 1)))}
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-7 gap-1">
          {weekdays.map(day => (
            <div key={day} className="py-1 text-center text-xs font-semibold text-muted-foreground">
              {day}
            </div>
          ))}
          {days.map(day => {
            const inMonth = day.getMonth() === visibleMonth.getMonth();
            const selectedDay = selected ? isSameDay(day, selected) : false;
            const disabled = isDisabled(day);
            const today = isSameDay(day, new Date());
            return (
              <button
                key={toIsoDay(day)}
                type="button"
                disabled={disabled}
                aria-label={format(day, "MMMM d, yyyy")}
                aria-pressed={selectedDay}
                onClick={() => choose(day)}
                className={cn(
                  "grid h-9 place-items-center rounded-lg text-sm transition-colors",
                  !inMonth && "text-muted-foreground/45",
                  inMonth && !selectedDay && "text-foreground hover:bg-secondary",
                  today && !selectedDay && "border border-primary/50 font-semibold",
                  selectedDay && "bg-primary font-semibold text-primary-foreground hover:bg-primary",
                  disabled && "cursor-not-allowed opacity-35 hover:bg-transparent",
                )}
              >
                {format(day, "d")}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-border/70 px-5 py-3">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            onChange("");
            setOpen(false);
          }}
        >
          Clear
        </Button>
        <Button type="button" size="sm" onClick={() => setOpen(false)}>
          Done
        </Button>
      </div>
    </div>
  );

  const picker = open && host
    ? createPortal(
      nestedInDialog ? (
        <div
          data-datefield-picker=""
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm"
          onClick={event => {
            if (event.target === event.currentTarget) setOpen(false);
          }}
        >
          {panel}
        </div>
      ) : (
        <dialog
          ref={dialogRef}
          data-datefield-picker=""
          aria-labelledby={titleId}
          className="motion-dialog fixed inset-0 z-[100] m-auto h-fit w-fit max-w-[calc(100%-2rem)] overflow-visible border-0 bg-transparent p-0 text-foreground shadow-none open:flex open:items-center open:justify-center backdrop:bg-black/55 backdrop:backdrop-blur-sm"
          onCancel={event => {
            event.preventDefault();
            event.stopPropagation();
            setOpen(false);
          }}
          onClick={event => {
            if (event.target === event.currentTarget) setOpen(false);
          }}
          onClose={() => setOpen(false)}
        >
          {panel}
        </dialog>
      ),
      host,
    )
    : null;

  return (
    <div ref={rootRef} className="min-w-0 space-y-1.5">
      <label htmlFor={id} className={hideLabel ? "sr-only" : "block text-xs font-semibold text-foreground/80"}>
        {label}{required && " *"}
      </label>
      <div className="relative">
        <CalendarDays
          aria-hidden
          className="pointer-events-none absolute z-[1] start-3 top-1/2 -translate-y-1/2 text-muted-foreground"
          size={16}
        />
        <input
          id={id}
          type="text"
          readOnly
          required={required}
          value={shown}
          placeholder={displayFormat}
          aria-invalid={error ? true : undefined}
          aria-describedby={error || help ? `${id}-help` : undefined}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={openPicker}
          onKeyDown={event => {
            if (event.key === "Enter" || event.key === " " || event.key === "ArrowDown") {
              event.preventDefault();
              openPicker();
            }
          }}
          className={cn(
            "h-10 w-full cursor-pointer rounded-md border bg-card ps-9 pe-9 text-sm transition-all",
            error ? "border-destructive" : "border-input",
          )}
        />
        {value && (
          <button
            type="button"
            aria-label={`Clear ${label}`}
            onClick={event => {
              event.stopPropagation();
              onChange("");
            }}
            className="absolute end-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground transition-colors hover:text-foreground"
          >
            <X size={14} />
          </button>
        )}
      </div>
      {(error || help) && (
        <div>
          {error
            ? <p id={`${id}-help`} role="alert" className="text-xs text-destructive">{error}</p>
            : help && <p id={`${id}-help`} className="text-xs text-muted-foreground">{help}</p>}
        </div>
      )}
      {picker}
    </div>
  );
}
