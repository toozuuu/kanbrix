import { z } from "zod";

const uuidPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const issueKeyPattern = /^.{1,16}-\d+$/u;
const uuid = z.string().regex(uuidPattern);

const workspaceList = z.array(z.object({ id: uuid, slug: z.string(), role: z.string() }));
const searchHits = z.array(z.object({ id: uuid, identifier: z.string() }));
const projectDetails = z.object({ workspace_id: uuid });
const issueDetails = z.object({
  id: uuid,
  project_id: uuid,
  identifier: z.string(),
  title: z.string(),
  description: z.string().nullish(),
  type: z.string(),
  priority: z.string(),
  status_name: z.string(),
  assignee_name: z.string().nullish(),
  reporter_name: z.string(),
  due_date: z.string().nullish(),
  created_at: z.string(),
  updated_at: z.string(),
  labels: z.array(z.object({ name: z.string() })),
  custom_values: z.record(z.string(), z.unknown()).optional(),
});
const commentList = z.array(z.object({
  author_name: z.string(),
  body: z.string(),
  created_at: z.string(),
}));

export const ticketOutput = {
  url: z.url(),
  issue: issueDetails.omit({ id: true, project_id: true }),
  comments: commentList,
  total_comments: z.number().int().nonnegative().optional(),
};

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

export function createTicketReader(settings: { url: string; workspace: string; email: string; password: string }) {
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
    const response = await send("/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: settings.email, password: settings.password }),
    });
    await response.body?.cancel();
    if (!response.ok) throw new TicketError(`Kanbrix sign-in failed (HTTP ${response.status}). Check the Viewer credentials.`);
    const cookie = response.headers.getSetCookie().find(value => value.startsWith("rusttrack_session="));
    const token = cookie?.split(";", 1)[0]?.slice("rusttrack_session=".length);
    if (!token) throw new TicketError("Kanbrix sign-in did not return a session.");
    return token;
  }

  function getSession() {
    session ??= login().catch(error => {
      session = undefined;
      throw error;
    });
    return session;
  }

  async function read<T>(path: string, schema: z.ZodType<T>): Promise<T> {
    const pendingSession = getSession();
    const sendWithSession = async (token: Promise<string>) =>
      send(path, { headers: { Authorization: "Bearer " + await token } });

    let response = await sendWithSession(pendingSession);
    if (response.status === 401) {
      await response.body?.cancel();
      if (session === pendingSession) session = undefined;
      response = await sendWithSession(getSession());
    }
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 403 || response.status === 404) {
        throw new TicketError("Ticket not found or access denied in the configured workspace.");
      }
      throw new TicketError(`Kanbrix could not read the ticket (HTTP ${response.status}).`);
    }
    return schema.parse(await response.json());
  }

  return async (reference: string, commentLimit: number) => {
    const parsed = parseReference(reference, origin);
    const workspaces = await read("/workspaces", workspaceList);
    const workspace = workspaces.find(item => item.slug === settings.workspace || item.id === settings.workspace.toLowerCase());
    if (!workspace || workspace.role !== "Viewer") {
      throw new TicketError("Use an account with the Viewer role in the configured Kanbrix workspace.");
    }

    let id = parsed.id;
    if (parsed.key) {
      const search = new URLSearchParams({ q: parsed.key });
      const hits = await read(`/workspaces/${workspace.id}/search?${search}`, searchHits);
      id = hits.find(hit => hit.identifier.toUpperCase() === parsed.key)?.id;
    }
    if (!id) throw new TicketError("Ticket not found in the configured workspace.");

    const { id: issueId, project_id: projectId, ...issue } = await read(`/issues/${id}`, issueDetails);
    const project = await read(`/projects/${projectId}`, projectDetails);
    if (project.workspace_id !== workspace.id) {
      throw new TicketError("Ticket not found in the configured workspace.");
    }

    const comments = commentLimit === 0 ? [] : await read(`/issues/${issueId}/comments`, commentList);
    return {
      url: origin + "/issues/" + issueId,
      issue,
      comments: comments.slice(Math.max(0, comments.length - commentLimit)),
      ...(commentLimit === 0 ? {} : { total_comments: comments.length }),
    };
  };
}

export function ticketError(err: unknown) {
  return err instanceof TicketError ? err.message : "Kanbrix returned an unreadable response.";
}
