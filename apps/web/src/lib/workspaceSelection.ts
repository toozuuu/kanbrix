export const activeWorkspaceKey = "kanbrix-active-workspace";
export const activeProjectKey = "kanbrix-active-project";

// Pre-rename keys, read once and migrated to the kanbrix-* keys above.
export const legacyActiveWorkspaceKey = "rusttrack-active-workspace";
export const legacyActiveProjectKey = "rusttrack-active-project";

export function workspaceSelectionKey(userId: string) {
  return `${activeWorkspaceKey}.${userId}`;
}

export function legacyWorkspaceSelectionKey(userId: string) {
  return `${legacyActiveWorkspaceKey}.${userId}`;
}

export function projectSelectionKey(userId: string, workspaceId: string) {
  return `${activeProjectKey}.${userId}.${workspaceId}`;
}

export function legacyProjectSelectionKey(userId: string, workspaceId: string) {
  return `${legacyActiveProjectKey}.${userId}.${workspaceId}`;
}
