import type { Issue } from "../types";

export interface HierarchyRollup {
  parent: Issue;
  totalChildren: number;
  doneChildren: number;
  percentDone: number;
  totalPoints: number;
  donePoints: number;
}

function isDoneIssue(issue: Issue): boolean {
  const cat = (issue.status_category ?? "").toLowerCase();
  const name = (issue.status_name ?? "").toLowerCase();
  return cat === "done" || name === "done" || name === "closed";
}

export function computeHierarchyRollups(issues: Issue[]): HierarchyRollup[] {
  const byId = new Map<string, Issue>();
  const childrenByParent = new Map<string, Issue[]>();

  for (const issue of issues) {
    byId.set(issue.id, issue);
    if (issue.parent_issue_id) {
      const list = childrenByParent.get(issue.parent_issue_id) ?? [];
      list.push(issue);
      childrenByParent.set(issue.parent_issue_id, list);
    }
  }

  const rollups: HierarchyRollup[] = [];
  for (const [parentId, children] of childrenByParent.entries()) {
    const parent = byId.get(parentId);
    if (!parent || children.length === 0) continue;
    let doneChildren = 0;
    let totalPoints = 0;
    let donePoints = 0;
    for (const child of children) {
      const pts = child.story_points ?? 0;
      totalPoints += pts;
      if (isDoneIssue(child)) {
        doneChildren += 1;
        donePoints += pts;
      }
    }
    rollups.push({
      parent,
      totalChildren: children.length,
      doneChildren,
      percentDone: Math.round((doneChildren / children.length) * 100),
      totalPoints,
      donePoints,
    });
  }

  return rollups.sort((a, b) => a.parent.identifier.localeCompare(b.parent.identifier));
}
