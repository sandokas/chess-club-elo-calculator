# Production deployment

Run `compose.production.yaml` on a dedicated host with Docker Compose v2 or newer.
Use it on its own. The default `docker-compose.yml` is for local development.
The production project publishes only Caddy on host loopback. Caddy serves the
built SPA and sends `/api/*` to the private API with the prefix removed.

## Prepare the host

1. Provision a private PostgreSQL 18 database with ICU support. The database
   role needs permission to apply the checked-in migrations, including creating
   the Drizzle schema and ICU collation. Use a dedicated database owner with
   no cluster administration privileges. Verify TLS for remote connections.
2. Configure a TLS proxy on the same host for your exact public hostname.
   Redirect HTTP to HTTPS. Forward all paths to `http://127.0.0.1:8080`,
   retain the public Host, and **overwrite X-Real-IP** with the client's
   socket address. Strip incoming Forwarded and X-Forwarded-* headers.
   For example, inside an existing Nginx HTTPS server block use

   ```nginx
   location / {
       proxy_pass http://127.0.0.1:8080;
       proxy_set_header Host $host;
       proxy_set_header X-Real-IP $remote_addr;
       proxy_set_header Forwarded "";
       proxy_set_header X-Forwarded-For "";
       proxy_set_header X-Forwarded-Host "";
       proxy_set_header X-Forwarded-Proto "";
   }
   ```

   Keep the host and Compose network restricted to trusted workloads.
   Caddy uses X-Real-IP from its private peer and sends a single
   X-Forwarded-For value to Fastify. The API trusts one proxy hop. Never
   publish the API directly with this configuration. Rate limits are local
   to one API process.
3. Register `https://<public-host>/api/auth/google/callback` with Google.
   Use a separate production OAuth client. Exclude callback query strings
   and cookies from access logs.
4. Provide these variables through your deployment secret manager or a
   mode-0600 file outside the checkout, such as `/etc/chess-club/production.env`.
   Check for stale shell overrides before deploying. Avoid printing the
   interpolated Compose configuration, which includes secrets.

   | Variable | Value |
   | --- | --- |
   | PUBLIC_HOST | DNS hostname only, without scheme, path or trailing slash |
   | DATABASE_URL | Private PostgreSQL connection URI reachable from the containers |
   | GOOGLE_OAUTH_CLIENT_ID | Production client ID |
   | GOOGLE_OAUTH_CLIENT_SECRET | Production OAuth secret |
   | SESSION_COOKIE_SECRET | Unique random secret, for example 32 random bytes encoded as hex |
   | WEB_PORT | Optional host loopback port if the TLS proxy uses another port |

   Compose derives the HTTPS origin, CORS allowlist and callback from PUBLIC_HOST.
   Owner bootstrap is disabled. No credentials are needed in build arguments
   or the browser bundle. Users with Docker administration access can read
   runtime environment variables.

## Release and verify

From the repository root, validate and build first. Use a clean, reviewed
revision. Keep the previous images and record their digests before upgrading.

```sh
production() {
  docker compose --env-file /etc/chess-club/production.env -f compose.production.yaml "$@"
}
production config --quiet
production build --pull --no-cache
```

Building with both flags refreshes the base images and reruns the Alpine package
upgrade steps.

Before upgrading an existing deployment, take a verified backup of the external
PostgreSQL database. Use your provider's backup and restore workflow or run
`pg_dump` from a trusted host with access to the production database. Use the
production connection settings and obtain credentials through the secret manager.
For a manual backup, use a full custom-format dump and keep it in the gitignored
`backups/` directory with a timestamped filename. Verify that the backup restores
to a separate database. Schedule downtime if migrations are incompatible with
the running version, and stop writes before the migration in that case. Run only
one deployment at a time.

```sh
production up -d --wait --wait-timeout 120
production ps -a
curl -fsS http://127.0.0.1:8080/api/health/db
```

The migration job should exit with code 0. The API waits for that job,
then verifies database access. The web service waits for API health and
checks the static index. Adjust the probe if WEB_PORT changed.
Verify `/login` and `/api/health/db` through public HTTPS, then exercise
Google sign-in and logout with an authorized account. Confirm that traffic
from separate clients reaches the API with distinct client IPs.

For a migrated club with no owner, verify the club ID and the intended owner's
account before granting access. On an authorized administration host, set
`DATABASE_URL` to the production database and run the command below from a
trusted checkout with dependencies installed. Set the arguments to the verified
club ID and owner email.

```sh
pnpm --filter @chess-club/db db:promote-owner "$CLUB_ID" "$OWNER_EMAIL"
```

If startup fails, inspect `production logs --tail 50 migrate api web` in a
private terminal. Resolve migration errors before retrying. For rollback,
restore the prior release only if it supports the migrated schema. Otherwise
pause writes and coordinate a database restore from the verified backup
before restarting the prior release. Restoring a backup loses later writes.
