-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "EmailKind" ADD VALUE 'APPOINTMENT_CONFIRMED';
ALTER TYPE "EmailKind" ADD VALUE 'APPOINTMENT_DECLINED';
ALTER TYPE "EmailKind" ADD VALUE 'REPORT_READY';
