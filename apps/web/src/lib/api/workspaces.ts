import type {
  ActivityLog,
  AutomationExecution,
  Issue,
  Workspace,
  WorkspaceMember,
} from "../../types";
import type { Snapshot } from "../../types/configuration";
import { request } from "./client";

export interface WebhookDestination {
  id: string;
  name: string;
  url: string;
  has_token: boolean;
  enabled: boolean;
  created_at: string;
}

export type AutomationTrigger = "issue.created" | "issue.status_changed" | "schedule";
export type AutomationAction =
  | "webhook"
  | "set_status"
  | "assign_user"
  | "add_label"
  | "post_comment"
  | "notify_user";

export interface AutomationRule {
  id: string;
  name: string;
  enabled: boolean;
  trigger: AutomationTrigger;
  conditions?: Record<string, string>;
  action_type: AutomationAction;
  action_config: {
    destination?: string;
    status?: string;
    from_status?: string;
    assignee_id?: string;
    user_id?: string;
    label_id?: string;
    label?: string;
    comment?: string;
    body?: string;
    message?: string;
  };
  created_at: string;
}

export const configurationApi = {
  validate: (ws: string, body: Snapshot["configuration"]) =>
    request<boolean>(`/workspaces/${ws}/configuration/validate`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  read: (ws: string) => request<Snapshot>(`/workspaces/${ws}/configuration`),
  publish: (ws: string, body: Snapshot) =>
    request<Snapshot>(`/workspaces/${ws}/configuration`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  history: (ws: string) =>
    request<(Snapshot & { author: string; created_at: string })[]>(
      `/workspaces/${ws}/configuration/history`,
    ),
};

export const workspacesApi = {
  list: () => request<Workspace[]>("/workspaces"),
  create: (body: { name: string; slug: string }) =>
    request<Workspace>("/workspaces", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  get: (workspaceId: string) => request<Workspace>(`/workspaces/${workspaceId}`),
  update: (workspaceId: string, body: { name?: string; slug?: string }) =>
    request<Workspace>(`/workspaces/${workspaceId}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  uploadAvatar: (workspaceId: string, file: File) => {
    const body = new FormData();
    body.append("file", file);
    return request<Workspace>(`/workspaces/${workspaceId}/avatar`, { method: "POST", body });
  },
  removeAvatar: (workspaceId: string) =>
    request<Workspace>(`/workspaces/${workspaceId}/avatar`, { method: "DELETE" }),
  delete: (workspaceId: string) =>
    request<void>(`/workspaces/${workspaceId}`, {
      method: "DELETE",
    }),
  members: (workspaceId: string) =>
    request<WorkspaceMember[]>(`/workspaces/${workspaceId}/members`),
  updateMemberRole: (workspaceId: string, userId: string, role: Exclude<WorkspaceMember["role"], "Owner">) =>
    request<void>(`/workspaces/${workspaceId}/members/${userId}`, {
      method: "PATCH",
      body: JSON.stringify({ role }),
    }),
  transferOwnership: (workspaceId: string, userId: string) =>
    request<void>(`/workspaces/${workspaceId}/transfer-ownership`, {
      method: "POST",
      body: JSON.stringify({ user_id: userId }),
    }),
  removeMember: (workspaceId: string, userId: string) =>
    request<void>(`/workspaces/${workspaceId}/members/${userId}`, {
      method: "DELETE",
    }),
  invite: (workspaceId: string, body: { email: string; role: string }) =>
    request<{ invitation_link: string; email_sent: boolean; notified_existing_user: boolean }>(
      `/workspaces/${workspaceId}/invitations`,
      {
        method: "POST",
        body: JSON.stringify(body),
      },
    ),
  acceptInvitation: (invitationId: string) =>
    request<Workspace>(`/invitations/${invitationId}/accept`, { method: "POST" }),
  declineInvitation: (invitationId: string) =>
    request<void>(`/invitations/${invitationId}/decline`, { method: "POST" }),
  activity: (workspaceId: string, issueId?: string) =>
    request<ActivityLog[]>(
      `/workspaces/${workspaceId}/activity${issueId ? `?issue_id=${encodeURIComponent(issueId)}` : ""}`,
    ),
  myWork: (workspaceId: string, offset: number) =>
    request<{
      items: (Pick<Issue, "id" | "identifier" | "title" | "status_name" | "due_date"> & { project_name: string })[];
      next_offset: number | null;
    }>(`/workspaces/${workspaceId}/my-work?offset=${offset}`),
};

export const webhooksApi = {
  list: (ws: string) => request<WebhookDestination[]>(`/workspaces/${ws}/webhooks`),
  create: (ws: string, body: { name: string; url: string; bearer_token?: string; enabled?: boolean }) =>
    request<WebhookDestination>(`/workspaces/${ws}/webhooks`, { method: "POST", body: JSON.stringify(body) }),
  update: (
    ws: string,
    id: string,
    body: { name?: string; url?: string; bearer_token?: string | null; enabled?: boolean },
  ) =>
    request<WebhookDestination>(`/workspaces/${ws}/webhooks/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  delete: (ws: string, id: string) =>
    request<boolean>(`/workspaces/${ws}/webhooks/${id}`, { method: "DELETE" }),
};

export const automationsApi = {
  list: (ws: string) => request<AutomationRule[]>(`/workspaces/${ws}/automations`),
  create: (
    ws: string,
    body: {
      name: string;
      trigger: AutomationTrigger;
      conditions?: Record<string, string>;
      action_type: AutomationAction;
      action_config: AutomationRule["action_config"];
      enabled?: boolean;
    },
  ) => request<AutomationRule>(`/workspaces/${ws}/automations`, { method: "POST", body: JSON.stringify(body) }),
  update: (
    ws: string,
    id: string,
    body: Partial<Pick<AutomationRule, "name" | "enabled" | "trigger" | "conditions" | "action_type" | "action_config">>,
  ) =>
    request<AutomationRule>(`/workspaces/${ws}/automations/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  delete: (ws: string, id: string) =>
    request<boolean>(`/workspaces/${ws}/automations/${id}`, { method: "DELETE" }),
  executions: (ws: string) =>
    request<AutomationExecution[]>(`/workspaces/${ws}/automations/executions`),
};
