import {
    ActivityLog,
    AutomationExecution,
    Comment,
    CreatedResolvedDay,
    IntakeForm,
    Issue,
    IssueInteractions,
    IssueTemplate,
    Label,
    MfaConfirmResult,
    MfaSetup,
    MfaStatus,
    Notification,
    Project,
    ProjectComponent,
    PublicIntakeForm,
    Release,
    ReleaseNotes,
    Sprint,
    SprintVelocity,
    TicketTime,
    User,
    Workspace,
    WorkspaceMember,
} from "../types";

import type { Snapshot, Values } from "../types/configuration";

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
    message?: string;
  };
  created_at: string;
}

export class ApiError extends Error {
  code: string;
  status: number;
  details?: any;

  constructor(status: number, code: string, message: string, details?: any) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

type UnauthorizedListener = () => void;
const unauthorizedListeners = new Set<UnauthorizedListener>();
const PUBLIC_AUTH_ENDPOINT_RE = /^\/api\/v1\/auth\/(login|register|logout|me|oidc|password-reset)(\/|$|\?)/;

export function onUnauthorized(listener: UnauthorizedListener): () => void {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

export function notifyUnauthorized() {
  unauthorizedListeners.forEach((listener) => listener());
}

export function isPublicAuthEndpoint(url: string): boolean {
  return PUBLIC_AUTH_ENDPOINT_RE.test(url);
}

export async function request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
  const url = endpoint.startsWith("/api") ? endpoint : `/api/v1${endpoint}`;
  
  const headers = new Headers(options.headers || {});
  if (!headers.has("Content-Type") && !(options.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(url, {
    ...options,
    headers,
    credentials: "include", // essential for cookies
  });

  if (response.status === 204) {
    return {} as T;
  }

  let data: any;
  const contentType = response.headers.get("content-type");
  if (contentType && contentType.includes("application/json")) {
    data = await response.json();
  } else {
    data = await response.text();
  }

  if (!response.ok) {
    if (response.status === 401 && !isPublicAuthEndpoint(url)) {
      notifyUnauthorized();
    }
    const errorDetails = data?.error;
    throw new ApiError(
      response.status,
      errorDetails?.code || "REQUEST_FAILED",
      errorDetails?.message || (typeof data === "string" ? data : "An error occurred"),
      errorDetails?.details
    );
  }

  return data as T;
}

export const api = {
  configuration: {
    validate:(ws:string,body:Snapshot['configuration'])=>request<boolean>(`/workspaces/${ws}/configuration/validate`,{method:'POST',body:JSON.stringify(body)}),
    read: (ws:string)=>request<Snapshot>(`/workspaces/${ws}/configuration`),
    publish:(ws:string,body:Snapshot)=>request<Snapshot>(`/workspaces/${ws}/configuration`,{method:"PUT",body:JSON.stringify(body)}),
    history:(ws:string)=>request<(Snapshot & {author:string;created_at:string})[]>(`/workspaces/${ws}/configuration/history`),
  },
  // Auth
  auth: {
    me: () => request<User>("/auth/me"),
    register: (body: { name: string; email: string; password: string; invitation_token?: string }) =>
      request<{ user: User; joined_workspace_id?: string }>("/auth/register", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    login: (body: { email: string; password: string; invitation_token?: string; totp_code?: string }) =>
      request<{ user: User; joined_workspace_id?: string }>("/auth/login", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    mfa: {
      status: () => request<MfaStatus>("/auth/mfa/status"),
      setup: () => request<MfaSetup>("/auth/mfa/setup", { method: "POST" }),
      confirm: (code: string) =>
        request<MfaConfirmResult>("/auth/mfa/confirm", {
          method: "POST",
          body: JSON.stringify({ code }),
        }),
      disable: (body: { password: string; code: string }) =>
        request<void>("/auth/mfa/disable", {
          method: "POST",
          body: JSON.stringify(body),
        }),
    },
    logout: () => request<void>("/auth/logout", { method: "POST" }),
    oidcConfig: () => request<{ enabled: boolean; provider_name?: string }>("/auth/oidc/config"),
    requestPasswordReset: (email: string) =>
      request<{ ok: boolean }>("/auth/password-reset", {
        method: "POST",
        body: JSON.stringify({ email }),
      }),
    confirmPasswordReset: (body: { token: string; password: string }) =>
      request<void>("/auth/password-reset/confirm", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    uploadAvatar: (file: File) => {
      const body = new FormData();
      body.append("file", file);
      return request<User>("/auth/avatar", { method: "POST", body });
    },
    removeAvatar: () => request<User>("/auth/avatar", { method: "DELETE" }),
    listSessions: () =>
      request<
        Array<{
          id: string;
          created_at: string;
          expires_at: string;
          user_agent: string | null;
          ip_address: string | null;
          current: boolean;
        }>
      >("/auth/sessions"),
    revokeSession: (sessionId: string) =>
      request<void>(`/auth/sessions/${sessionId}`, { method: "DELETE" }),
    revokeOtherSessions: () => request<void>("/auth/sessions", { method: "DELETE" }),
    listTokens: () =>
      request<
        Array<{
          id: string;
          name: string;
          token_prefix: string;
          created_at: string;
          last_used_at: string | null;
          expires_at: string | null;
          scopes: string[];
        }>
      >("/auth/tokens"),
    createToken: (body: { name: string; expires_in_days?: number; scopes?: string[] }) =>
      request<{
        id: string;
        name: string;
        token: string;
        token_prefix: string;
        created_at: string;
        expires_at: string | null;
        scopes: string[];
      }>("/auth/tokens", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    revokeToken: (tokenId: string) =>
      request<void>(`/auth/tokens/${tokenId}`, { method: "DELETE" }),
    listConnectedOAuthApps: () =>
      request<
        Array<{
          client_id: string;
          client_name: string;
          client_uri: string | null;
          scopes: string[];
          created_at: string;
          last_used_at: string | null;
        }>
      >("/auth/oauth/apps"),
    revokeConnectedOAuthApp: (clientId: string) =>
      request<void>(`/auth/oauth/apps/${encodeURIComponent(clientId)}`, { method: "DELETE" }),
  },

  oauth: {
    authorizeInfo: (search: string) =>
      request<{
        client_id: string;
        client_name: string;
        client_uri: string | null;
        redirect_uri: string;
        scopes: string[];
        resource: string | null;
        state: string | null;
      }>(`/oauth/authorize/info${search.startsWith("?") ? search : `?${search}`}`),
    authorizeApprove: (body: {
      client_id: string;
      redirect_uri: string;
      response_type: string;
      scope?: string;
      state?: string;
      code_challenge: string;
      code_challenge_method: string;
      resource?: string;
      approved: boolean;
    }) =>
      request<{ redirect_to: string }>("/oauth/authorize/approve", {
        method: "POST",
        body: JSON.stringify(body),
      }),
  },

  // Workspaces
  workspaces: {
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
      request<ActivityLog[]>(`/workspaces/${workspaceId}/activity${issueId ? "?issue_id=" + encodeURIComponent(issueId) : ""}`),
    myWork: (workspaceId: string, offset: number) =>
      request<{
        items: (Pick<Issue, "id" | "identifier" | "title" | "status_name" | "due_date"> & { project_name: string })[];
        next_offset: number | null;
      }>(`/workspaces/${workspaceId}/my-work?offset=${offset}`),
  },

  // Workspace outbound webhooks + automation rules (admin only)
  webhooks: {
    list: (ws: string) => request<WebhookDestination[]>(`/workspaces/${ws}/webhooks`),
    create: (ws: string, body: { name: string; url: string; bearer_token?: string; enabled?: boolean }) =>
      request<WebhookDestination>(`/workspaces/${ws}/webhooks`, { method: "POST", body: JSON.stringify(body) }),
    update: (
      ws: string,
      id: string,
      body: { name?: string; url?: string; bearer_token?: string | null; enabled?: boolean },
    ) =>
      request<WebhookDestination>(`/workspaces/${ws}/webhooks/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
    delete: (ws: string, id: string) =>
      request<boolean>(`/workspaces/${ws}/webhooks/${id}`, { method: "DELETE" }),
  },
  automations: {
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
    update: (ws: string, id: string, body: Partial<Pick<AutomationRule, "name" | "enabled" | "trigger" | "conditions" | "action_type" | "action_config">>) =>
      request<AutomationRule>(`/workspaces/${ws}/automations/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
    delete: (ws: string, id: string) =>
      request<boolean>(`/workspaces/${ws}/automations/${id}`, { method: "DELETE" }),
    executions: (ws: string) =>
      request<AutomationExecution[]>(`/workspaces/${ws}/automations/executions`),
  },

  // Projects
  projects: {
    list: (workspaceId: string) =>
      request<Project[]>(`/workspaces/${workspaceId}/projects`),
    create: (workspaceId: string, body: { name: string; project_key: string; template?:string; description?: string; theme_color?: string | null }) =>
      request<Project>(`/workspaces/${workspaceId}/projects`, {
        method: "POST",
        body: JSON.stringify(body),
      }),
    get: (projectId: string) => request<Project>(`/projects/${projectId}`),
    update: (projectId: string, body: { name?: string; description?: string; theme_color?: string | null }) =>
      request<Project>(`/projects/${projectId}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    delete: (projectId: string) =>
      request<void>(`/projects/${projectId}`, {
        method: "DELETE",
      }),
    filters: {
      list: (projectId: string) =>
        request<import("../types").SavedFilter[]>(`/projects/${projectId}/filters`),
      create: (projectId: string, body: { name: string; query_params: Record<string, string> }) =>
        request<import("../types").SavedFilter>(`/projects/${projectId}/filters`, {
          method: "POST",
          body: JSON.stringify(body),
        }),
      delete: (projectId: string, filterId: string) =>
        request<void>(`/projects/${projectId}/filters/${filterId}`, {
          method: "DELETE",
        }),
    },
    boards: {
      list: (projectId: string) =>
        request<import("../types").ProjectBoard[]>(`/projects/${projectId}/boards`),
      create: (
        projectId: string,
        body: {
          name: string;
          description?: string;
          filter_params?: Record<string, string>;
          position?: number;
          is_default?: boolean;
        },
      ) =>
        request<import("../types").ProjectBoard>(`/projects/${projectId}/boards`, {
          method: "POST",
          body: JSON.stringify(body),
        }),
      update: (
        projectId: string,
        boardId: string,
        body: {
          name?: string;
          description?: string | null;
          filter_params?: Record<string, string>;
          position?: number;
          is_default?: boolean;
        },
      ) =>
        request<import("../types").ProjectBoard>(`/projects/${projectId}/boards/${boardId}`, {
          method: "PATCH",
          body: JSON.stringify(body),
        }),
      delete: (projectId: string, boardId: string) =>
        request<void>(`/projects/${projectId}/boards/${boardId}`, {
          method: "DELETE",
        }),
    },
    docs: {
      list: (projectId: string) =>
        request<import("../types").ProjectDoc[]>(`/projects/${projectId}/docs`),
      create: (
        projectId: string,
        body: { title: string; content?: string; parent_id?: string | null },
      ) =>
        request<import("../types").ProjectDoc>(`/projects/${projectId}/docs`, {
          method: "POST",
          body: JSON.stringify(body),
        }),
      update: (
        projectId: string,
        docId: string,
        body: { title?: string; content?: string; parent_id?: string | null },
      ) =>
        request<import("../types").ProjectDoc>(`/projects/${projectId}/docs/${docId}`, {
          method: "PATCH",
          body: JSON.stringify(body),
        }),
      delete: (projectId: string, docId: string) =>
        request<void>(`/projects/${projectId}/docs/${docId}`, {
          method: "DELETE",
        }),
      move: (projectId: string, docId: string, body: { target_project_id: string }) =>
        request<import("../types").ProjectDoc>(`/projects/${projectId}/docs/${docId}/move`, {
          method: "POST",
          body: JSON.stringify(body),
        }),
      versions: (projectId: string, docId: string) =>
        request<import("../types").ProjectDocVersion[]>(
          `/projects/${projectId}/docs/${docId}/versions`,
        ),
      restoreVersion: (projectId: string, docId: string, versionId: string) =>
        request<import("../types").ProjectDoc>(
          `/projects/${projectId}/docs/${docId}/versions/${versionId}/restore`,
          { method: "POST" },
        ),
    },
  },

  // Issues
  issues: {
    time: (issueId: string) => request<TicketTime>(`/issues/${issueId}/time`),
    setTimeEstimate: (issueId: string, minutes: number | null) =>
      request<TicketTime>(`/issues/${issueId}/time/estimate`, {
        method: "PUT", body: JSON.stringify(minutes),
      }),
    changeTimer: (issueId: string, action: "start" | "stop") =>
      request<TicketTime>(`/issues/${issueId}/time/${action}`, { method: "POST" }),
    automation: (issueId: string) => request<{
      id: number;
      event: string;
      status: "feed" | "delivered" | "failed" | "pending";
      created_at: string;
    }[]>(`/issues/${issueId}/automation`),
    deadlines: (projectId: string, today: string, onlyMine: boolean) => {
      const params = new URLSearchParams({ today, only_mine: String(onlyMine) });
      return request<{
        items: Pick<Issue, "id" | "identifier" | "title" | "due_date">[];
        overdue_count: number;
      }>(`/projects/${projectId}/deadlines?${params}`);
    },
    counts: (projectId: string, sprint?: string) =>
      request<{ total: number; assigned: number; in_progress: number; completed: number; workload: {id: string | null; name: string; count: number; points: number; unestimated: number}[] }>(`/projects/${projectId}/issue-counts${sprint ? "?sprint_id=" + encodeURIComponent(sprint) : ""}`),
    list: (
      projectId: string,
      filters: {
        status_id?: string;
        assignee_id?: string;
        type?: string;
        priority?: string;
        sprint_id?: string;
        search?: string;
        limit?: number;
        offset?: number;
        field_id?:string;field_value?:string;
        recently_updated?: boolean;
        due_before?: string;
        unassigned?: boolean;
        open_only?: boolean;
        label_id?: string;
        label_ids?: string[];
      } = {}
    ) => {
      const params = new URLSearchParams();
      Object.entries(filters).forEach(([k, v]) => {
        if (v !== undefined && v !== "") {
          if (Array.isArray(v)) {
            v.forEach(item => params.append(k, String(item)));
          } else {
            params.append(k, String(v));
          }
        }
      });
      const qs = params.toString();
      return request<Issue[]>(`/projects/${projectId}/issues${qs ? `?${qs}` : ""}`);
    },
    create: (
      projectId: string,
      body: {
        title: string;
        description?: string;
        type?: string;
        priority?: string;
        status_id: string;
        assignee_id?: string | null;
        parent_issue_id?: string | null;
        sprint_id?: string | null;
        release_id?: string | null;
        component_id?: string | null;
        resolution?: string | null;
        start_date?: string | null;
        security_level?: "workspace" | "members" | "admins";
        story_points?: number | null;
        custom_values?: Values;
        before_issue_id?: string;
        due_date?: string | null;
        labels?: string[];
        subtasks?: Array<{
          title: string;
          type?: string;
          priority?: string;
          custom_values?: Values;
        }>;
        links?: Array<{
          target_identifier: string;
          link_type: string;
        }>;
      }
    ) =>
      request<Issue>(`/projects/${projectId}/issues`, {
        method: "POST",
        body: JSON.stringify(body),
      }),
    get: (issueId: string) => request<Issue>(`/issues/${issueId}`),
    update: (
      issueId: string,
      body: {
        title?: string;
        description?: string;
        type?: string;
        priority?: string;
        status_id?: string;
        assignee_id?: string | null;
        parent_issue_id?: string | null;
        sprint_id?: string | null;
        release_id?: string | null;
        component_id?: string | null;
        resolution?: string | null;
        start_date?: string | null;
        security_level?: "workspace" | "members" | "admins";
        story_points?: number | null;
        custom_values?: Values;
        due_date?: string | null;
        labels?: string[];
      }
    ) =>
      request<Issue>(`/issues/${issueId}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    interactions: (issueId: string) =>
      request<IssueInteractions>(`/issues/${issueId}/interactions`),
    watch: (issueId: string) =>
      request<void>(`/issues/${issueId}/watch`, { method: "POST" }),
    unwatch: (issueId: string) =>
      request<void>(`/issues/${issueId}/watch`, { method: "DELETE" }),
    vote: (issueId: string) =>
      request<void>(`/issues/${issueId}/vote`, { method: "POST" }),
    unvote: (issueId: string) =>
      request<void>(`/issues/${issueId}/vote`, { method: "DELETE" }),
    clone: (issueId: string, body: { title?: string; include_subtasks?: boolean } = {}) =>
      request<{ id: string; project_id: string; identifier: string }>(`/issues/${issueId}/clone`, {
        method: "POST",
        body: JSON.stringify(body),
      }),
    move: (issueId: string, body: { target_project_id: string; target_status_id: string }) =>
      request<{ id: string; project_id: string; identifier: string }>(`/issues/${issueId}/move`, {
        method: "POST",
        body: JSON.stringify(body),
      }),
    reorder: (issueId: string, body: { status_id: string; position: number }) =>
      request<void>(`/issues/${issueId}/reorder`, {
        method: "POST",
        body: JSON.stringify(body),
      }),
    delete: (issueId: string) => request<void>(`/issues/${issueId}`, { method: "DELETE" }),
    relations: (issueId: string) =>
      request<import("../types").IssueRelations>(`/issues/${issueId}/relations`),
    addLink: (issueId: string, body: { target_identifier: string; link_type: string }) =>
      request<void>(`/issues/${issueId}/links`, {
        method: "POST",
        body: JSON.stringify(body),
      }),
    removeLink: (issueId: string, linkId: string) =>
      request<void>(`/issues/${issueId}/links/${linkId}`, {
        method: "DELETE",
      }),
    removeSubtask: (issueId: string, subtaskId: string) =>
      request<void>(`/issues/${issueId}/subtasks/${subtaskId}`, {
        method: "DELETE",
      }),
    bulkUpdate: (
      projectId: string,
      body: {
        issue_ids: string[];
        status_id?: string;
        priority?: string;
        assignee_id?: string | null;
        sprint_id?: string | null;
        release_id?: string | null;
        add_label_ids?: string[];
        remove_label_ids?: string[];
        archive?: boolean;
      },
    ) =>
      request<{ updated_count: number }>(`/projects/${projectId}/issues/bulk`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
  },

  // Releases
  releases: {
    list: (projectId: string) => request<Release[]>(`/projects/${projectId}/releases`),
    create: (
      projectId: string,
      body: { name: string; description?: string; start_date?: string; release_date?: string },
    ) =>
      request<Release>(`/projects/${projectId}/releases`, {
        method: "POST",
        body: JSON.stringify(body),
      }),
    update: (
      projectId: string,
      releaseId: string,
      body: { name?: string; description?: string; status?: string; start_date?: string; release_date?: string },
    ) =>
      request<Release>(`/projects/${projectId}/releases/${releaseId}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    delete: (projectId: string, releaseId: string) =>
      request<void>(`/projects/${projectId}/releases/${releaseId}`, { method: "DELETE" }),
    notes: (projectId: string, releaseId: string) =>
      request<ReleaseNotes>(`/projects/${projectId}/releases/${releaseId}/notes`),
  },

  // Issue Templates
  templates: {
    list: (projectId: string) => request<IssueTemplate[]>(`/projects/${projectId}/templates`),
    create: (
      projectId: string,
      body: {
        name: string;
        description?: string;
        issue_type?: string;
        priority?: string;
        default_title?: string;
        default_description?: string;
      },
    ) =>
      request<IssueTemplate>(`/projects/${projectId}/templates`, {
        method: "POST",
        body: JSON.stringify(body),
      }),
    update: (
      projectId: string,
      templateId: string,
      body: {
        name?: string;
        description?: string;
        issue_type?: string;
        priority?: string;
        default_title?: string;
        default_description?: string;
      },
    ) =>
      request<IssueTemplate>(`/projects/${projectId}/templates/${templateId}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    delete: (projectId: string, templateId: string) =>
      request<void>(`/projects/${projectId}/templates/${templateId}`, { method: "DELETE" }),
  },

  // Components
  components: {
    list: (projectId: string) => request<ProjectComponent[]>(`/projects/${projectId}/components`),
    create: (
      projectId: string,
      body: { name: string; description?: string; lead_user_id?: string | null },
    ) =>
      request<ProjectComponent>(`/projects/${projectId}/components`, {
        method: "POST",
        body: JSON.stringify(body),
      }),
    update: (
      projectId: string,
      componentId: string,
      body: { name?: string; description?: string | null; lead_user_id?: string | null },
    ) =>
      request<ProjectComponent>(`/projects/${projectId}/components/${componentId}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    delete: (projectId: string, componentId: string) =>
      request<void>(`/projects/${projectId}/components/${componentId}`, { method: "DELETE" }),
  },

  // Intake Forms
  forms: {
    list: (projectId: string) => request<IntakeForm[]>(`/projects/${projectId}/forms`),
    create: (
      projectId: string,
      body: {
        title: string;
        description?: string;
        default_status_id?: string | null;
        default_type?: string;
        default_priority?: string;
        is_public?: boolean;
        enabled?: boolean;
      },
    ) =>
      request<IntakeForm>(`/projects/${projectId}/forms`, {
        method: "POST",
        body: JSON.stringify(body),
      }),
    update: (
      projectId: string,
      formId: string,
      body: {
        title?: string;
        description?: string | null;
        default_status_id?: string | null;
        default_type?: string;
        default_priority?: string;
        is_public?: boolean;
        enabled?: boolean;
      },
    ) =>
      request<IntakeForm>(`/projects/${projectId}/forms/${formId}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    delete: (projectId: string, formId: string) =>
      request<void>(`/projects/${projectId}/forms/${formId}`, { method: "DELETE" }),
    getPublic: (slug: string) => request<PublicIntakeForm>(`/forms/${encodeURIComponent(slug)}`),
    submitPublic: (
      slug: string,
      body: {
        title: string;
        description?: string;
        reporter_name?: string;
        reporter_email?: string;
        priority?: string;
        type?: string;
      },
    ) =>
      request<{ identifier: string; issue_id: string }>(`/forms/${encodeURIComponent(slug)}/submit`, {
        method: "POST",
        body: JSON.stringify(body),
      }),
  },

  // Reports
  reports: {
    velocity: (projectId: string) => request<SprintVelocity[]>(`/projects/${projectId}/reports/velocity`),
    createdVsResolved: (projectId: string) =>
      request<CreatedResolvedDay[]>(`/projects/${projectId}/reports/created-vs-resolved`),
  },

  // Comments
  comments: {
    list: (issueId: string) => request<Comment[]>(`/issues/${issueId}/comments`),
    create: (issueId: string, body: { body: string }) =>
      request<Comment>(`/issues/${issueId}/comments`, {
        method: "POST",
        body: JSON.stringify(body),
      }),
    update: (issueId: string, commentId: string, body: { body: string }) =>
      request<Comment>(`/issues/${issueId}/comments/${commentId}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    delete: (issueId: string, commentId: string) =>
      request<void>(`/issues/${issueId}/comments/${commentId}`, {
        method: "DELETE",
      }),
  },

  // Sprints
  sprints: {
    list: (projectId: string) => request<Sprint[]>(`/projects/${projectId}/sprints`),
    create: (
      projectId: string,
      body: { name: string; goal?: string; start_date?: string; end_date?: string }
    ) =>
      request<Sprint>(`/projects/${projectId}/sprints`, {
        method: "POST",
        body: JSON.stringify(body),
      }),
    start: (sprintId: string) =>
      request<void>(`/sprints/${sprintId}/start`, { method: "POST" }),
    complete: (
      sprintId: string,
      body?: {
        move_incomplete_to?: "backlog" | "next_sprint" | "new_sprint";
        target_sprint_id?: string;
        new_sprint_name?: string;
      },
    ) =>
      request<void>(`/sprints/${sprintId}/complete`, {
        method: "POST",
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
  },

  // Notifications
  notifications: {
    list: () => request<Notification[]>("/notifications"),
    markRead: (id: string) =>
      request<void>(`/notifications/${id}/read`, { method: "POST" }),
  },

  // Labels
  labels: {
    list: (workspaceId: string, projectId?: string) =>
      request<Label[]>(
        projectId
          ? `/workspaces/${workspaceId}/labels?project_id=${encodeURIComponent(projectId)}`
          : `/workspaces/${workspaceId}/labels`,
      ),
    create: (workspaceId: string, body: { name: string; color?: string; project_id?: string }) =>
      request<Label>(`/workspaces/${workspaceId}/labels`, {
        method: "POST",
        body: JSON.stringify(body),
      }),
    delete: (labelId: string) =>
      request<void>(`/labels/${labelId}`, { method: "DELETE" }),
  },

  // Issue Labels
  issueLabels: {
    list: (issueId: string) =>
      request<Label[]>(`/issues/${issueId}/labels`),
    set: (issueId: string, labelIds: string[]) =>
      request<void>(`/issues/${issueId}/labels`, {
        method: "POST",
        body: JSON.stringify(labelIds),
      }),
  },

  systemBackups: {
    settings: () =>
      request<{
        enabled: boolean;
        interval_hours: number;
        retention_count: number;
        next_run_at?: string | null;
        updated_at: string;
        cloud_provider: "none" | "google_drive" | "onedrive";
        cloud_folder: string;
        has_cloud_access_token: boolean;
      }>("/system/backups/settings"),
    updateSettings: (body: {
      enabled: boolean;
      interval_hours: number;
      retention_count: number;
      cloud_provider?: "none" | "google_drive" | "onedrive";
      cloud_folder?: string;
      cloud_access_token?: string;
      clear_cloud_token?: boolean;
    }) =>
      request<{
        enabled: boolean;
        interval_hours: number;
        retention_count: number;
        next_run_at?: string | null;
        updated_at: string;
        cloud_provider: "none" | "google_drive" | "onedrive";
        cloud_folder: string;
        has_cloud_access_token: boolean;
      }>("/system/backups/settings", {
        method: "PUT",
        body: JSON.stringify(body),
      }),
    list: () =>
      request<Array<{
        id: string;
        created_at: string;
        finished_at?: string | null;
        created_by?: string | null;
        trigger: string;
        status: string;
        filename?: string | null;
        size_bytes?: number | null;
        error?: string | null;
        cloud_provider?: string | null;
        cloud_status?: string | null;
        cloud_remote_id?: string | null;
        cloud_web_url?: string | null;
        cloud_error?: string | null;
      }>>("/system/backups"),
    run: () =>
      request<{
        id: string;
        created_at: string;
        finished_at?: string | null;
        trigger: string;
        status: string;
        filename?: string | null;
        size_bytes?: number | null;
        error?: string | null;
        cloud_provider?: string | null;
        cloud_status?: string | null;
        cloud_remote_id?: string | null;
        cloud_web_url?: string | null;
        cloud_error?: string | null;
      }>("/system/backups", { method: "POST" }),
    uploadToCloud: (id: string) =>
      request<{
        id: string;
        created_at: string;
        finished_at?: string | null;
        trigger: string;
        status: string;
        filename?: string | null;
        size_bytes?: number | null;
        error?: string | null;
        cloud_provider?: string | null;
        cloud_status?: string | null;
        cloud_remote_id?: string | null;
        cloud_web_url?: string | null;
        cloud_error?: string | null;
      }>(`/system/backups/${id}/upload-cloud`, { method: "POST" }),
    downloadUrl: (id: string) => `/api/v1/system/backups/${id}/download`,
  },
};
