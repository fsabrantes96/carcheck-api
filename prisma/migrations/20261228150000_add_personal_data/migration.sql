-- CreateTable
CREATE TABLE "PersonalData" (
    "userId" TEXT NOT NULL,
    "cpfEncrypted" TEXT NOT NULL,
    "cpfHash" TEXT NOT NULL,
    "birthDate" DATE NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PersonalData_pkey" PRIMARY KEY ("userId")
);

-- CreateIndex
CREATE UNIQUE INDEX "PersonalData_cpfHash_key" ON "PersonalData"("cpfHash");

-- AddForeignKey
ALTER TABLE "PersonalData" ADD CONSTRAINT "PersonalData_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Um CPF em texto puro nunca entra: o hash é um HMAC-SHA256 em hexadecimal e o
-- cifrado começa pela versão do formato. O Prisma não enxerga estes CHECKs.
ALTER TABLE "PersonalData" ADD CONSTRAINT "PersonalData_cpfHash_chk"
  CHECK ("cpfHash" ~ '^[0-9a-f]{64}$');
ALTER TABLE "PersonalData" ADD CONSTRAINT "PersonalData_cpfEncrypted_chk"
  CHECK ("cpfEncrypted" LIKE 'v1.%');
