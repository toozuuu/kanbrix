import type { Issue } from "../types";

const CSV_HEADERS = [
  "Key",
  "Title",
  "Type",
  "Status",
  "Priority",
  "Assignee",
  "Reporter",
  "Story Points",
  "Due Date",
  "Resolution",
  "Labels",
  "Created At",
  "Updated At",
] as const;

function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const str = String(value);
  // Prevent CSV formula injection in spreadsheet apps
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function issuesToCsv(issues: Issue[]): string {
  const rows = issues.map((issue) => [
    issue.identifier,
    issue.title,
    issue.type,
    issue.status_name,
    issue.priority,
    issue.assignee_name ?? "",
    issue.reporter_name ?? "",
    issue.story_points ?? "",
    issue.due_date ? issue.due_date.slice(0, 10) : "",
    issue.resolution ?? "",
    (issue.labels ?? []).map((l) => l.name).join("; "),
    issue.created_at,
    issue.updated_at,
  ]);
  return [
    CSV_HEADERS.map(escapeCsvCell).join(","),
    ...rows.map((row) => row.map(escapeCsvCell).join(",")),
  ].join("\r\n");
}

export function issuesToJson(issues: Issue[]): string {
  return JSON.stringify(
    issues.map((issue) => ({
      identifier: issue.identifier,
      title: issue.title,
      type: issue.type,
      status: issue.status_name,
      priority: issue.priority,
      assignee: issue.assignee_name ?? null,
      reporter: issue.reporter_name ?? null,
      story_points: issue.story_points ?? null,
      due_date: issue.due_date ?? null,
      resolution: issue.resolution ?? null,
      labels: (issue.labels ?? []).map((l) => l.name),
      created_at: issue.created_at,
      updated_at: issue.updated_at,
    })),
    null,
    2,
  );
}

export function downloadExport(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
