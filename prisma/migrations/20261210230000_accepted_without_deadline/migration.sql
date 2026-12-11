ALTER TABLE "Appointment" DROP CONSTRAINT "Appointment_expires_chk";
UPDATE "Appointment" SET "expiresAt" = NULL WHERE "status" = 'ACCEPTED';
ALTER TABLE "Appointment" ADD CONSTRAINT "Appointment_expires_chk" CHECK (
  ("status" NOT IN ('REQUESTED', 'AWAITING_PAYMENT') OR "expiresAt" IS NOT NULL)
  AND ("status" <> 'ACCEPTED' OR "expiresAt" IS NULL)
);
