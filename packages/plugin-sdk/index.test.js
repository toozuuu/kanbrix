import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { extensions, inspect } from "./index.js";
const catalog = ["release-health", "local-notify"].map(id =>
  JSON.parse(readFileSync(new URL(`./examples/${id}.json`, import.meta.url), "utf8")));

test("offline review rejects expanded permissions, executable fields and unknown versions", () => {
  for (const entry of catalog) {
    assert.deepEqual(inspect(JSON.stringify(entry), catalog), entry);
    for (const change of [{ permissions: ["issues.read"] }, { script: "run" }, { api: 2 }]) {
      assert.throws(() => inspect(JSON.stringify({ ...entry, ...change }), catalog));
    }
  }
});
test("install leaves activation to an explicit command", async () => {
  const calls = [];
  const client = extensions("test", async (path, init) => {
    assert.equal(path, "/api/v1/workspaces/test/extensions");
    if (init.method === "GET") return { catalog };
    calls.push(JSON.parse(init.body));
    return true;
  });
  await client.install(JSON.stringify(catalog[0]));
  assert.deepEqual(calls.map(c => c.action), ["install"]);
  await client.change("release-health", "enable");
  await client.releaseHealth();
  await client.change("release-health", "disable");
  assert.deepEqual(calls.map(c => c.action), ["install", "enable", "run", "disable"]);
});
