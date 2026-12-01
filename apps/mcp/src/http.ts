import { readFileSync } from "node:fs";
import { z } from "zod";
import { createOAuthMcpServer } from "./oauth.js";

const httpsUrl = z.url({ protocol: /^https$/ }).refine(value => {
  const url = new URL(value);
  return !url.username && !url.password && !url.search && !url.hash;
});

const config = z.object({
  KANBRIX_URL: httpsUrl.refine(value => new URL(value).pathname === "/"),
  KANBRIX_WORKSPACE: z.string().trim().min(1).optional(),
  KANBRIX_MCP_URL: httpsUrl.refine(value => new URL(value).pathname === "/mcp"),
  KANBRIX_OAUTH_ISSUER: httpsUrl.optional(),
  KANBRIX_OAUTH_JWKS_URL: httpsUrl.optional(),
  KANBRIX_OAUTH_BINDINGS_FILE: z.string().min(1).optional(),
  KANBRIX_MCP_ALLOW_PAT: z.enum(["true", "false"]).optional(),
  KANBRIX_MCP_PORT: z.coerce.number().int().min(1).max(65535).default(8081),
  KANBRIX_MCP_ALLOWED_ORIGINS: z.string().optional(),
}).safeParse(process.env);

if (!config.success) {
  const fields = config.error.issues.map(issue => issue.path.join(".")).join(", ");
  console.error(`Invalid MCP OAuth environment settings: ${fields}`);
  process.exit(1);
}

const settings = config.data;
const allowDirectPat = settings.KANBRIX_MCP_ALLOW_PAT === "true";
const hasOAuth = Boolean(settings.KANBRIX_OAUTH_ISSUER && settings.KANBRIX_OAUTH_JWKS_URL && settings.KANBRIX_OAUTH_BINDINGS_FILE);
if (!hasOAuth && !allowDirectPat) {
  console.error("Set KANBRIX_OAUTH_ISSUER, KANBRIX_OAUTH_JWKS_URL, and KANBRIX_OAUTH_BINDINGS_FILE, or set KANBRIX_MCP_ALLOW_PAT=true.");
  process.exit(1);
}

const accountFile = z.array(z.object({
  subject: z.string().min(1),
  token: z.string().regex(/^kbx_pat_[0-9a-f]{64}$/),
})).min(1);

try {
  let accounts: Map<string, string> | undefined;
  if (hasOAuth) {
    const entries = accountFile.parse(JSON.parse(readFileSync(settings.KANBRIX_OAUTH_BINDINGS_FILE!, "utf8")));
    accounts = new Map(entries.map(({ subject, token }) => [subject, token]));
    if (accounts.size !== entries.length || new Set(accounts.values()).size !== entries.length) {
      throw new Error("Duplicate OAuth subjects or Kanbrix access tokens");
    }
  }
  const allowedOrigins = (settings.KANBRIX_MCP_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map(value => value.trim())
    .filter(Boolean);
  const server = createOAuthMcpServer({
    resource: new URL(settings.KANBRIX_MCP_URL),
    issuer: settings.KANBRIX_OAUTH_ISSUER,
    jwks: settings.KANBRIX_OAUTH_JWKS_URL ? new URL(settings.KANBRIX_OAUTH_JWKS_URL) : undefined,
    kanbrixUrl: settings.KANBRIX_URL,
    workspace: settings.KANBRIX_WORKSPACE,
    accounts,
    allowDirectPat,
    allowedOrigins,
  });
  server.on("error", () => {
    console.error("Could not start the OAuth MCP server. Check the configured port.");
    process.exitCode = 1;
  });
  server.listen(settings.KANBRIX_MCP_PORT, "0.0.0.0", () => {
    console.log("Kanbrix OAuth MCP is listening.");
  });
} catch {
  console.error("Could not load unique OAuth subject and Kanbrix access token bindings.");
  process.exitCode = 1;
}
