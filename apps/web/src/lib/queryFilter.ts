import type { Issue } from "../types";

export type QueryTokenKey =
  | "assignee"
  | "priority"
  | "type"
  | "status"
  | "label"
  | "updated";

export interface QueryToken {
  key: QueryTokenKey;
  value: string;
  negated: boolean;
  raw: string;
}

export interface ParsedQuery {
  tokens: QueryToken[];
  freeText: string;
  hasStructuredTokens: boolean;
}

const SUPPORTED_KEYS = new Set<QueryTokenKey>([
  "assignee",
  "priority",
  "type",
  "status",
  "label",
  "updated",
]);

const TOKEN_RE = /(-?)([a-zA-Z]+):(?:"([^"]+)"|'([^']+)'|(\S+))/g;

export function parseIssueQuery(input: string): ParsedQuery {
  const tokens: QueryToken[] = [];
  const freeParts: string[] = [];

  let lastIndex = 0;
  TOKEN_RE.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = TOKEN_RE.exec(input)) !== null) {
    const [raw, dashPrefix, rawKey, doubleQuoted, singleQuoted, bare] = match;
    const key = rawKey.toLowerCase() as QueryTokenKey;

    if (match.index > lastIndex) {
      freeParts.push(input.slice(lastIndex, match.index));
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

    lastIndex = match.index + raw.length;
  }

  if (lastIndex < input.length) {
    freeParts.push(input.slice(lastIndex));
  }

  const freeText = freeParts.join(" ").replace(/\s+/g, " ").trim();
  return {
    tokens,
    freeText,
    hasStructuredTokens: tokens.length > 0,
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
  const m = /^([<>])?(\d+(?:\.\d+)?)([mhdw])$/i.exec(expr.trim());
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

function matchesToken(
  issue: Issue,
  token: QueryToken,
  currentUserId?: string,
  now = Date.now(),
): boolean {
  const val = token.value.toLowerCase();
  let matched = false;

  switch (token.key) {
    case "assignee": {
      if (val === "me") {
        matched = Boolean(currentUserId && issue.assignee_id === currentUserId);
      } else if (val === "unassigned" || val === "none") {
        matched = !issue.assignee_id;
      } else {
        const name = (issue.assignee_name ?? "").toLowerCase();
        const id = (issue.assignee_id ?? "").toLowerCase();
        matched = name.includes(val) || id === val;
      }
      break;
    }
    case "priority": {
      matched = (issue.priority ?? "").toLowerCase() === val;
      break;
    }
    case "type": {
      matched = (issue.type ?? "").toLowerCase() === val;
      break;
    }
    case "status": {
      const statusName = (issue.status_name ?? "").toLowerCase();
      const statusCategory = (issue.status_category ?? "").toLowerCase();
      matched =
        statusName === val ||
        statusCategory === val ||
        statusName.replace(/\s+/g, "_") === val ||
        statusName.replace(/\s+/g, "-") === val;
      break;
    }
    case "label": {
      matched = (issue.labels ?? []).some(
        (label) => label.name.toLowerCase() === val || label.name.toLowerCase().includes(val),
      );
      break;
    }
    case "updated": {
      const parsedDuration = parseDurationMs(token.value);
      if (!parsedDuration) {
        matched = true;
      } else {
        const updatedTime = Date.parse(issue.updated_at);
        if (Number.isNaN(updatedTime)) {
          matched = false;
        } else {
          const cutoff = now - parsedDuration.ms;
          matched = parsedDuration.comparator === ">" ? updatedTime >= cutoff : updatedTime < cutoff;
        }
      }
      break;
    }
  }

  return token.negated ? !matched : matched;
}

export function matchesIssueQuery(
  issue: Issue,
  parsed: ParsedQuery,
  options: { currentUserId?: string; now?: number } = {},
): boolean {
  const { currentUserId, now = Date.now() } = options;

  for (const token of parsed.tokens) {
    if (!matchesToken(issue, token, currentUserId, now)) {
      return false;
    }
  }

  if (parsed.freeText) {
    const needle = parsed.freeText.toLowerCase();
    const haystack = [issue.identifier, issue.title, issue.description ?? ""]
      .join(" ")
      .toLowerCase();
    if (!haystack.includes(needle)) {
      return false;
    }
  }

  return true;
}
