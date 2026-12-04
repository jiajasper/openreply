/** End-to-end fixtures. Never run against a real deployment or retained DB. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../app/generated/prisma/client";

const base = process.env.TEST_BASE_URL;
const databaseUrl = process.env.TEST_DATABASE_URL;
if (!base || !databaseUrl) throw Error("TEST_BASE_URL and TEST_DATABASE_URL required");
for (const value of [base, databaseUrl]) {
  if (!["127.0.0.1", "localhost", "[::1]"].includes(new URL(value).hostname)) throw Error("Only loopback test services permitted");
}
if (!new URL(databaseUrl).pathname.startsWith("/openreply_admin_test_")) throw Error("Use a dedicated openreply_admin_test_* disposable database");
const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
const origin = new URL(base).origin;
const suffix = randomBytes(8).toString("hex");
const adminEmail = `admin-${suffix}@example.test`;
const personEmail = `person-${suffix}@example.test`;
const adminToken = randomBytes(32).toString("base64url");
const personToken = randomBytes(32).toString("base64url");
const adminCookie = `authjs.session-token=${adminToken}`;
const personCookie = `authjs.session-token=${personToken}`;
const expires = new Date(Date.now() + 3600000);
let personId = "";
async function request(path: string, cookie?: string, input?: unknown, requestOrigin = origin) {
  return fetch(`${base}${path}`, { redirect: "manual", method: input ? "POST" : "GET", headers: { ...(cookie ? { cookie } : {}), ...(input ? { origin: requestOrigin, "content-type": "application/json" } : {}) }, ...(input ? { body: JSON.stringify(input) } : {}) });
}
async function change(input: unknown, status = 200) {
  const response = await request("/api/admin/management", adminCookie, input);
  assert.equal(response.status, status, await response.clone().text());
  return response.json();
}

async function main() {
try {
  await db.loginAccess.create({ data: { email: adminEmail, isPlatformAdmin: true } });
  const admin = await db.user.create({ data: { email: adminEmail } });
  await db.session.create({ data: { userId: admin.id, sessionToken: adminToken, expires } });
  const workspace = (await change({ action: "create_workspace", name: "HTTP admin fixture", ownerEmail: adminEmail })).data;
  const foreign = (await change({ action: "create_workspace", name: "HTTP foreign fixture", ownerEmail: personEmail })).data;
  personId = (await db.user.findUniqueOrThrow({ where: { email: personEmail } })).id;
  await db.session.create({ data: { userId: personId, sessionToken: personToken, expires } });

  assert.equal((await request("/api/admin/management")).status, 401);
  assert.equal((await request("/api/admin/management", personCookie)).status, 403);
  assert.equal((await request("/api/admin/management", personCookie, { action: "create_workspace", name: "Denied", ownerEmail: personEmail })).status, 403);
  assert.equal((await request("/api/admin/management", adminCookie, { action: "rename_workspace", workspaceId: workspace.id, name: "Denied" }, "https://foreign.example")).status, 403);
  await change({ action: "update_access", email: adminEmail, enabled: false, isPlatformAdmin: true }, 400);
  for (const page of ["/dashboard", "/admin"]) {
    const response = await request(page, adminCookie);
    assert.equal(response.status, 200);
    assert.ok((await response.text()).includes("Administration"));
  }
  assert.equal((await request("/admin", personCookie)).status, 404);

  // Ordinary workspace admins can neither admit new emails nor demote owners.
  await change({ action: "assign_member", workspaceId: workspace.id, email: personEmail, role: "ADMIN" });
  const personSelected = `${personCookie}; openreply-workspace=${workspace.id}`;
  assert.equal((await request("/api/workspace/members", personSelected, { email: `unknown-${suffix}@example.test`, role: "MEMBER" })).status, 403);
  assert.equal((await request("/api/workspace/members", personSelected, { email: adminEmail, role: "MEMBER" })).status, 400);
  assert.equal((await request("/api/admin/management", personSelected)).status, 403);

  const switched = await request("/api/workspaces", personCookie, { workspaceId: workspace.id });
  assert.equal(switched.status, 200);
  assert.match(switched.headers.get("set-cookie") ?? "", /HttpOnly/);
  assert.match(switched.headers.get("set-cookie") ?? "", /SameSite=lax/);
  const selected = await (await request("/api/workspaces", personSelected)).json();
  assert.equal(selected.activeWorkspaceId, workspace.id);
  assert.equal((await request("/api/workspaces", adminCookie, { workspaceId: foreign.id })).status, 403);
  const forged = await (await request("/api/workspaces", `${adminCookie}; openreply-workspace=${foreign.id}`)).json();
  assert.equal(forged.activeWorkspaceId, workspace.id);

  await change({ action: "update_access", email: personEmail, enabled: false, isPlatformAdmin: false });
  assert.equal((await request("/api/workspaces", personCookie)).status, 401);
  assert.equal(await db.session.count({ where: { userId: personId } }), 0);
  assert.equal((await request("/login", personCookie)).status, 200);
  // Simulate an in-flight sign-in creating a session after revocation.
  await db.session.create({ data: { userId: personId, sessionToken: personToken, expires } });
  assert.equal((await request("/api/workspaces", personCookie)).status, 401);
  await change({ action: "update_access", email: personEmail, enabled: true, isPlatformAdmin: false });
  assert.equal((await request("/api/workspaces", personCookie)).status, 200);
  const dataResponse = await request(`/api/admin/management?workspaceId=${workspace.id}`, adminCookie);
  assert.equal(dataResponse.headers.get("cache-control"), "no-store");
  assert.doesNotMatch(await dataResponse.text(), /tokenHash|accessToken|sessionToken/);
  console.log("Admin HTTP verification passed: dashboard/admin access, workspace roles, owner protection, cross-origin denial, workspace switching, and disabled sessions.");
} finally {
  await db.user.deleteMany({ where: { email: { in: [adminEmail, personEmail] } } });
  await db.loginAccess.deleteMany({ where: { email: { in: [adminEmail, personEmail] } } });
  await db.$disconnect();
}

}
main().catch(error => { console.error(error); process.exitCode = 1; });
