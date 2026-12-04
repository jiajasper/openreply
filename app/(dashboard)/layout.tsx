import { I18nProvider } from "@/lib/i18n/provider";
import { getI18n } from "@/lib/i18n/server";
import { redirect } from "next/navigation";
import DashboardShell from "@/components/dashboard-shell";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db/client";
import { getCurrentWorkspaceContext } from "@/lib/workspace-access";
import { getLoginAccess } from "@/lib/login-access";

export async function generateMetadata() {
  const { t } = await getI18n();
  return { title: t("Mixbash Auto Reply - Open source Instagram comment-to-DM automation") };
}

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { locale } = await getI18n();
  const session = await auth();

  if (!session?.user?.id) {
    redirect("/login");
  }

  const context = await getCurrentWorkspaceContext();
  if (!context) redirect("/login");
  const workspace = context.workspace;
  const [access, memberships, accounts] = await Promise.all([
    getLoginAccess(session.user.email),
    prisma.workspaceMember.findMany({ where: { userId: session.user.id }, orderBy: { createdAt: "asc" }, select: { workspace: { select: { id: true, name: true } } } }),
    prisma.instagramAccount.findMany({
    where: { workspaceId: workspace.id },
    orderBy: { connectedAt: "desc" },
    select: { username: true },
    }),
  ]);

  return (
    <I18nProvider locale={locale}>
      <DashboardShell
        workspaceName={workspace.name}
        instagramUsername={accounts[0]?.username ?? null}
        instagramAccountCount={accounts.length}
        activeWorkspaceId={workspace.id}
        workspaces={memberships.map(membership => membership.workspace)}
        isPlatformAdmin={access?.enabled === true && access.isPlatformAdmin}
      >
        {children}
      </DashboardShell>
    </I18nProvider>
  );
}
