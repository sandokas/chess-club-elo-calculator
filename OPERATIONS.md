# Chess Club Development Operations

This document outlines operational rules and conventions for the Chess Club project to ensure consistency across development workflows.

## Package Management

**Rule**: Always use `pnpm` for package management - never use `npm`.

**Commands**:
- `pnpm install` - Install dependencies
- `pnpm build` - Build the workspace in isolation. Stop development Compose before building on the host to avoid disrupting mounted dependencies.
- `pnpm test` - Run tests after [test database setup](TESTING.md#running-tests)
- `pnpm typecheck` - Run TypeScript type checking

**Monorepo Structure**: This is a pnpm workspace monorepo. Use `pnpm --filter <package>` for package-specific commands:
- `pnpm --filter @chess-club/api typecheck`
- `pnpm --filter @chess-club/web test`

## Running Services

**Rule**: Use Docker Compose to run all services - do not run individual dev servers outside Docker.

**Commands**:
- `docker compose up -d` - Start all services in background
- `docker compose down` - Stop all services
- `docker compose logs -f` - View logs
- `docker compose restart` - Restart services

**Services**:
- `postgres` - PostgreSQL database on port 5432
- `api` - Node/TypeScript API on port 4000
- `web` - React web app on port 5173

Development Compose runs PostgreSQL locally and mounts the source tree. Production uses a separate [deployment guide](deploy/PRODUCTION.md) with built images and an external database.

## API Conventions

**Rule**: Follow REST naming conventions for API endpoints.

**Top-level resources**: Use `:id` parameter
- `/players/:id` - Player detail
- `/tournaments/:id` - Tournament detail

**Nested resources**: Use descriptive parameter names
- `/clubs/:clubId/players` - Players in a club
- `/clubs/:clubId/tournaments` - Tournaments in a club
- `/clubs/:clubId/leaderboard` - Leaderboard for a club

**Rationale**: `:id` is standard for standalone resources. Descriptive names prevent ambiguity in nested routes.

## Project Architecture

**Stack**:
- **Node/TypeScript API**: `apps/api/` - REST API server
- **React Web App**: `apps/web/` - User interface
- **Database**: PostgreSQL via Docker

**Packages**:
- `@chess-club/config` - Shared configuration (env + rating config single source of truth)
- `@chess-club/db` - Database schema and migrations

> Rating logic (Elo, Glicko-2) lives in `apps/api/src/lib/ratings/`. Defaults come from `@chess-club/config` (see `AGENTS.md`).

**Database Access**:
- API uses Drizzle ORM via the Fastify `app.db` decorator
- The Fastify DB plugin owns the single pg.Pool lifecycle per process
- Schema is defined in `packages/db/src/schema.ts`
- Generated migrations live in `packages/db/drizzle/`

## Development Workflow

1. Start services: `docker compose up -d`
2. API available at: `http://localhost:4000`
3. Web app available at: `http://localhost:5173`
4. View logs: `docker compose logs -f`
5. Stop when done: `docker compose down`

## Code Style

**TypeScript**:
- Use existing patterns in `apps/api/src/app.ts`
- Follow React Router patterns in `apps/web/src/App.tsx`
- Use TypeScript types for all API responses
- Follow React component conventions (see ARCHITECTURE.md)

## Database Operations

**Generate migrations** (after schema changes in `packages/db/src/schema.ts`):
```bash
pnpm db:generate
```
This creates a new SQL migration file with your schema changes.

**Apply migrations** (auto-runs on docker compose up, or run manually):
```bash
pnpm db:migrate
```
This applies pending migrations to the database. Safe to run multiple times - skips already-applied migrations.

**Backups**: Store all database dumps in the gitignored `backups/` folder at the repo root. Use a descriptive filename including a timestamp, e.g. `backups/uuidv7_recovery_YYYYMMDD_HHMMSS.sql`.

Dump (data only, excluding drizzle's bookkeeping schema):
```bash
docker compose exec -T postgres pg_dump -U chess_club --data-only --disable-triggers --exclude-schema=drizzle chess_club > backups/<name>_$(date +%Y%m%d_%H%M%S).sql
```

Restore into a freshly-migrated empty DB:
```bash
docker compose exec -T postgres psql -U chess_club -d chess_club -v ON_ERROR_STOP=1 < backups/<file>.sql
```

Do not create alternate dump folders (`.dumps/`, `tmp/`, etc.) — keep all dumps in `backups/`.

### Switching to round order

The [rating order](specs/spec-2-incremental-rating-audits.md#canonical-match-order) changed for same-day games. Deploying the API alone leaves earlier ratings and audit snapshots in the old order.

1. Pause result entry, round edits and imports. Back up the database as described above and verify the restore in isolation.
2. On the restored copy, run the new API's admin `POST /clubs/:clubId/ratings/recompute` for the intended club. Compare the rating changes and last-game pointers. Check that results, dates, players and game counts are unchanged. Repeat the replay and confirm ratings and snapshots remain identical, excluding update timestamps.
3. With approval, run the same operation once per affected club on the updated API before resuming writes. The service takes the club lock and commits ratings and match audits in one transaction. Verify against the rehearsal.
4. A failed transaction rolls back automatically. If a committed result differs from the rehearsal, keep writes paused, check that the source data and configuration match, and restore the verified backup into a clean database with the previous API version before switching back.

## Testing

**TypeScript**: `pnpm test` (Vitest)
