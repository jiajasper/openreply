import { requirePlatformAdmin } from "@/lib/platform-admin";
import { applyAdminAction, getAdminData } from "@/lib/admin/management";
import { apiError, checkOrigin, readJson } from "@/lib/integrations/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requirePlatformAdmin();
    const url = new URL(request.url);
    return Response.json({ data: await getAdminData(url.searchParams.get("q") ?? "", url.searchParams.get("workspaceId")) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}

export async function POST(request: Request) {
  try {
    checkOrigin(request);
    const actor = await requirePlatformAdmin();
    return Response.json({ data: await applyAdminAction(actor.email, await readJson(request)) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}
