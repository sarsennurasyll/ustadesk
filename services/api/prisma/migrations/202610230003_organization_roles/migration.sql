CREATE UNIQUE INDEX "OrganizationMember_id_organizationId_key" ON "OrganizationMember"("id", "organizationId");
CREATE TABLE "OrganizationSettings" (
 "organizationId" UUID PRIMARY KEY REFERENCES "Organization"("id") ON DELETE RESTRICT,
 "locale" VARCHAR(2) NOT NULL DEFAULT 'ru' CHECK ("locale" IN ('ru', 'kk', 'en')),
 "timeZone" VARCHAR(40) NOT NULL DEFAULT 'Asia/Almaty',
 "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO "OrganizationSettings" ("organizationId") SELECT "id" FROM "Organization";
CREATE TABLE "Invitation" (
 "id" UUID PRIMARY KEY,
 "organizationId" UUID NOT NULL REFERENCES "Organization"("id") ON DELETE RESTRICT,
 "createdById" UUID NOT NULL,
 "email" VARCHAR(254) NOT NULL,
 "role" "MemberRole" NOT NULL CHECK ("role" IN ('ADMINISTRATOR', 'TECHNICIAN')),
 "tokenHash" TEXT NOT NULL UNIQUE,
 "expiresAt" TIMESTAMPTZ(3) NOT NULL,
 "consumedAt" TIMESTAMPTZ(3),
 "revokedAt" TIMESTAMPTZ(3),
 "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY ("createdById", "organizationId") REFERENCES "OrganizationMember"("id", "organizationId") ON DELETE RESTRICT
);
CREATE INDEX "Invitation_organizationId_createdAt_idx" ON "Invitation"("organizationId", "createdAt");
