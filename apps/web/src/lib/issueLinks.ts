const uuidPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}

export function issuePath(id: string, commentId?: string) {
  return "/issues/" + id + (commentId ? `?comment=${commentId}` : "");
}

export function issueIdFromLink(pathname: string, search: string): string | null {
  const id = /^\/issues\/([^/]+)\/?$/.exec(pathname)?.[1] ??
    (/^\/kanban\/?$/.test(pathname) ? new URLSearchParams(search).get("issue") : null);
  return isUuid(id) ? id.toLowerCase() : null;
}

export function issueReturnPath(state: unknown) {
  if (state && typeof state === "object" && "issueId" in state &&
      isUuid(state.issueId)) {
    return issuePath(state.issueId);
  }
  return "/dashboard";
}
