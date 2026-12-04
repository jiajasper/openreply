import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { Client } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "../app/generated/prisma/client";

const state = vi.hoisted(() => ({ db: undefined as unknown as import("../app/generated/prisma/client").PrismaClient }));
vi.mock("@/lib/db/client", () => ({ get prisma() { return state.db; } }));
import { applyAdminAction, getAdminData } from "../lib/admin/management";
import { bootstrapLoginAccess, getLoginAccess, isEmailAllowedToSignIn } from "../lib/login-access";
import { getActiveWorkspaceMembership } from "../lib/active-workspace";
import { acceptPendingInvitationsForUser } from "../lib/workspace";

const databaseUrl = process.env.TEST_DATABASE_URL;
const schema = `admin_${randomBytes(5).toString("hex")}`;
let sql: Client;
const admin = "jasper@nomo.codes";
const change = (input: unknown) => applyAdminAction(" Jasper@Nomo.codes ", input);

describe.skipIf(!databaseUrl)("platform administration on real PostgreSQL", () => {
  beforeAll(async () => {
    sql = new Client({ connectionString: databaseUrl });
    await sql.connect();
    await sql.query(`CREATE SCHEMA "${schema}"`);
    await sql.query(`SET search_path TO "${schema}"`);
    const root = path.join(__dirname, "..", "prisma", "migrations");
    for (const dir of readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
      await sql.query(readFileSync(path.join(root, dir.name, "migration.sql"), "utf8"));
    }
    state.db = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }, { schema }) });
    await state.db.user.create({ data: { id: "jasper", email: "Jasper@nomo.codes" } });
    await state.db.workspace.create({ data: { id: "original", name: "Original", ownerId: "jasper", members: { create: { id: "owner-member", userId: "jasper", role: "OWNER" } } } });
  }, 60_000);

  afterAll(async () => {
    await state.db?.$disconnect();
    if (sql) { await sql.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); await sql.end(); }
  });

  it("requires an explicit initial admin and rolls back an invalid bootstrap", async () => {
    await expect(bootstrapLoginAccess({})).rejects.toThrow("BOOTSTRAP_ADMIN_EMAIL");
    expect(await state.db.loginAccess.count()).toBe(0);
    await expect(bootstrapLoginAccess({ adminEmail: admin, allowedEmails: "invalid" })).rejects.toThrow();
    expect(await state.db.loginAccess.count()).toBe(0);
  });

  it("bootstraps Jasper case-insensitively without replacing his normal owner membership", async () => {
    expect(await bootstrapLoginAccess({ adminEmail: " Jasper@nomo.codes ", allowedEmails: " Jasper@nomo.codes,member@example.test " })).toMatchObject({ initialized: true, entries: 2 });
    expect(await getLoginAccess("JASPER@NOMO.CODES")).toMatchObject({ enabled: true, isPlatformAdmin: true });
    expect(await isEmailAllowedToSignIn(" Jasper@nomo.codes ")).toBe(true);
    expect(await state.db.user.count()).toBe(1);
    expect(await getActiveWorkspaceMembership("jasper", null)).toMatchObject({ workspaceId: "original", role: "OWNER" });
    for (const email of [null, undefined, "", "stranger@example.test"]) expect(await isEmailAllowedToSignIn(email)).toBe(false);
  });

  it("admits and assigns an email before first login, reusing mixed-case users", async () => {
    await state.db.user.create({ data: { id: "mixed", email: "Mixed@Example.test" } });
    await change({ action: "grant_access", email: " MIXED@example.test ", workspaceId: "original", role: "ADMIN" });
    expect(await state.db.user.count({ where: { email: { equals: "mixed@example.test", mode: "insensitive" } } })).toBe(1);
    expect(await state.db.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId: "original", userId: "mixed" } } })).toMatchObject({ role: "ADMIN" });
    expect(await getLoginAccess("mixed@example.test")).toMatchObject({ isPlatformAdmin: false });
    await expect(applyAdminAction("mixed@example.test", { action: "create_workspace", name: "Unauthorized", ownerEmail: admin })).rejects.toMatchObject({ status: 403 });
  });

  it("atomically rolls back an admission if its requested workspace does not exist", async () => {
    await expect(change({ action: "grant_access", email: "rollback@example.test", workspaceId: "missing" })).rejects.toMatchObject({ status: 404 });
    expect(await getLoginAccess("rollback@example.test")).toBeNull();
    expect(await state.db.user.count({ where: { email: "rollback@example.test" } })).toBe(0);
  });

  it("creates another workspace for the same owner and verifies workspace selection membership", async () => {
    const second = await change({ action: "create_workspace", name: "Second", ownerEmail: "Jasper@nomo.codes" });
    expect("id" in second).toBe(true);
    if (!("id" in second)) throw Error("Missing workspace id");
    expect(await getActiveWorkspaceMembership("jasper", second.id)).toMatchObject({ workspaceId: second.id, role: "OWNER" });
    expect(await getActiveWorkspaceMembership("mixed", second.id)).toMatchObject({ workspaceId: "original", role: "ADMIN" });
    await change({ action: "assign_member", workspaceId: second.id, email: "mixed@example.test", role: "MEMBER" });
    expect(await getActiveWorkspaceMembership("mixed", second.id)).toMatchObject({ workspaceId: second.id, role: "MEMBER" });
    await change({ action: "rename_workspace", workspaceId: second.id, name: "Renamed" });
    expect(await state.db.workspace.findUnique({ where: { id: second.id } })).toMatchObject({ name: "Renamed" });
    const membership = await state.db.workspaceMember.findUniqueOrThrow({ where: { workspaceId_userId: { workspaceId: second.id, userId: "mixed" } } });
    await change({ action: "remove_member", memberId: membership.id });
    expect(await getActiveWorkspaceMembership("mixed", second.id)).toMatchObject({ workspaceId: "original" });
  });

  it("protects the workspace owner and the acting platform administrator", async () => {
    await expect(change({ action: "assign_member", workspaceId: "original", email: admin, role: "MEMBER" })).rejects.toMatchObject({ status: 400 });
    await expect(change({ action: "remove_member", memberId: "owner-member" })).rejects.toMatchObject({ status: 400 });
    for (const values of [{ enabled: false, isPlatformAdmin: true }, { enabled: true, isPlatformAdmin: false }]) {
      await expect(change({ action: "update_access", email: "Jasper@nomo.codes", ...values })).rejects.toMatchObject({ status: 400 });
    }
    await state.db.workspaceInvitation.create({ data: { workspaceId: "original", email: admin, role: "MEMBER", token: "owner-invite", invitedByUserId: "mixed", expiresAt: new Date(Date.now() + 60_000) } });
    await acceptPendingInvitationsForUser("jasper", "Jasper@nomo.codes");
    expect(await state.db.workspaceMember.findUnique({ where: { id: "owner-member" } })).toMatchObject({ role: "OWNER" });
  });

  it("invalidates sessions immediately and bootstrap never restores revoked permissions", async () => {
    await state.db.session.create({ data: { sessionToken: "private-session", userId: "mixed", expires: new Date(Date.now() + 60_000) } });
    await change({ action: "update_access", email: "Mixed@example.test", enabled: false, isPlatformAdmin: false });
    expect(await state.db.session.count({ where: { userId: "mixed" } })).toBe(0);
    expect(await isEmailAllowedToSignIn("Mixed@example.test")).toBe(false);
    expect(await bootstrapLoginAccess({ adminEmail: "intruder@example.test", allowedEmails: "mixed@example.test" })).toEqual({ initialized: false });
    expect(await isEmailAllowedToSignIn("mixed@example.test")).toBe(false);
    expect(await getLoginAccess("intruder@example.test")).toBeNull();
    await expect(change({ action: "assign_member", workspaceId: "original", email: "mixed@example.test", role: "ADMIN" })).rejects.toMatchObject({ status: 400 });
  });

  it("does not leak secrets in administrative data and can revoke a workspace key", async () => {
    await state.db.instagramAccount.create({ data: { id: "instagram", workspaceId: "original", instagramId: "instagram", username: "jasper", accessToken: "private-provider-token" } });
    await state.db.serviceKey.create({ data: { id: "key", workspaceId: "original", name: "Shared MCP", tokenHash: "private-hash", scopes: ["campaigns:read"], expiresAt: new Date(Date.now() + 60_000) } });
    const data = await getAdminData("JASPER", "original");
    expect(data.people).toHaveLength(1);
    expect(data.people[0]).toMatchObject({ email: admin, isPlatformAdmin: true, userId: "jasper" });
    expect(JSON.stringify(data)).not.toMatch(/private-provider-token|private-hash|private-session|accessToken|tokenHash|sessionToken/);
    await change({ action: "revoke_key", keyId: "key" });
    expect((await state.db.serviceKey.findUniqueOrThrow({ where: { id: "key" } })).revokedAt).toBeInstanceOf(Date);
  });

  it("serializes cross-admin disabling and rechecks a stale actor after acquiring the lock", async () => {
    for (const email of ["admin-a@example.test", "admin-b@example.test"]) await change({ action: "grant_access", email, isPlatformAdmin: true });
    const results = await Promise.allSettled([
      applyAdminAction("admin-a@example.test", { action: "update_access", email: "admin-b@example.test", enabled: false, isPlatformAdmin: false }),
      applyAdminAction("admin-b@example.test", { action: "update_access", email: "admin-a@example.test", enabled: false, isPlatformAdmin: false }),
    ]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter(result => result.status === "rejected")).toMatchObject([{ reason: { status: 403 } }]);
    expect(await state.db.loginAccess.count({ where: { enabled: true, isPlatformAdmin: true } })).toBe(2);
  });
});
