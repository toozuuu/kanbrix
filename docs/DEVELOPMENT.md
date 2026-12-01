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

## Running Tests

```bash
# Rust API unit and integration tests
cd apps/api
cargo test

# Frontend typechecking and tests
cd apps/web
npm run lint
npm test
npm run build
```
