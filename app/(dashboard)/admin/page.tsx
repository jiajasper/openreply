import { notFound, redirect } from "next/navigation";
import { requirePlatformAdmin } from "@/lib/platform-admin";
import { ApiError } from "@/lib/integrations/http";
import AdminConsole from "@/components/admin-console";

export default async function AdministrationPage() {
  let actor;
  try { actor = await requirePlatformAdmin(); }
  catch (error) {
    if (error instanceof ApiError && error.status === 401) redirect("/login");
    if (error instanceof ApiError && error.status === 403) notFound();
    throw error;
  }
  return <AdminConsole actorEmail={actor.email} />;
}
