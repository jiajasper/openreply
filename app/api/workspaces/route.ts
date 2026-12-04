import { cookies } from "next/headers";
import { z } from "zod";
import { getCurrentUserId, getCurrentWorkspaceId } from "@/lib/auth";
import { prisma } from "@/lib/db/client";
import { ACTIVE_WORKSPACE_COOKIE } from "@/lib/active-workspace";
import { apiError, ApiError, checkOrigin, readJson } from "@/lib/integrations/http";

export async function GET() {
  try {
    const userId = await getCurrentUserId();
    if (!userId) throw new ApiError("Sign in required", 401);
    const [activeWorkspaceId, workspaces] = await Promise.all([
      getCurrentWorkspaceId(),
      prisma.workspaceMember.findMany({ where: { userId }, select: { role: true, workspace: { select: { id: true, name: true } } }, orderBy: { createdAt: "asc" } }),
    ]);
    return Response.json({ activeWorkspaceId, workspaces }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}

export async function POST(request: Request) {
  try {
    checkOrigin(request);
    const userId = await getCurrentUserId();
    if (!userId) throw new ApiError("Sign in required", 401);
    const parsed = z.object({ workspaceId: z.string().min(1).max(100) }).strict().safeParse(await readJson(request));
    if (!parsed.success) throw new ApiError("Choose a workspace");
    const membership = await prisma.workspaceMember.findFirst({ where: { userId, workspaceId: parsed.data.workspaceId }, select: { workspaceId: true } });
    if (!membership) throw new ApiError("Workspace membership required", 403);
    (await cookies()).set(ACTIVE_WORKSPACE_COOKIE, membership.workspaceId, { httpOnly: true, sameSite: "lax", secure: new URL(process.env.NEXTAUTH_URL ?? request.url).protocol === "https:", path: "/", maxAge: 31536000 });
    return Response.json({ workspaceId: membership.workspaceId }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}
