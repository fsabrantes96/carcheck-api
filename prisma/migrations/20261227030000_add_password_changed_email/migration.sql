-- AlterEnum
ALTER TYPE "EmailKind" ADD VALUE 'PASSWORD_CHANGED';

-- AlterTable
ALTER TABLE "EmailMessage" ALTER COLUMN "appointmentId" DROP NOT NULL;

-- Só PASSWORD_CHANGED fica sem agendamento, e ele sempre fica sem. A comparação
-- é por texto porque um valor novo de enum não pode ser usado na transação que
-- o cria. O Prisma não enxerga este CHECK.
ALTER TABLE "EmailMessage" ADD CONSTRAINT "EmailMessage_appointment_chk"
  CHECK (("kind"::text = 'PASSWORD_CHANGED') = ("appointmentId" IS NULL));
