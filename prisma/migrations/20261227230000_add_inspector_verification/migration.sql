-- AlterEnum
ALTER TYPE "EmailKind" ADD VALUE 'INSPECTOR_PROFILE_PENDING';
ALTER TYPE "EmailKind" ADD VALUE 'INSPECTOR_PROFILE_VERIFIED';

-- CreateTable
CREATE TABLE "InspectorVerification" (
    "id" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "adminId" TEXT NOT NULL,
    "verified" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InspectorVerification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "InspectorVerification_profileId_createdAt_idx" ON "InspectorVerification"("profileId", "createdAt");

-- AddForeignKey
ALTER TABLE "InspectorVerification" ADD CONSTRAINT "InspectorVerification_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "InspectorProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InspectorVerification" ADD CONSTRAINT "InspectorVerification_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Três avisos ficam sem agendamento, e sempre sem; os outros sempre têm um. A
-- comparação é por texto porque um valor novo de enum não pode ser usado na
-- transação que o cria. O Prisma não enxerga este CHECK.
ALTER TABLE "EmailMessage" DROP CONSTRAINT "EmailMessage_appointment_chk";
ALTER TABLE "EmailMessage" ADD CONSTRAINT "EmailMessage_appointment_chk"
  CHECK (("kind"::text IN ('PASSWORD_CHANGED', 'INSPECTOR_PROFILE_PENDING', 'INSPECTOR_PROFILE_VERIFIED')) = ("appointmentId" IS NULL));
