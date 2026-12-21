-- CreateEnum
CREATE TYPE "InspectionItem" AS ENUM ('ENGINE', 'BODYWORK_PAINT', 'SUSPENSION_BRAKES', 'DOCUMENTS');

-- CreateEnum
CREATE TYPE "InspectionResult" AS ENUM ('OK', 'ATTENTION', 'PROBLEM');

-- CreateTable
CREATE TABLE "InspectionReport" (
    "id" TEXT NOT NULL,
    "appointmentId" TEXT NOT NULL,
    "conclusion" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InspectionReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InspectionReportItem" (
    "reportId" TEXT NOT NULL,
    "item" "InspectionItem" NOT NULL,
    "result" "InspectionResult" NOT NULL,
    "note" TEXT,

    CONSTRAINT "InspectionReportItem_pkey" PRIMARY KEY ("reportId","item")
);

-- CreateIndex
CREATE UNIQUE INDEX "InspectionReport_appointmentId_key" ON "InspectionReport"("appointmentId");

-- AddForeignKey
ALTER TABLE "InspectionReport" ADD CONSTRAINT "InspectionReport_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "Appointment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InspectionReportItem" ADD CONSTRAINT "InspectionReportItem_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "InspectionReport"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- O Prisma não enxerga os CHECKs; não os remova sem atualizar o desenho.
-- Os tamanhos são os de src/common/limits.ts, contados em code points.
ALTER TABLE "InspectionReport"
  ADD CONSTRAINT "InspectionReport_conclusion_chk"
    CHECK (char_length("conclusion") BETWEEN 20 AND 2000);

ALTER TABLE "InspectionReportItem"
  ADD CONSTRAINT "InspectionReportItem_note_required_chk"
    CHECK ("result" = 'OK' OR "note" IS NOT NULL),
  ADD CONSTRAINT "InspectionReportItem_note_chk"
    CHECK ("note" IS NULL OR (btrim("note") <> '' AND char_length("note") <= 500));
