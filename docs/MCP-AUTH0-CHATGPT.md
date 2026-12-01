# Path B: Auth0 + ChatGPT MCP on your board URL

Serve the OAuth MCP connector on the **same public Kanbrix host** at `/mcp` (no extra subdomain). ChatGPT talks to `https://YOUR_BOARD/mcp`; the connector verifies Auth0 JWTs and calls your live Kanbrix API with a mapped personal access token.

Replace `YOUR_BOARD` (for example `board.example.com`) and `YOUR_TENANT` (Auth0 tenant) everywhere below.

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
6. Enable **Allow Skipping User Consent** only if this is a first-party trusted app; otherwise leave consent on.

### Application (ChatGPT client)

1. **Applications → Applications → Create Application**.
2. Choose **Regular Web Application**.
3. Enable **Authorization Code** and **Refresh Token** grant types. Require **PKCE**.
4. When ChatGPT shows the OAuth redirect URI during connection setup, add that exact URI under **Allowed Callback URLs**.
5. Note **Client ID** and **Client Secret** if ChatGPT asks for predefined client credentials.
6. From **Settings → Advanced** (or tenant **Settings**), confirm the issuer and JWKS:
   - Issuer: `https://YOUR_TENANT.auth0.com/` (include trailing slash as shown in OpenID discovery)
   - JWKS: `https://YOUR_TENANT.auth0.com/.well-known/jwks.json`

Access tokens for this API are JWTs with `aud` = `https://YOUR_BOARD/mcp`. Tokens must include `iss`, `sub`, `aud`, `iat`, `exp`, and a space-separated `scope` claim that includes at least `kanbrix.read` (add `kanbrix.write` for mutating tools).

### Find a user’s `sub`

Auth0 Dashboard → **User Management → Users** → open the user who will sign in from ChatGPT → copy **user_id** (for example `auth0|…` or `google-oauth2|…`). That value is the bindings `subject`.

## 2. Kanbrix PAT and bindings file

1. On the board, invite a dedicated **Member** (writes) or **Viewer** (read-only) account into the workspace.
2. Sign in as that account → **Settings → Personal → Personal access tokens** → create a token. Copy `kbx_pat_…` once.
3. On the GCP VM:

```sh
sudo mkdir -p /etc/kanbrix-mcp
sudo cp /path/to/kanbrix/deploy/oauth-bindings.json.example /etc/kanbrix-mcp/oauth-bindings.json
sudo nano /etc/kanbrix-mcp/oauth-bindings.json
# Set subject to Auth0 user_id and token to the Kanbrix PAT
sudo chown 65534:65534 /etc/kanbrix-mcp/oauth-bindings.json
sudo chmod 400 /etc/kanbrix-mcp/oauth-bindings.json
```

Example:

```json
[
  {
    "subject": "auth0|68f0…",
    "token": "kbx_pat_0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
  }
]
```

One row per ChatGPT user. Subjects and tokens must be unique.

## 3. Deploy the connector

From the Kanbrix checkout on the server:

```sh
cp .env.mcp-oauth.example .env.mcp-oauth
chmod 600 .env.mcp-oauth
# Edit board URL, workspace slug/id, Auth0 issuer/JWKS
```

```dotenv
KANBRIX_URL=https://YOUR_BOARD
KANBRIX_WORKSPACE=engineering
KANBRIX_MCP_URL=https://YOUR_BOARD/mcp
KANBRIX_OAUTH_ISSUER=https://YOUR_TENANT.auth0.com/
KANBRIX_OAUTH_JWKS_URL=https://YOUR_TENANT.auth0.com/.well-known/jwks.json
KANBRIX_OAUTH_BINDINGS_FILE=/etc/kanbrix-mcp/oauth-bindings.json
KANBRIX_MCP_HOST_PORT=8081
```

Workspace slug or UUID: open `https://YOUR_BOARD/api/v1/workspaces` while signed in.

Start:

```sh
chmod +x deploy/install-mcp-oauth.sh
./deploy/install-mcp-oauth.sh
```

Or:

```sh
docker compose --env-file .env.mcp-oauth -f docker-compose.mcp-oauth.yml up --build --wait
```

The connector listens on `127.0.0.1:8081` only. Your existing Kanbrix production stack stays unchanged.

## 4. Caddy on the board host

Use [deploy/caddy-board-with-mcp.caddyfile.example](../deploy/caddy-board-with-mcp.caddyfile.example). Merge into `/etc/caddy/Caddyfile` so `/mcp*` and OAuth metadata go to the connector; everything else stays on the web container (`127.0.0.1:5173`):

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

## 5. Connect ChatGPT

1. ChatGPT → **Plugins → + → Add custom MCP server**.
2. Server URL: `https://YOUR_BOARD/mcp`.
3. Authentication: **OAuth**.
4. If prompted for a client: use the Auth0 application Client ID/Secret and register ChatGPT’s redirect URI in Auth0.
5. Sign in as the Auth0 user whose `sub` is in `oauth-bindings.json`.
6. Ask: “List my Kanbrix projects.”

Guides: [OpenAI custom MCP](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) · [OpenAI OAuth](https://developers.openai.com/plugins/build/auth)

## Ops

| Task | Command |
| --- | --- |
| Reload bindings | Edit `/etc/kanbrix-mcp/oauth-bindings.json`, then `docker compose --env-file .env.mcp-oauth -f docker-compose.mcp-oauth.yml up -d --force-recreate` |
| Revoke access | Revoke the Kanbrix PAT or remove the bindings row, then recreate the container |
| Update connector image | Pull code, run `./deploy/install-mcp-oauth.sh` again |

Related: [MCP overview](MCP.md) · [Production deployment](DEPLOYMENT.md)
