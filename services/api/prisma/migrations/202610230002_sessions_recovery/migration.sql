CREATE TABLE "RefreshUse" (
 "hash" TEXT PRIMARY KEY,
 "sessionId" UUID NOT NULL REFERENCES "Session"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "RefreshUse_sessionId_idx" ON "RefreshUse"("sessionId");
CREATE TABLE "PasswordReset" (
 "id" UUID PRIMARY KEY,
 "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "tokenHash" TEXT NOT NULL,
 "expiresAt" TIMESTAMPTZ(3) NOT NULL,
 "consumedAt" TIMESTAMPTZ(3)
);
CREATE UNIQUE INDEX "PasswordReset_tokenHash_key" ON "PasswordReset"("tokenHash");
CREATE INDEX "PasswordReset_userId_idx" ON "PasswordReset"("userId");
CREATE TABLE "AuthRateLimit" (
 "key" TEXT PRIMARY KEY,
 "count" INTEGER NOT NULL,
 "expiresAt" TIMESTAMPTZ(3) NOT NULL
);
