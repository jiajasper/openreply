import { z } from "zod";
import { prisma } from "@/lib/db/client";

export const loginEmailSchema = z.string().trim().toLowerCase().email().max(320);
export const normalizeLoginEmail = (email: string) => email.trim().toLowerCase();

export async function getLoginAccess(email: string | null | undefined) {
  if (!email) return null;
  return prisma.loginAccess.findUnique({ where: { email: normalizeLoginEmail(email) } });
}

export async function isEmailAllowedToSignIn(email: string | null | undefined) {
  return (await getLoginAccess(email))?.enabled === true;
}

/** Import legacy configuration once. Subsequent deployments never reset UI changes. */
export async function bootstrapLoginAccess(options: { adminEmail?: string; allowedEmails?: string }) {
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(6120401)`;
    if (await tx.loginAccess.count()) return { initialized: false };
    const admin = loginEmailSchema.safeParse(options.adminEmail);
    if (!admin.success) throw Error("Set BOOTSTRAP_ADMIN_EMAIL to initialize platform administration");
    let emails = (options.allowedEmails ?? "").split(",").map(normalizeLoginEmail).filter(Boolean);
    if (!emails.length) {
      const existing = await tx.user.findMany({ where: { email: { not: null } }, select: { email: true } });
      emails = existing.flatMap(user => user.email ? [normalizeLoginEmail(user.email)] : []);
    }
    const normalized = [...new Set([admin.data, ...emails.map(email => loginEmailSchema.parse(email))])];
    await tx.loginAccess.createMany({ data: normalized.map(email => ({ email, enabled: true, isPlatformAdmin: email === admin.data })) });
    return { initialized: true, entries: normalized.length, adminEmail: admin.data };
  });
}
