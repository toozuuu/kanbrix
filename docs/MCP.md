# Use Kanbrix from an AI assistant

Open an issue in Kanbrix and choose **Copy issue link**. The link reopens the ticket for anyone with access to its workspace. If they’re signed out, Kanbrix opens the ticket after sign-in. Existing links in the form `/kanban?project=…&issue=…` also work.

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

Run the optional HTTP connector with Auth0 (or another OIDC provider that issues RS256/ES256 JWTs). Each OAuth identity is linked by its access token `sub` to a Kanbrix personal access token. Works on **any cloud or VPS** that already hosts Kanbrix.

**Recommended:** same public board URL at `/mcp` (no second hostname). Full steps for Auth0, bindings, TLS proxy, ChatGPT, and other assistants: [MCP-OAUTH-HTTPS.md](MCP-OAUTH-HTTPS.md).

### Quick start (Auth0 on the board host)

1. In Auth0, create an API with audience `https://YOUR_BOARD/mcp` and scopes `kanbrix.read` / `kanbrix.write`. Create a Regular Web Application (Authorization Code + PKCE). Copy issuer `https://YOUR_TENANT.auth0.com/` and JWKS URL from discovery.
2. In Kanbrix, create a personal access token under **Settings → Personal** for each account that will use MCP. Map Auth0 `sub` → PAT in a private JSON file. The container runs as UID `65534`.

   ```json
   [
     {
       "subject": "auth0|replace-with-auth0-user-id",
       "token": "kbx_pat_replace_with_the_users_kanbrix_token"
     }
   ]
   ```

   Install as `/etc/kanbrix-mcp/oauth-bindings.json` owned by `65534` mode `400`. See [deploy/oauth-bindings.json.example](../deploy/oauth-bindings.json.example).

3. On the production host, copy [`.env.mcp-oauth.example`](../.env.mcp-oauth.example) to `.env.mcp-oauth` (mode `600`):

   ```dotenv
   KANBRIX_URL=https://YOUR_BOARD
   KANBRIX_WORKSPACE=engineering
   KANBRIX_MCP_URL=https://YOUR_BOARD/mcp
   KANBRIX_OAUTH_ISSUER=https://YOUR_TENANT.auth0.com/
   KANBRIX_OAUTH_JWKS_URL=https://YOUR_TENANT.auth0.com/.well-known/jwks.json
   KANBRIX_OAUTH_BINDINGS_FILE=/etc/kanbrix-mcp/oauth-bindings.json
   KANBRIX_MCP_HOST_PORT=8081
   ```

   `KANBRIX_MCP_URL` must match the Auth0 API identifier exactly. Start the standalone connector (leaves the production board stack alone):

   ```sh
   ./deploy/install-mcp-oauth.sh
   # or: docker compose --env-file .env.mcp-oauth -f docker-compose.mcp-oauth.yml up --build --wait
   ```

4. Point your TLS proxy on the **board host** so `/mcp` and OAuth metadata reach the connector. Caddy example: [deploy/caddy-board-with-mcp.caddyfile.example](../deploy/caddy-board-with-mcp.caddyfile.example).

   ```caddyfile
   YOUR_BOARD {
       handle /mcp* {
           reverse_proxy 127.0.0.1:8081
       }
       handle /.well-known/oauth-protected-resource* {
           reverse_proxy 127.0.0.1:8081
       }
       handle {
           reverse_proxy 127.0.0.1:5173
       }
   }
   ```

   Verify: `curl -sS https://YOUR_BOARD/.well-known/oauth-protected-resource/mcp`

5. Point assistants at `https://YOUR_BOARD/mcp` with OAuth (required for ChatGPT; optional for clients that support remote MCP). For Cursor / Copilot / Claude Code day-to-day use, [stdio](#connect-your-assistant) against the same `KANBRIX_URL` remains the simplest path.

To revoke access immediately, revoke the linked Kanbrix personal access token. After editing the mappings file, recreate the connector so it loads the updated bindings:

```sh
docker compose --env-file .env.mcp-oauth -f docker-compose.mcp-oauth.yml up -d --force-recreate
```

### Alternate: dedicated MCP hostname

If you prefer `https://mcp.example.com/mcp` instead of the board host, set `KANBRIX_MCP_URL` and the Auth0 API identifier to that URL, and proxy only that hostname to `127.0.0.1:8081`. You can also enable the connector via `COMPOSE_PROFILES=mcp-oauth` on the main Compose file; see comments in [`.env.example`](../.env.example).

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
| `kanbrix_link_issue` | Member+ | Link tickets (`blocks`, `is_blocked_by`, `relates_to`, `duplicates`) |

## Example prompts

- “Read Kanbrix ticket CORE-12 and summarize its acceptance criteria.”
- “Read this Kanbrix ticket and summarize its latest comments. https://kanbrix.example.com/issues/123e4567-e89b-12d3-a456-426614174000”
- “Using CORE-12 as the parent, list the CORE project statuses, then create child tickets for each acceptance criterion.”
- “Comment on CORE-12 with the current implementation plan, then move CORE-15 to In Progress.”

Use exact ticket keys and links from the configured Kanbrix site. `kanbrix_get_ticket` includes the 10 most recent comments by default. Ask for up to 50, or ask to omit comments. When creating or updating tickets, use a status id or exact status name from `kanbrix_get_project`.
