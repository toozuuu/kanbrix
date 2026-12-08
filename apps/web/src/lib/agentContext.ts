import type { Comment, Issue } from "../types";

export interface AgentContextInput {
  issue: Issue;
  statusName: string;
  sprintName?: string;
  assigneeName?: string;
  issueUrl?: string;
  comments?: Comment[];
}

export function formatIssueForAgent({
  issue,
  statusName,
  sprintName,
  assigneeName,
  issueUrl,
  comments = [],
}: AgentContextInput): string {
  const lines: string[] = [];
  lines.push(`# ${issue.identifier}: ${issue.title}`);
  lines.push("");

  const meta: string[] = [
    `- **Type**: ${issue.type}`,
    `- **Status**: ${statusName}`,
    `- **Priority**: ${issue.priority}`,
  ];
  if (assigneeName) meta.push(`- **Assignee**: ${assigneeName}`);
  if (issue.reporter_name) meta.push(`- **Reporter**: ${issue.reporter_name}`);
  if (sprintName) meta.push(`- **Sprint**: ${sprintName}`);
  if (issue.story_points != null) meta.push(`- **Story Points**: ${issue.story_points}`);
  if (issue.due_date) meta.push(`- **Due Date**: ${issue.due_date.slice(0, 10)}`);
  if (issue.resolution) meta.push(`- **Resolution**: ${issue.resolution}`);
  if ((issue.subtask_count ?? 0) > 0) {
    meta.push(`- **Subtasks**: ${issue.subtask_done_count ?? 0}/${issue.subtask_count} done`);
  }
  if (issue.labels?.length) {
    meta.push(`- **Labels**: ${issue.labels.map(l => l.name).join(", ")}`);
  }
  const key = issue.identifier.replace(/[^A-Za-z0-9-]/g, "-");
  const slug = issue.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
  meta.push(`- **Suggested Branch**: \`feature/${key}${slug ? `-${slug}` : ""}\``);
  if (issueUrl) meta.push(`- **Link**: ${issueUrl}`);

  lines.push(...meta);

  lines.push("", "## Description", "");
  lines.push(issue.description?.trim() ? issue.description.trim() : "_No description provided._");

  const recentComments = comments.slice(-10);
  if (recentComments.length > 0) {
    lines.push("", "## Recent Comments", "");
    for (const comment of recentComments) {
      const author = comment.author_name || "Unknown";
      const date = comment.created_at ? comment.created_at.slice(0, 10) : "";
      lines.push(`### ${author}${date ? ` (${date})` : ""}`, "", comment.body.trim(), "");
    }
  }

  return `${lines.join("\n").trimEnd()}\n`;
}
