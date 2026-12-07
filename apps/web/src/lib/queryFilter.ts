import type { Issue } from "../types";

export type QueryTokenKey =
  | "assignee"
  | "priority"
  | "type"
  | "status"
  | "label"
  | "updated"
  | "created"
  | "points"
  | "resolution";

export interface QueryToken {
  key: QueryTokenKey;
  value: string;
  negated: boolean;
  raw: string;
}

export interface ParsedClause {
  tokens: QueryToken[];
  freeText: string;
}

export interface ParsedQuery {
  tokens: QueryToken[];
  freeText: string;
  hasStructuredTokens: boolean;
  clauses?: ParsedClause[];
}

const SUPPORTED_KEYS = new Set<QueryTokenKey>([
  "assignee",
  "priority",
  "type",
  "status",
  "label",
  "updated",
  "created",
  "points",
  "resolution",
]);

const TOKEN_RE = /(-?)([a-zA-Z]+):(?:"([^"]+)"|'([^']+)'|(\S+))/g;

function parseClause(input: string): ParsedClause {
  const tokens: QueryToken[] = [];
  const freeParts: string[] = [];

  let lastIndex = 0;
  TOKEN_RE.lastIndex = 0;

  for (const match of input.matchAll(TOKEN_RE)) {
    const [raw, dashPrefix, rawKey, doubleQuoted, singleQuoted, bare] = match;
    const key = rawKey.toLowerCase() as QueryTokenKey;
    const matchIndex = match.index ?? 0;

    if (matchIndex > lastIndex) {
      freeParts.push(input.slice(lastIndex, matchIndex));
    }

    if (SUPPORTED_KEYS.has(key)) {
      let value = (doubleQuoted ?? singleQuoted ?? bare ?? "").trim();
      let negated = dashPrefix === "-";
      if (value.startsWith("!")) {
        negated = !negated;
        value = value.slice(1);
      }
      if (value) {
        tokens.push({ key, value, negated, raw });
      }
    } else {
      freeParts.push(raw);
    }

    lastIndex = matchIndex + raw.length;
  }

  if (lastIndex < input.length) {
    freeParts.push(input.slice(lastIndex));
  }

  const freeText = freeParts.join(" ").replace(/\s+/g, " ").trim();
  return { tokens, freeText };
}

export function parseIssueQuery(input: string): ParsedQuery {
  const rawClauses = input.split(/\s+OR\s+/);
  if (rawClauses.length > 1) {
    const clauses = rawClauses.map(parseClause).filter((c) => c.tokens.length > 0 || c.freeText.length > 0);
    const allTokens = clauses.flatMap((c) => c.tokens);
    const freeText = clauses.map((c) => c.freeText).filter(Boolean).join(" ").trim();
    return {
      tokens: allTokens,
      freeText,
      hasStructuredTokens: allTokens.length > 0,
      clauses,
    };
  }

  const single = parseClause(input);
  return {
    tokens: single.tokens,
    freeText: single.freeText,
    hasStructuredTokens: single.tokens.length > 0,
    clauses: [single],
  };
}

export function removeQueryToken(input: string, rawToken: string): string {
  const index = input.indexOf(rawToken);
  if (index === -1) return input;
  const before = input.slice(0, index);
  const after = input.slice(index + rawToken.length);
  return `${before} ${after}`.replace(/\s+/g, " ").trim();
}

function parseDurationMs(expr: string): { comparator: ">" | "<"; ms: number } | null {
  const normalized = expr.trim().replace(/^-/, ">");
  const m = /^([<>])?(\d+(?:\.\d+)?)([mhdw])$/i.exec(normalized);
  if (!m) return null;
  const comparator = (m[1] as ">" | "<" | undefined) ?? ">";
  const amount = Number(m[2]);
  if (!Number.isFinite(amount) || amount < 0) return null;
  const unit = m[3].toLowerCase();
  const multipliers: Record<string, number> = {
    m: 60_000,
    h: 3_600_000,
    d: 86_400_000,
    w: 7 * 86_400_000,
  };
  return { comparator, ms: amount * multipliers[unit] };
}

function matchesNumericComparison(actual: number | null | undefined, expr: string): boolean {
  const trimmed = expr.trim().toLowerCase();
  if (trimmed === "none" || trimmed === "empty" || trimmed === "null") {
    return actual == null;
  }
  const m = /^(>=|<=|>|<|=)?(\d+(?:\.\d+)?)$/.exec(trimmed);
  if (!m || actual == null) return false;
  const op = m[1] ?? "=";
  const target = Number(m[2]);
  switch (op) {
    case ">=":
      return actual >= target;
    case "<=":
      return actual <= target;
    case ">":
      return actual > target;
    case "<":
      return actual < target;
    default:
      return actual === target;
  }
}

function matchesSingleValue(
  issue: Issue,
  key: QueryTokenKey,
  rawValue: string,
  currentUserId?: string,
  now = Date.now(),
): boolean {
  const val = rawValue.toLowerCase();

  switch (key) {
    case "assignee": {
      const assignees = issue.assignees?.length
        ? issue.assignees
        : issue.assignee_id
          ? [{ user_id: issue.assignee_id, name: issue.assignee_name ?? "" }]
          : [];
      if (val === "me") {
        return Boolean(currentUserId && assignees.some((a) => a.user_id === currentUserId));
      }
      if (val === "unassigned" || val === "none") {
        return assignees.length === 0;
      }
      return assignees.some(
        (a) => a.name.toLowerCase().includes(val) || a.user_id.toLowerCase() === val,
      );
    }
    case "priority":
      return (issue.priority ?? "").toLowerCase() === val;
    case "type":
      return (issue.type ?? "").toLowerCase() === val;
    case "status": {
      const statusName = (issue.status_name ?? "").toLowerCase();
      const statusCategory = (issue.status_category ?? "").toLowerCase();
      return (
        statusName === val ||
        statusCategory === val ||
        statusName.replace(/\s+/g, "_") === val ||
        statusName.replace(/\s+/g, "-") === val
      );
    }
    case "label":
      return (issue.labels ?? []).some(
        (label) => label.name.toLowerCase() === val || label.name.toLowerCase().includes(val),
      );
    case "resolution": {
      if (val === "unresolved" || val === "none" || val === "empty") {
        return !issue.resolution;
      }
      return (issue.resolution ?? "").toLowerCase() === val;
    }
    case "points":
      return matchesNumericComparison(issue.story_points, rawValue);
    case "updated":
    case "created": {
      const parsedDuration = parseDurationMs(rawValue);
      if (!parsedDuration) return true;
      const timestamp = Date.parse(key === "updated" ? issue.updated_at : issue.created_at);
      if (Number.isNaN(timestamp)) return false;
      const cutoff = now - parsedDuration.ms;
      return parsedDuration.comparator === ">" ? timestamp >= cutoff : timestamp < cutoff;
    }
  }
}

function matchesToken(
  issue: Issue,
  token: QueryToken,
  currentUserId?: string,
  now = Date.now(),
): boolean {
  const values = token.value.split(",").map((v) => v.trim()).filter(Boolean);
  const matched = values.some((v) => matchesSingleValue(issue, token.key, v, currentUserId, now));
  return token.negated ? !matched : matched;
}

function matchesClause(
  issue: Issue,
  clause: ParsedClause,
  currentUserId?: string,
  now = Date.now(),
): boolean {
  for (const token of clause.tokens) {
    if (!matchesToken(issue, token, currentUserId, now)) {
      return false;
    }
  }

  if (clause.freeText) {
    const needle = clause.freeText.toLowerCase();
    const haystack = [issue.identifier, issue.title, issue.description ?? ""]
      .join(" ")
      .toLowerCase();
    if (!haystack.includes(needle)) {
      return false;
    }
  }

  return true;
}

export function matchesIssueQuery(
  issue: Issue,
  parsed: ParsedQuery,
  options: { currentUserId?: string; now?: number } = {},
): boolean {
  const { currentUserId, now = Date.now() } = options;
  const clauses = parsed.clauses && parsed.clauses.length > 0
    ? parsed.clauses
    : [{ tokens: parsed.tokens, freeText: parsed.freeText }];

  return clauses.some((clause) => matchesClause(issue, clause, currentUserId, now));
}
