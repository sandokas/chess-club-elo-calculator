# Technical Debt Register

This document tracks intentional shortcuts, deferred production-readiness work, and follow-up tasks discovered during development.

## How to Use This File

Add new items under `Open Items` when work is deliberately postponed. Each item should include:

- **Context**: why the debt exists.
- **Risk**: what can go wrong if it remains unresolved.
- **Future fix**: the intended direction.
- **Trigger**: when the team should prioritize it.
- **Status**: `open`, `in-progress`, or `resolved`.

## Open Items

### Review unmerged manual tournament support

- **Status**: open
- **Context**: As of `main` at `25109d8`, `origin/node_version` at `2b54639` has four unique commits. Commit `d8e7dff` includes manual match creation and empty or explicitly numbered rounds.
- **Risk**: Deleting the branch would remove the branch reference to this work. Other changes overlap with newer search, routing and rating code on `main`.
- **Future fix**: Decide whether to retain manual tournament support. If retained, reconcile the branch with the current API and test permissions, pairing and ratings before merging.
- **Trigger**: Before retiring `node_version` or implementing manual pairing.

### Development containers write into bind-mounted source

- **Status**: open
- **Context**: Local development Compose mounts the repository for source access. Both Node services run as `node`, with configurable UID/GID and anonymous volumes that mask the relevant host `node_modules` directories.
- **Risk**: Tools can still write generated files to paths in the source mount outside those volumes.
- **Future fix**: If a tool writes unwanted files into the source mount, configure its generated output to use a container volume or temporary directory.
- **Trigger**: Host and container workflows interfere with each other through generated files.

### Test isolation via TRUNCATE (vs. transactional rollback)

- **Status**: open
- **Context**: The API test setup calls `truncateAll()` before each test that loads the database setup. See [TESTING.md](TESTING.md).
- **Risk**: Database cleanup adds work to each database-backed test.
- **Future fix**: Evaluate per-test rollback if cleanup dominates runtime. Each test and all database queries from its requests would need to share the same transaction, and tests for commit behavior would still need an isolation strategy.
- **Trigger**: Profiling identifies database cleanup as a material contributor to test runtime.

### API does not auto-reload on code changes

- **Status**: open
- **Context**: Development Compose runs `tsx src/server.ts` directly after dependency installation and migration. The API package's `dev` script uses `tsx watch` for host-based development.
- **Risk**: Backend changes require a manual `docker compose restart api` before the container serves the new code.
- **Future fix**: Evaluate a file watcher with polling support or source synchronization for Compose. Verify that edits restart the API and that it stays up when no files change on Docker Desktop bind mounts.
- **Trigger**: Manual restarts materially slow backend development in Compose.

### Historical rating corrections

- **Status**: open
- **Context**: Result entry checks whether either player has a later rated game.
- **Risk**: Correcting older results requires rewinding later games first.
- **Future fix**: Implement bounded suffix replay as described in [Spec 2](specs/spec-2-incremental-rating-audits.md).
- **Trigger**: When historical corrections are needed.

## Resolved Items

### Guard the test database before migrations and cleanup

- **Status**: resolved
- **Date**: December 2026
- **Description**: [Test setup](TESTING.md#running-tests) and migration bootstrap require an explicit dedicated database URL before reading shared development settings. Cleanup verifies the connected database on the same connection used for truncation.

### Full-club rating repair

- **Status**: resolved
- **Date**: December 2026
- **Description**: [Rating repair](apps/api/src/services/ratings.ts) now takes the same club lock as result entry and commits player ratings and match audits together. It rebuilds missing rows and restores configured defaults for players without rated matches.

### Production Docker images

- **Status**: resolved
- **Date**: December 2026
- **Description**: [Dockerfile.production](Dockerfile.production) builds the API and web assets with a frozen lockfile, runs the API on Node and serves static web assets through Caddy, and provides a separate migration target. The API and web containers run as non-root users with health checks. [compose.production.yaml](compose.production.yaml) defines startup dependencies and restart policies. The [deployment guide](deploy/PRODUCTION.md) covers environment variables and secrets.

### Drizzle snapshot drift from migrations 0003 and 0004

- **Status**: resolved
- **Date**: May 2026
- **Verification**: In December 2026, `pnpm --filter @chess-club/db db:generate` found 13 tables and emitted no migration for the checked-in schema. This check compares schema and snapshot only.
- **Description**: Migration 0005 omitted SQL changes already applied by migrations 0003 and 0004. Its [schema snapshot](packages/db/drizzle/meta/0005_snapshot.json) records the resulting state for subsequent migration generation. It allows a null `matches.black_player_id`, requires both tournament-player color counts, and has no `matches.status` column or `match_status` enum.

### Authenticated club access and route permission tests

- **Status**: resolved
- **Date**: May 2026
- **Description**: Implemented `specs/spec-1-authenticated-club-access.md`. Protected club-scoped routes now require authentication unconditionally, `GET /clubs` returns only the authenticated user's memberships, role checks use a centralized hierarchy helper, and route tests use seeded sessions with the production `sid` cookie. `google-auth-library` remains mocked only at the OAuth network boundary.

### API TypeScript errors after route/service extraction

- **Status**: resolved
- **Date**: May 2026
- **Description**: Restored `@chess-club/api` typecheck by fixing Google OAuth PKCE typing, schema-consistent Drizzle date inserts, explicit database row invariants, and duplicated match-result update logic between route and service code.

### Python CLI and documentation cleanup

- **Status**: resolved
- **Date**: May to December 2026
- **Description**: Removed the Python CLI during the move to Node.js and TypeScript. Follow-up cleanup in December removed the obsolete SQLite import configuration, repository placeholder, and tracked Python bytecode.
