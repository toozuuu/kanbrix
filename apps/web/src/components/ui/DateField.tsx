import { useEffect, useId, useMemo, useRef, useState } from "react";
import { addMonths, format, isAfter, isBefore, isSameDay, isValid, parseISO, startOfDay, startOfMonth } from "date-fns";
import { CalendarDays, ChevronLeft, ChevronRight, Clock, X } from "lucide-react";
import { useConfiguration } from "../../context/useConfiguration";
import { cn } from "../../lib/utils";
import { Button } from "./Button";
import { DialogTransition } from "./DialogTransition";
import { SelectBox } from "./SelectBox";

interface DateFieldProps {
  id?: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  min?: string;
  max?: string;
  required?: boolean;
  disabled?: boolean;
  size?: "sm" | "md";
  includeTime?: boolean;
  placeholder?: string;
  className?: string;
  nativeValidation?: boolean;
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

const HOURS = Array.from({ length: 24 }, (_, h) => String(h).padStart(2, "0"));
const MINUTES = Array.from({ length: 60 }, (_, m) => String(m).padStart(2, "0"));

function parseValue(value: string) {
  if (!value) return null;
  const iso = parseISO(value);
  return isValid(iso) ? startOfDay(iso) : null;
}

function parseTimeParts(value: string): { hour: string; minute: string } {
  const match = value.match(/T(\d{2}):(\d{2})/);
  if (match) {
    return { hour: match[1], minute: match[2] };
  }
  return { hour: "09", minute: "00" };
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
  id: providedId,
  label,
  value,
  onChange,
  min,
  max,
  required,
  disabled = false,
  size = "md",
  includeTime = false,
  placeholder,
  className,
  nativeValidation = true,
  help,
  error,
  hideLabel,
}: DateFieldProps) {
  const cfg = useConfiguration().data?.configuration;
  const displayFormat = formats[cfg?.date_format ?? "yyyy-MM-dd"] ?? "yyyy-MM-dd";
  const weekStart = cfg?.week_start ?? 1;
  const generatedId = useId();
  const id = providedId ?? generatedId;
  const titleId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const selected = parseValue(value);
  const minDate = parseValue(min ?? "");
  const maxDate = parseValue(max ?? "");
  const { hour: selectedHour, minute: selectedMinute } = parseTimeParts(value);
  const [visibleMonth, setVisibleMonth] = useState(() => startOfMonth(selected ?? new Date()));

  useEffect(() => {
    if (!open) return;
    setVisibleMonth(startOfMonth(parseValue(value) ?? new Date()));
  }, [open, value]);

  const days = useMemo(() => buildMonthDays(visibleMonth, weekStart), [visibleMonth, weekStart]);
  const weekdays = useMemo(
    () => Array.from({ length: 7 }, (_, index) => weekdayLabels[(weekStart + index) % 7]),
    [weekStart],
  );

  const shown = selected
    ? includeTime
      ? `${format(selected, displayFormat)} ${selectedHour}:${selectedMinute}`
      : format(selected, displayFormat)
    : "";

  const isCompact = size === "sm";

  function isDisabled(day: Date) {
    if (minDate && isBefore(day, minDate)) return true;
    if (maxDate && isAfter(day, maxDate)) return true;
    return false;
  }

  function formatOutput(day: Date, hour = selectedHour, minute = selectedMinute) {
    const dayStr = toIsoDay(day);
    return includeTime ? `${dayStr}T${hour}:${minute}` : dayStr;
  }

  function choose(day: Date) {
    if (isDisabled(day)) return;
    onChange(formatOutput(day));
    if (!includeTime) {
      setOpen(false);
    }
  }

  function updateTime(nextHour: string, nextMinute: string) {
    const baseDay = selected ?? startOfDay(new Date());
    if (isDisabled(baseDay)) return;
    onChange(formatOutput(baseDay, nextHour, nextMinute));
  }

  function chooseToday() {
    const now = new Date();
    const today = startOfDay(now);
    if (isDisabled(today)) return;
    setVisibleMonth(startOfMonth(today));
    if (includeTime) {
      const hh = String(now.getHours()).padStart(2, "0");
      const mm = String(now.getMinutes()).padStart(2, "0");
      onChange(formatOutput(today, hh, mm));
    } else {
      onChange(toIsoDay(today));
      setOpen(false);
    }
  }

  function openPicker() {
    if (disabled) return;
    setOpen(true);
  }

  const panel = (
    <div className="flex w-[22rem] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-[var(--modal-radius)] border border-border/80 bg-card text-foreground shadow-[var(--shadow-2xl)]">
      <div className="flex items-start justify-between gap-3 border-b border-border/70 px-5 py-4">
        <div className="min-w-0">
          <h2 id={titleId} className="text-lg font-semibold tracking-tight">
            {label}
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {shown
              ? `Selected ${shown}`
              : includeTime
                ? "Pick a date and time to set this field"
                : "Pick a day to set this field"}
          </p>
        </div>
        <button
          type="button"
          aria-label="Close dialog"
          onClick={() => setOpen(false)}
          className="grid shrink-0 place-items-center rounded-full bg-secondary p-2 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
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

        <div className="grid grid-cols-7 gap-1.5">
          {weekdays.map(day => (
            <div key={day} className="py-1 text-center text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              {day.slice(0, 3)}
            </div>
          ))}
          {days.map(day => {
            const inMonth = day.getMonth() === visibleMonth.getMonth();
            const selectedDay = selected ? isSameDay(day, selected) : false;
            const dayDisabled = isDisabled(day);
            const today = isSameDay(day, new Date());
            return (
              <button
                key={toIsoDay(day)}
                type="button"
                disabled={dayDisabled}
                aria-label={format(day, "MMMM d, yyyy")}
                aria-pressed={selectedDay}
                onClick={() => choose(day)}
                className={cn(
                  "grid h-10 w-full place-items-center rounded-lg text-sm transition-colors",
                  !inMonth && "text-muted-foreground/45",
                  inMonth && !selectedDay && "text-foreground hover:bg-secondary",
                  today && !selectedDay && "border border-primary/50 font-semibold",
                  selectedDay && "bg-primary font-semibold text-primary-foreground hover:bg-primary",
                  dayDisabled && "cursor-not-allowed opacity-35 hover:bg-transparent",
                )}
              >
                {format(day, "d")}
              </button>
            );
          })}
        </div>

        {includeTime && (
          <div className="flex items-center justify-between gap-2 border-t border-border/70 pt-3">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              Time
            </span>
            <div className="flex items-center gap-1.5">
              <SelectBox
                size="sm"
                aria-label={`${label} hour`}
                value={selectedHour}
                onChange={e => updateTime(e.target.value, selectedMinute)}
              >
                {HOURS.map(h => (
                  <option key={h} value={h}>
                    {h}
                  </option>
                ))}
              </SelectBox>
              <span className="text-xs font-semibold text-muted-foreground" aria-hidden="true">:</span>
              <SelectBox
                size="sm"
                aria-label={`${label} minute`}
                value={selectedMinute}
                onChange={e => updateTime(selectedHour, e.target.value)}
              >
                {MINUTES.map(m => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </SelectBox>
            </div>
          </div>
        )}
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-border/70 px-5 py-3">
        <div className="flex items-center gap-1">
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
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={isDisabled(startOfDay(new Date()))}
            onClick={chooseToday}
          >
            {includeTime ? "Now" : "Today"}
          </Button>
        </div>
        <Button type="button" size="sm" onClick={() => setOpen(false)}>
          Done
        </Button>
      </div>
    </div>
  );

  const picker = (
    <DialogTransition
      isOpen={open}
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
    </DialogTransition>
  );

  return (
    <div ref={rootRef} className={cn("min-w-0", !hideLabel && "space-y-1.5", isCompact && "[--control-height:1.875rem]", className)}>
      <label htmlFor={id} className={hideLabel ? "sr-only" : "block text-xs font-semibold text-foreground/80"}>
        {label}{required && " *"}
      </label>
      <div className="relative">
        <CalendarDays
          aria-hidden
          className={cn(
            "pointer-events-none absolute z-[1] top-1/2 -translate-y-1/2 text-muted-foreground",
            isCompact ? "start-2.5" : "start-3",
            disabled && "opacity-50",
          )}
          size={isCompact ? 13 : 16}
        />
        <input
          id={id}
          type="text"
          readOnly
          disabled={disabled}
          required={nativeValidation && required}
          value={shown}
          placeholder={placeholder ?? (includeTime ? `${displayFormat} HH:mm` : displayFormat)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error || help ? `${id}-help` : undefined}
          aria-haspopup="dialog"
          onClick={openPicker}
          onKeyDown={event => {
            if (event.key === "Enter" || event.key === " " || event.key === "ArrowDown") {
              event.preventDefault();
              openPicker();
            }
          }}
          className={cn(
            "w-full rounded-[var(--input-radius)] border bg-card transition-[border-color,box-shadow,background-color] duration-150",
            isCompact ? "ps-7 pe-7 text-xs" : "ps-9 pe-9 text-sm",
            disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer",
            error ? "border-destructive" : "border-input hover:border-foreground/35",
          )}
        />
        {value && !disabled && (
          <button
            type="button"
            aria-label={`Clear ${label}`}
            onClick={event => {
              event.stopPropagation();
              onChange("");
            }}
            className={cn(
              "absolute top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground transition-colors hover:text-foreground",
              isCompact ? "end-1" : "end-2",
            )}
          >
            <X size={isCompact ? 12 : 14} />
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
