export const activeWorkspaceKey = "rusttrack-active-workspace";
export const activeProjectKey = "rusttrack-active-project";

export function workspaceSelectionKey(userId: string) {
  return `${activeWorkspaceKey}.${userId}`;
}

export function projectSelectionKey(userId: string, workspaceId: string) {
  return `${activeProjectKey}.${userId}.${workspaceId}`;
}
