/** Destructive fixtures: run only with a disposable loopback test database. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../app/generated/prisma/client";
import { hashServiceToken, newServiceToken } from "../lib/integrations/auth";

const base = process.env.TEST_BASE_URL;
const databaseUrl = process.env.TEST_DATABASE_URL;
if (!base || !databaseUrl) throw Error("TEST_BASE_URL and TEST_DATABASE_URL required");
for (const value of [base, databaseUrl]) {
  if (!["127.0.0.1", "localhost", "[::1]"].includes(new URL(value).hostname)) throw Error("Only loopback test services permitted");
}
if (!new URL(databaseUrl).pathname.startsWith("/openreply_mcp_test_")) throw Error("Use a dedicated openreply_mcp_test_* disposable database");
const testOrigin = new URL(base).origin;

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
const suffix = randomBytes(8).toString("hex");
const ownerId = `mcp_write_http_${suffix}`;
const reader = newServiceToken();
let writer = "";
let sequence = 0;

async function rpc(token: string, method: string, params?: unknown) {
  const response = await fetch(`${base}/api/mcp`, { method: "POST", headers: {
    authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream",
  }, body: JSON.stringify({ jsonrpc: "2.0", id: ++sequence, method, params }) });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  return (await response.json()).result;
}

async function call(token: string, name: string, args: unknown) {
  const result = await rpc(token, "tools/call", { name, arguments: args });
  assert.notEqual(result.isError, true, result.content?.[0]?.text);
  return JSON.parse(result.content[0].text);
}

async function main() {
  try {
    await db.loginAccess.create({ data: { email: `${suffix}@example.test` } });
    await db.user.create({ data: { id: ownerId, email: `${suffix}@example.test` } });
    const workspace = await db.workspace.create({ data: { name: "MCP write HTTP fixture", ownerId } });
    const other = await db.workspace.create({ data: { name: "Other fixture", ownerId } });
    const account = await db.instagramAccount.create({ data: { workspaceId: workspace.id, instagramId: suffix, username: "fixture", accessToken: "dummy-local-only" } });
    const foreignAccount = await db.instagramAccount.create({ data: { workspaceId: other.id, instagramId: `${suffix}_other`, username: "foreign", accessToken: "dummy-local-only" } });
    await db.serviceKey.create({ data: { workspaceId: workspace.id, name: "HTTP reader", tokenHash: hashServiceToken(reader), scopes: ["campaigns:read"], expiresAt: new Date(Date.now() + 3600000) } });
    // A newly generated dummy local session tests the same owner-only key
    // creation endpoint the UI uses. Never reuse a real user's session.
    const sessionToken = randomBytes(32).toString("base64url");
    await db.workspaceMember.create({ data: { workspaceId: workspace.id, userId: ownerId, role: "OWNER" } });
    await db.session.create({ data: { userId: ownerId, sessionToken, expires: new Date(Date.now() + 3600000) } });
    const sessionHeaders = { cookie: `authjs.session-token=${sessionToken}` };
    const keyResponse = await fetch(`${base}/api/integrations/keys`, { method: "POST", headers: { ...sessionHeaders, origin: testOrigin, "content-type": "application/json" }, body: JSON.stringify({ name: "HTTP manager", days: 30, scopes: ["campaigns:read", "campaigns:write"] }) });
    assert.equal(keyResponse.status, 201);
    const keyOutput = await keyResponse.json();
    assert.deepEqual(keyOutput.key.scopes, ["campaigns:read", "campaigns:write"]);
    assert.equal(keyOutput.key.tokenHash, undefined);
    writer = keyOutput.token;
    assert.match(writer, /^orp_[A-Za-z0-9_-]{43}$/);
    const page = await fetch(`${base}/integrations`, { headers: sessionHeaders });
    assert.equal(page.status, 200);
    assert.ok((await page.text()).includes("Read and manage campaigns"));
    const init = await rpc(writer, "initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "mutation-test", version: "1" } });
    assert.equal(init.serverInfo.version, "1.1.0");
    const readTools = (await rpc(reader, "tools/list")).tools;
    assert.equal(readTools.length, 4);
    assert.ok(readTools.every((tool: { annotations: { readOnlyHint: boolean } }) => tool.annotations.readOnlyHint));
    assert.equal((await rpc(writer, "tools/list")).tools.length, 8);
    assert.equal((await rpc(reader, "tools/call", { name: "create_campaign", arguments: {} })).isError, true);
    assert.equal((await call(reader, "list_instagram_accounts", {})).length, 1);

    const draft = await call(writer, "create_campaign", {
      name: "HTTP draft", instagramAccountId: account.id, matchAnyPost: true, keywords: ["GUIDE"], dmMessage: "Test-only message",
      trackedDestinationUrl: "https://example.test/guide", secondaryDestinationUrl: "https://example.test/second", secondaryButtonLabel: "Second",
    });
    assert.equal(draft.isActive, false);
    assert.equal(draft.reportShareSlug, undefined);
    assert.equal(draft.secondaryDestinationUrl, "https://example.test/second");
    const beforeLinks = await db.trackedLink.findMany({ where: { automationId: draft.id }, orderBy: { position: "asc" } });
    const edited = await call(writer, "update_campaign", { id: draft.id, changes: { dmMessage: "Edited test message", secondaryButtonLabel: "Read more" } });
    assert.equal(edited.secondaryButtonLabel, "Read more");
    assert.deepEqual(edited.keywords, ["GUIDE"]);
    assert.equal(edited.isActive, false);
    assert.equal((await rpc(writer, "tools/call", { name: "update_campaign", arguments: { id: draft.id, changes: { isActive: true } } })).isError, true);
    assert.equal((await rpc(writer, "tools/call", { name: "update_campaign", arguments: { id: draft.id, changes: { instagramAccountId: foreignAccount.id } } })).isError, true);
    assert.deepEqual((await db.trackedLink.findMany({ where: { automationId: draft.id }, orderBy: { position: "asc" } })).map(link => link.slug), beforeLinks.map(link => link.slug));

    assert.equal((await call(writer, "activate_campaign", { id: draft.id })).isActive, true);
    assert.equal((await call(writer, "pause_campaign", { id: draft.id })).isActive, false);
    assert.equal(await db.dmLog.count({ where: { automationId: draft.id } }), 0);
    await db.dmLog.create({ data: { workspaceId: workspace.id, automationId: draft.id, instagramAccountId: account.id, commenterId: "fixture", commentId: suffix, commentText: "Fixture only", status: "SENT" } });
    await db.linkClick.create({ data: { workspaceId: workspace.id, automationId: draft.id, instagramAccountId: account.id, trackedLinkId: beforeLinks[0].id } });
    const stats = await call(reader, "get_campaign_stats", { id: draft.id });
    assert.equal(stats.rawClicks, 1);
    assert.deepEqual(stats.statuses, [{ status: "SENT", _count: { _all: 1 } }]);
    assert.deepEqual(await call(reader, "get_campaign", { id: draft.id }), await call(writer, "get_campaign", { id: draft.id }));
    console.log("PASS: real HTTP MCP discovery, scope enforcement, draft creation, partial edits, account boundaries, activation, pause, stable links, and campaign analytics. No messages sent.");
  } finally {
    await db.user.deleteMany({ where: { id: ownerId } });
    await db.loginAccess.deleteMany({ where: { email: `${suffix}@example.test` } });
    await db.$disconnect();
  }
}

void main().catch(error => { console.error(error); process.exitCode = 1; });
