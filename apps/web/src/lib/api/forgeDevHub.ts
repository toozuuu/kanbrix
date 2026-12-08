import { ApiError, request } from "./client";

export interface ProjectMilestone {
  id: string;
  project_id: string;
  title: string;
  description?: string | null;
  due_date?: string | null;
  state: "open" | "closed";
  closed_at?: string | null;
  open_issues: number;
  closed_issues: number;
  created_at: string;
  updated_at: string;
}

export interface ReleaseAsset {
  id: string;
  release_id: string;
  filename: string;
  content_type: string;
  size_bytes: number;
  sha256: string;
  download_count: number;
  created_at: string;
}

export interface WorkspaceTeam {
  id: string;
  workspace_id: string;
  name: string;
  slug: string;
  description?: string | null;
  permission: "read" | "write" | "admin";
  member_count: number;
  created_at: string;
  updated_at: string;
}

export interface WorkspaceTeamMember {
  user_id: string;
  name: string;
  email: string;
  avatar_url?: string | null;
  added_at: string;
}

export const milestonesApi = {
  list: (projectId: string) => request<ProjectMilestone[]>(`/projects/${projectId}/milestones`),
  create: (
    projectId: string,
    body: { title: string; description?: string; due_date?: string },
  ) =>
    request<ProjectMilestone>(`/projects/${projectId}/milestones`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  update: (
    projectId: string,
    milestoneId: string,
    body: { title?: string; description?: string; due_date?: string; state?: "open" | "closed" },
  ) =>
    request<ProjectMilestone>(`/projects/${projectId}/milestones/${milestoneId}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  delete: (projectId: string, milestoneId: string) =>
    request<void>(`/projects/${projectId}/milestones/${milestoneId}`, { method: "DELETE" }),
};

export const releaseAssetsApi = {
  list: (projectId: string, releaseId: string) =>
    request<ReleaseAsset[]>(`/projects/${projectId}/releases/${releaseId}/assets`),
  upload: async (projectId: string, releaseId: string, file: File): Promise<ReleaseAsset> => {
    const form = new FormData();
    form.append("file", file);
    const res = await fetch(`/api/v1/projects/${projectId}/releases/${releaseId}/assets`, {
      method: "POST",
      credentials: "include",
      body: form,
    });
    if (!res.ok) {
      let message = `Upload failed (${res.status})`;
      try {
        const data = (await res.json()) as { error?: string; message?: string };
        message = data.error || data.message || message;
      } catch {
        // ignore JSON parse error
      }
      throw new ApiError(res.status, "UPLOAD_FAILED", message);
    }
    return (await res.json()) as ReleaseAsset;
  },
  downloadUrl: (projectId: string, releaseId: string, assetId: string) =>
    `/api/v1/projects/${projectId}/releases/${releaseId}/assets/${assetId}`,
  delete: (projectId: string, releaseId: string, assetId: string) =>
    request<void>(`/projects/${projectId}/releases/${releaseId}/assets/${assetId}`, {
      method: "DELETE",
    }),
};

export const teamsApi = {
  list: (workspaceId: string) => request<WorkspaceTeam[]>(`/workspaces/${workspaceId}/teams`),
  create: (
    workspaceId: string,
    body: { name: string; description?: string; permission?: "read" | "write" | "admin" },
  ) =>
    request<WorkspaceTeam>(`/workspaces/${workspaceId}/teams`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  update: (
    workspaceId: string,
    teamId: string,
    body: { name?: string; description?: string; permission?: "read" | "write" | "admin" },
  ) =>
    request<WorkspaceTeam>(`/workspaces/${workspaceId}/teams/${teamId}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  delete: (workspaceId: string, teamId: string) =>
    request<void>(`/workspaces/${workspaceId}/teams/${teamId}`, { method: "DELETE" }),
  listMembers: (workspaceId: string, teamId: string) =>
    request<WorkspaceTeamMember[]>(`/workspaces/${workspaceId}/teams/${teamId}/members`),
  addMember: (workspaceId: string, teamId: string, userId: string) =>
    request<void>(`/workspaces/${workspaceId}/teams/${teamId}/members`, {
      method: "POST",
      body: JSON.stringify({ user_id: userId }),
    }),
  removeMember: (workspaceId: string, teamId: string, memberId: string) =>
    request<void>(`/workspaces/${workspaceId}/teams/${teamId}/members/${memberId}`, {
      method: "DELETE",
    }),
};
