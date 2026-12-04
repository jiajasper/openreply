import { cookies } from "next/headers";
import { prisma } from "@/lib/db/client";

export const ACTIVE_WORKSPACE_COOKIE = "openreply-workspace";

export async function getActiveWorkspaceMembership(userId: string, preferredId?: string | null) {
  const workspaceId = preferredId === undefined ? (await cookies()).get(ACTIVE_WORKSPACE_COOKIE)?.value : preferredId;
  if (workspaceId) {
    const selected = await prisma.workspaceMember.findFirst({ where: { userId, workspaceId }, include: { workspace: true } });
    if (selected) return selected;
  }
  return prisma.workspaceMember.findFirst({ where: { userId }, include: { workspace: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
}
