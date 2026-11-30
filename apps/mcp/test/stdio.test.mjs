import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

test("reads one ticket over MCP stdio with exact workspace lookup and Viewer access", async t => {
  const workspace = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const project = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const issue = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const date = "2026-11-25T12:00:00Z";
  let role = "Viewer";
  let projectWorkspace = workspace;
  let loginCount = 0;
  let forceExpiredSession = false;
  let lastSearch;
  const requests = [];

  const api = createServer(async (request, response) => {
    const url = new URL(request.url, "http://localhost");
    const path = url.pathname;
    requests.push([request.method, path]);
    function reply(status, body) {
      response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
    }
    if (path === "/api/v1/auth/login") {
      for await (const _chunk of request) { /* drain the sign-in request */ }
      loginCount++;
      response.setHeader("Set-Cookie", `rusttrack_session=session-${loginCount}; HttpOnly; Path=/`);
      return reply(200, {});
    }
    if (forceExpiredSession || request.headers.authorization !== `Bearer session-${loginCount}`) {
      forceExpiredSession = false;
      return reply(401, {});
    }
    if (path === "/api/v1/workspaces") return reply(200, [{ id: workspace, slug: "engineering", role }]);
    if (path === `/api/v1/workspaces/${workspace}/search`) {
      lastSearch = url.searchParams.get("q");
      return reply(200, [{ id: issue, identifier: "CORE-120" }, { id: issue, identifier: "CORE-12" }]);
    }
    if (path === `/api/v1/issues/${issue}`) {
      return reply(200, {
        id: issue, project_id: project, identifier: "CORE-12", title: "Improve release workflow",
        description: "Document rollback steps", type: "Task", priority: "Medium", status_name: "Todo",
        reporter_name: "Ada", created_at: date, updated_at: date, labels: [{ name: "release" }],
      });
    }
    if (path === `/api/v1/projects/${project}`) return reply(200, { workspace_id: projectWorkspace });
    if (path === `/api/v1/issues/${issue}/comments`) {
      const comment = { author_name: "Kai", created_at: date };
      return reply(200, [{ ...comment, body: "First comment" }, { ...comment, body: "New comment" }]);
    }
    reply(404, {});
  });
  await new Promise(resolve => api.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => api.close(resolve)));
  const origin = `http://127.0.0.1:${api.address().port}`;
  const canonical = `${origin}/issues/${issue}`;
  const legacy = `${origin}/kanban?project=${project}&issue=${issue}`;

  const client = new Client({ name: "kanbrix-test", version: "1.0.0" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL("../dist/server.js", import.meta.url))],
    env: {
      KANBRIX_URL: origin,
      KANBRIX_WORKSPACE: "engineering",
      KANBRIX_EMAIL: "viewer@example.test",
      KANBRIX_PASSWORD: "test-only",
    },
  });
  await client.connect(transport);
  t.after(() => client.close());

  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(tool => tool.name), ["kanbrix_get_ticket"]);
  assert.equal(tools[0].annotations.readOnlyHint, true);
  function lookup(reference, commentLimit) {
    return client.callTool({ name: "kanbrix_get_ticket", arguments: { reference, commentLimit } });
  }

  const byKey = await lookup("core-12", 1);
  assert.equal(lastSearch, "CORE-12");
  assert.equal(byKey.structuredContent.issue.description, "Document rollback steps");
  assert.equal(byKey.structuredContent.url, canonical);
  assert.equal(byKey.structuredContent.total_comments, 2);
  assert.deepEqual(byKey.structuredContent.comments.map(comment => comment.body), ["New comment"]);
  for (const reference of [canonical, legacy, issue]) {
    const result = await lookup(reference, 0);
    assert.equal(result.structuredContent.issue.identifier, "CORE-12");
    assert.deepEqual(result.structuredContent.comments, []);
  }
  assert.equal(loginCount, 1);
  assert.equal(requests.filter(([, path]) => path.endsWith("/comments")).length, 1);

  let count = requests.length;
  assert.equal((await lookup(`https://other.example/issues/${issue}`)).isError, true);
  assert.equal((await lookup(origin + "/dashboard")).isError, true);
  assert.equal(requests.length, count);
  assert.equal((await lookup("CORE-1")).isError, true);
  assert.equal((await lookup("dddddddd-dddd-4ddd-8ddd-dddddddddddd")).isError, true);

  projectWorkspace = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  assert.equal((await lookup(canonical)).isError, true);
  assert.equal(requests.filter(([, path]) => path.endsWith("/comments")).length, 1);
  projectWorkspace = workspace;
  count = requests.length;
  role = "Member";
  assert.equal((await lookup(canonical)).isError, true);
  assert.deepEqual(requests.slice(count), [["GET", "/api/v1/workspaces"]]);

  role = "Viewer";
  forceExpiredSession = true;
  assert.equal((await lookup(canonical)).structuredContent.issue.identifier, "CORE-12");
  assert.equal(loginCount, 2);
  assert.ok(requests.every(([method, path]) => method === "GET" || (method === "POST" && path.endsWith("/auth/login"))));
});
