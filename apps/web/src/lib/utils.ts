import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";
import { format, formatDistanceToNow, parseISO } from "date-fns";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Copies text to the clipboard using the Async Clipboard API when available,
 * falling back to a hidden textarea + execCommand for Safari and non-HTTPS
 * self-hosted origins.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy copy fallback.
    }
  }
  if (typeof document === "undefined") return false;
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.top = "-9999px";
    textarea.style.left = "-9999px";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const copied = document.execCommand("copy");
    document.body.removeChild(textarea);
    return copied;
  } catch {
    return false;
  }
}

export function formatRelativeTime(dateString: string) {
  try {
    return formatDistanceToNow(parseISO(dateString), { addSuffix: true });
  } catch {
    return dateString;
  }
}

export function formatDate(dateString: string) {
  try {
    return format(parseISO(dateString), "MMM d, yyyy");
  } catch {
    return dateString;
  }
}

export function getInitials(name: string): string {
  if (!name) return "??";
  return name
    .split(" ")
    .map((part) => part[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);
}

const WORKSPACE_SLUG_MAX = 50;
const WORKSPACE_SLUG_CODE_LENGTH = 6;

export function workspaceSlugBase(name: string, maxLength = WORKSPACE_SLUG_MAX - WORKSPACE_SLUG_CODE_LENGTH - 1): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, maxLength)
    .replace(/-$/g, "");
}

export function workspaceSlugCode(length = WORKSPACE_SLUG_CODE_LENGTH): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, byte => alphabet[byte % alphabet.length]).join("");
}

export function extractWorkspaceSlugCode(slug: string, length = WORKSPACE_SLUG_CODE_LENGTH): string | null {
  const match = slug.toLowerCase().match(new RegExp(`-([a-z0-9]{${length}})$`));
  return match?.[1] ?? null;
}

/** Builds `{name-slug}-{uniqueCode}` e.g. `acme-xxxsfd`. */
export function workspaceSlugFromName(
  name: string,
  uniqueCode: string,
  maxLength = WORKSPACE_SLUG_MAX,
): string {
  const code = uniqueCode.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, WORKSPACE_SLUG_CODE_LENGTH);
  if (code.length < 2) return workspaceSlugBase(name, maxLength);
  const baseMax = Math.max(1, maxLength - code.length - 1);
  const base = workspaceSlugBase(name, baseMax);
  if (!base) return code;
  return `${base}-${code}`.slice(0, maxLength);
}

export function getPriorityColor(priority: string) {
  switch (priority.toLowerCase()) {
    case "urgent":
      return "text-red-700 dark:text-red-300 bg-red-500/10 border-red-500/20";
    case "high":
      return "text-amber-800 dark:text-amber-300 bg-amber-500/10 border-amber-500/20";
    case "medium":
      return "text-blue-700 dark:text-blue-300 bg-blue-500/10 border-blue-500/20";
    case "low":
    case "lowest":
      return "text-slate-700 dark:text-slate-300 bg-slate-500/10 border-slate-500/20";
    default:
      return "text-muted-foreground bg-muted border-border";
  }
}

export function getTypeBadge(type: string) {
  switch (type.toLowerCase()) {
    case "bug":
      return { label: "Bug", color: "text-rose-700 dark:text-rose-300 bg-rose-500/10 border-rose-500/20" };
    case "defect":
      return { label: "Defect", color: "text-amber-800 dark:text-amber-300 bg-amber-500/10 border-amber-500/20" };
    case "story":
      return { label: "Story", color: "text-emerald-800 dark:text-emerald-300 bg-emerald-500/10 border-emerald-500/20" };
    case "epic":
      return { label: "Epic", color: "text-purple-700 dark:text-purple-300 bg-purple-500/10 border-purple-500/20" };
    case "sub-task":
    case "subtask":
      return { label: "Sub-task", color: "text-sky-800 dark:text-sky-300 bg-sky-500/10 border-sky-500/20" };
    case "task":
    default:
      return { label: type, color: "text-sky-800 dark:text-sky-300 bg-sky-500/10 border-sky-500/20" };
  }
}
