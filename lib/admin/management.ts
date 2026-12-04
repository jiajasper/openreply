import { z } from "zod";
import type { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { loginEmailSchema, normalizeLoginEmail } from "@/lib/login-access";
import { ApiError } from "@/lib/integrations/http";

const id = z.string().min(1).max(100);
const memberRole = z.enum(["ADMIN", "MEMBER"]);
export const adminActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("grant_access"), email: loginEmailSchema, workspaceId: id.nullable().optional(), role: memberRole.default("MEMBER"), isPlatformAdmin: z.boolean().default(false) }).strict(),
  z.object({ action: z.literal("update_access"), email: loginEmailSchema, enabled: z.boolean(), isPlatformAdmin: z.boolean() }).strict(),
  z.object({ action: z.literal("create_workspace"), name: z.string().trim().min(1).max(100), ownerEmail: loginEmailSchema }).strict(),
  z.object({ action: z.literal("rename_workspace"), workspaceId: id, name: z.string().trim().min(1).max(100) }).strict(),
  z.object({ action: z.literal("assign_member"), workspaceId: id, email: loginEmailSchema, role: memberRole }).strict(),
  z.object({ action: z.literal("remove_member"), memberId: id }).strict(),
  z.object({ action: z.literal("revoke_key"), keyId: id }).strict(),
]);

async function getOrCreateUser(tx: Prisma.TransactionClient, email: string) {
  const matches = await tx.user.findMany({ where: { email: { equals: email, mode: "insensitive" } }, select: { id: true }, take: 2 });
  if (matches.length > 1) throw new ApiError("Multiple accounts use this email; resolve them before changing access", 409);
  return matches[0] ?? tx.user.create({ data: { email }, select: { id: true } });
}

async function assignMember(tx: Prisma.TransactionClient, workspaceId: string, email: string, role: "ADMIN" | "MEMBER") {
  const access = await tx.loginAccess.findUnique({ where: { email } });
  if (!access?.enabled) throw new ApiError("Allow this email to sign in before assigning a workspace");
  const workspace = await tx.workspace.findUnique({ where: { id: workspaceId }, select: { id: true, ownerId: true } });
  if (!workspace) throw new ApiError("Workspace not found", 404);
  const user = await getOrCreateUser(tx, email);
  if (workspace.ownerId === user.id) throw new ApiError("The workspace owner keeps the Owner role");
  const existing = await tx.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId: user.id } }, select: { role: true } });
  if (existing?.role === "OWNER") throw new ApiError("The workspace owner keeps the Owner role");
  return tx.workspaceMember.upsert({
    where: { workspaceId_userId: { workspaceId, userId: user.id } },
    create: { workspaceId, userId: user.id, role }, update: { role }, select: { id: true },
  });
}

export async function applyAdminAction(actorEmail: string, input: unknown) {
  const parsed = adminActionSchema.safeParse(input);
  if (!parsed.success) throw new ApiError("Check the email, workspace, and role fields");
  const command = parsed.data;
  const actor = normalizeLoginEmail(actorEmail);
  return prisma.$transaction(async tx => {
    // Serialize permission changes, including rechecking an administrator who
    // may have been disabled while another request was waiting for this lock.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(6120401)`;
    const current = await tx.loginAccess.findUnique({ where: { email: actor } });
    if (!current?.enabled || !current.isPlatformAdmin) throw new ApiError("Platform administrator access required", 403);

    if (command.action === "grant_access") {
      if (await tx.loginAccess.findUnique({ where: { email: command.email } })) throw new ApiError("This email is already listed; edit its access instead", 409);
      await tx.loginAccess.create({ data: { email: command.email, enabled: true, isPlatformAdmin: command.isPlatformAdmin } });
      const user = await getOrCreateUser(tx, command.email);
      if (command.workspaceId) {
        await assignMember(tx, command.workspaceId, command.email, command.role);
      } else if (!await tx.workspaceMember.count({ where: { userId: user.id } })) {
        await tx.workspace.create({ data: { name: `${command.email.split("@")[0]}'s workspace`, ownerId: user.id, members: { create: { userId: user.id, role: "OWNER" } } } });
      }
      return { email: command.email };
    }

    if (command.action === "update_access") {
      if (command.email === actor && (!command.enabled || !command.isPlatformAdmin)) throw new ApiError("You cannot disable or remove your own platform admin access");
      if (!await tx.loginAccess.findUnique({ where: { email: command.email } })) throw new ApiError("Email not found", 404);
      await tx.loginAccess.update({ where: { email: command.email }, data: { enabled: command.enabled, isPlatformAdmin: command.isPlatformAdmin } });
      if (!command.enabled) {
        const users = await tx.user.findMany({ where: { email: { equals: command.email, mode: "insensitive" } }, select: { id: true } });
        await tx.session.deleteMany({ where: { userId: { in: users.map(user => user.id) } } });
      }
      return { email: command.email };
    }

    if (command.action === "create_workspace") {
      const access = await tx.loginAccess.findUnique({ where: { email: command.ownerEmail } });
      if (access && !access.enabled) throw new ApiError("Enable the owner's sign-in access before creating a workspace");
      if (!access) await tx.loginAccess.create({ data: { email: command.ownerEmail } });
      const owner = await getOrCreateUser(tx, command.ownerEmail);
      return tx.workspace.create({ data: { name: command.name, ownerId: owner.id, members: { create: { userId: owner.id, role: "OWNER" } } }, select: { id: true } });
    }

    if (command.action === "rename_workspace") {
      const result = await tx.workspace.updateMany({ where: { id: command.workspaceId }, data: { name: command.name } });
      if (!result.count) throw new ApiError("Workspace not found", 404);
      return { id: command.workspaceId };
    }

    if (command.action === "assign_member") return assignMember(tx, command.workspaceId, command.email, command.role);

    if (command.action === "remove_member") {
      const member = await tx.workspaceMember.findUnique({ where: { id: command.memberId }, include: { workspace: { select: { ownerId: true } } } });
      if (!member) throw new ApiError("Membership not found", 404);
      if (member.role === "OWNER" || member.workspace.ownerId === member.userId) throw new ApiError("The workspace owner cannot be removed");
      await tx.workspaceMember.delete({ where: { id: member.id } });
      return { id: member.id };
    }

    const result = await tx.serviceKey.updateMany({ where: { id: command.keyId, revokedAt: null }, data: { revokedAt: new Date() } });
    if (!result.count) throw new ApiError("Active key not found", 404);
    return { id: command.keyId };
  });
}

const workspaceSelect = {
  id: true, name: true, owner: { select: { email: true } },
  _count: { select: { members: true, instagramAccounts: true, automations: true } },
} as const;

export async function getAdminData(query = "", workspaceId?: string | null) {
  const search = query.trim().slice(0, 100);
  const [access, workspaceOptions, matchingWorkspaces, peopleTotal] = await Promise.all([
    prisma.loginAccess.findMany({ where: search ? { email: { contains: search, mode: "insensitive" } } : {}, orderBy: { email: "asc" }, take: 200 }),
    prisma.workspace.findMany({ select: workspaceSelect, orderBy: [{ name: "asc" }, { id: "asc" }], take: 200 }),
    search ? prisma.workspace.findMany({ where: { name: { contains: search, mode: "insensitive" } }, select: workspaceSelect, orderBy: [{ name: "asc" }, { id: "asc" }], take: 200 }) : null,
    prisma.loginAccess.count(),
  ]);
  const users = await prisma.user.findMany({ where: { email: { in: access.map(entry => entry.email), mode: "insensitive" } }, select: {
    id: true, email: true, emailVerified: true,
    workspaceMembers: { orderBy: { createdAt: "asc" }, select: { id: true, role: true, workspace: { select: { id: true, name: true } } } },
  } });
  const byEmail = new Map(users.flatMap(user => user.email ? [[normalizeLoginEmail(user.email), user] as const] : []));
  const detail = workspaceId ? await prisma.workspace.findUnique({ where: { id: workspaceId }, select: {
    ...workspaceSelect,
    members: { orderBy: [{ role: "asc" }, { createdAt: "asc" }], take: 200, select: { id: true, role: true, user: { select: { id: true, email: true } } } },
    instagramAccounts: { select: { id: true, username: true, webhookSubscribed: true, tokenExpiresAt: true }, orderBy: { connectedAt: "desc" }, take: 200 },
    serviceKeys: { select: { id: true, name: true, scopes: true, expiresAt: true, revokedAt: true, lastUsedAt: true }, orderBy: { createdAt: "desc" }, take: 200 },
  } }) : null;
  if (workspaceId && !detail) throw new ApiError("Workspace not found", 404);
  return {
    people: access.map(entry => { const user = byEmail.get(entry.email); return { ...entry, userId: user?.id ?? null, emailVerified: user?.emailVerified ?? null, memberships: user?.workspaceMembers ?? [] }; }),
    peopleTotal, workspaceOptions, workspaces: matchingWorkspaces ?? workspaceOptions, detail,
  };
}

export type AdminData = Awaited<ReturnType<typeof getAdminData>>;
