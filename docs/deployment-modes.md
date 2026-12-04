# Production deployment modes

Both configurations are kept in this repository. Render is the active
production mode as of 2026-12-04. The public address is
`https://openreply.mixbash.com` in either mode.

| | Render | Local Mac + Cloudflare Tunnel |
| --- | --- | --- |
| Web and DM worker | Separate Render services | PM2 processes on the Mac |
| PostgreSQL and Redis | Private Render datastores | Local services configured in `.env` |
| HTTPS entry point | Render custom domain | Cloudflare Tunnel |
| Service configuration | [`render.yaml`](../render.yaml) | [`ecosystem.config.js`](../ecosystem.config.js) |
| Tunnel configuration | Not used | [`cloudflared.example.yml`](../deploy/local/cloudflared.example.yml) |
| Setup reference | [Render runbook](deploy-render.md) | [Mac setup guide, Phase 1](../AGENT-DEPLOY-GUIDE.md) |

Keep one production worker and one authoritative database/queue pair active.
Switching modes is a data handover followed by a DNS change. The local
database retained after the Render migration is a historical copy; copy the
current production data back before activating it again.

## Local mode files

The PM2 configuration starts `openreply-web`, `openreply-worker`, and
`cloudflared`. Its working directory follows the repo location. The web uses
a production build on port 3000; the worker also runs periodic maintenance.

PM2's tunnel process reads `~/.cloudflared/config.yml`. The example in the
repo preserves the tunnel ID, hostname, and ingress settings. Set its
`credentials-file` to the private JSON file on the host when configuring a
new machine. The existing host's tunnel config and credential file are
retained under `~/.cloudflared/`.

App secrets live in the ignored `.env`. Private database and Redis migration
backups are in the ignored `.backups/` directory. Tunnel credentials and
Cloudflare administration tokens stay outside tracked configuration.

## Switch from Render to local

1. Prepare the local Postgres and Redis services and configure `.env` with
   their URLs, the existing public URL, and the current production app secrets.
   Preserve `ENCRYPTION_KEY` and `NEXTAUTH_SECRET` exactly.
2. Build the app locally. Check the tunnel configuration and credentials.
3. Put the Render web service into maintenance and gracefully stop its worker.
   Take the final database and queue snapshots after writes have stopped.
   Temporarily allow only the migration client's IP if external datastore
   access is needed.
4. Restore the current Render database and Redis state locally. Include all
   tables, migration records, queued jobs, deduplication state, and TTLs.
   Compare table counts and content hashes in UTC. Exclude old worker
   heartbeats and transient worker locks from Redis migration.
5. Activate the local processes:

   ```bash
   npm run db:generate
   npm run db:migrate
   npm run access:bootstrap
   pm2 start ecosystem.config.js
   pm2 save
   ```

6. Verify local `/api/health`, then change the `openreply` CNAME to
   `a08a1814-3391-48b9-881b-964d5d1d6372.cfargotunnel.com` with Cloudflare
   proxying enabled. Verify public HTTPS, login, webhooks, and worker health.
7. Keep the Render services stopped while local mode is active. Remove
   temporary external datastore access rules.

The app must be built before step 5: `npm ci` followed by `npm run build`.
The existing Meta callback URLs stay the same because the hostname is kept.

## Switch from local to Render

1. Prepare the Render services and private datastores using the
   [Render runbook](deploy-render.md). Copy current app secrets to both app
   services, keeping the encryption and tracking keys unchanged.
2. Pause the local web app and gracefully stop the local worker for the final
   snapshot. Restore the current local database and queue state into Render,
   then verify the copy. Keep the source data as a backup.
3. Deploy the Render web service and worker. Verify the Render origin's
   `/api/health` reports `ok` with a healthy worker.
4. Set the `openreply` CNAME to `openreply-web-ictn.onrender.com`, disable
   Cloudflare proxying for Render's domain verification, and verify HTTPS.
5. Stop or remove the three local PM2 processes and save PM2's process list.
   Confirm the public site remains healthy after the tunnel is stopped.
6. Remove temporary external datastore access rules. Retain the local repo
   configuration and tunnel credentials for a later switch.

Redis and Valkey may use incompatible binary DUMP formats. The completed
migration copied logical key values and stream entry IDs when RESTORE rejected
the binary payload. Preserve TTLs and verify the transferred values.
