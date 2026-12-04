import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { Client } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "../app/generated/prisma/client";

const state = vi.hoisted(() => ({ db: undefined as unknown as import("../app/generated/prisma/client").PrismaClient }));
vi.mock("@/lib/db/client", () => ({ get prisma() { return state.db; } }));
import { callTool } from "../lib/integrations/mcp";

const databaseUrl = process.env.TEST_DATABASE_URL;
const schema = `mcp_writes_${randomBytes(5).toString("hex")}`;
const context = { workspaceId: "workspace", keyId: "writer", scopes: ["campaigns:read", "campaigns:write"] };
const createInput = { name: "Guide", instagramAccountId: "account", matchAnyPost: true, keywords: ["LINK"], dmMessage: "Your guide" };
let sql: Client;

const stored = () => state.db.automation.findUniqueOrThrow({ where: { id: "campaign" }, include: { trackedLinks: { orderBy: { position: "asc" } } } });
const update = (changes: unknown, id = "campaign") => callTool(context, "update_campaign", { id, changes });

describe.skipIf(!databaseUrl)("campaign mutations on real PostgreSQL", () => {
  beforeAll(async () => {
    sql = new Client({ connectionString: databaseUrl });
    await sql.connect();
    await sql.query(`CREATE SCHEMA "${schema}"`);
    await sql.query(`SET search_path TO "${schema}"`);
    const migrations = path.join(__dirname, "..", "prisma", "migrations");
    for (const dir of readdirSync(migrations, { withFileTypes: true }).filter(d => d.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
      await sql.query(readFileSync(path.join(migrations, dir.name, "migration.sql"), "utf8"));
    }
    // A controlled database failure proves campaign + link saves roll back.
    await sql.query('ALTER TABLE "TrackedLink" ADD CONSTRAINT reject_test_link CHECK ("destinationUrl" <> \'https://example.test/reject\')');
    state.db = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }, { schema }) });
    await state.db.user.create({ data: { id: "owner", email: "mcp-writes@example.test" } });
    for (const [id, accountId] of [["workspace", "account"], ["other", "foreign-account"]]) {
      await state.db.workspace.create({ data: { id, name: id, ownerId: "owner" } });
      await state.db.instagramAccount.create({ data: { id: accountId, workspaceId: id, instagramId: accountId, username: id, accessToken: "private-provider-token" } });
    }
    await state.db.automation.create({ data: { id: "foreign", workspaceId: "other", instagramAccountId: "foreign-account", name: "Foreign", matchAnyPost: true, keywords: ["PRIVATE"], dmMessage: "Private", isActive: false } });
  }, 60_000);

  beforeEach(async () => {
    await state.db.automation.deleteMany({ where: { workspaceId: "workspace" } });
    await state.db.automation.create({ data: {
      id: "campaign", workspaceId: "workspace", instagramAccountId: "account", name: "Original",
      matchAnyPost: true, keywords: ["LINK"], dmMessage: "Original message", isActive: false,
      reportShareSlug: "private-share-slug", followUpDelayMinutes: 0,
      trackedLinks: { create: [
        { workspaceId: "workspace", slug: "primary", label: "Primary campaign link", destinationUrl: "https://example.test/primary", position: 0 },
        { workspaceId: "workspace", slug: "secondary", label: "Second", destinationUrl: "https://example.test/secondary", position: 1 },
      ] },
    } });
  });

  afterAll(async () => {
    await state.db?.$disconnect();
    if (sql) { await sql.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); await sql.end(); }
  });

  it("creates a complete inactive draft and returns safe ordered settings", async () => {
    const result = await callTool(context, "create_campaign", { ...createInput, trackedDestinationUrl: "https://example.test/one", secondaryDestinationUrl: "https://example.test/two", secondaryButtonLabel: "Read more" });
    expect(result).toMatchObject({ name: "Guide", isActive: false, instagramAccountId: "account", trackedDestinationUrl: "https://example.test/one", secondaryDestinationUrl: "https://example.test/two", secondaryButtonLabel: "Read more" });
    expect(JSON.stringify(result)).not.toMatch(/private-provider-token|reportShareSlug|tokenHash/);
    expect(await state.db.dmLog.count()).toBe(0);
  });

  it("supports write-only keys without committing and then failing a read-scope check", async () => {
    const result = await callTool({ ...context, scopes: ["campaigns:write"] }, "create_campaign", createInput);
    expect(result).toMatchObject({ name: "Guide", isActive: false });
  });

  it("selects a workspace account when the account is omitted", async () => {
    expect(await callTool(context, "create_campaign", { ...createInput, instagramAccountId: undefined })).toMatchObject({ instagramAccountId: "account" });
  });

  it.each([
    { isActive: true }, { workspaceId: "other" }, { reportShareSlug: "leak" },
    { matchAnyPost: false }, { keywords: [] }, { keywords: [" "] },
    { openingDmEnabled: true }, { pendingNextReel: true },
    { trackedDestinationUrl: "javascript:alert(1)" }, { dmMessage: " " },
  ])("rejects invalid or privileged create input %j", async extra => {
    await expect(callTool(context, "create_campaign", { ...createInput, ...extra })).rejects.toMatchObject({ status: 400 });
    expect(await state.db.automation.count({ where: { workspaceId: "workspace" } })).toBe(1);
  });

  it("rejects accounts in another workspace before creating anything", async () => {
    await expect(callTool(context, "create_campaign", { ...createInput, instagramAccountId: "foreign-account" })).rejects.toMatchObject({ status: 404 });
    expect(await state.db.automation.count({ where: { workspaceId: "workspace" } })).toBe(1);
  });

  it("patches supplied fields while retaining other settings and link identities", async () => {
    const before = await stored();
    await update({ dmMessage: "Changed" });
    const after = await stored();
    expect(after).toEqual({ ...before, dmMessage: "Changed", updatedAt: after.updatedAt });
    expect(after.isActive).toBe(false);
    expect(after.keywords).toEqual(["LINK"]);
  });

  it("edits an active campaign without changing its active status", async () => {
    await callTool(context, "activate_campaign", { id: "campaign" });
    await update({ name: "Renamed" });
    expect(await stored()).toMatchObject({ name: "Renamed", isActive: true });
  });

  it("updates both links without swapping their order or replacing slugs", async () => {
    await update({ trackedDestinationUrl: "https://example.test/new-one", secondaryDestinationUrl: "https://example.test/new-two", secondaryButtonLabel: "New second" });
    const { trackedLinks } = await stored();
    expect(trackedLinks.map(link => [link.slug, link.destinationUrl, link.position])).toEqual([
      ["primary", "https://example.test/new-one", 0], ["secondary", "https://example.test/new-two", 1],
    ]);
  });

  it("supports a second-button label-only patch", async () => {
    await update({ secondaryButtonLabel: "New label" });
    expect((await stored()).trackedLinks[1]).toMatchObject({ slug: "secondary", label: "New label", destinationUrl: "https://example.test/secondary" });
  });

  it("clears a second-button label to the default without changing its URL", async () => {
    await update({ secondaryButtonLabel: null });
    expect((await stored()).trackedLinks[1]).toMatchObject({ slug: "secondary", label: "Open link", destinationUrl: "https://example.test/secondary" });
  });

  it("keeps single public-reply edits consistent with the variations the worker reads", async () => {
    await state.db.automation.update({ where: { id: "campaign" }, data: { publicReplyEnabled: true, publicReplyMessage: "Old", publicReplyMessages: ["Old"] } });
    await update({ publicReplyMessage: "New" });
    expect(await stored()).toMatchObject({ publicReplyMessage: "New", publicReplyMessages: ["New"] });
    await update({ publicReplyMessage: null });
    expect(await stored()).toMatchObject({ publicReplyMessage: null, publicReplyMessages: [] });
  });

  it.each([
    {}, { isActive: true }, { workspaceId: "other" }, { reportShareEnabled: true },
    { keywords: [] }, { openingDmEnabled: true }, { matchAnyPost: false },
    { pendingNextReel: true }, { trackedDestinationUrl: "file:///private/data" },
  ])("rejects invalid partial edits and rolls back every field %j", async changes => {
    const before = await stored();
    await expect(update(changes)).rejects.toMatchObject({ status: 400 });
    expect(await stored()).toEqual(before);
  });

  it("rolls back settings when a later tracked-link database write fails", async () => {
    const before = await stored();
    await expect(update({ name: "Must roll back", trackedDestinationUrl: "https://example.test/reject" })).rejects.toThrow();
    expect(await stored()).toEqual(before);
  });

  it("rolls back an attempted account transfer outside the workspace", async () => {
    const before = await stored();
    await expect(update({ instagramAccountId: "foreign-account", name: "Must roll back" })).rejects.toMatchObject({ status: 404 });
    expect(await stored()).toEqual(before);
  });

  it("serializes concurrent target-mode changes and prevents an invalid merged result", async () => {
    await state.db.automation.update({ where: { id: "campaign" }, data: { matchAnyPost: false, postId: "specific-post" } });
    const results = await Promise.allSettled([update({ matchAnyPost: true }), update({ pendingNextReel: true })]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    const row = await stored();
    expect(Number(row.matchAnyPost) + Number(row.pendingNextReel)).toBe(1);
    expect(row.postId).toBeNull();
  });

  it("activates and pauses explicitly without creating logs or changing settings", async () => {
    const before = await stored();
    expect(await callTool(context, "activate_campaign", { id: "campaign" })).toMatchObject({ isActive: true });
    expect(await callTool(context, "activate_campaign", { id: "campaign" })).toMatchObject({ isActive: true });
    expect(await callTool(context, "pause_campaign", { id: "campaign" })).toMatchObject({ isActive: false });
    const after = await stored();
    expect(after).toEqual({ ...before, updatedAt: after.updatedAt });
    expect(await state.db.dmLog.count()).toBe(0);
  });

  it("allows pausing an invalid legacy campaign while rejecting activation", async () => {
    await state.db.automation.update({ where: { id: "campaign" }, data: { isActive: true, keywords: [] } });
    await expect(callTool(context, "activate_campaign", { id: "campaign" })).rejects.toMatchObject({ status: 400 });
    expect(await callTool(context, "pause_campaign", { id: "campaign" })).toMatchObject({ isActive: false });
  });

  it("isolates workspace targets for every mutation and account discovery", async () => {
    const before = await state.db.automation.findUniqueOrThrow({ where: { id: "foreign" } });
    for (const name of ["activate_campaign", "pause_campaign"]) await expect(callTool(context, name, { id: "foreign" })).rejects.toMatchObject({ status: 404 });
    await expect(update({ name: "Foreign edit" }, "foreign")).rejects.toMatchObject({ status: 404 });
    expect(await state.db.automation.findUniqueOrThrow({ where: { id: "foreign" } })).toEqual(before);
    expect(await callTool(context, "list_instagram_accounts", {})).toEqual([{ id: "account", username: "workspace", name: null }]);
  });
});
