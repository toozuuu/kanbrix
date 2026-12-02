# Use Kanbrix from an AI assistant

Open an issue in Kanbrix and choose **Copy issue link** (or **Copy for AI** to copy a Markdown bundle of the ticket, metadata, and recent comments). The link reopens the ticket for anyone with access to its workspace. If they’re signed out, Kanbrix opens the ticket after sign-in. Existing links in the form `/kanban?project=…&issue=…` also work.

The MCP connector lets assistants read tickets, list projects and workflow statuses, create child tickets, comment, update fields or status, and link related issues in one configured workspace.

| Path | Best for | Guide |
| --- | --- | --- |
| **stdio** (Node or Docker) | Cursor, GitHub Copilot, Claude Code on a developer machine or over SSH | [Set up the connector](#set-up-the-connector) · [Docker over SSH](#deploy-the-connector-with-docker) |
| **HTTPS + OAuth** on your public board URL | ChatGPT and any client that needs a remote MCP URL; runs on any cloud/VPS beside Kanbrix | [MCP-OAUTH-HTTPS.md](MCP-OAUTH-HTTPS.md) · [summary below](#connect-over-https-with-oauth) |

Both paths talk to the **same** hosted Kanbrix site (`KANBRIX_URL`). You do not redeploy the board to add MCP.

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

3. Sign in as the bot account, open **Settings → Personal**, and create a personal access token. Copy the raw token once.
4. Create a private local environment file outside shared repositories. Replace the example values. Use the website origin you open in your browser, with HTTPS for a hosted installation. For local Docker Compose, use `http://localhost:5173`.

   ```dotenv
   KANBRIX_URL=https://kanbrix.example.com
   KANBRIX_TOKEN=kbx_pat_your-token-here
   ```

   Keep the environment file on the developer’s machine with access limited to their account. Each assistant receives the ticket data it requests, so use a client and account approved for that workspace.

   Prefer `KANBRIX_TOKEN`. Email and password remain supported as a fallback (`KANBRIX_EMAIL` + `KANBRIX_PASSWORD`) when no token is set. Revoke tokens from **Settings → Personal**, or remove the bot from the workspace.

   For one workspace, you can put `KANBRIX_WORKSPACE` in the env file. For several workspaces, keep URL/token in one shared env file and set `KANBRIX_WORKSPACE` per MCP entry (see Cursor example below).

## Connect your assistant

Use absolute paths for the environment file and the built server. Windows paths can use forward slashes, such as `C:/Users/you/kanbrix.env`.

### Cursor

Add the server to your user MCP configuration `~/.cursor/mcp.json`. [Cursor MCP documentation](https://cursor.com/docs/mcp)

```json
{
  "mcpServers": {
    "kanbrix-engineering": {
      "type": "stdio",
      "command": "node",
      "args": ["--env-file=/absolute/path/kanbrix.env", "/absolute/path/kanbrix/apps/mcp/dist/server.js"],
      "env": { "KANBRIX_WORKSPACE": "engineering" }
    },
    "kanbrix-ops": {
      "type": "stdio",
      "command": "node",
      "args": ["--env-file=/absolute/path/kanbrix.env", "/absolute/path/kanbrix/apps/mcp/dist/server.js"],
      "env": { "KANBRIX_WORKSPACE": "ops" }
    }
  }
}
```

One shared env file holds `KANBRIX_URL` and `KANBRIX_TOKEN`. Each MCP entry is one workspace via `env.KANBRIX_WORKSPACE` (slug or UUID). Name servers after the workspace so the assistant can tell them apart. The same PAT works when that account is a member of every listed workspace.

### GitHub Copilot Chat in VS Code

Run **MCP: Add Server** from the Command Palette and choose **Command (stdio)**. Enter the command below, name the server after the workspace, and save it to **Global → Copilot Global** when prompted. Add one server per workspace. [VS Code MCP documentation](https://code.visualstudio.com/docs/agent-customization/mcp-servers)

```sh
node "--env-file=/absolute/path/kanbrix.env" "/absolute/path/kanbrix/apps/mcp/dist/server.js"
```

Set `KANBRIX_WORKSPACE` for that server in the MCP server `env` field (same pattern as Cursor), or put it in the shared env file for a single-workspace setup.

### Claude Code

Register one server per workspace. Run `claude mcp list` to check the configuration. [Claude Code MCP documentation](https://code.claude.com/docs/en/mcp)

```sh
claude mcp add --env KANBRIX_WORKSPACE=engineering --transport stdio --scope user kanbrix-engineering -- node "--env-file=/absolute/path/kanbrix.env" "/absolute/path/kanbrix/apps/mcp/dist/server.js"
claude mcp add --env KANBRIX_WORKSPACE=ops --transport stdio --scope user kanbrix-ops -- node "--env-file=/absolute/path/kanbrix.env" "/absolute/path/kanbrix/apps/mcp/dist/server.js"
```

## Deploy the connector with Docker

The connector uses stdio. The MCP client starts one container per connection and Docker removes it when the session ends. You can run Docker on a developer's machine or on a server that can reach your Kanbrix site. A remote client connects through SSH without publishing an MCP port.

1. Invite a dedicated **Viewer** or **Member** account, create a personal access token under **Settings → Personal**, and find your workspace slug or ID as described in [Set up the connector](#set-up-the-connector).
2. On the Docker host, run this from the root of your Kanbrix checkout.

   ```sh
   docker build --pull -f deploy/Dockerfile.mcp -t kanbrix-mcp:local .
   ```

3. Keep the bot credentials in a private file on the Docker host, outside the checkout.

   ```sh
   (umask 077; mkdir -p "$HOME/.config/kanbrix"; touch "$HOME/.config/kanbrix/mcp.env")
   chmod 600 "$HOME/.config/kanbrix/mcp.env"
   ```

   Edit the file with the values for your installation. Use the HTTPS Kanbrix origin that the container can reach. Docker reads the values literally, so enter them without surrounding quotes.

   ```dotenv
   KANBRIX_URL=https://kanbrix.example.com
   KANBRIX_WORKSPACE=engineering
   KANBRIX_TOKEN=kbx_pat_your-token-here
   ```

4. Configure your MCP client to launch the container. For Docker on the same machine as the client, use `docker` as the command and pass these arguments. Replace the path with the absolute path to the credentials file.

   ```text
   run --rm -i --env-file /absolute/path/to/mcp.env kanbrix-mcp:local
   ```

   For a remote Docker host, first confirm that key-based SSH works and that your SSH account can run Docker. Grant Docker access only to trusted host operators. For Cursor, use this entry under `mcpServers`, replacing the SSH destination and the absolute path on the **remote** machine.

   ```json
   {
     "kanbrix": {
       "type": "stdio",
       "command": "ssh",
       "args": ["-T", "-o", "BatchMode=yes", "operator@server.example.com", "docker", "run", "--rm", "-i", "--env-file", "/home/operator/.config/kanbrix/mcp.env", "kanbrix-mcp:local"]
     }
   }
   ```

   In VS Code or Claude Code, use the same command and arguments with the stdio setup described above. Keep `-i` and leave TTY allocation disabled so the MCP messages pass through unchanged.

5. Connect from your assistant and call `kanbrix_list_projects` to verify workspace access. To update the connector, pull the new code on the Docker host, rebuild the image with the same tag, and reconnect the client.

## Connect over HTTPS with OAuth

Kanbrix includes a **built-in OAuth 2.1 Authorization Server with Dynamic Client Registration (RFC 7591)** so any user can connect **ChatGPT, Claude, Cursor**, or other remote MCP clients with their own Kanbrix account—no Auth0 or static bindings file required. (Auth0 external OAuth and direct PAT Bearer auth remain supported as optional modes.)

**Recommended:** same public board URL at `/mcp` (no second hostname). Full setup guide: [MCP-OAUTH-HTTPS.md](MCP-OAUTH-HTTPS.md).

### Quick start (Native SaaS OAuth 2.1 on the board host)

1. On the production host, copy [`.env.mcp.example`](../.env.mcp.example) to `.env.mcp` (`chmod 600`):

   ```dotenv
   KANBRIX_URL=https://YOUR_BOARD
   KANBRIX_MCP_URL=https://YOUR_BOARD/mcp
   KANBRIX_OAUTH_NATIVE=true
   KANBRIX_MCP_ALLOW_PAT=true
   KANBRIX_MCP_HOST_PORT=8081
   ```

2. Start the standalone connector:

   ```sh
   docker compose --env-file .env.mcp -f docker-compose.mcp.yml up -d --build --wait
   ```

3. Route `/mcp*` and `/.well-known/oauth-protected-resource*` on your TLS proxy to `127.0.0.1:8081` (everything else stays on `127.0.0.1:5173`). Caddy example: [deploy/caddy-board-with-mcp.caddyfile.example](../deploy/caddy-board-with-mcp.caddyfile.example).

   Verify both discovery endpoints:
   ```sh
   curl -sS https://YOUR_BOARD/.well-known/oauth-protected-resource/mcp
   curl -sS https://YOUR_BOARD/.well-known/oauth-authorization-server
   ```

4. Connect ChatGPT, Claude, or Cursor to `https://YOUR_BOARD/mcp` using **OAuth**. Users sign in to Kanbrix, approve access on `/oauth/authorize`, and can disconnect any app anytime in **Settings → Personal → Connected AI apps**.

For **external Auth0 OAuth** with static subject-to-PAT bindings, see [MCP-OAUTH-HTTPS.md](MCP-OAUTH-HTTPS.md#alternative-external-oauth-auth0).

## Tools

Once the assistant lists the Kanbrix tools and you’ve approved the connection, these tools are available.

| Tool | Access | Purpose |
| --- | --- | --- |
| `kanbrix_get_ticket` | Viewer+ | Read one ticket by key, UUID, or URL, including recent comments |
| `kanbrix_list_projects` | Viewer+ | List workspace projects |
| `kanbrix_get_project` | Viewer+ | Read a project and its workflow status ids/names |
| `kanbrix_search_issues` | Viewer+ | Search workspace tickets by key or text (up to 12 hits) |
| `kanbrix_list_issues` | Viewer+ | List project tickets with optional status, type, priority, sprint, unassigned, open-only, and text filters (paginated) |
| `kanbrix_list_sprints` | Viewer+ | List project sprints, optionally filtered by status |
| `kanbrix_get_report` | Viewer+ | Summarize a project's daily status counts and average lead/cycle days, optionally for one sprint |
| `kanbrix_create_issue` | Member+ | Create a ticket, optionally under a parent seed ticket |
| `kanbrix_update_issue` | Member+ | Update title, description, type, priority, or status |
| `kanbrix_add_comment` | Member+ | Post a progress comment |
| `kanbrix_update_comment` | Author (Member+) | Edit an existing comment on a ticket |
| `kanbrix_delete_comment` | Author / Admin+ | Delete a comment from a ticket |
| `kanbrix_link_issue` | Member+ | Link tickets (`blocks`, `is_blocked_by`, `relates_to`, `duplicates`) |

## Resources

MCP clients that support resources can attach Kanbrix data directly as context:

| Resource URI | Format | Contents |
| --- | --- | --- |
| `kanbrix://workspaces` | `application/json` | Accessible workspaces and your role in each |
| `kanbrix://projects` | `application/json` | Projects in the default workspace |
| `kanbrix://projects/{project}/docs` | `text/markdown` | All documentation pages for a project |
| `kanbrix://projects/{project}/sprints` | `application/json` | Planned, active, and completed sprints for a project |
| `kanbrix://tickets/{reference}` | `application/json` | Ticket details and latest comments (key such as `CORE-12` or UUID) |

## Prompts

Built-in MCP prompts for common team workflows:

| Prompt | Arguments | Purpose |
| --- | --- | --- |
| `triage_backlog` | `project`, `workspace?` | Review open issues, spot duplicates or missing acceptance criteria, and recommend sprint candidates |
| `break_down_epic` | `reference`, `workspace?` | Decompose an epic or large ticket into concrete child tasks with acceptance criteria and story-point estimates |
| `draft_release_notes` | `project`, `sprintId?`, `workspace?` | Draft user-facing Markdown release notes grouped by Features, Bug Fixes, and Improvements |

## Example prompts

- “Read Kanbrix ticket CORE-12 and summarize its acceptance criteria.”
- “Read this Kanbrix ticket and summarize its latest comments. https://kanbrix.example.com/issues/123e4567-e89b-12d3-a456-426614174000”
- “Using CORE-12 as the parent, list the CORE project statuses, then create child tickets for each acceptance criterion.”
- “Comment on CORE-12 with the current implementation plan, then move CORE-15 to In Progress.”

Use exact ticket keys and links from the configured Kanbrix site. `kanbrix_get_ticket` includes the 10 most recent comments by default. Ask for up to 50, or ask to omit comments. When creating or updating tickets, use a status id or exact status name from `kanbrix_get_project`.
