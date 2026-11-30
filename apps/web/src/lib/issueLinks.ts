const uuidPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function issuePath(id: string) {
  return "/issues/" + id;
}

export function issueIdFromLink(pathname: string, search: string): string | null {
  const id = /^\/issues\/([^/]+)\/?$/.exec(pathname)?.[1] ??
    (/^\/kanban\/?$/.test(pathname) ? new URLSearchParams(search).get("issue") : null);
  return id && uuidPattern.test(id) ? id.toLowerCase() : null;
}

export function issueReturnPath(state: unknown) {
  if (state && typeof state === "object" && "issueId" in state &&
      typeof state.issueId === "string" && uuidPattern.test(state.issueId)) {
    return issuePath(state.issueId);
  }
  return "/dashboard";
}
