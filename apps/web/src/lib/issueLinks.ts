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

export function isSafeReturnPath(value: unknown): value is string {
  return typeof value === "string" && value.startsWith("/") && !value.startsWith("//");
}

export function issueReturnPath(state: unknown, search = "") {
  const returnTo = new URLSearchParams(search).get("return_to");
  if (isSafeReturnPath(returnTo)) {
    return returnTo;
  }
  if (state && typeof state === "object" && "returnTo" in state && isSafeReturnPath(state.returnTo)) {
    return state.returnTo;
  }
  if (state && typeof state === "object" && "issueId" in state &&
      isUuid(state.issueId)) {
    return issuePath(state.issueId);
  }
  return "/dashboard";
}
