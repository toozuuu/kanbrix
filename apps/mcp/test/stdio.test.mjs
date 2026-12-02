import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const workspace = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const project = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const issue = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const child = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const sprint = "99999999-9999-4999-8999-999999999999";
const statusTodo = "11111111-1111-4111-8111-111111111111";
const statusDoing = "22222222-2222-4222-8222-222222222222";
const date = "2026-11-25T12:00:00Z";

const expectedTools = [
  "kanbrix_list_workspaces",
  "kanbrix_list_members",
  "kanbrix_list_labels",
  "kanbrix_get_ticket",
  "kanbrix_list_projects",
  "kanbrix_get_project",
  "kanbrix_search_issues",
  "kanbrix_list_issues",
  "kanbrix_list_sprints",
  "kanbrix_get_report",
  "kanbrix_create_issue",
  "kanbrix_update_issue",
  "kanbrix_add_comment",
  "kanbrix_update_comment",
  "kanbrix_delete_comment",
  "kanbrix_link_issue",
  "kanbrix_list_docs",
  "kanbrix_create_doc",
  "kanbrix_update_doc",
  "kanbrix_create_sprint",
  "kanbrix_start_sprint",
  "kanbrix_complete_sprint",
];

function issueBody(overrides = {}) {
  return {
    id: issue,
    project_id: project,
    identifier: "CORE-12",
    title: "Improve release workflow",
    description: "Document rollback steps",
    type: "Task",
    priority: "Medium",
    status_id: statusTodo,
    status_name: "Todo",
    reporter_name: "Ada",
    created_at: date,
    updated_at: date,
    labels: [{ name: "release" }],
    ...overrides,
  };
}

async function startApi(state) {
  const requests = [];
  const bodies = [];
  const api = createServer(async (request, response) => {
    const url = new URL(request.url, "http://localhost");
    const path = url.pathname;
    requests.push([request.method, path]);
    async function readBody() {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const text = Buffer.concat(chunks).toString("utf8");
      const parsed = text ? JSON.parse(text) : undefined;
      bodies.push(parsed);
      return parsed;
    }
    function reply(status, body) {
      response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
    }
    if (path === "/api/v1/auth/login") {
      await readBody();
      state.loginCount++;
      response.setHeader("Set-Cookie", `kanbrix_session=session-${state.loginCount}; HttpOnly; Path=/`);
      return reply(200, {});
    }
    const authorized =
      request.headers.authorization === `Bearer kbx_pat_test-token` ||
      request.headers.authorization === `Bearer session-${state.loginCount}`;
    if (state.forceExpiredSession || !authorized) {
      state.forceExpiredSession = false;
      return reply(401, {});
    }
    if (path === "/api/v1/workspaces") {
      return reply(200, [{ id: workspace, slug: "engineering", role: state.role }]);
    }
    if (path === `/api/v1/workspaces/${workspace}/projects`) {
      return reply(200, [{
        id: project,
        workspace_id: workspace,
        name: "Core",
        project_key: "CORE",
        description: "Platform work",
      }]);
    }
    if (path === `/api/v1/workspaces/${workspace}/search`) {
      state.lastSearch = url.searchParams.get("q");
      return reply(200, [
        { id: issue, identifier: "CORE-120" },
        { id: issue, identifier: "CORE-12" },
        { id: child, identifier: "CORE-13" },
      ]);
    }
    if (path === `/api/v1/projects/${project}`) {
      return reply(200, {
        id: project,
        workspace_id: state.projectWorkspace,
        name: "Core",
        project_key: "CORE",
        description: "Platform work",
        statuses: [
          { id: statusTodo, name: "Todo", category: "todo", position: 1 },
          { id: statusDoing, name: "In Progress", category: "in_progress", position: 2 },
        ],
      });
    }
    if (path === `/api/v1/projects/${project}/issues` && request.method === "GET") {
      state.lastIssueQuery = Object.fromEntries(url.searchParams);
      const rows = [
        { ...issueBody(), project_key: "CORE", status_category: "todo", sprint_id: sprint, story_points: 3 },
        { ...issueBody({ id: child, identifier: "CORE-13", title: "Child" }), status_category: "todo" },
        { ...issueBody({ id: statusTodo, identifier: "CORE-14", title: "Third" }), status_category: "todo" },
      ];
      return reply(200, rows.slice(0, Number(url.searchParams.get("limit"))));
    }
    if (path === `/api/v1/projects/${project}/sprints` && request.method === "GET") {
      return reply(200, [
        { id: sprint, project_id: project, name: "Sprint 2", goal: null, start_date: date, end_date: null, status: "active", created_at: date },
        { id: statusDoing, project_id: project, name: "Sprint 1", goal: "Ship", start_date: date, end_date: date, status: "completed", created_at: date },
      ]);
    }
    if (path === `/api/v1/projects/${project}/sprints` && request.method === "POST") {
      const payload = await readBody();
      return reply(201, {
        id: sprint,
        project_id: project,
        name: payload.name,
        goal: payload.goal ?? null,
        start_date: payload.start_date ?? null,
        end_date: payload.end_date ?? null,
        status: "planned",
        created_at: date,
      });
    }
    if (path === `/api/v1/sprints/${sprint}/start` && request.method === "POST") {
      return reply(200, { id: sprint, project_id: project, name: "Sprint 3", goal: null, start_date: date, end_date: null, status: "active", created_at: date });
    }
    if (path === `/api/v1/sprints/${sprint}/complete` && request.method === "POST") {
      return reply(200, { id: sprint, project_id: project, name: "Sprint 3", goal: null, start_date: date, end_date: date, status: "completed", created_at: date });
    }
    if (path === `/api/v1/workspaces/${workspace}/members`) {
      return reply(200, [{ user_id: issue, name: "Member", email: "member@example.com", role: "Member" }]);
    }
    if (path === `/api/v1/workspaces/${workspace}/labels`) {
      return reply(200, [{ id: statusTodo, workspace_id: workspace, name: "backend", color: "#3b82f6" }]);
    }
    if (path === `/api/v1/projects/${project}/docs` && request.method === "GET") {
      return reply(200, [{
        id: child,
        project_id: project,
        parent_id: null,
        title: "Architecture",
        content: "# Overview",
        position: 1,
        created_by_name: "Member",
        updated_by_name: "Member",
        created_at: date,
        updated_at: date,
      }]);
    }
    if (path === `/api/v1/projects/${project}/docs` && request.method === "POST") {
      const payload = await readBody();
      return reply(201, {
        id: child,
        project_id: project,
        parent_id: payload.parent_id ?? null,
        title: payload.title,
        content: payload.content ?? "",
        position: 2,
        created_by_name: "Member",
        updated_by_name: "Member",
        created_at: date,
        updated_at: date,
      });
    }
    if (path === `/api/v1/projects/${project}/docs/${child}` && request.method === "PATCH") {
      const payload = await readBody();
      return reply(200, {
        id: child,
        project_id: project,
        parent_id: payload.parent_id ?? null,
        title: payload.title ?? "Architecture",
        content: payload.content ?? "# Updated",
        position: 2,
        created_by_name: "Member",
        updated_by_name: "Member",
        created_at: date,
        updated_at: date,
      });
    }
    if (path === `/api/v1/projects/${project}/report`) {
      state.lastReportSprint = url.searchParams.get("sprint_id");
      return reply(200, [
        { day: "2026-11-24", backlog: 4, todo: 2, active: 1, review: 0, done: 1, lead_days: null, cycle_days: null },
        { day: "2026-11-25", backlog: 3, todo: 2, active: 1, review: 1, done: 2, lead_days: 4, cycle_days: 2 },
        { day: "2026-11-26", backlog: 3, todo: 1, active: 2, review: 1, done: 3, lead_days: 6, cycle_days: 3 },
      ]);
    }
    if (path === `/api/v1/projects/${project}/issues` && request.method === "POST") {
      const payload = await readBody();
      return reply(201, issueBody({
        id: child,
        identifier: "CORE-13",
        title: payload.title,
        description: payload.description ?? null,
        type: payload.type ?? "Task",
        priority: payload.priority ?? "Medium",
        status_id: payload.status_id,
        status_name: payload.status_id === statusDoing ? "In Progress" : "Todo",
        parent_issue_id: payload.parent_issue_id ?? null,
      }));
    }
    if (path === `/api/v1/issues/${issue}` || path === `/api/v1/issues/${child}`) {
      if (request.method === "PATCH") {
        const payload = await readBody();
        const current = path.endsWith(child) ? state.childIssue : state.issue;
        const next = {
          ...current,
          ...payload,
          labels: Array.isArray(payload.labels)
            ? payload.labels.map(id => ({ id, name: "backend" }))
            : current.labels,
          status_name: payload.status_id === statusDoing ? "In Progress" : current.status_name,
        };
        if (path.endsWith(child)) state.childIssue = next;
        else state.issue = next;
        return reply(200, next);
      }
      return reply(200, path.endsWith(child) ? state.childIssue : state.issue);
    }
    if (path === `/api/v1/issues/${issue}/comments` || path === `/api/v1/issues/${child}/comments`) {
      if (request.method === "POST") {
        const payload = await readBody();
        return reply(201, {
          id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
          issue_id: path.includes(child) ? child : issue,
          author_name: "Bot",
          body: payload.body,
          created_at: date,
        });
      }
      const comment = { author_name: "Kai", created_at: date };
      return reply(200, [{ ...comment, body: "First comment" }, { ...comment, body: "New comment" }]);
    }
    if ((path === `/api/v1/issues/${issue}/links` || path === `/api/v1/issues/${child}/links`) && request.method === "POST") {
      await readBody();
      response.writeHead(201).end();
      return;
    }
    reply(404, {});
  });
  await new Promise(resolve => api.listen(0, "127.0.0.1", resolve));
  return { api, requests, bodies };
}

async function connectClient(origin, t, auth = { mode: "password" }) {
  const client = new Client({ name: "kanbrix-test", version: "1.0.0" });
  const env = {
    KANBRIX_URL: origin,
    ...(auth.workspace === null ? {} : { KANBRIX_WORKSPACE: auth.workspace ?? "engineering" }),
  };
  if (auth.mode === "token") {
    env.KANBRIX_TOKEN = "kbx_pat_test-token";
  } else {
    env.KANBRIX_EMAIL = "bot@example.test";
    env.KANBRIX_PASSWORD = "test-only";
  }
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL("../dist/server.js", import.meta.url))],
    env,
  });
  await client.connect(transport);
  t.after(() => client.close());
  return client;
}

test("reads one ticket over MCP stdio with exact workspace lookup", async t => {
  const state = {
    role: "Viewer",
    projectWorkspace: workspace,
    loginCount: 0,
    forceExpiredSession: false,
    lastSearch: undefined,
    issue: issueBody(),
    childIssue: issueBody({ id: child, identifier: "CORE-13", title: "Child" }),
  };
  const { api, requests } = await startApi(state);
  t.after(() => new Promise(resolve => api.close(resolve)));
  const origin = `http://127.0.0.1:${api.address().port}`;
  const canonical = `${origin}/issues/${issue}`;
  const legacy = `${origin}/kanban?project=${project}&issue=${issue}`;
  const client = await connectClient(origin, t);

  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(tool => tool.name), expectedTools);
  assert.equal(tools.find(tool => tool.name === "kanbrix_get_ticket").annotations.readOnlyHint, true);
  assert.equal(tools.find(tool => tool.name === "kanbrix_create_issue").annotations.readOnlyHint, false);

  function lookup(reference, commentLimit) {
    return client.callTool({ name: "kanbrix_get_ticket", arguments: { reference, commentLimit } });
  }

  const byKey = await lookup("core-12", 1);
  assert.equal(state.lastSearch, "CORE-12");
  assert.equal(byKey.structuredContent.issue.description, "Document rollback steps");
  assert.equal(byKey.structuredContent.url, canonical);
  assert.equal(byKey.structuredContent.total_comments, 2);
  assert.deepEqual(byKey.structuredContent.comments.map(comment => comment.body), ["New comment"]);
  for (const reference of [canonical, legacy, issue]) {
    const result = await lookup(reference, 0);
    assert.equal(result.structuredContent.issue.identifier, "CORE-12");
    assert.deepEqual(result.structuredContent.comments, []);
  }
  assert.equal(state.loginCount, 1);
  assert.equal(requests.filter(([, path]) => path.endsWith("/comments")).length, 1);

  let count = requests.length;
  assert.equal((await lookup(`https://other.example/issues/${issue}`)).isError, true);
  assert.equal((await lookup(origin + "/dashboard")).isError, true);
  assert.equal(requests.length, count);
  assert.equal((await lookup("CORE-1")).isError, true);
  assert.equal((await lookup("ffffffff-ffff-4fff-8fff-ffffffffffff")).isError, true);

  state.projectWorkspace = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  assert.equal((await lookup(canonical)).isError, true);
  assert.equal(requests.filter(([, path]) => path.endsWith("/comments")).length, 1);
  state.projectWorkspace = workspace;

  state.role = "Member";
  const asMember = await lookup(canonical, 0);
  assert.equal(asMember.structuredContent.issue.identifier, "CORE-12");

  state.forceExpiredSession = true;
  assert.equal((await lookup(canonical, 0)).structuredContent.issue.identifier, "CORE-12");
  assert.equal(state.loginCount, 2);
});

test("authenticates with KANBRIX_TOKEN without password login", async t => {
  const state = {
    role: "Viewer",
    projectWorkspace: workspace,
    loginCount: 0,
    forceExpiredSession: false,
    lastSearch: undefined,
    issue: issueBody(),
    childIssue: issueBody({ id: child, identifier: "CORE-13", title: "Child" }),
  };
  const { api, requests } = await startApi(state);
  t.after(() => new Promise(resolve => api.close(resolve)));
  const origin = `http://127.0.0.1:${api.address().port}`;
  const client = await connectClient(origin, t, { mode: "token" });

  const projects = await client.callTool({ name: "kanbrix_list_projects", arguments: {} });
  assert.equal(projects.structuredContent.projects[0].project_key, "CORE");
  assert.equal(state.loginCount, 0);
  assert.equal(requests.some(([, path]) => path.endsWith("/auth/login")), false);
  assert.ok(requests.some(([, path]) => path.endsWith("/workspaces")));
});

test("discovers projects and writes tickets with Member access", async t => {
  const state = {
    role: "Member",
    projectWorkspace: workspace,
    loginCount: 0,
    forceExpiredSession: false,
    lastSearch: undefined,
    issue: issueBody(),
    childIssue: issueBody({ id: child, identifier: "CORE-13", title: "Child", parent_issue_id: issue }),
  };
  const { api, requests, bodies } = await startApi(state);
  t.after(() => new Promise(resolve => api.close(resolve)));
  const origin = `http://127.0.0.1:${api.address().port}`;
  const client = await connectClient(origin, t);

  const projects = await client.callTool({ name: "kanbrix_list_projects", arguments: {} });
  assert.equal(projects.structuredContent.projects[0].project_key, "CORE");

  const details = await client.callTool({ name: "kanbrix_get_project", arguments: { project: "CORE" } });
  assert.deepEqual(details.structuredContent.statuses.map(status => status.name), ["Todo", "In Progress"]);

  const created = await client.callTool({
    name: "kanbrix_create_issue",
    arguments: {
      project: "CORE",
      title: "Document rollback steps",
      status: "Todo",
      type: "Task",
      parentIssue: "CORE-12",
      description: "Child of the seed ticket",
    },
  });
  assert.equal(created.structuredContent.identifier, "CORE-13");
  assert.equal(created.structuredContent.parent_issue_id, issue);
  assert.equal(created.structuredContent.url, `${origin}/issues/${child}`);
  assert.equal(bodies.at(-1).parent_issue_id, issue);
  assert.equal(bodies.at(-1).status_id, statusTodo);

  const updated = await client.callTool({
    name: "kanbrix_update_issue",
    arguments: { reference: "CORE-13", status: "In Progress" },
  });
  assert.equal(updated.structuredContent.status_name, "In Progress");
  assert.equal(updated.structuredContent.status_id, statusDoing);

  const commented = await client.callTool({
    name: "kanbrix_add_comment",
    arguments: { reference: "CORE-12", body: "Split into child tickets." },
  });
  assert.equal(commented.structuredContent.body, "Split into child tickets.");
  assert.equal(commented.structuredContent.issue_url, `${origin}/issues/${issue}`);

  const linked = await client.callTool({
    name: "kanbrix_link_issue",
    arguments: { reference: "CORE-12", targetIdentifier: "CORE-13", linkType: "relates_to" },
  });
  assert.equal(linked.structuredContent.target_identifier, "CORE-13");
  assert.equal(linked.structuredContent.link_type, "relates_to");

  assert.ok(requests.some(([method, path]) => method === "POST" && path.endsWith(`/projects/${project}/issues`)));
  assert.ok(requests.some(([method, path]) => method === "PATCH" && path.endsWith(`/issues/${child}`)));
  assert.ok(requests.some(([method, path]) => method === "POST" && path.endsWith(`/issues/${issue}/comments`)));
  assert.ok(requests.some(([method, path]) => method === "POST" && path.endsWith(`/issues/${issue}/links`)));
});

test("searches, lists issues and sprints, and summarizes reports read-only", async t => {
  const state = {
    role: "Viewer",
    projectWorkspace: workspace,
    loginCount: 0,
    forceExpiredSession: false,
    lastSearch: undefined,
    issue: issueBody(),
    childIssue: issueBody({ id: child, identifier: "CORE-13", title: "Child" }),
  };
  const { api, requests } = await startApi(state);
  t.after(() => new Promise(resolve => api.close(resolve)));
  const origin = `http://127.0.0.1:${api.address().port}`;
  const client = await connectClient(origin, t);

  const { tools } = await client.listTools();
  for (const name of ["kanbrix_search_issues", "kanbrix_list_issues", "kanbrix_list_sprints", "kanbrix_get_report"]) {
    const tool = tools.find(item => item.name === name);
    assert.equal(tool.annotations.readOnlyHint, true, name);
    assert.ok(tool.outputSchema, name);
  }

  const found = await client.callTool({ name: "kanbrix_search_issues", arguments: { query: "release", limit: 2 } });
  assert.equal(state.lastSearch, "release");
  assert.deepEqual(found.structuredContent.results.map(hit => hit.identifier), ["CORE-120", "CORE-12"]);
  assert.equal(found.structuredContent.results[0].url, `${origin}/issues/${issue}`);

  const listed = await client.callTool({
    name: "kanbrix_list_issues",
    arguments: { project: "CORE", status: "Todo", priority: "Medium", sprintId: sprint, openOnly: true, limit: 2, offset: 4 },
  });
  assert.deepEqual(state.lastIssueQuery, {
    limit: "3", offset: "4", status_id: statusTodo, priority: "Medium", sprint_id: sprint, open_only: "true",
  });
  assert.equal(listed.structuredContent.issues.length, 2);
  assert.equal(listed.structuredContent.has_more, true);
  assert.equal(listed.structuredContent.project.project_key, "CORE");
  assert.deepEqual(listed.structuredContent.issues[0].labels, ["release"]);
  assert.equal(listed.structuredContent.issues[0].description, undefined);
  const lastPage = await client.callTool({ name: "kanbrix_list_issues", arguments: { project: "CORE", limit: 5 } });
  assert.equal(lastPage.structuredContent.has_more, false);
  assert.equal(lastPage.structuredContent.issues.length, 3);
  assert.equal((await client.callTool({
    name: "kanbrix_list_issues", arguments: { project: "CORE", status: "Nope" },
  })).isError, true);

  const sprints = await client.callTool({ name: "kanbrix_list_sprints", arguments: { project: "CORE" } });
  assert.deepEqual(sprints.structuredContent.sprints.map(item => item.name), ["Sprint 2", "Sprint 1"]);
  const active = await client.callTool({ name: "kanbrix_list_sprints", arguments: { project: project, status: "active" } });
  assert.deepEqual(active.structuredContent.sprints.map(item => item.status), ["active"]);

  const report = await client.callTool({ name: "kanbrix_get_report", arguments: { project: "CORE", dayLimit: 2 } });
  assert.equal(state.lastReportSprint, null);
  assert.equal(report.structuredContent.sprint_id, null);
  assert.deepEqual(report.structuredContent.summary, {
    total_days: 3, first_day: "2026-11-24", last_day: "2026-11-26",
    latest: { backlog: 3, todo: 1, active: 2, review: 1, done: 3 },
    avg_lead_days: 5, avg_cycle_days: 2.5,
  });
  assert.deepEqual(report.structuredContent.days.map(day => day.day), ["2026-11-25", "2026-11-26"]);
  const scoped = await client.callTool({ name: "kanbrix_get_report", arguments: { project: "CORE", sprintId: sprint, dayLimit: 0 } });
  assert.equal(state.lastReportSprint, sprint);
  assert.deepEqual(scoped.structuredContent.days, []);

  assert.ok(requests.every(([method, path]) => method === "GET" || path.endsWith("/auth/login")));
});

test("blocks write tools for Viewer accounts", async t => {
  const state = {
    role: "Viewer",
    projectWorkspace: workspace,
    loginCount: 0,
    forceExpiredSession: false,
    lastSearch: undefined,
    issue: issueBody(),
    childIssue: issueBody({ id: child, identifier: "CORE-13", title: "Child" }),
  };
  const { api, requests } = await startApi(state);
  t.after(() => new Promise(resolve => api.close(resolve)));
  const origin = `http://127.0.0.1:${api.address().port}`;
  const client = await connectClient(origin, t);

  const created = await client.callTool({
    name: "kanbrix_create_issue",
    arguments: { project: "CORE", title: "Should fail", status: "Todo" },
  });
  assert.equal(created.isError, true);
  assert.match(created.content[0].text, /Member, Admin, or Owner/);
  assert.deepEqual(
    requests.filter(([method, path]) => method !== "GET" && !(method === "POST" && path.endsWith("/auth/login"))),
    [],
  );
});


test("supports optional KANBRIX_WORKSPACE, discovery tools, docs, and sprints", async t => {
  const state = {
    role: "Member",
    projectWorkspace: workspace,
    loginCount: 0,
    forceExpiredSession: false,
    issue: issueBody(),
    childIssue: issueBody({ id: child, identifier: "CORE-13", title: "Child" }),
  };
  const { api, bodies } = await startApi(state);
  t.after(() => new Promise(resolve => api.close(resolve)));
  const origin = `http://127.0.0.1:${api.address().port}`;
  const client = await connectClient(origin, t, { mode: "token", workspace: null });

  const workspaces = await client.callTool({ name: "kanbrix_list_workspaces", arguments: {} });
  assert.equal(workspaces.structuredContent.workspaces[0].slug, "engineering");

  const members = await client.callTool({ name: "kanbrix_list_members", arguments: {} });
  assert.equal(members.structuredContent.members[0].user_id, issue);

  const labels = await client.callTool({ name: "kanbrix_list_labels", arguments: {} });
  assert.equal(labels.structuredContent.labels[0].name, "backend");

  const docs = await client.callTool({ name: "kanbrix_list_docs", arguments: { project: "CORE" } });
  assert.equal(docs.structuredContent.docs[0].title, "Architecture");

  const createdDoc = await client.callTool({
    name: "kanbrix_create_doc",
    arguments: { project: "CORE", title: "Runbook", content: "# Steps" },
  });
  assert.equal(createdDoc.structuredContent.doc.title, "Runbook");

  const updatedDoc = await client.callTool({
    name: "kanbrix_update_doc",
    arguments: { project: "CORE", docId: child, content: "# Updated" },
  });
  assert.equal(updatedDoc.structuredContent.doc.content, "# Updated");

  const createdSprint = await client.callTool({
    name: "kanbrix_create_sprint",
    arguments: { project: "CORE", name: "Sprint 3", goal: "Release" },
  });
  assert.equal(createdSprint.structuredContent.sprint.status, "planned");

  const startedSprint = await client.callTool({
    name: "kanbrix_start_sprint",
    arguments: { sprintId: sprint },
  });
  assert.equal(startedSprint.structuredContent.sprint.status, "active");

  const completedSprint = await client.callTool({
    name: "kanbrix_complete_sprint",
    arguments: { sprintId: sprint },
  });
  assert.equal(completedSprint.structuredContent.sprint.status, "completed");

  const updatedIssue = await client.callTool({
    name: "kanbrix_update_issue",
    arguments: {
      reference: "CORE-12",
      assigneeId: issue,
      sprintId: sprint,
      storyPoints: 5,
      labelIds: [statusTodo],
    },
  });
  assert.equal(updatedIssue.isError, undefined);
  assert.equal(bodies.at(-1).assignee_id, issue);
  assert.equal(bodies.at(-1).sprint_id, sprint);
  assert.equal(bodies.at(-1).story_points, 5);
  assert.deepEqual(bodies.at(-1).labels, [statusTodo]);
});

test("blocks cross-workspace sprint mutations before calling start or complete", async t => {
  const foreignSprint = "77777777-7777-4777-8777-777777777777";
  const state = {
    role: "Member",
    projectWorkspace: workspace,
    loginCount: 0,
    forceExpiredSession: false,
    issue: issueBody(),
    childIssue: issueBody({ id: child, identifier: "CORE-13", title: "Child" }),
  };
  const { api, requests } = await startApi(state);
  t.after(() => new Promise(resolve => api.close(resolve)));
  const origin = `http://127.0.0.1:${api.address().port}`;
  const client = await connectClient(origin, t, { mode: "token" });

  const startResult = await client.callTool({
    name: "kanbrix_start_sprint",
    arguments: { sprintId: foreignSprint },
  });
  assert.equal(startResult.isError, true);
  assert.match(startResult.content[0].text, /Sprint not found in the configured workspace/);

  const completeResult = await client.callTool({
    name: "kanbrix_complete_sprint",
    arguments: { sprintId: foreignSprint },
  });
  assert.equal(completeResult.isError, true);
  assert.match(completeResult.content[0].text, /Sprint not found in the configured workspace/);

  assert.equal(
    requests.some(([method, path]) => method === "POST" && path.includes(`/sprints/${foreignSprint}`)),
    false,
  );
});

test("allows issue mutation output when API omits status_id", async t => {
  const state = {
    role: "Member",
    projectWorkspace: workspace,
    loginCount: 0,
    forceExpiredSession: false,
    issue: issueBody({ status_id: undefined }),
    childIssue: issueBody({ id: child, identifier: "CORE-13", title: "Child", status_id: undefined }),
  };
  const { api } = await startApi(state);
  t.after(() => new Promise(resolve => api.close(resolve)));
  const origin = `http://127.0.0.1:${api.address().port}`;
  const client = await connectClient(origin, t, { mode: "token" });

  const updated = await client.callTool({
    name: "kanbrix_update_issue",
    arguments: { reference: "CORE-12", title: "Updated without status_id" },
  });
  assert.equal(updated.isError, undefined);
  assert.equal(updated.structuredContent.title, "Updated without status_id");
  assert.equal(updated.structuredContent.status_id, undefined);
});

test("exposes MCP resources and workflow prompts", async t => {
  const state = {
    role: "Member",
    projectWorkspace: workspace,
    loginCount: 0,
    forceExpiredSession: false,
    issue: issueBody(),
    childIssue: issueBody({ id: child, identifier: "CORE-13", title: "Child" }),
  };
  const { api } = await startApi(state);
  t.after(() => new Promise(resolve => api.close(resolve)));
  const origin = `http://127.0.0.1:${api.address().port}`;
  const client = await connectClient(origin, t, { mode: "token" });

  const { resources } = await client.listResources();
  assert.deepEqual(
    resources.map(r => r.uri).sort(),
    ["kanbrix://projects", "kanbrix://workspaces"],
  );

  const { resourceTemplates } = await client.listResourceTemplates();
  assert.deepEqual(
    resourceTemplates.map(r => r.uriTemplate).sort(),
    [
      "kanbrix://projects/{project}/docs",
      "kanbrix://projects/{project}/sprints",
      "kanbrix://tickets/{reference}",
    ],
  );

  const workspacesRes = await client.readResource({ uri: "kanbrix://workspaces" });
  assert.equal(workspacesRes.contents[0].mimeType, "application/json");
  assert.match(workspacesRes.contents[0].text, /"slug": "engineering"/);

  const docsRes = await client.readResource({ uri: "kanbrix://projects/CORE/docs" });
  assert.equal(docsRes.contents[0].mimeType, "text/markdown");
  assert.match(docsRes.contents[0].text, /# Core \(CORE\) Docs/);

  const ticketRes = await client.readResource({ uri: "kanbrix://tickets/CORE-12" });
  assert.equal(ticketRes.contents[0].mimeType, "application/json");
  assert.match(ticketRes.contents[0].text, /"identifier": "CORE-12"/);

  const { prompts } = await client.listPrompts();
  assert.deepEqual(
    prompts.map(p => p.name).sort(),
    ["break_down_epic", "draft_release_notes", "triage_backlog"],
  );

  const triage = await client.getPrompt({ name: "triage_backlog", arguments: { project: "CORE" } });
  assert.equal(triage.messages.length, 1);
  assert.match(triage.messages[0].content.text, /CORE-12/);

  const breakdown = await client.getPrompt({ name: "break_down_epic", arguments: { reference: "CORE-12" } });
  assert.match(breakdown.messages[0].content.text, /Improve release workflow/);

  const releaseNotes = await client.getPrompt({ name: "draft_release_notes", arguments: { project: "CORE" } });
  assert.match(releaseNotes.messages[0].content.text, /Features, Bug Fixes, and Improvements/);
});
