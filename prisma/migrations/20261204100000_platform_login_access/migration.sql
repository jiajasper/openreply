CREATE TABLE "LoginAccess" (
  "email" TEXT NOT NULL PRIMARY KEY,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "isPlatformAdmin" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "LoginAccess_normalized_email" CHECK ("email" = lower(btrim("email")))
);
CREATE INDEX "LoginAccess_enabled_isPlatformAdmin_idx" ON "LoginAccess"("enabled", "isPlatformAdmin");
