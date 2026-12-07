# HTTPS OAuth MCP on your public board URL

Expose Kanbrix to external AI assistants (**ChatGPT, Claude, Cursor**, and any MCP-compatible app) over **HTTPS + OAuth 2.1** on any cloud or VPS host (GCP, AWS, Azure, DigitalOcean, Hetzner, bare metal, etc.). The connector runs beside your existing Kanbrix production stack and shares the **same public board hostname** at `/mcp` (no extra subdomain required).

Replace `YOUR_BOARD` (for example `board.example.com`) everywhere below.

## Native SaaS OAuth 2.1 + DCR (Recommended — No Auth0 Required)

Kanbrix includes a built-in OAuth 2.1 Authorization Server with **Dynamic Client Registration (RFC 7591)** and **PKCE (`S256`)**. Any Kanbrix user can connect ChatGPT, Claude, or Cursor directly with their own Kanbrix account, approve scopes on the Kanbrix consent screen, and revoke access anytime in **Settings → Personal → Connected AI apps**.

1. Copy [`.env.mcp.example`](../.env.mcp.example) to `.env.mcp` (`chmod 600`):

   ```dotenv
   KANBRIX_URL=https://YOUR_BOARD
   KANBRIX_MCP_URL=https://YOUR_BOARD/mcp
   KANBRIX_OAUTH_NATIVE=true
   KANBRIX_MCP_ALLOW_PAT=true
   KANBRIX_MCP_HOST_PORT=8081
   ```

2. Start the connector:

   ```sh
   docker compose --env-file .env.mcp -f docker-compose.mcp.yml up -d --build --wait
   ```

3. Route `/mcp*` and `/.well-known/oauth-protected-resource*` to `127.0.0.1:8081` in your TLS proxy (step 4 below). `/.well-known/oauth-authorization-server` and `/oauth/authorize` are served automatically by the Kanbrix web/API stack (`127.0.0.1:5173`).

4. Verify both discovery endpoints:

   ```sh
   curl -sS https://YOUR_BOARD/.well-known/oauth-protected-resource/mcp
   curl -sS https://YOUR_BOARD/.well-known/oauth-authorization-server
   ```

5. Point ChatGPT, Claude, Cursor, or any MCP client at `https://YOUR_BOARD/mcp` with **OAuth** (or `Authorization: Bearer kbx_pat_...` when `KANBRIX_MCP_ALLOW_PAT=true`).

---

## Alternative: External OAuth (Auth0 or Keycloak)

If your organization prefers an external identity provider with static subject-to-PAT bindings instead of Kanbrix's built-in OAuth server, follow the Auth0 steps below (replace `YOUR_TENANT` with your Auth0 tenant) or see [KEYCLOAK.md](KEYCLOAK.md#4-mcp-server-oauth-via-keycloak) for Keycloak.

## Which path for which assistant

| Assistant | Typical transport | What to configure |
| --- | --- | --- |
| **Cursor** | stdio (local or SSH+Docker) *or* remote HTTP MCP if your Cursor build supports it | Prefer [stdio setup](MCP.md#connect-your-assistant). For remote URL: `https://YOUR_BOARD/mcp` + OAuth |
| **GitHub Copilot Chat (VS Code)** | stdio | [stdio setup](MCP.md#github-copilot-chat-in-vs-code) |
| **Claude Code** | stdio, or remote HTTP MCP where supported | [stdio](MCP.md#claude-code) locally; remote URL + OAuth when using HTTP |
| **ChatGPT** | HTTPS MCP + OAuth (required) | This guide — Server URL `https://YOUR_BOARD/mcp` |
| **Other MCP clients** | stdio and/or HTTP | Use stdio against a PAT, or this HTTPS endpoint if the client supports OAuth resource servers |

stdio does **not** require Auth0. HTTPS OAuth is for clients that cannot spawn a local process (notably ChatGPT) and for teams that want a single public MCP URL.

```mermaid
flowchart LR
  assistants[AI_assistants] --> caddy[TLS_proxy]
  caddy -->|"/mcp"| mcp[OAuth_MCP_connector]
  caddy -->|"other paths"| kanbrix[Kanbrix_web_API]
  mcp -->|"verify JWT"| auth0[Auth0]
  mcp -->|"Kanbrix_PAT"| kanbrix
```

## 1. Auth0 API and application

### API (resource server)

1. Auth0 Dashboard → **Applications → APIs → Create API**.
2. **Name:** Kanbrix MCP
3. **Identifier (audience):** `https://YOUR_BOARD/mcp`  
   Must match `KANBRIX_MCP_URL` exactly (HTTPS, path `/mcp`, no trailing slash on the origin).
4. Signing algorithm: **RS256**.
5. Under **Permissions**, add:
   - `kanbrix.read` — list/read tickets and projects
   - `kanbrix.write` — create/update tickets, comments, links

### Application (assistant OAuth client)

1. **Applications → Applications → Create Application** → **Regular Web Application**.
2. Enable **Authorization Code** + **PKCE**, and **Refresh Token** if the client renews sessions.
3. When the assistant shows an OAuth redirect URI, add that exact URI under **Allowed Callback URLs** (ChatGPT, Claude, Cursor, etc. each provide their own).
4. Note **Client ID** / **Client Secret** if the assistant asks for a predefined client.
5. Issuer and JWKS (from OpenID discovery):
   - Issuer: `https://YOUR_TENANT.auth0.com/`
   - JWKS: `https://YOUR_TENANT.auth0.com/.well-known/jwks.json`

Access tokens for this API are JWTs with `aud` = `https://YOUR_BOARD/mcp`. They must include `iss`, `sub`, `aud`, `iat`, `exp`, and a space-separated `scope` that includes at least `kanbrix.read` (add `kanbrix.write` for mutating tools).

### Find a user’s `sub`

Auth0 → **User Management → Users** → open the user → copy **user_id** (`auth0|…`, `google-oauth2|…`, …). That value is the bindings `subject`.

## 2. Kanbrix PAT and bindings file

1. On the board, invite a dedicated **Member** (writes) or **Viewer** (read-only) account into the workspace.
2. Sign in as that account → **Settings → Personal → Personal access tokens** → create a token. Copy `kbx_pat_…` once.
3. On the **production host** (any cloud/VPS):

```sh
sudo mkdir -p /etc/kanbrix-mcp
sudo cp /path/to/kanbrix/deploy/oauth-bindings.json.example /etc/kanbrix-mcp/oauth-bindings.json
sudo nano /etc/kanbrix-mcp/oauth-bindings.json
# Set subject to Auth0 user_id and token to the Kanbrix PAT
sudo chown 65534:65534 /etc/kanbrix-mcp/oauth-bindings.json
sudo chmod 400 /etc/kanbrix-mcp/oauth-bindings.json
```

```json
[
  {
    "subject": "auth0|68f0…",
    "token": "kbx_pat_0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
  }
]
```

One row per human/assistant identity. Subjects and tokens must be unique.

## 3. Deploy the connector on the production host

Works on any Linux host that already runs Kanbrix with Docker Compose and a TLS reverse proxy.

```sh
cp .env.mcp-oauth.example .env.mcp-oauth
chmod 600 .env.mcp-oauth
```

```dotenv
KANBRIX_URL=https://YOUR_BOARD
KANBRIX_WORKSPACE=engineering
KANBRIX_MCP_URL=https://YOUR_BOARD/mcp
KANBRIX_OAUTH_ISSUER=https://YOUR_TENANT.auth0.com/
KANBRIX_OAUTH_JWKS_URL=https://YOUR_TENANT.auth0.com/.well-known/jwks.json
KANBRIX_OAUTH_BINDINGS_FILE=/etc/kanbrix-mcp/oauth-bindings.json
KANBRIX_MCP_HOST_PORT=8081
# Optional: extra browser Origins (comma-separated). ChatGPT/Claude/Cursor defaults are built in.
# KANBRIX_MCP_ALLOWED_ORIGINS=https://custom-assistant.example
```

Workspace slug or UUID: open `https://YOUR_BOARD/api/v1/workspaces` while signed in.

```sh
chmod +x deploy/install-mcp-oauth.sh
./deploy/install-mcp-oauth.sh
# or: docker compose --env-file .env.mcp-oauth -f docker-compose.mcp-oauth.yml up --build --wait
```

The connector listens on `127.0.0.1:8081` only. Your existing Kanbrix stack is unchanged.

## 4. TLS proxy on the board host

Use [deploy/caddy-board-with-mcp.caddyfile.example](../deploy/caddy-board-with-mcp.caddyfile.example) (Caddy). The same path rules apply with nginx/Traefik: `/mcp*` and `/.well-known/oauth-protected-resource*` → `127.0.0.1:8081`; everything else → the Kanbrix web container (`127.0.0.1:5173`).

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

```sh
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
curl -sS https://YOUR_BOARD/.well-known/oauth-protected-resource/mcp
```

Expect JSON with `"resource":"https://YOUR_BOARD/mcp"` and your Auth0 issuer in `authorization_servers`.

## 5. Connect assistants to `https://YOUR_BOARD/mcp`

### ChatGPT

1. **Plugins → + → Add custom MCP server**
2. Server URL: `https://YOUR_BOARD/mcp`
3. Authentication: **OAuth**
4. Register ChatGPT’s redirect URI in Auth0 if prompted; sign in as a bound Auth0 user
5. Ask: “List my Kanbrix projects.”

[OpenAI custom MCP](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) · [OpenAI OAuth](https://developers.openai.com/plugins/build/auth)

### Cursor / Claude Code / Copilot (stdio still recommended)

For day-to-day coding agents, use the [local or Docker stdio connector](MCP.md#connect-your-assistant) with `KANBRIX_URL=https://YOUR_BOARD` and a PAT. That works against the same cloud-hosted Kanbrix without Auth0.

If your client supports **remote MCP over HTTPS + OAuth**, point it at `https://YOUR_BOARD/mcp` and complete the same Auth0 login as ChatGPT. Add any new browser Origin via `KANBRIX_MCP_ALLOWED_ORIGINS` if the client is blocked with “Unrecognized request origin.”

## Ops

| Task | Command |
| --- | --- |
| Reload bindings | Edit `/etc/kanbrix-mcp/oauth-bindings.json`, then `docker compose --env-file .env.mcp-oauth -f docker-compose.mcp-oauth.yml up -d --force-recreate` |
| Revoke access | Revoke the Kanbrix PAT or remove the bindings row, then recreate the container |
| Update connector image | Pull code, run `./deploy/install-mcp-oauth.sh` again |

Related: [MCP overview](MCP.md) · [Production deployment](DEPLOYMENT.md)
