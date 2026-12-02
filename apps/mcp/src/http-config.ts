import { z } from "zod";

const emptyToUndefined = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

const httpsUrl = z.url({ protocol: /^https$/ }).refine(value => {
  const url = new URL(value);
  return !url.username && !url.password && !url.search && !url.hash;
});

const httpEnvSchema = z.object({
  KANBRIX_URL: httpsUrl.refine(value => new URL(value).pathname === "/"),
  KANBRIX_WORKSPACE: z.preprocess(emptyToUndefined, z.string().trim().min(1).optional()),
  KANBRIX_MCP_URL: httpsUrl.refine(value => new URL(value).pathname === "/mcp"),
  KANBRIX_OAUTH_ISSUER: z.preprocess(emptyToUndefined, httpsUrl.optional()),
  KANBRIX_OAUTH_JWKS_URL: z.preprocess(emptyToUndefined, httpsUrl.optional()),
  KANBRIX_OAUTH_BINDINGS_FILE: z.preprocess(emptyToUndefined, z.string().trim().min(1).optional()),
  KANBRIX_OAUTH_NATIVE: z.preprocess(emptyToUndefined, z.enum(["true", "false"]).optional()),
  KANBRIX_MCP_ALLOW_PAT: z.preprocess(emptyToUndefined, z.enum(["true", "false"]).optional()),
  KANBRIX_MCP_PORT: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(65535).default(8081)),
  KANBRIX_MCP_ALLOWED_ORIGINS: z.preprocess(emptyToUndefined, z.string().optional()),
});

export type ParsedHttpConfig = {
  kanbrixUrl: string;
  workspace?: string;
  mcpUrl: string;
  oauthIssuer?: string;
  oauthJwksUrl?: string;
  oauthBindingsFile?: string;
  nativeOAuth: boolean;
  allowDirectPat: boolean;
  hasOAuth: boolean;
  port: number;
  allowedOrigins: string[];
};

export type HttpConfigResult =
  | { ok: true; data: ParsedHttpConfig }
  | { ok: false; error: string };

export function parseHttpConfig(env: NodeJS.ProcessEnv): HttpConfigResult {
  const parsed = httpEnvSchema.safeParse(env);
  if (!parsed.success) {
    const fields = parsed.error.issues.map(issue => issue.path.join(".")).join(", ");
    return { ok: false, error: `Invalid MCP OAuth environment settings: ${fields}` };
  }

  const settings = parsed.data;
  const nativeOAuth = settings.KANBRIX_OAUTH_NATIVE === "true";
  const allowDirectPat = settings.KANBRIX_MCP_ALLOW_PAT === "true";
  const oauthValues = [
    settings.KANBRIX_OAUTH_ISSUER,
    settings.KANBRIX_OAUTH_JWKS_URL,
    settings.KANBRIX_OAUTH_BINDINGS_FILE,
  ];
  const oauthSetCount = oauthValues.filter(Boolean).length;
  if (oauthSetCount > 0 && oauthSetCount < 3) {
    return {
      ok: false,
      error: "Partial OAuth configuration detected. Set all of KANBRIX_OAUTH_ISSUER, KANBRIX_OAUTH_JWKS_URL, and KANBRIX_OAUTH_BINDINGS_FILE, or leave all three unset.",
    };
  }

  const hasOAuth = oauthSetCount === 3;
  if (!hasOAuth && !nativeOAuth && !allowDirectPat) {
    return {
      ok: false,
      error: "Set KANBRIX_OAUTH_NATIVE=true, configure external OAuth (KANBRIX_OAUTH_ISSUER, KANBRIX_OAUTH_JWKS_URL, KANBRIX_OAUTH_BINDINGS_FILE), or set KANBRIX_MCP_ALLOW_PAT=true.",
    };
  }

  const allowedOrigins = (settings.KANBRIX_MCP_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map(value => value.trim())
    .filter(Boolean);

  return {
    ok: true,
    data: {
      kanbrixUrl: settings.KANBRIX_URL,
      workspace: settings.KANBRIX_WORKSPACE,
      mcpUrl: settings.KANBRIX_MCP_URL,
      oauthIssuer: settings.KANBRIX_OAUTH_ISSUER,
      oauthJwksUrl: settings.KANBRIX_OAUTH_JWKS_URL,
      oauthBindingsFile: settings.KANBRIX_OAUTH_BINDINGS_FILE,
      nativeOAuth,
      allowDirectPat,
      hasOAuth,
      port: settings.KANBRIX_MCP_PORT,
      allowedOrigins,
    },
  };
}
