import { z } from "zod";

const uuidPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const issueKeyPattern = /^.{1,16}-\d+$/u;
const uuid = z.string().regex(uuidPattern);
const writeRoles = new Set(["Owner", "Admin", "Member"]);

const workspaceList = z.array(z.object({ id: uuid, name: z.string().optional(), slug: z.string(), role: z.string() }));
const memberListResponse = z.array(z.object({
  user_id: uuid,
  name: z.string(),
  email: z.string(),
  role: z.string(),
}));
const labelListResponse = z.array(z.object({
  id: uuid,
  workspace_id: uuid,
  name: z.string(),
  color: z.string(),
}));
const docPageResponse = z.object({
  id: uuid,
  project_id: uuid,
  parent_id: uuid.nullish(),
  title: z.string(),
  content: z.string(),
  position: z.number(),
  created_by_name: z.string().nullish(),
  updated_by_name: z.string().nullish(),
  created_at: z.string(),
  updated_at: z.string(),
});
const docListResponse = z.array(docPageResponse);
const searchHits = z.array(z.object({
  id: uuid,
  identifier: z.string(),
  project_id: uuid.optional(),
  title: z.string().optional(),
}));
const issueListItem = z.object({
  id: uuid,
  project_id: uuid,
  identifier: z.string(),
  title: z.string(),
  type: z.string(),
  priority: z.string(),
  status_id: uuid.optional(),
  status_name: z.string(),
  status_category: z.string().optional(),
  assignee_name: z.string().nullish(),
  reporter_name: z.string(),
  sprint_id: uuid.nullish(),
  story_points: z.number().nullish(),
  due_date: z.string().nullish(),
  created_at: z.string(),
  updated_at: z.string(),
  labels: z.array(z.object({ name: z.string() })),
});
const issueListResponse = z.array(issueListItem);
const sprintResponse = z.object({
  id: uuid,
  project_id: uuid,
  name: z.string(),
  goal: z.string().nullish(),
  start_date: z.string().nullish(),
  end_date: z.string().nullish(),
  status: z.string(),
  created_at: z.string(),
});
const sprintListResponse = z.array(sprintResponse);
const reportDayResponse = z.array(z.object({
  day: z.string(),
  backlog: z.number(),
  todo: z.number(),
  active: z.number(),
  review: z.number(),
  done: z.number(),
  lead_days: z.number().nullable(),
  cycle_days: z.number().nullable(),
}));
const statusSummary = z.object({
  id: uuid,
  name: z.string(),
  category: z.string(),
  position: z.number(),
  wip_limit: z.number().nullable().optional(),
});
const projectSummary = z.object({
  id: uuid,
  workspace_id: uuid,
  name: z.string(),
  project_key: z.string(),
  description: z.string().nullish(),
});
const projectDetails = projectSummary.extend({
  statuses: z.array(statusSummary).nullish(),
});
const projectList = z.array(projectSummary);
const issueDetails = z.object({
  id: uuid,
  project_id: uuid,
  identifier: z.string(),
  title: z.string(),
  description: z.string().nullish(),
  type: z.string(),
  priority: z.string(),
  status_id: uuid.optional(),
  status_name: z.string(),
  assignee_name: z.string().nullish(),
  reporter_name: z.string(),
  parent_issue_id: uuid.nullish().optional(),
  due_date: z.string().nullish(),
  created_at: z.string(),
  updated_at: z.string(),
  labels: z.array(z.object({ name: z.string() })),
  custom_values: z.record(z.string(), z.unknown()).optional(),
});
const commentList = z.array(z.object({
  id: uuid.optional(),
  author_name: z.string(),
  body: z.string(),
  created_at: z.string(),
  updated_at: z.string().optional(),
}));
const commentCreated = z.object({
  id: uuid,
  issue_id: uuid,
  author_name: z.string(),
  body: z.string(),
  created_at: z.string(),
  updated_at: z.string().optional(),
});

export const ticketOutput = {
  url: z.url(),
  issue: issueDetails.omit({ id: true, project_id: true, status_id: true, parent_issue_id: true }),
  comments: commentList,
  total_comments: z.number().int().nonnegative().optional(),
};

export const workspaceListOutput = {
  workspaces: z.array(z.object({
    id: uuid,
    name: z.string().nullable(),
    slug: z.string(),
    role: z.string(),
  })),
};

export const memberListOutput = {
  members: z.array(z.object({
    user_id: uuid,
    name: z.string(),
    email: z.string(),
    role: z.string(),
  })),
};

export const labelListOutput = {
  labels: z.array(z.object({
    id: uuid,
    name: z.string(),
    color: z.string(),
  })),
};

const docSummary = z.object({
  id: uuid,
  project_id: uuid,
  parent_id: uuid.nullable(),
  title: z.string(),
  content: z.string(),
  position: z.number(),
  created_by_name: z.string().nullable(),
  updated_by_name: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});

export const docListOutput = {
  project: z.object({ id: uuid, name: z.string(), project_key: z.string() }),
  docs: z.array(docSummary),
};

export const docMutationOutput = {
  doc: docSummary,
};

export const sprintMutationOutput = {
  sprint: z.object({
    id: uuid,
    project_id: uuid,
    name: z.string(),
    goal: z.string().nullable(),
    status: z.string(),
    start_date: z.string().nullable(),
    end_date: z.string().nullable(),
    created_at: z.string(),
  }),
};

export const projectListOutput = {
  projects: z.array(z.object({
    id: uuid,
    name: z.string(),
    project_key: z.string(),
    description: z.string().nullish(),
  })),
};

export const projectOutput = {
  id: uuid,
  name: z.string(),
  project_key: z.string(),
  description: z.string().nullish(),
  statuses: z.array(z.object({
    id: uuid,
    name: z.string(),
    category: z.string(),
    position: z.number(),
  })),
};

export const issueMutationOutput = {
  url: z.url(),
  id: uuid,
  identifier: z.string(),
  title: z.string(),
  type: z.string(),
  priority: z.string(),
  status_id: uuid.optional(),
  status_name: z.string(),
  parent_issue_id: uuid.nullish(),
};

export const commentOutput = {
  id: uuid,
  issue_url: z.url(),
  author_name: z.string(),
  body: z.string(),
  created_at: z.string(),
  updated_at: z.string().optional(),
};

export const commentDeleteOutput = {
  id: uuid,
  issue_url: z.url(),
  deleted: z.literal(true),
};

export const linkOutput = {
  source_url: z.url(),
  source_identifier: z.string(),
  target_identifier: z.string(),
  link_type: z.string(),
};

const projectIdentity = z.object({ id: uuid, name: z.string(), project_key: z.string() });

const issueSummaryOutput = z.object({
  url: z.url(),
  id: uuid,
  identifier: z.string(),
  title: z.string(),
  type: z.string(),
  priority: z.string(),
  status_name: z.string(),
  status_category: z.string().nullish(),
  assignee_name: z.string().nullish(),
  reporter_name: z.string(),
  sprint_id: uuid.nullish(),
  story_points: z.number().nullish(),
  due_date: z.string().nullish(),
  created_at: z.string(),
  updated_at: z.string(),
  labels: z.array(z.string()),
});

export const searchIssuesOutput = {
  query: z.string(),
  results: z.array(z.object({
    url: z.url(),
    id: uuid,
    identifier: z.string(),
    title: z.string().nullish(),
    project_id: uuid.nullish(),
  })),
};

export const listIssuesOutput = {
  project: projectIdentity,
  issues: z.array(issueSummaryOutput),
  limit: z.number().int().positive(),
  offset: z.number().int().nonnegative(),
  has_more: z.boolean(),
};

export const listSprintsOutput = {
  project: projectIdentity,
  sprints: z.array(z.object({
    id: uuid,
    name: z.string(),
    goal: z.string().nullish(),
    status: z.string(),
    start_date: z.string().nullish(),
    end_date: z.string().nullish(),
    created_at: z.string(),
  })),
};

const reportCounts = z.object({
  backlog: z.number(),
  todo: z.number(),
  active: z.number(),
  review: z.number(),
  done: z.number(),
});

export const reportOutput = {
  project: projectIdentity,
  sprint_id: uuid.nullable(),
  summary: z.object({
    total_days: z.number().int().nonnegative(),
    first_day: z.string().nullable(),
    last_day: z.string().nullable(),
    latest: reportCounts.nullable(),
    avg_lead_days: z.number().nullable(),
    avg_cycle_days: z.number().nullable(),
  }),
  days: z.array(reportCounts.extend({
    day: z.string(),
    lead_days: z.number().nullable(),
    cycle_days: z.number().nullable(),
  })),
};

function average(values: Array<number | null>) {
  const present = values.filter((value): value is number => value !== null);
  if (!present.length) return null;
  return Math.round((present.reduce((sum, value) => sum + value, 0) / present.length) * 100) / 100;
}

class TicketError extends Error {}

function instanceUrl(value: string) {
  const url = new URL(value);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(loopback && url.protocol === "http:")) ||
      url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new TicketError("KANBRIX_URL must be the Kanbrix site origin. Use HTTPS outside localhost.");
  }
  return url;
}

function parseReference(reference: string, origin: string) {
  if (uuidPattern.test(reference)) return { id: reference.toLowerCase() };
  if (!reference.includes("://") && issueKeyPattern.test(reference)) return { key: reference.toUpperCase() };

  let url: URL;
  try {
    url = new URL(reference);
  } catch {
    throw new TicketError("Enter a Kanbrix ticket key, issue UUID, or full ticket URL.");
  }

  if (url.origin !== origin || url.username || url.password) {
    throw new TicketError("The ticket URL must belong to the configured Kanbrix site.");
  }
  const id = /^\/issues\/([^/]+)\/?$/.exec(url.pathname)?.[1] ??
    (/^\/kanban\/?$/.test(url.pathname) ? url.searchParams.get("issue") : null);
  if (!id || !uuidPattern.test(id)) throw new TicketError("This URL does not identify a Kanbrix issue.");
  return { id: id.toLowerCase() };
}

function publicIssue(issue: z.infer<typeof issueDetails>) {
  const {
    id: _id,
    project_id: _projectId,
    status_id: _statusId,
    parent_issue_id: _parent,
    ...rest
  } = issue;
  return rest;
}

export type KanbrixPasswordSettings = {
  url: string;
  workspace?: string;
  email: string;
  password: string;
};

export type KanbrixTokenSettings = {
  url: string;
  workspace?: string;
  token: string;
};

export type KanbrixSettings = KanbrixPasswordSettings | KanbrixTokenSettings;

function hasPersonalAccessToken(settings: KanbrixSettings): settings is KanbrixTokenSettings {
  return "token" in settings && typeof settings.token === "string" && settings.token.length > 0;
}

export function createKanbrixClient(settings: KanbrixSettings) {
  const { origin } = instanceUrl(settings.url);
  let session: Promise<string> | undefined;

  function send(path: string, options?: RequestInit) {
    return fetch(origin + "/api/v1" + path, {
      ...options,
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    }).catch(() => {
      throw new TicketError("Could not connect to Kanbrix. Check the configured site and network access.");
    });
  }

  async function login() {
    if (!("email" in settings) || !("password" in settings)) {
      throw new TicketError("Kanbrix password authentication is not configured.");
    }
    const response = await send("/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: settings.email, password: settings.password }),
    });
    await response.body?.cancel();
    if (!response.ok) throw new TicketError(`Kanbrix sign-in failed (HTTP ${response.status}). Check the account credentials.`);
    // Older servers still send the legacy rusttrack_session cookie.
    const cookies = response.headers.getSetCookie();
    const name = ["kanbrix_session=", "rusttrack_session="].find(prefix => cookies.some(value => value.startsWith(prefix)));
    const cookie = name && cookies.find(value => value.startsWith(name));
    const token = name && cookie?.split(";", 1)[0]?.slice(name.length);
    if (!token) throw new TicketError("Kanbrix sign-in did not return a session.");
    return token;
  }

  function getAccessToken() {
    if (hasPersonalAccessToken(settings)) {
      return Promise.resolve(settings.token);
    }
    session ??= login().catch(error => {
      session = undefined;
      throw error;
    });
    return session;
  }

  async function request<T>(
    method: string,
    path: string,
    schema: z.ZodType<T> | null,
    body?: unknown,
    emptyOk = false,
  ): Promise<T | undefined> {
    const pendingToken = getAccessToken();
    const sendWithToken = async (token: Promise<string>) =>
      send(path, {
        method,
        headers: {
          Authorization: "Bearer " + await token,
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });

    let response = await sendWithToken(pendingToken);
    if (response.status === 401 && !hasPersonalAccessToken(settings)) {
      await response.body?.cancel();
      if (session === pendingToken) session = undefined;
      response = await sendWithToken(getAccessToken());
    }
    if (!response.ok) {
      let detail = "";
      try {
        const text = await response.text();
        if (text) detail = ` ${text.slice(0, 200)}`;
      } catch {
        await response.body?.cancel();
      }
      if (response.status === 403 || response.status === 404) {
        throw new TicketError(`Ticket or project not found, or access denied in the configured workspace.${detail}`);
      }
      throw new TicketError(`Kanbrix request failed (HTTP ${response.status}).${detail}`);
    }
    if (emptyOk || response.status === 204 || schema === null) {
      await response.body?.cancel();
      return undefined;
    }
    return schema.parse(await response.json());
  }

  async function resolveWorkspace(requireWrite: boolean, workspaceOverride?: string) {
    const workspaces = (await request("GET", "/workspaces", workspaceList))!;
    const target = workspaceOverride?.trim() || settings.workspace?.trim();
    const workspace = target
      ? workspaces.find(item => item.slug === target || item.id === target.toLowerCase())
      : workspaces.length === 1
        ? workspaces[0]
        : undefined;
    if (!workspace) {
      if (!target && workspaces.length === 0) {
        throw new TicketError("No Kanbrix workspaces found for this account. Create or join a workspace in Kanbrix first.");
      }
      if (!target && workspaces.length > 1) {
        throw new TicketError("Multiple workspaces are available. Pass the workspace slug or ID, or configure KANBRIX_WORKSPACE.");
      }
      throw new TicketError("Configured Kanbrix workspace was not found for this account.");
    }
    if (requireWrite && !writeRoles.has(workspace.role)) {
      throw new TicketError("Use a Member, Admin, or Owner account for write operations in the configured workspace.");
    }
    return workspace;
  }

  async function resolveIssueId(workspaceId: string, reference: string) {
    const parsed = parseReference(reference, origin);
    let id = parsed.id;
    if (parsed.key) {
      const search = new URLSearchParams({ q: parsed.key });
      const hits = await request("GET", `/workspaces/${workspaceId}/search?${search}`, searchHits);
      id = hits!.find(hit => hit.identifier.toUpperCase() === parsed.key)?.id;
    }
    if (!id) throw new TicketError("Ticket not found in the configured workspace.");
    return id;
  }

  async function loadIssueInWorkspace(workspaceId: string, issueId: string) {
    const issue = await request("GET", `/issues/${issueId}`, issueDetails);
    const project = await request("GET", `/projects/${issue!.project_id}`, projectDetails);
    if (project!.workspace_id !== workspaceId) {
      throw new TicketError("Ticket not found in the configured workspace.");
    }
    return { issue: issue!, project: project! };
  }

  async function resolveProject(workspaceId: string, project: string) {
    if (uuidPattern.test(project)) {
      const details = await request("GET", `/projects/${project.toLowerCase()}`, projectDetails);
      if (details!.workspace_id !== workspaceId) {
        throw new TicketError("Project not found in the configured workspace.");
      }
      return details!;
    }
    const projects = await request("GET", `/workspaces/${workspaceId}/projects`, projectList);
    const match = projects!.find(item => item.project_key.toUpperCase() === project.toUpperCase());
    if (!match) throw new TicketError("Project not found in the configured workspace.");
    return (await request("GET", `/projects/${match.id}`, projectDetails))!;
  }

  async function verifySprintInWorkspace(workspaceId: string, sprintId: string) {
    const projects = (await request("GET", `/workspaces/${workspaceId}/projects`, projectList))!;
    for (const project of projects) {
      const sprints = (await request("GET", `/projects/${project.id}/sprints`, sprintListResponse))!;
      if (sprints.some(sprint => sprint.id === sprintId)) {
        return;
      }
    }
    throw new TicketError("Sprint not found in the configured workspace.");
  }

  function resolveStatusId(project: z.infer<typeof projectDetails>, status: string) {
    const statuses = project.statuses ?? [];
    if (uuidPattern.test(status)) {
      const byId = statuses.find(item => item.id === status.toLowerCase());
      if (!byId) throw new TicketError("Status not found on this project. Call kanbrix_get_project first.");
      return byId.id;
    }
    const byName = statuses.find(item => item.name.toLowerCase() === status.toLowerCase());
    if (!byName) throw new TicketError(`Status "${status}" not found on this project. Call kanbrix_get_project first.`);
    return byName.id;
  }

  function issueUrl(issueId: string) {
    return origin + "/issues/" + issueId;
  }

  function mutationResult(issue: z.infer<typeof issueDetails>) {
    return {
      url: issueUrl(issue.id),
      id: issue.id,
      identifier: issue.identifier,
      title: issue.title,
      type: issue.type,
      priority: issue.priority,
      ...(issue.status_id ? { status_id: issue.status_id } : {}),
      status_name: issue.status_name,
      parent_issue_id: issue.parent_issue_id ?? null,
    };
  }

  function docResult(doc: z.infer<typeof docPageResponse>) {
    return {
      id: doc.id,
      project_id: doc.project_id,
      parent_id: doc.parent_id ?? null,
      title: doc.title,
      content: doc.content,
      position: doc.position,
      created_by_name: doc.created_by_name ?? null,
      updated_by_name: doc.updated_by_name ?? null,
      created_at: doc.created_at,
      updated_at: doc.updated_at,
    };
  }

  function sprintResult(sprint: z.infer<typeof sprintResponse>) {
    return {
      id: sprint.id,
      project_id: sprint.project_id,
      name: sprint.name,
      goal: sprint.goal ?? null,
      status: sprint.status,
      start_date: sprint.start_date ?? null,
      end_date: sprint.end_date ?? null,
      created_at: sprint.created_at,
    };
  }

  return {
    async listWorkspaces() {
      const workspaces = (await request("GET", "/workspaces", workspaceList))!;
      return {
        workspaces: workspaces.map(item => ({
          id: item.id,
          name: item.name ?? null,
          slug: item.slug,
          role: item.role,
        })),
      };
    },

    async listMembers(workspaceRef?: string) {
      const workspace = await resolveWorkspace(false, workspaceRef);
      const members = (await request("GET", `/workspaces/${workspace.id}/members`, memberListResponse))!;
      return {
        members: members.map(member => ({
          user_id: member.user_id,
          name: member.name,
          email: member.email,
          role: member.role,
        })),
      };
    },

    async listLabels(workspaceRef?: string) {
      const workspace = await resolveWorkspace(false, workspaceRef);
      const labels = (await request("GET", `/workspaces/${workspace.id}/labels`, labelListResponse))!;
      return {
        labels: labels.map(label => ({
          id: label.id,
          name: label.name,
          color: label.color,
        })),
      };
    },

    async getTicket(reference: string, commentLimit: number, workspaceRef?: string) {
      parseReference(reference, origin);
      const workspace = await resolveWorkspace(false, workspaceRef);
      const issueId = await resolveIssueId(workspace.id, reference);
      const { issue } = await loadIssueInWorkspace(workspace.id, issueId);
      const comments = commentLimit === 0
        ? []
        : (await request("GET", `/issues/${issue.id}/comments`, commentList))!;
      return {
        url: issueUrl(issue.id),
        issue: publicIssue(issue),
        comments: comments.slice(Math.max(0, comments.length - commentLimit)),
        ...(commentLimit === 0 ? {} : { total_comments: comments.length }),
      };
    },

    async listProjects(workspaceRef?: string) {
      const workspace = await resolveWorkspace(false, workspaceRef);
      const projects = await request("GET", `/workspaces/${workspace.id}/projects`, projectList);
      return {
        projects: projects!.map(item => ({
          id: item.id,
          name: item.name,
          project_key: item.project_key,
          description: item.description ?? null,
        })),
      };
    },

    async getProject(project: string, workspaceRef?: string) {
      const workspace = await resolveWorkspace(false, workspaceRef);
      const details = await resolveProject(workspace.id, project);
      return {
        id: details.id,
        name: details.name,
        project_key: details.project_key,
        description: details.description ?? null,
        statuses: (details.statuses ?? []).map(status => ({
          id: status.id,
          name: status.name,
          category: status.category,
          position: status.position,
        })),
      };
    },

    async searchIssues(query: string, limit: number, workspaceRef?: string) {
      const workspace = await resolveWorkspace(false, workspaceRef);
      const search = new URLSearchParams({ q: query });
      const hits = await request("GET", `/workspaces/${workspace.id}/search?${search}`, searchHits);
      return {
        query,
        results: hits!.slice(0, limit).map(hit => ({
          url: issueUrl(hit.id),
          id: hit.id,
          identifier: hit.identifier,
          title: hit.title ?? null,
          project_id: hit.project_id ?? null,
        })),
      };
    },

    async listIssues(input: {
      workspace?: string;
      project: string;
      status?: string;
      type?: string;
      priority?: string;
      sprintId?: string;
      unassigned?: boolean;
      openOnly?: boolean;
      search?: string;
      limit: number;
      offset: number;
    }) {
      const workspace = await resolveWorkspace(false, input.workspace);
      const project = await resolveProject(workspace.id, input.project);
      const params = new URLSearchParams({
        // Request one extra row so we can report whether another page exists.
        limit: String(input.limit + 1),
        offset: String(input.offset),
      });
      if (input.status !== undefined) params.set("status_id", resolveStatusId(project, input.status));
      if (input.type !== undefined) params.set("type", input.type);
      if (input.priority !== undefined) params.set("priority", input.priority);
      if (input.sprintId !== undefined) params.set("sprint_id", input.sprintId.toLowerCase());
      if (input.unassigned) params.set("unassigned", "true");
      if (input.openOnly) params.set("open_only", "true");
      if (input.search !== undefined) params.set("search", input.search);
      const rows = await request("GET", `/projects/${project.id}/issues?${params}`, issueListResponse);
      return {
        project: { id: project.id, name: project.name, project_key: project.project_key },
        issues: rows!.slice(0, input.limit).map(issue => ({
          url: issueUrl(issue.id),
          id: issue.id,
          identifier: issue.identifier,
          title: issue.title,
          type: issue.type,
          priority: issue.priority,
          status_name: issue.status_name,
          status_category: issue.status_category ?? null,
          assignee_name: issue.assignee_name ?? null,
          reporter_name: issue.reporter_name,
          sprint_id: issue.sprint_id ?? null,
          story_points: issue.story_points ?? null,
          due_date: issue.due_date ?? null,
          created_at: issue.created_at,
          updated_at: issue.updated_at,
          labels: issue.labels.map(label => label.name),
        })),
        limit: input.limit,
        offset: input.offset,
        has_more: rows!.length > input.limit,
      };
    },

    async listSprints(projectRef: string, status?: string, workspaceRef?: string) {
      const workspace = await resolveWorkspace(false, workspaceRef);
      const project = await resolveProject(workspace.id, projectRef);
      const sprints = await request("GET", `/projects/${project.id}/sprints`, sprintListResponse);
      return {
        project: { id: project.id, name: project.name, project_key: project.project_key },
        sprints: sprints!
          .filter(sprint => status === undefined || sprint.status.toLowerCase() === status)
          .map(sprint => ({
            id: sprint.id,
            name: sprint.name,
            goal: sprint.goal ?? null,
            status: sprint.status,
            start_date: sprint.start_date ?? null,
            end_date: sprint.end_date ?? null,
            created_at: sprint.created_at,
          })),
      };
    },

    async getReport(projectRef: string, sprintId: string | undefined, dayLimit: number, workspaceRef?: string) {
      const workspace = await resolveWorkspace(false, workspaceRef);
      const project = await resolveProject(workspace.id, projectRef);
      const params = new URLSearchParams();
      if (sprintId !== undefined) params.set("sprint_id", sprintId.toLowerCase());
      const suffix = params.size ? `?${params}` : "";
      const days = await request("GET", `/projects/${project.id}/report${suffix}`, reportDayResponse);
      const all = days!;
      const latest = all.at(-1);
      return {
        project: { id: project.id, name: project.name, project_key: project.project_key },
        sprint_id: sprintId?.toLowerCase() ?? null,
        summary: {
          total_days: all.length,
          first_day: all[0]?.day ?? null,
          last_day: latest?.day ?? null,
          latest: latest
            ? { backlog: latest.backlog, todo: latest.todo, active: latest.active, review: latest.review, done: latest.done }
            : null,
          avg_lead_days: average(all.map(day => day.lead_days)),
          avg_cycle_days: average(all.map(day => day.cycle_days)),
        },
        days: dayLimit === 0 ? [] : all.slice(-dayLimit),
      };
    },

    async createIssue(input: {
      workspace?: string;
      project: string;
      title: string;
      status: string;
      description?: string;
      type?: string;
      priority?: string;
      parentIssue?: string;
      assigneeId?: string;
      sprintId?: string;
      storyPoints?: number;
      dueDate?: string;
      labelIds?: string[];
    }) {
      const workspace = await resolveWorkspace(true, input.workspace);
      const project = await resolveProject(workspace.id, input.project);
      const statusId = resolveStatusId(project, input.status);
      let parentIssueId: string | undefined;
      if (input.parentIssue) {
        parentIssueId = await resolveIssueId(workspace.id, input.parentIssue);
        await loadIssueInWorkspace(workspace.id, parentIssueId);
      }
      const payload: Record<string, unknown> = {
        title: input.title,
        status_id: statusId,
      };
      if (input.description !== undefined) payload.description = input.description;
      if (input.type !== undefined) payload.type = input.type;
      if (input.priority !== undefined) payload.priority = input.priority;
      if (parentIssueId) payload.parent_issue_id = parentIssueId;
      if (input.assigneeId !== undefined) payload.assignee_id = input.assigneeId.toLowerCase();
      if (input.sprintId !== undefined) payload.sprint_id = input.sprintId.toLowerCase();
      if (input.storyPoints !== undefined) payload.story_points = input.storyPoints;
      if (input.dueDate !== undefined) payload.due_date = input.dueDate;
      if (input.labelIds !== undefined) payload.labels = input.labelIds.map(id => id.toLowerCase());
      const created = await request("POST", `/projects/${project.id}/issues`, issueDetails, payload);
      return mutationResult(created!);
    },

    async updateIssue(input: {
      workspace?: string;
      reference: string;
      title?: string;
      description?: string;
      type?: string;
      priority?: string;
      status?: string;
      assigneeId?: string | null;
      sprintId?: string | null;
      storyPoints?: number | null;
      dueDate?: string | null;
      labelIds?: string[];
    }) {
      const workspace = await resolveWorkspace(true, input.workspace);
      const issueId = await resolveIssueId(workspace.id, input.reference);
      const { issue, project } = await loadIssueInWorkspace(workspace.id, issueId);
      const body: Record<string, unknown> = {};
      if (input.title !== undefined) body.title = input.title;
      if (input.description !== undefined) body.description = input.description;
      if (input.type !== undefined) body.type = input.type;
      if (input.priority !== undefined) body.priority = input.priority;
      if (input.status !== undefined) body.status_id = resolveStatusId(project, input.status);
      if (input.assigneeId !== undefined) body.assignee_id = input.assigneeId === null ? null : input.assigneeId.toLowerCase();
      if (input.sprintId !== undefined) body.sprint_id = input.sprintId === null ? null : input.sprintId.toLowerCase();
      if (input.storyPoints !== undefined) body.story_points = input.storyPoints;
      if (input.dueDate !== undefined) body.due_date = input.dueDate;
      if (input.labelIds !== undefined) body.labels = input.labelIds.map(id => id.toLowerCase());
      if (!Object.keys(body).length) {
        throw new TicketError("Provide at least one field to update.");
      }
      const updated = await request("PATCH", `/issues/${issue.id}`, issueDetails, body);
      return mutationResult(updated!);
    },

    async addComment(reference: string, body: string, workspaceRef?: string) {
      const workspace = await resolveWorkspace(true, workspaceRef);
      const issueId = await resolveIssueId(workspace.id, reference);
      await loadIssueInWorkspace(workspace.id, issueId);
      const comment = await request("POST", `/issues/${issueId}/comments`, commentCreated, { body });
      return {
        id: comment!.id,
        issue_url: issueUrl(issueId),
        author_name: comment!.author_name,
        body: comment!.body,
        created_at: comment!.created_at,
        ...(comment!.updated_at ? { updated_at: comment!.updated_at } : {}),
      };
    },

    async updateComment(reference: string, commentId: string, body: string, workspaceRef?: string) {
      const workspace = await resolveWorkspace(true, workspaceRef);
      const issueId = await resolveIssueId(workspace.id, reference);
      await loadIssueInWorkspace(workspace.id, issueId);
      const comment = await request("PATCH", `/issues/${issueId}/comments/${commentId}`, commentCreated, { body });
      return {
        id: comment!.id,
        issue_url: issueUrl(issueId),
        author_name: comment!.author_name,
        body: comment!.body,
        created_at: comment!.created_at,
        ...(comment!.updated_at ? { updated_at: comment!.updated_at } : {}),
      };
    },

    async deleteComment(reference: string, commentId: string, workspaceRef?: string) {
      const workspace = await resolveWorkspace(true, workspaceRef);
      const issueId = await resolveIssueId(workspace.id, reference);
      await loadIssueInWorkspace(workspace.id, issueId);
      await request("DELETE", `/issues/${issueId}/comments/${commentId}`, null);
      return {
        id: commentId,
        issue_url: issueUrl(issueId),
        deleted: true as const,
      };
    },

    async linkIssue(reference: string, targetIdentifier: string, linkType: string, workspaceRef?: string) {
      const allowed = new Set(["blocks", "is_blocked_by", "relates_to", "duplicates"]);
      if (!allowed.has(linkType)) {
        throw new TicketError('linkType must be one of: blocks, is_blocked_by, relates_to, duplicates.');
      }
      const workspace = await resolveWorkspace(true, workspaceRef);
      const issueId = await resolveIssueId(workspace.id, reference);
      const { issue } = await loadIssueInWorkspace(workspace.id, issueId);
      await request("POST", `/issues/${issueId}/links`, null, {
        target_identifier: targetIdentifier.toUpperCase(),
        link_type: linkType,
      }, true);
      return {
        source_url: issueUrl(issue.id),
        source_identifier: issue.identifier,
        target_identifier: targetIdentifier.toUpperCase(),
        link_type: linkType,
      };
    },

    async listDocs(projectRef: string, workspaceRef?: string) {
      const workspace = await resolveWorkspace(false, workspaceRef);
      const project = await resolveProject(workspace.id, projectRef);
      const docs = (await request("GET", `/projects/${project.id}/docs`, docListResponse))!;
      return {
        project: { id: project.id, name: project.name, project_key: project.project_key },
        docs: docs.map(docResult),
      };
    },

    async createDoc(input: { workspace?: string; project: string; title: string; content?: string; parentId?: string }) {
      const workspace = await resolveWorkspace(true, input.workspace);
      const project = await resolveProject(workspace.id, input.project);
      const payload: Record<string, unknown> = { title: input.title };
      if (input.content !== undefined) payload.content = input.content;
      if (input.parentId !== undefined) payload.parent_id = input.parentId.toLowerCase();
      const created = (await request("POST", `/projects/${project.id}/docs`, docPageResponse, payload))!;
      return { doc: docResult(created) };
    },

    async updateDoc(input: { workspace?: string; project: string; docId: string; title?: string; content?: string; parentId?: string | null }) {
      const workspace = await resolveWorkspace(true, input.workspace);
      const project = await resolveProject(workspace.id, input.project);
      const body: Record<string, unknown> = {};
      if (input.title !== undefined) body.title = input.title;
      if (input.content !== undefined) body.content = input.content;
      if (input.parentId !== undefined) body.parent_id = input.parentId === null ? null : input.parentId.toLowerCase();
      if (!Object.keys(body).length) {
        throw new TicketError("Provide at least one field to update (title, content, or parentId).");
      }
      const updated = (await request("PATCH", `/projects/${project.id}/docs/${input.docId.toLowerCase()}`, docPageResponse, body))!;
      return { doc: docResult(updated) };
    },

    async createSprint(input: { workspace?: string; project: string; name: string; goal?: string; startDate?: string; endDate?: string }) {
      const workspace = await resolveWorkspace(true, input.workspace);
      const project = await resolveProject(workspace.id, input.project);
      const payload: Record<string, unknown> = { name: input.name };
      if (input.goal !== undefined) payload.goal = input.goal;
      if (input.startDate !== undefined) payload.start_date = input.startDate;
      if (input.endDate !== undefined) payload.end_date = input.endDate;
      const created = (await request("POST", `/projects/${project.id}/sprints`, sprintResponse, payload))!;
      return { sprint: sprintResult(created) };
    },

    async startSprint(sprintId: string, workspaceRef?: string) {
      const workspace = await resolveWorkspace(true, workspaceRef);
      const normalizedId = sprintId.toLowerCase();
      await verifySprintInWorkspace(workspace.id, normalizedId);
      const sprint = (await request("POST", `/sprints/${normalizedId}/start`, sprintResponse))!;
      return { sprint: sprintResult(sprint) };
    },

    async completeSprint(sprintId: string, workspaceRef?: string) {
      const workspace = await resolveWorkspace(true, workspaceRef);
      const normalizedId = sprintId.toLowerCase();
      await verifySprintInWorkspace(workspace.id, normalizedId);
      const sprint = (await request("POST", `/sprints/${normalizedId}/complete`, sprintResponse))!;
      return { sprint: sprintResult(sprint) };
    },
  };
}

/** @deprecated Prefer createKanbrixClient().getTicket */
export function createTicketReader(settings: KanbrixSettings) {
  const client = createKanbrixClient(settings);
  return (reference: string, commentLimit: number) => client.getTicket(reference, commentLimit);
}

export function ticketError(err: unknown) {
  return err instanceof TicketError ? err.message : "Kanbrix returned an unreadable response.";
}
