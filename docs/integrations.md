# Campaign API and MCP

Workspace owners and admins can create keys at **API & MCP** (`/integrations`).
The UI offers 30, 60 or 90 days (default: 30). The API accepts whole days from
1 to 90. Existing keys are never extended. Copy the token at creation; only its
SHA-256 hash is stored. Revocation takes effect on subsequent authenticated requests.
Use HTTPS and never put a token in a URL, source control, screenshots or prompts.
Keys belong to the workspace, not their creator, and remain valid until expiry,
revocation or workspace deletion. Review keys when team members leave.

New keys default to **Read only** (`campaigns:read`). Select **Read and manage
campaigns** to additionally grant `campaigns:write`. Existing keys keep their
original permissions; create a new key to grant management access. The key
list displays each key's actual scopes. No database migration is needed for
the new scope.

Apply migrations and regenerate Prisma before starting the new web version:

```sh
npm run db:migrate
npm run db:generate
```

The additive migration only creates `ServiceKey`; it does not change campaigns,
authentication providers or worker behavior. `REDIS_URL` is required for service
requests. Each key allows 120 requests per fixed 60-second window. Redis failures
reject requests with 503 instead of disabling the limiter.

## MCP clients

Connect to `https://YOUR-DOMAIN/api/mcp` using Streamable HTTP and a custom header:

```text
Authorization: Bearer <service-key>
```

There is no OAuth server, dynamic client registration or token in the URL.
In Claude, use **No authentication** plus this custom request header **only if
your client offers request headers**. Clients requiring OAuth are not supported.
Never switch to public access to work around a client limitation.

Read tools (scope `campaigns:read`):

- `list_campaigns`: up to 100 compact campaign summaries, newest first.
- `get_campaign` with `{ "id": "..." }`: settings, ordered `trackedLinks`, and
  `trackedDestinationUrl`, `secondaryDestinationUrl`, `secondaryButtonLabel`.
  Missing links are `[]` / `null`. Link order matches the existing DM worker.
- `get_campaign_stats` with `{ "id": "..." }`: aggregate send outcomes and raw
  link requests. These are **not** unique recipients or CRM conversions.
- `list_instagram_accounts`: up to 100 connected workspace accounts with safe
  IDs and names, for choosing an `instagramAccountId` when creating a campaign.

Management tools (scope `campaigns:write`):

- `create_campaign`: create an **inactive draft** with campaign settings and
  up to two tracked destination links. It uses the dashboard's field limits,
  defaults, and normalization. `isActive` cannot be supplied. If the Instagram
  account is omitted, the most recently connected workspace account is used.
- `update_campaign` with `{ "id": "...", "changes": { ... } }`: update only
  supplied settings. Campaign and link changes are atomic. Existing tracked
  link slugs and their history are retained when URLs or button labels change.
  Updates to active campaigns apply to subsequent worker processing.
- `activate_campaign` with `{ "id": "..." }`: validate and enable automatic
  replies. This can lead to Instagram messages, including replies to recent
  comments found by the worker's reconciliation pass.
- `pause_campaign` with `{ "id": "..." }`: stop starting new replies for a
  campaign. An in-flight send can finish. Invalid legacy campaigns can still
  be paused.

Tool discovery includes only tools permitted by the key. Scope checks are
also enforced on direct calls. Every mutation is workspace-scoped and checks
account ownership. `update_campaign` cannot change status, workspace, report
sharing, or provider credentials. Use the status tools for activation/pause.
None of these tools directly sends a message or calls the provider API.

Example `create_campaign` arguments:

```json
{
  "name": "Free guide",
  "instagramAccountId": "ACCOUNT_ID_FROM_LIST_INSTAGRAM_ACCOUNTS",
  "matchAnyPost": true,
  "keywords": ["GUIDE"],
  "dmMessage": "Here is your guide!",
  "trackedDestinationUrl": "https://example.com/guide",
  "linkButtonLabel": "Get the guide"
}
```

Read the returned draft with `get_campaign`, then call `activate_campaign`
with its ID when ready. Repeating `create_campaign` creates another draft;
it is advertised as non-idempotent. Retry status changes and updates by ID.

Example partial edit:

```json
{
  "id": "CAMPAIGN_ID",
  "changes": {
    "dmMessage": "Your updated guide is here!",
    "trackedDestinationUrl": "https://example.com/new-guide"
  }
}
```

Choose a specific `postId`, `matchAnyPost`, or `pendingNextReel`. When changing
target modes, explicitly turn off the previous mode and clear `postId` for
any-post/next-reel targeting. Supply keywords or enable `matchAnyWord`.
For links, an omitted/null URL preserves the existing link; `""` removes it.
Destinations supplied through MCP must be HTTP(S) URLs. A second-button label
can be edited by itself when a second link exists.

## REST

REST remains read-only. Use the same Bearer header with `campaigns:read`:

```text
GET /api/v1/campaigns
GET /api/v1/campaigns?id=<campaign-id>
GET /api/v1/campaigns?id=<campaign-id>&stats=1
```

Responses use `{ "data": ... }`. Lists are capped at 100; pagination is not yet
provided. Detail responses use an explicit safe projection: no provider tokens,
report-share secrets, recipient logs or account relations. A campaign outside
the key's workspace returns 404. Invalid/expired/revoked keys return 401, missing
scope returns 403, rate limits return 429. Results are `Cache-Control: no-store`.

Admin key management uses session authentication at `/api/integrations/keys`:
GET lists metadata (never hashes/tokens), POST creates a key, DELETE with `?id=`
revokes it. A supplied Origin must match `NEXTAUTH_URL` (or the request origin).
JSON request bodies are bounded to 64 KiB including streamed/chunked requests.

## Verification

`npm test` includes mocked authentication/route tests. Set `TEST_DATABASE_URL`
to a disposable local PostgreSQL database to also exercise full migrations,
workspace isolation, deterministic link ordering and fixed key expiration.
The DB suites create and remove their own schemas.

For actual HTTP verification, migrate a **disposable local** database, start
the web app with that `DATABASE_URL`, local `REDIS_URL` and loopback
`NEXTAUTH_URL`, then run:

```sh
TEST_BASE_URL=http://127.0.0.1:3317 \
TEST_DATABASE_URL=postgresql://postgres:local-test@127.0.0.1:54456/postgres \
npx tsx scripts/verify-readonly-integrations.ts
```

The script refuses non-loopback URLs, creates dummy fixtures and keys, and
removes its test user/workspace in `finally`. It must never run against a real
deployment, including one tunneled through localhost. No Meta messages are sent.

`__tests__/mcp-campaign-writes.db.test.ts` additionally covers draft creation,
workspace/account isolation, rollback after a failed link write, concurrent
target-mode changes, activation, pause, and preservation of omitted settings.

For actual HTTP mutation checks, use a disposable loopback database named
`openreply_mcp_test_*`, migrate it, and start an isolated local web server and
Redis instance. Then run:

```sh
TEST_BASE_URL=http://127.0.0.1:3317 \
TEST_DATABASE_URL=postgresql://USER:PASSWORD@127.0.0.1:5432/openreply_mcp_test_EXAMPLE \
npx tsx scripts/verify-campaign-mutations.ts
```

This script creates only dummy local accounts and verifies discovery, key
scopes, creation, editing, activation, pausing, and analytics through HTTP.
Run the web server without a worker; the script never sends messages.
