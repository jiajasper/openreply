import "dotenv/config";
import { bootstrapLoginAccess } from "../lib/login-access";
import { prisma } from "../lib/db/client";

void bootstrapLoginAccess({ adminEmail: process.env.BOOTSTRAP_ADMIN_EMAIL, allowedEmails: process.env.ALLOWED_EMAILS })
  .then(result => console.log("[Access bootstrap]", JSON.stringify(result)))
  .catch(error => { console.error(error.message); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
