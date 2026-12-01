import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { createKanbrixClient, ticketError } from "./tickets.js";
import { createMcpServer } from "./tools.js";

const baseConfig = z.object({
  KANBRIX_URL: z.url(),
  KANBRIX_WORKSPACE: z.string().trim().min(1).optional(),
});

const tokenConfig = baseConfig.extend({
  KANBRIX_TOKEN: z.string().trim().min(1),
});

const passwordConfig = baseConfig.extend({
  KANBRIX_EMAIL: z.email(),
  KANBRIX_PASSWORD: z.string().min(1),
});

const tokenParsed = tokenConfig.safeParse(process.env);
const passwordParsed = passwordConfig.safeParse(process.env);

if (!tokenParsed.success && !passwordParsed.success) {
  const fields = [
    ...(!tokenParsed.success ? tokenParsed.error.issues : []),
    ...(!passwordParsed.success ? passwordParsed.error.issues : []),
  ]
    .map(issue => issue.path.join("."))
    .filter((field, index, all) => all.indexOf(field) === index)
    .join(", ");
  console.error(
    "Set KANBRIX_URL and either KANBRIX_TOKEN or KANBRIX_EMAIL + KANBRIX_PASSWORD (plus optional KANBRIX_WORKSPACE)"
      + (fields ? ` (invalid: ${fields})` : "")
      + ".",
  );
  process.exit(1);
}

try {
  const client = createKanbrixClient(
    tokenParsed.success
      ? {
          url: tokenParsed.data.KANBRIX_URL,
          workspace: tokenParsed.data.KANBRIX_WORKSPACE,
          token: tokenParsed.data.KANBRIX_TOKEN,
        }
      : {
          url: passwordParsed.data!.KANBRIX_URL,
          workspace: passwordParsed.data!.KANBRIX_WORKSPACE,
          email: passwordParsed.data!.KANBRIX_EMAIL,
          password: passwordParsed.data!.KANBRIX_PASSWORD,
        },
  );
  const server = createMcpServer(client);
  await server.connect(new StdioServerTransport());
} catch (error) {
  console.error(ticketError(error));
  process.exitCode = 1;
}
