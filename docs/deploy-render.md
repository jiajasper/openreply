# Render deployment

OpenReply runs as a native Node 24 web service and a separate background
worker, with PostgreSQL 17 and persistent Redis-compatible Key Value storage.
All four resources are in Singapore. The public URL remains
`https://openreply.mixbash.com`.

Migration completed on 2026-12-04. All 20 database tables matched the final
source snapshot by row count and content hash. DNS and HTTPS are verified,
and the public health check passes with all Mac processes removed from PM2.
Postgres and Key Value accept private Render connections only.

The Render origin is `https://openreply-web-ictn.onrender.com`. Cloudflare DNS
must point the `openreply` CNAME to `openreply-web-ictn.onrender.com`, with
proxying disabled while Render verifies the domain and issues its certificate.
Cloudflare Tunnel and the Mac processes are no longer needed after cutover.
Their repo configuration and local credentials are retained for the
[local deployment mode](deployment-modes.md).

## Configuration

`render.yaml` describes the services. The initial migration was provisioned
through the Render CLI/API, rather than a managed Blueprint. Check existing
resources before applying the file to avoid creating duplicate services.

The web service builds with `npm ci --include=dev && npm run build`, runs
`npx prisma migrate deploy && npm run access:bootstrap` before deploy, and starts with `npm start`.
The worker builds with `npm ci --include=dev && npm run db:generate` and starts
with `npm run worker`. `ENV_FILE=/dev/null` lets that command use Render's
environment without a local `.env` file.

Both services use private Render datastore URLs. App secrets were transferred
from the existing private `.env`. Preserve `ENCRYPTION_KEY` and
`NEXTAUTH_SECRET`: connected account tokens and tracking signatures depend on
them. Cloudflare administration credentials do not belong on the app services.

Render ignores `sync: false` in environment groups, so the Blueprint declares
secret prompts on each service. Supply the same values to both services.
For SMTP or Unified Login, additionally copy the corresponding optional
variables from `.env.example` to both services.

Set `BOOTSTRAP_ADMIN_EMAIL` on the web service before the initial administration
deploy. The bootstrap imports `ALLOWED_EMAILS` once. Subsequent onboarding and
workspace assignments happen at `/admin` without a deploy. See
[administration](administration.md).

## Deployments and monitoring

Automatic deploys are currently disabled. Both services link to the existing
`feat/dsh-status-plugin` branch. Web and worker can deploy independently; use
Render's deploy history to check their running commits. Change the linked
branch deliberately before enabling automatic deployment.

Use the default TCP health check for Render web liveness.
`GET /api/health` is the external readiness check: it checks Postgres, Redis,
queue consumption, and the worker heartbeat. Using it for web liveness would
restart the web app when the separate worker is redeploying.

The worker runs token refresh, follower snapshots, next-reel attachment, and
comment reconciliation. Do not also run `scripts/cron.sh` or another scheduler.
Keep Key Value on `noeviction` with journal/snapshot persistence.

## Migration and rollback

Take a custom-format PostgreSQL dump before changing the source. For the final
copy, stop the source web and worker, confirm no active queue jobs, and take a
final dump. Restore all tables, including `_prisma_migrations`, into the new
database. Compare row counts and content hashes using UTC on both connections;
PostgreSQL renders timezone-aware migration timestamps in the session timezone.

Migrate Redis queue data and remaining TTLs while the source processes are
stopped. Exclude the old heartbeat and transient stalled-check lock. Start one
worker after the database and Redis state agree. Switch DNS after the Render
services pass validation, then remove temporary external datastore access.

Redis 8.4 produced DUMP payloads that Render's Valkey could not read. The
migration preserved the logical string, hash, sorted-set, and stream values
instead, including stream entry IDs. All six transferred keys matched before
the new worker started. Do not assume binary DUMP/RESTORE compatibility.

The original local database is retained. Private migration backups belong
under `.backups/`, which is ignored by Git. If rolling back after Render has
received new writes, copy the current Render data back first; starting the old
database immediately would lose those writes.
