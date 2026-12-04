import { auth } from "@/lib/auth";
import { getLoginAccess, normalizeLoginEmail } from "@/lib/login-access";
import { ApiError } from "@/lib/integrations/http";

export async function requirePlatformAdmin() {
  const session = await auth();
  if (!session?.user?.id || !session.user.email) throw new ApiError("Sign in required", 401);
  const access = await getLoginAccess(session.user.email);
  if (!access?.enabled || !access.isPlatformAdmin) throw new ApiError("Platform administrator access required", 403);
  return { userId: session.user.id, email: normalizeLoginEmail(session.user.email) };
}
