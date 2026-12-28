-- CreateTable
CREATE TABLE "AccountPhone" (
    "userId" TEXT NOT NULL,
    "phoneEncrypted" TEXT NOT NULL,
    "phoneHash" TEXT NOT NULL,
    "confirmedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AccountPhone_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "PhoneCode" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "phoneEncrypted" TEXT NOT NULL,
    "phoneHash" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "usedAt" TIMESTAMPTZ(3),
    "revokedAt" TIMESTAMPTZ(3),

    CONSTRAINT "PhoneCode_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AccountPhone_phoneHash_key" ON "AccountPhone"("phoneHash");

-- CreateIndex
CREATE INDEX "PhoneCode_userId_createdAt_idx" ON "PhoneCode"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "PhoneCode_phoneHash_createdAt_idx" ON "PhoneCode"("phoneHash", "createdAt");

-- AddForeignKey
ALTER TABLE "AccountPhone" ADD CONSTRAINT "AccountPhone_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PhoneCode" ADD CONSTRAINT "PhoneCode_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Um celular ou um código em texto puro nunca entra: os hashes são HMAC-SHA256
-- em hexadecimal e o cifrado tem a versão e três partes em base64url. O Prisma
-- não enxerga estes CHECKs.
ALTER TABLE "AccountPhone" ADD CONSTRAINT "AccountPhone_phoneHash_chk"
  CHECK ("phoneHash" ~ '^[0-9a-f]{64}$');
ALTER TABLE "AccountPhone" ADD CONSTRAINT "AccountPhone_phoneEncrypted_chk"
  CHECK ("phoneEncrypted" ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$');
ALTER TABLE "PhoneCode" ADD CONSTRAINT "PhoneCode_phoneHash_chk"
  CHECK ("phoneHash" ~ '^[0-9a-f]{64}$');
ALTER TABLE "PhoneCode" ADD CONSTRAINT "PhoneCode_codeHash_chk"
  CHECK ("codeHash" ~ '^[0-9a-f]{64}$');
ALTER TABLE "PhoneCode" ADD CONSTRAINT "PhoneCode_phoneEncrypted_chk"
  CHECK ("phoneEncrypted" ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$');
