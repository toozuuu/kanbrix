import { readFileSync } from "node:fs";
import { z } from "zod";
import { parseHttpConfig } from "./http-config.js";
import { createOAuthMcpServer } from "./oauth.js";

const config = parseHttpConfig(process.env);
if (!config.ok) {
  console.error(config.error);
  process.exit(1);
}

const settings = config.data;

const accountFile = z.array(z.object({
  subject: z.string().min(1),
  token: z.string().regex(/^kbx_pat_[0-9a-f]{64}$/),
})).min(1);

let accounts: Map<string, string> | undefined;
if (settings.hasOAuth) {
  try {
    const entries = accountFile.parse(JSON.parse(readFileSync(settings.oauthBindingsFile!, "utf8")));
    accounts = new Map(entries.map(({ subject, token }) => [subject, token]));
    if (accounts.size !== entries.length || new Set(accounts.values()).size !== entries.length) {
      throw new Error("Duplicate OAuth subjects or Kanbrix access tokens");
    }
  } catch {
    console.error("Could not load unique OAuth subject and Kanbrix access token bindings.");
    process.exit(1);
  }
}

try {
  const server = createOAuthMcpServer({
    resource: new URL(settings.mcpUrl),
    issuer: settings.oauthIssuer,
    jwks: settings.oauthJwksUrl ? new URL(settings.oauthJwksUrl) : undefined,
    kanbrixUrl: settings.kanbrixUrl,
    workspace: settings.workspace,
    accounts,
    nativeOAuth: settings.nativeOAuth,
    allowDirectPat: settings.allowDirectPat,
    allowedOrigins: settings.allowedOrigins,
  });
  server.on("error", () => {
    console.error("Could not start the MCP HTTP server. Check the configured port.");
    process.exitCode = 1;
  });
  server.listen(settings.port, "0.0.0.0", () => {
    console.log("Kanbrix OAuth MCP is listening.");
  });
} catch (error) {
  console.error(error instanceof Error ? error.message : "Could not initialize the MCP HTTP server.");
  process.exitCode = 1;
}
