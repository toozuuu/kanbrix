# Read Kanbrix tickets from an AI assistant

Open an issue in Kanbrix and choose **Copy issue link**. The link reopens the ticket for anyone with access to its workspace. If they’re signed out, Kanbrix opens the ticket after sign-in. Existing links in the form `/kanban?project=…&issue=…` also work.

The local MCP connector lets Cursor, GitHub Copilot Chat in VS Code, and Claude Code look up a ticket by key, UUID, or full Kanbrix URL. It returns the description, status, assignee, labels, custom fields, and latest comments. The connector reads one configured workspace using an account with its **Viewer** role.

## Set up the connector

1. Have a Kanbrix workspace admin invite a dedicated account as **Viewer**. Accept the invitation and confirm that the account can see the workspace. While signed in, open `/api/v1/workspaces` on your Kanbrix site to find the workspace’s `slug` or `id`.
2. Install Node.js 24 or later and run these commands from the Kanbrix checkout.

   ```sh
   cd apps/mcp
   npm ci
   npm run build
   ```

3. Create a private local environment file outside shared repositories. Replace the example values. Use the website origin you open in your browser, with HTTPS for a hosted installation. For local Docker Compose, use `http://localhost:5173`.

   ```dotenv
   KANBRIX_URL=https://kanbrix.example.com
   KANBRIX_WORKSPACE=engineering
   KANBRIX_EMAIL=kanbrix-viewer@example.com
   KANBRIX_PASSWORD='your-viewer-password'
   ```

   `KANBRIX_WORKSPACE` accepts a workspace slug or UUID. Keep the environment file on the developer’s machine with access limited to their account. Each assistant receives the ticket data it requests, so use a client and account approved for that workspace.

## Connect your assistant

Use absolute paths for the environment file and the built server. Windows paths can use forward slashes, such as `C:/Users/you/kanbrix.env`.

### Cursor

Add the server to your user MCP configuration `~/.cursor/mcp.json`. [Cursor MCP documentation](https://cursor.com/docs/mcp)

```json
{
  "mcpServers": {
    "kanbrix": {
      "type": "stdio",
      "command": "node",
      "args": ["--env-file=/absolute/path/kanbrix.env", "/absolute/path/kanbrix/apps/mcp/dist/server.js"]
    }
  }
}
```

### GitHub Copilot Chat in VS Code

Run **MCP: Add Server** from the Command Palette and choose **Command (stdio)**. Enter the command below, name the server `kanbrix`, and save it to **Global → Copilot Global** when prompted. [VS Code MCP documentation](https://code.visualstudio.com/docs/agent-customization/mcp-servers)

```sh
node "--env-file=/absolute/path/kanbrix.env" "/absolute/path/kanbrix/apps/mcp/dist/server.js"
```

### Claude Code

Register the server for your user account. Run `claude mcp list` to check the configuration. [Claude Code MCP documentation](https://code.claude.com/docs/en/mcp)

```sh
claude mcp add --transport stdio --scope user kanbrix -- node "--env-file=/absolute/path/kanbrix.env" "/absolute/path/kanbrix/apps/mcp/dist/server.js"
```

## Read a ticket

Once the assistant lists `kanbrix_get_ticket` and you’ve approved the connection, try either prompt.

- “Read Kanbrix ticket CORE-12 and summarize its acceptance criteria.”
- “Read this Kanbrix ticket and summarize its latest comments. https://kanbrix.example.com/issues/123e4567-e89b-12d3-a456-426614174000”

Use the exact ticket key and a link from the configured Kanbrix site. The connector includes the 10 most recent comments by default. Ask for up to 50, or ask to omit comments.
