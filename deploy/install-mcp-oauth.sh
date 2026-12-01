#!/usr/bin/env bash
# Install or refresh the standalone Auth0 HTTPS MCP connector on a Kanbrix host.
# Run from the Kanbrix checkout root on any cloud/VPS production host.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

ENV_FILE="${ENV_FILE:-$ROOT/.env.mcp-oauth}"
BINDINGS_HOST="${KANBRIX_OAUTH_BINDINGS_FILE:-/etc/kanbrix-mcp/oauth-bindings.json}"
EXAMPLE_ENV="$ROOT/.env.mcp-oauth.example"
EXAMPLE_BINDINGS="$ROOT/deploy/oauth-bindings.json.example"

if [[ ! -f "$ENV_FILE" ]]; then
  echo "Missing $ENV_FILE"
  echo "Copy .env.mcp-oauth.example → $ENV_FILE, fill Auth0 + board URL values, chmod 600."
  exit 1
fi

BINDINGS_FROM_ENV="$(grep -E '^KANBRIX_OAUTH_BINDINGS_FILE=' "$ENV_FILE" | head -n1 | cut -d= -f2- || true)"
if [[ -n "${BINDINGS_FROM_ENV}" ]]; then
  BINDINGS_HOST="$BINDINGS_FROM_ENV"
fi

if [[ ! -f "$BINDINGS_HOST" ]]; then
  echo "Missing bindings file: $BINDINGS_HOST"
  echo "Create it from $EXAMPLE_BINDINGS with Auth0 sub + Kanbrix PAT, then:"
  echo "  sudo mkdir -p $(dirname "$BINDINGS_HOST")"
  echo "  sudo install -o 65534 -g 65534 -m 400 /path/to/oauth-bindings.json $BINDINGS_HOST"
  exit 1
fi

OWNER="$(stat -c '%u' "$BINDINGS_HOST" 2>/dev/null || stat -f '%u' "$BINDINGS_HOST")"
if [[ "$OWNER" != "65534" ]]; then
  echo "Warning: $BINDINGS_HOST owner is uid $OWNER; MCP container expects uid 65534."
  echo "Fix with: sudo chown 65534:65534 $BINDINGS_HOST && sudo chmod 400 $BINDINGS_HOST"
fi

echo "Building and starting MCP OAuth connector…"
docker compose --env-file "$ENV_FILE" -f docker-compose.mcp-oauth.yml up --build --wait

BOARD_URL="$(grep -E '^KANBRIX_URL=' "$ENV_FILE" | cut -d= -f2-)"
MCP_URL="$(grep -E '^KANBRIX_MCP_URL=' "$ENV_FILE" | cut -d= -f2-)"
META="${BOARD_URL%/}/.well-known/oauth-protected-resource/mcp"

echo
echo "Connector is up on 127.0.0.1:${KANBRIX_MCP_HOST_PORT:-8081}."
echo "Ensure Caddy routes /mcp* and /.well-known/oauth-protected-resource* to that port."
echo "Verify: curl -sS \"$META\""
echo "Public MCP URL for ChatGPT and other HTTPS clients: $MCP_URL"
