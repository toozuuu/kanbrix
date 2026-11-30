# Use Kanbrix from an AI assistant

Open an issue in Kanbrix and choose **Copy issue link**. The link reopens the ticket for anyone with access to its workspace. If they’re signed out, Kanbrix opens the ticket after sign-in. Existing links in the form `/kanban?project=…&issue=…` also work.

The local MCP connector lets Cursor, GitHub Copilot Chat in VS Code, and Claude Code work with one configured workspace. Assistants can read tickets, list projects and workflow statuses, create child tickets, comment, update fields or status, and link related issues.

## Recommended workflow

1. Create the seed ticket manually in Kanbrix (title, acceptance criteria, and project).
2. Point the assistant at that ticket key or link.
3. Ask it to discover the project statuses, create follow-on child tickets, comment progress, and move status as work finishes.

## Set up the connector

1. Have a Kanbrix workspace admin invite a dedicated bot account. Use **Viewer** for read-only access, or **Member** (recommended) when the assistant should create tickets, comment, update status, or link issues. Accept the invitation and confirm that the account can see the workspace. While signed in, open `/api/v1/workspaces` on your Kanbrix site to find the workspace’s `slug` or `id`.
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
   KANBRIX_EMAIL=kanbrix-bot@example.com
   KANBRIX_PASSWORD='your-bot-password'
   ```

   `KANBRIX_WORKSPACE` accepts a workspace slug or UUID. Keep the environment file on the developer’s machine with access limited to their account. Each assistant receives the ticket data it requests, so use a client and account approved for that workspace.

   The connector signs in with email and password, then calls the API with the session bearer token. Personal access tokens for MCP are not available yet; use a dedicated bot account you can revoke by removing workspace membership.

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

## Tools

Once the assistant lists the Kanbrix tools and you’ve approved the connection, these tools are available.

| Tool | Access | Purpose |
| --- | --- | --- |
| `kanbrix_get_ticket` | Viewer+ | Read one ticket by key, UUID, or URL, including recent comments |
| `kanbrix_list_projects` | Viewer+ | List workspace projects |
| `kanbrix_get_project` | Viewer+ | Read a project and its workflow status ids/names |
| `kanbrix_create_issue` | Member+ | Create a ticket, optionally under a parent seed ticket |
| `kanbrix_update_issue` | Member+ | Update title, description, type, priority, or status |
| `kanbrix_add_comment` | Member+ | Post a progress comment |
| `kanbrix_link_issue` | Member+ | Link tickets (`blocks`, `is_blocked_by`, `relates_to`, `duplicates`) |

## Example prompts

- “Read Kanbrix ticket CORE-12 and summarize its acceptance criteria.”
- “Read this Kanbrix ticket and summarize its latest comments. https://kanbrix.example.com/issues/123e4567-e89b-12d3-a456-426614174000”
- “Using CORE-12 as the parent, list the CORE project statuses, then create child tickets for each acceptance criterion.”
- “Comment on CORE-12 with the current implementation plan, then move CORE-15 to In Progress.”

Use exact ticket keys and links from the configured Kanbrix site. `kanbrix_get_ticket` includes the 10 most recent comments by default. Ask for up to 50, or ask to omit comments. When creating or updating tickets, use a status id or exact status name from `kanbrix_get_project`.
