# Development Guide

Welcome to local development on Kanbrix!

## Monorepo Layout

- `apps/api`: Axum backend in Rust.
- `apps/web`: React + Vite + TypeScript frontend.
- `packages/api-contract`: OpenAPI specification and TypeScript interface generator.
- `scripts`: Setup scripts and PostgreSQL seed scripts.
- `deploy`: Container definitions.

## Windows PowerShell Setup

If developing on Windows with PowerShell:

```powershell
# 1. Start local Postgres
docker compose up -d postgres

# 2. Run backend
cd apps/api
$env:DATABASE_URL="postgres://postgres:postgrespassword@localhost:5432/kanbrix"
cargo run

# 3. In another terminal, run frontend
cd apps/web
npm ci
npm run dev
```

Existing local volumes initialized as `rusttrack` need the [one-time database rename](DEPLOYMENT.md#rename-an-existing-rusttrack-database) before you start the updated API.

## Docker image builds

API images use `SQLX_OFFLINE=true` and BuildKit cache mounts. Keep BuildKit enabled (`DOCKER_BUILDKIT=1`, default in current Docker Desktop).

When you change `sqlx::query!` / `sqlx::query_as!` macros or migrations that affect those queries, refresh the offline cache and commit it:

```powershell
.\scripts\sqlx-prepare.ps1
git add .sqlx/
```

Docker copies the workspace `.sqlx` cache into `apps/api/.sqlx` (where sqlx macros look via `CARGO_MANIFEST_DIR`).

Then rebuild:

```sh
docker compose build api web
```

## OpenAPI and the generated web client

The API publishes its OpenAPI document at `/api/v1/openapi.json` (see `ApiDoc` in `apps/api/src/routes.rs`). Every handler that should appear in the contract needs a `#[utoipa::path]` annotation (with a unique `operation_id` when the function name is not unique), plus an entry in the `paths(...)` list; request/response DTOs need `ToSchema` and an entry in `components(schemas(...))`.

After any OpenAPI change, run the API locally and regenerate the frontend types:

```bash
cd apps/web
npm run generate:api        # fetches the live spec and rewrites src/lib/api-schema.d.ts
```

`src/lib/generated-api.ts` (`typedFetch` / `apiHooks`) is the preferred client for new calls. It is typed from `api-schema.d.ts`, so endpoints added to the spec (auth password reset, sessions, OIDC config, workspace webhooks and automations) become available there only after regenerating. Until then the hand-written `src/lib/api.ts` wrappers (for example `api.auth.listSessions`) remain the source for those calls.

## Running Tests

```bash
# Rust API unit and integration tests
cd apps/api
cargo test

# Frontend typechecking, Biome linting, formatting, and tests
cd apps/web
npm run lint        # runs tsc --noEmit && biome lint src
npm run format      # runs biome format --write src
npm test
npm run build
```

For detailed frontend Vitest patterns, test utilities, and jsdom shims, see [apps/web/TESTING.md](../apps/web/TESTING.md).
