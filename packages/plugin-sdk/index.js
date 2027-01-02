// Only known declarative manifests are accepted. Never evaluate package code.
export function inspect(raw, catalog) {
  if (typeof raw !== "string" || raw.length > 4096) throw Error("Invalid manifest size");
  const m = JSON.parse(raw);
  if (!m || typeof m !== "object" || Object.keys(m).sort().join() !== "api,id,kind,permissions,version"
      || m.api !== 1 || !Array.isArray(m.permissions)) throw Error("Unknown package format");
  const allowed = catalog.find(entry => entry.api === m.api && entry.id === m.id &&
    entry.kind === m.kind && entry.version === m.version &&
    JSON.stringify(entry.permissions) === JSON.stringify(m.permissions));
  if (!allowed) throw Error("Package or requested capability is not in this server's catalog");
  return Object.freeze({ ...allowed, permissions: Object.freeze([...allowed.permissions]) });
}

export function extensions(workspace, transport) {
  if (!workspace || !/^[a-zA-Z0-9_-]+$/.test(workspace)) throw Error("Invalid workspace");
  const path = `/api/v1/workspaces/${workspace}/extensions`;
  const send = body => transport(path, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });
  const list = () => transport(path, { method: "GET" });
  return {
    list,
    async install(raw) {
      const manifest = inspect(raw, (await list()).catalog);
      return send({ action: "install", slug: manifest.id, manifest });
    },
    change(slug, action) {
      if (!["enable", "disable", "rollback", "uninstall"].includes(action)) throw Error("Unknown lifecycle action");
      return send({ slug, action });
    },
    releaseHealth() { return send({ slug: "release-health", action: "run" }); },
    notify(message, operationId) {
      if (typeof message !== "string" || !message.trim() || message.length > 500 || !operationId) throw Error("Supply a message and operation UUID");
      return send({ slug: "local-notify", action: "run", message, operation_id: operationId });
    }
  };
}
